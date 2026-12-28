#!/usr/bin/env python3
"""OpenAI-compatible HTTP bridge over official libtela.so (ABI v5).

Workaround for upstream `tela serve` v0.6.0/v0.6.1 regression where
`execute_render` holds the shared admission ledger gate via `ref_grant.back()`
while `load_render_refs -> gpu::require_host_memory -> Ledger::refresh`
attempts to acquire the exclusive gate on the same thread
("cannot upgrade shared ledger gate", upstream PR #576).

By decoding reference images in Python via ffmpeg (PPM P6 -> RGB24) and calling
the official unmodified `/opt/tela/lib/libtela.so` C API directly, this bridge
preserves full CUDA 13.4 + Blackwell sm_120 + L2 cache hints + warm host-RAM
residency + `/free` VRAM parking + live step progress without touching or
downgrading the Tela release.
"""

from __future__ import annotations

import argparse
import base64
import ctypes
import json
import os
import queue
import random
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY_BYTES = 64 * 1024 * 1024
STREAM_CHUNK = 64 * 1024
K_REF_MAX_SHORT_EDGE = 2048

# tela_stage enum values from include/tela/engine.h (ABI v5)
TELA_STAGE_ENCODE_START = 0
TELA_STAGE_ENCODE_DONE = 1
TELA_STAGE_SAMPLE_START = 2
TELA_STAGE_BLOCK = 3
TELA_STAGE_STEP_X0 = 4
TELA_STAGE_DECODE_START = 5
TELA_STAGE_DECODE_DONE = 6
TELA_STAGE_DONE = 7
TELA_STAGE_CALIBRATE = 8


def jlog(level: str, msg: str, **fields) -> None:
    rec = {"level": level, "msg": msg, "tag": "tela-bridge", "ts": int(time.time())}
    rec.update(fields)
    sys.stdout.write(json.dumps(rec, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class TelaPicture(ctypes.Structure):
    _fields_ = [
        ("rgb", ctypes.POINTER(ctypes.c_uint8)),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("megapixels", ctypes.c_double),
        ("window_mask", ctypes.c_uint64),
    ]


class TelaInputs(ctypes.Structure):
    _fields_ = [
        ("guide", ctypes.POINTER(ctypes.c_uint8)),
        ("guide_frames", ctypes.c_int),
        ("guide_width", ctypes.c_int),
        ("guide_height", ctypes.c_int),
        ("guide_fps", ctypes.c_float),
        ("sheet", ctypes.POINTER(ctypes.c_uint8)),
        ("sheet_width", ctypes.c_int),
        ("sheet_height", ctypes.c_int),
        ("prompt", ctypes.c_char_p),
        ("audio", ctypes.POINTER(ctypes.c_float)),
        ("audio_samples", ctypes.c_int),
        ("audio_rate", ctypes.c_int),
        ("audio_channels", ctypes.c_int),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("frames", ctypes.c_int),
        ("seed", ctypes.c_uint64),
        ("request", ctypes.c_char_p),
        ("sheets", ctypes.POINTER(TelaPicture)),
        ("sheet_count", ctypes.c_int),
        ("prompt_neg", ctypes.c_char_p),
        ("cfg_scale", ctypes.c_float),
        ("guides", ctypes.c_void_p),
        ("guide_count", ctypes.c_int),
        ("audio_refs", ctypes.c_void_p),
        ("audio_ref_count", ctypes.c_int),
    ]


class TelaOutputs(ctypes.Structure):
    _fields_ = [
        ("frames", ctypes.POINTER(ctypes.c_uint8)),
        ("frame_count", ctypes.c_int),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("audio", ctypes.POINTER(ctypes.c_float)),
        ("audio_samples", ctypes.c_int),
        ("audio_rate", ctypes.c_int),
        ("latent", ctypes.POINTER(ctypes.c_float)),
        ("latent_floats", ctypes.c_size_t),
        ("is_cache_hit", ctypes.c_int),
        ("encode_ms", ctypes.c_double),
        ("pack_ms", ctypes.c_double),
        ("sample_ms", ctypes.c_double),
        ("decode_ms", ctypes.c_double),
        ("restore_ms", ctypes.c_double),
        ("step_ms", ctypes.POINTER(ctypes.c_double)),
        ("steps", ctypes.c_int),
        ("peak_bytes", ctypes.c_size_t),
    ]


class TelaOutputSpec(ctypes.Structure):
    _fields_ = [
        ("fps", ctypes.c_float),
        ("latent_c", ctypes.c_int),
        ("latent_t", ctypes.c_int),
        ("latent_h", ctypes.c_int),
        ("latent_w", ctypes.c_int),
        ("family", ctypes.c_char_p),
    ]


class TelaProgressEvent(ctypes.Structure):
    _fields_ = [
        ("stage", ctypes.c_int),
        ("step", ctypes.c_int),
        ("steps", ctypes.c_int),
        ("block", ctypes.c_int),
        ("blocks", ctypes.c_int),
        ("frames", ctypes.c_int),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("video_t", ctypes.c_int),
        ("video_h", ctypes.c_int),
        ("video_w", ctypes.c_int),
        ("packed_rows", ctypes.c_int),
        ("resident_blocks", ctypes.c_int),
        ("total_blocks", ctypes.c_int),
        ("is_spark", ctypes.c_int),
        ("spark_topk", ctypes.c_float),
        ("cc", ctypes.c_int),
        ("gpu_name", ctypes.c_char_p),
        ("quant", ctypes.c_char_p),
        ("vram_budget", ctypes.c_size_t),
        ("stream_bytes", ctypes.c_size_t),
        ("stage_ms", ctypes.c_double),
        ("encode_ms", ctypes.c_double),
        ("dit_ms", ctypes.c_double),
        ("decode_ms", ctypes.c_double),
        ("denoised", ctypes.POINTER(ctypes.c_float)),
        ("is_device", ctypes.c_int),
        ("cuda_stream", ctypes.c_void_p),
        ("label", ctypes.c_char_p),
        ("decoded_rgb", ctypes.POINTER(ctypes.c_uint8)),
        ("decoded_w", ctypes.c_int),
        ("decoded_h", ctypes.c_int),
        ("latent_channels", ctypes.c_int),
        ("step_tflops", ctypes.c_double),
    ]


PROGRESS_CB_TYPE = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.POINTER(TelaProgressEvent))


def load_libtela(lib_path: str) -> ctypes.CDLL:
    lib = ctypes.CDLL(lib_path)
    lib.tela_abi_version.restype = ctypes.c_uint32
    lib.tela_inputs_bytes.restype = ctypes.c_size_t
    lib.tela_outputs_bytes.restype = ctypes.c_size_t
    lib.tela_picture_bytes.restype = ctypes.c_size_t
    lib.tela_output_spec_bytes.restype = ctypes.c_size_t
    lib.tela_progress_event_bytes.restype = ctypes.c_size_t

    lib.tela_open.argtypes = [ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
    lib.tela_open.restype = ctypes.c_void_p
    lib.tela_set.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
    lib.tela_set.restype = ctypes.c_int
    lib.tela_render.argtypes = [ctypes.c_void_p, ctypes.POINTER(TelaInputs), ctypes.POINTER(TelaOutputs)]
    lib.tela_render.restype = ctypes.c_int
    lib.tela_free_vram.argtypes = [ctypes.c_void_p]
    lib.tela_free_vram.restype = ctypes.c_int
    lib.tela_cancel.argtypes = [ctypes.c_void_p]
    lib.tela_cancel.restype = None
    lib.tela_close.argtypes = [ctypes.c_void_p]
    lib.tela_close.restype = None
    lib.tela_error.argtypes = [ctypes.c_void_p]
    lib.tela_error.restype = ctypes.c_char_p
    lib.tela_set_progress.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    lib.tela_set_progress.restype = None
    lib.tela_get_output_spec.argtypes = [ctypes.c_void_p, ctypes.POINTER(TelaOutputSpec)]
    lib.tela_get_output_spec.restype = ctypes.c_int

    abi = int(lib.tela_abi_version())
    if abi != 5:
        raise RuntimeError(f"Unsupported libtela ABI version {abi} (expected 5)")
    checks = [
        ("tela_inputs", ctypes.sizeof(TelaInputs), int(lib.tela_inputs_bytes())),
        ("tela_outputs", ctypes.sizeof(TelaOutputs), int(lib.tela_outputs_bytes())),
        ("tela_picture", ctypes.sizeof(TelaPicture), int(lib.tela_picture_bytes())),
        ("tela_output_spec", ctypes.sizeof(TelaOutputSpec), int(lib.tela_output_spec_bytes())),
        ("tela_progress_event", ctypes.sizeof(TelaProgressEvent), int(lib.tela_progress_event_bytes())),
    ]
    for name, got, want in checks:
        if got != want:
            raise RuntimeError(f"ABI struct size mismatch for {name}: python={got} vs libtela={want}")
    return lib


def detect_tela_version(tela_bin: str | None) -> str:
    if tela_bin and os.path.isfile(tela_bin) and os.access(tela_bin, os.X_OK):
        try:
            proc = subprocess.run(
                [tela_bin, "--version"],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                line = proc.stdout.strip().splitlines()[0]
                m = re.search(r"(\d+\.\d+\.\d+)", line)
                return m.group(1) if m else line
        except OSError:
            pass
    return "0.6.1"


def parse_ppm_p6(data: bytes) -> tuple[int, int, bytes]:
    if not data.startswith(b"P6"):
        raise ValueError("ffmpeg did not return a valid P6 PPM image")
    idx = 2
    n = len(data)
    tokens: list[bytes] = []
    while len(tokens) < 3:
        while idx < n and data[idx] in b" \t\r\n":
            idx += 1
        if idx < n and data[idx:idx + 1] == b"#":
            while idx < n and data[idx:idx + 1] != b"\n":
                idx += 1
            continue
        start = idx
        while idx < n and data[idx] not in b" \t\r\n#":
            idx += 1
        if idx == start:
            raise ValueError("Unexpected EOF while parsing PPM header")
        tokens.append(data[start:idx])
    if idx >= n or data[idx] not in b" \t\r\n":
        raise ValueError("Missing whitespace delimiter after PPM maxval")
    idx += 1
    width = int(tokens[0])
    height = int(tokens[1])
    maxval = int(tokens[2])
    if width <= 0 or height <= 0 or maxval != 255:
        raise ValueError(f"Invalid PPM header: {width}x{height} maxval={maxval}")
    expected = width * height * 3
    rgb = data[idx:idx + expected]
    if len(rgb) != expected:
        raise ValueError(f"Truncated PPM RGB payload: got {len(rgb)}, expected {expected}")
    return width, height, rgb


def decode_image_to_rgb24(img_path: str) -> tuple[int, int, bytes]:
    proc = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-nostdin",
            "-i", img_path,
            "-frames:v", "1",
            "-f", "image2pipe", "-vcodec", "ppm",
            "-pix_fmt", "rgb24",
            "pipe:1",
        ],
        capture_output=True,
        timeout=60,
        check=False,
    )
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise ValueError(f"Failed to decode reference image: {err or f'ffmpeg exit {proc.returncode}'}")
    return parse_ppm_p6(proc.stdout)


def materialize_media_input(raw_value: str, tmp_dir: str, prefix: str, allow_local_paths: bool) -> str:
    val = raw_value.strip()
    if not val:
        raise ValueError(f"Empty media input for {prefix}")
    if val.startswith("data:"):
        header, _, b64 = val.partition(",")
        if not b64:
            raise ValueError(f"Invalid data URI for {prefix}")
        mime = header[5:].split(";")[0].strip().lower()
        ext_map = {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/webp": ".webp",
            "image/bmp": ".bmp",
        }
        ext = ext_map.get(mime, ".png")
        out_path = os.path.join(tmp_dir, f"{prefix}{ext}")
        with open(out_path, "wb") as f:
            f.write(base64.b64decode(b64))
        return out_path

    if allow_local_paths and os.path.isfile(val):
        return val

    # Treat as raw base64 payload
    try:
        decoded = base64.b64decode(val, validate=True)
    except Exception as exc:
        raise ValueError(f"Media input for {prefix} is neither a readable file nor valid base64") from exc
    out_path = os.path.join(tmp_dir, f"{prefix}.bin")
    with open(out_path, "wb") as f:
        f.write(decoded)
    return out_path


def ref_short_edge_megapixels(width: int, height: int, short_edge: int) -> float:
    scale = min(1.0, float(short_edge) / float(min(width, height)))
    return float(width) * scale * float(height) * scale / (1024.0 * 1024.0)


def parse_ref_megapixels(size_spec: str | None, width: int, height: int) -> float:
    if not size_spec:
        return 0.0
    low = size_spec.strip().lower()
    if not low or low == "match":
        return 0.0
    if low == "max":
        return ref_short_edge_megapixels(width, height, K_REF_MAX_SHORT_EDGE)
    if low.endswith("mp"):
        mp = float(low[:-2])
        if mp <= 0:
            raise ValueError(f"Invalid ref megapixels: {size_spec}")
        return mp
    m = re.fullmatch(r"(\d+)\s*[xX]\s*(\d+)", low)
    if m:
        w, h = int(m.group(1)), int(m.group(2))
        if w <= 0 or h <= 0:
            raise ValueError(f"Invalid ref dimensions: {size_spec}")
        return (w * h) / (1024.0 * 1024.0)
    raise ValueError(f"Unsupported ref size spec: {size_spec}")


def parse_window_mask(spec: str | None) -> int:
    if not spec:
        return 0
    s = spec.strip().lower()
    if s.startswith("w"):
        s = s[1:]
    mask = 0
    for part in s.split(","):
        part = part.strip()
        if not part:
            continue
        if ".." in part or "-" in part:
            sep = ".." if ".." in part else "-"
            a, b = part.split(sep, 1)
            lo, hi = int(a), int(b)
            for idx in range(max(0, lo), min(63, hi) + 1):
                mask |= (1 << idx)
        else:
            idx = int(part)
            if 0 <= idx < 64:
                mask |= (1 << idx)
    return mask


def parse_output_size(size_val: str | None) -> tuple[int, int, str | None]:
    if not size_val:
        return 0, 0, None
    s = size_val.strip().lower()
    if s.endswith("mp"):
        val = float(s[:-2])
        if val <= 0:
            raise ValueError(f"Invalid size megapixels: {size_val}")
        return 0, 0, s[:-2]
    m = re.fullmatch(r"(\d+)\s*[xX]\s*(\d+)", s)
    if m:
        w, h = int(m.group(1)), int(m.group(2))
        if w <= 0 or h <= 0:
            raise ValueError(f"Invalid size dimensions: {size_val}")
        return w, h, None
    raise ValueError(f"Invalid size '{size_val}' (expected WxH or <float>mp)")


def encode_mp4(
    frames_bytes: bytes,
    frame_count: int,
    width: int,
    height: int,
    fps: float,
    audio_bytes: bytes | None,
    audio_rate: int,
    crf: int,
    out_path: str,
    tmp_dir: str,
) -> None:
    raw_video = os.path.join(tmp_dir, "frames.rgb24")
    with open(raw_video, "wb") as vf:
        vf.write(frames_bytes)

    cmd = [
        "ffmpeg", "-y", "-v", "error", "-nostdin",
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{width}x{height}",
        "-r", f"{fps:.6f}",
        "-i", raw_video,
    ]
    has_audio = bool(audio_bytes) and audio_rate > 0
    if has_audio:
        raw_audio = os.path.join(tmp_dir, "audio.f32le")
        with open(raw_audio, "wb") as af:
            af.write(audio_bytes)
        cmd += [
            "-f", "f32le",
            "-ar", str(audio_rate),
            "-ac", "2",
            "-i", raw_audio,
        ]

    tmp_mp4 = out_path + ".tmp.mp4"
    cmd += [
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", str(max(0, min(51, int(crf)))),
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
    ]
    if has_audio:
        cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    else:
        cmd += ["-an"]
    cmd.append(tmp_mp4)

    proc = subprocess.run(cmd, capture_output=True, timeout=300, check=False)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        try:
            os.remove(tmp_mp4)
        except OSError:
            pass
        raise RuntimeError(f"ffmpeg MP4 mux failed (exit {proc.returncode}): {err}")
    os.replace(tmp_mp4, out_path)


class TelaBridgeServer:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.lib = load_libtela(args.lib)
        self.version = detect_tela_version(args.tela_bin)
        self.abi_version = int(self.lib.tela_abi_version())
        self.work_dir = os.path.abspath(args.work_dir)
        self.spill_dir = os.path.abspath(args.spill_dir)
        os.makedirs(self.work_dir, exist_ok=True)
        os.makedirs(self.spill_dir, exist_ok=True)

        self.render_lock = threading.Lock()
        self.jobs_lock = threading.Lock()
        self.engine: int | None = None
        self.last_options: list[str] = []
        self.vram_loaded = False
        self.last_active_ts = time.monotonic()
        self.renders = 0
        self.active_job_id: str | None = None
        self.stop_event = threading.Event()

        self.jobs: dict[str, dict] = {}
        self.job_queue: queue.Queue[str] = queue.Queue()

        self._models_cache: list[dict] | None = None
        self._models_cache_ts = 0.0
        self._gpu_name = self._detect_gpu_name()

        self.worker_thread = threading.Thread(target=self._worker_loop, daemon=True)
        self.worker_thread.start()
        self.housekeeper_thread = threading.Thread(target=self._housekeeper_loop, daemon=True)
        self.housekeeper_thread.start()

    @staticmethod
    def _detect_gpu_name() -> str:
        try:
            proc = subprocess.run(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return proc.stdout.strip().splitlines()[0].strip()
        except OSError:
            pass
        return "NVIDIA GPU"

    @staticmethod
    def _query_vram_mb() -> tuple[int, int]:
        try:
            proc = subprocess.run(
                ["nvidia-smi", "--query-gpu=memory.free,memory.total", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                parts = [p.strip() for p in proc.stdout.strip().splitlines()[0].split(",")]
                if len(parts) >= 2:
                    return int(float(parts[0])), int(float(parts[1]))
        except (OSError, ValueError):
            pass
        return 0, 0

    def health_payload(self) -> dict:
        vram_free, vram_total = self._query_vram_mb()
        with self.jobs_lock:
            in_progress = sum(1 for j in self.jobs.values() if j["status"] == "in_progress")
            queued = sum(1 for j in self.jobs.values() if j["status"] == "queued")
        return {
            "ok": True,
            "ready": True,
            "status": "ok",
            "version": self.version,
            "abi_version": self.abi_version,
            "backend": "libtela-bridge",
            "gpu": self._gpu_name,
            "idle_unload_seconds": self.args.idle_unload_seconds,
            "jobs_in_progress": in_progress,
            "jobs_queued": queued,
            "renders": self.renders,
            "vram_loaded": self.vram_loaded,
            "vram_free_mb": vram_free,
            "vram_total_mb": vram_total,
        }

    def list_models(self) -> list[dict]:
        now = time.monotonic()
        if self._models_cache is not None and (now - self._models_cache_ts) < 60.0:
            return self._models_cache
        cards: list[dict] = []
        if self.args.tela_bin and os.path.isfile(self.args.tela_bin):
            try:
                proc = subprocess.run(
                    [self.args.tela_bin, "doctor", "--json", "--models", self.args.models],
                    capture_output=True,
                    text=True,
                    timeout=30,
                    check=False,
                )
                text = proc.stdout.strip()
                idx = text.find("{")
                if idx >= 0:
                    doc = json.loads(text[idx:])
                    for ck in doc.get("models", {}).get("checkpoints", []):
                        name = ck.get("name")
                        if isinstance(name, str) and name.strip():
                            cards.append({
                                "id": name.strip(),
                                "object": "model",
                                "family": ck.get("family"),
                                "upscaler": bool(ck.get("upscaler", False)),
                                "capabilities": ck.get("capabilities") or {},
                            })
            except Exception as exc:
                jlog("warn", "tela doctor model discovery failed, falling back to directory scan", error=str(exc))

        if not cards:
            diff_dir = os.path.join(self.args.models, "diffusion_models")
            if os.path.isdir(diff_dir):
                for name in sorted(os.listdir(diff_dir)):
                    if name.endswith(".safetensors"):
                        cards.append({"id": name, "object": "model"})

        self._models_cache = cards
        self._models_cache_ts = now
        return cards

    def free_vram(self) -> dict:
        with self.render_lock:
            if self.engine is not None and self.vram_loaded:
                rc = int(self.lib.tela_free_vram(self.engine))
                self.vram_loaded = False
                jlog("info", "VRAM freed via libtela", rc=rc)
                return {"ok": rc == 0, "freed": rc == 0, "rc": rc}
            return {"ok": True, "freed": True, "already_free": True}

    def enqueue_video(self, body: dict) -> dict:
        prompt = str(body.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("Missing required 'prompt' field")

        job_id = f"vid_{int(time.time())}_{uuid.uuid4().hex[:8]}"
        now = int(time.time())
        size_str = str(body.get("size") or "1280x736")
        frames = int(body.get("frames") or 0)
        if frames <= 0 and body.get("seconds"):
            frames = max(5, int(round(float(body["seconds"]) * 24.0)))
        model = str(body.get("model") or self.args.checkpoint or "")

        rec = {
            "id": job_id,
            "object": "video",
            "status": "queued",
            "progress": 0,
            "created_at": now,
            "completed_at": None,
            "expires_at": None,
            "elapsed_s": 0.0,
            "started_mono": None,
            "error": None,
            "model": model,
            "prompt": prompt,
            "size": size_str,
            "frames": frames,
            "preview_available": False,
            "payload": body,
            "output_path": os.path.join(self.work_dir, f"{job_id}.mp4"),
            "cancelled": False,
        }
        with self.jobs_lock:
            self.jobs[job_id] = rec
        self.job_queue.put(job_id)
        return self._public_job(rec)

    def get_job(self, job_id: str) -> dict | None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if not rec:
                return None
            return self._public_job(rec)

    def get_job_output_path(self, job_id: str) -> tuple[str | None, str | None]:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if not rec:
                return None, "not_found"
            if rec["status"] != "completed" or not os.path.isfile(rec["output_path"]):
                return None, rec["status"]
            return rec["output_path"], None

    def delete_job(self, job_id: str) -> bool:
        out_path = None
        should_cancel = False
        with self.jobs_lock:
            rec = self.jobs.pop(job_id, None)
            if not rec:
                return False
            rec["cancelled"] = True
            out_path = rec.get("output_path")
            if self.active_job_id == job_id:
                should_cancel = True
        if should_cancel and self.engine is not None:
            try:
                self.lib.tela_cancel(self.engine)
            except Exception:
                pass
        if out_path and os.path.isfile(out_path):
            try:
                os.remove(out_path)
            except OSError:
                pass
        return True

    @staticmethod
    def _public_job(rec: dict) -> dict:
        elapsed = rec["elapsed_s"]
        if rec["status"] == "in_progress" and rec.get("started_mono") is not None:
            elapsed = round(time.monotonic() - rec["started_mono"], 3)
        return {
            "id": rec["id"],
            "object": "video",
            "status": rec["status"],
            "progress": rec["progress"],
            "created_at": rec["created_at"],
            "completed_at": rec["completed_at"],
            "expires_at": rec["expires_at"],
            "elapsed_s": elapsed,
            "error": rec["error"],
            "model": rec["model"],
            "prompt": rec["prompt"],
            "size": rec["size"],
            "frames": rec["frames"],
            "preview_available": False,
        }

    def _update_job(self, job_id: str, **fields) -> None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if rec:
                rec.update(fields)

    def _build_options_and_media(self, payload: dict, tmp_dir: str) -> tuple[list[str], list[dict], int, int, str | None, float]:
        opts: list[str] = [
            f"models={self.args.models}",
            f"spill-dir={self.spill_dir}",
        ]
        if self.args.tokenizer and os.path.isdir(self.args.tokenizer):
            opts.append(f"tokenizer={self.args.tokenizer}")

        model = str(payload.get("model") or self.args.checkpoint or "").strip()
        if model and model.lower() not in ("default", "tela"):
            opts.append(f"checkpoint={model}")

        for q in (self.args.quant or []):
            opts.append(f"quant={q}")

        width, height, mp_text = parse_output_size(payload.get("size"))
        if mp_text:
            opts.append(f"megapixels={mp_text}")

        spark = payload.get("spark") if payload.get("spark") is not None else self.args.spark
        if spark:
            opts.append(f"spark={spark}")
        if payload.get("spark-warmup") is not None:
            opts.append(f"spark-warmup={payload['spark-warmup']}")
        elif payload.get("spark_warmup") is not None:
            opts.append(f"spark-warmup={payload['spark_warmup']}")

        for key_json, key_opt in (
            ("sampler", "sampler"),
            ("shift", "shift"),
            ("knots", "knots"),
            ("audio", "audio"),
            ("latent-upscaler", "latent-upscaler"),
            ("latent_upscaler", "latent-upscaler"),
            ("spectral", "spectral"),
            ("upscaler", "upscaler"),
        ):
            val = payload.get(key_json)
            if val is not None and str(val).strip() != "":
                opts.append(f"{key_opt}={val}")

        if not payload.get("knots") and payload.get("steps") is not None:
            opts.append(f"steps={int(payload['steps'])}")

        first_frame = payload.get("first-frame") or payload.get("first_frame")
        if isinstance(first_frame, str) and first_frame.strip():
            ff_path = materialize_media_input(first_frame, tmp_dir, "first_frame", self.args.allow_local_paths)
            opts.append(f"first-frame={ff_path}")

        last_frame = payload.get("last-frame") or payload.get("last_frame")
        if isinstance(last_frame, str) and last_frame.strip():
            lf_path = materialize_media_input(last_frame, tmp_dir, "last_frame", self.args.allow_local_paths)
            opts.append(f"last-frame={lf_path}")

        raw_options = payload.get("options") or []
        if isinstance(raw_options, list):
            for entry in raw_options:
                s = str(entry).strip()
                if s and not s.lower().startswith("quant="):
                    opts.append(s)

        # Decode reference sheets (bypassing tela serve's ref_grant.back() bug!)
        raw_refs = payload.get("refs") or payload.get("images") or []
        if isinstance(raw_refs, (str, dict)):
            raw_refs = [raw_refs]
        decoded_sheets: list[dict] = []
        prompt_only_tags: list[str] = []
        for idx, item in enumerate(raw_refs):
            if isinstance(item, dict):
                data_val = str(item.get("data") or "").strip()
                size_spec = item.get("size")
                prompt_only = bool(item.get("prompt_only", False))
                window_spec = item.get("window")
            else:
                data_val = str(item).strip()
                size_spec = None
                prompt_only = False
                window_spec = None
            if not data_val:
                continue
            ref_path = materialize_media_input(data_val, tmp_dir, f"ref_{idx}", self.args.allow_local_paths)
            rw, rh, rgb = decode_image_to_rgb24(ref_path)
            mp = parse_ref_megapixels(size_spec, rw, rh)
            wmask = parse_window_mask(window_spec)
            decoded_sheets.append({
                "width": rw,
                "height": rh,
                "rgb": rgb,
                "megapixels": mp,
                "window_mask": wmask,
            })
            if prompt_only:
                prompt_only_tags.append(f"s{len(decoded_sheets) - 1}")

        if prompt_only_tags:
            opts.append("prompt-refs=" + ",".join(prompt_only_tags))

        prompt_neg = payload.get("prompt-neg") or payload.get("prompt_neg")
        prompt_neg_str = str(prompt_neg).strip() if prompt_neg else None
        cfg_val = float(payload["cfg"]) if payload.get("cfg") is not None else 0.0
        return opts, decoded_sheets, width, height, prompt_neg_str, cfg_val

    def _run_job(self, job_id: str) -> None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if not rec or rec.get("cancelled"):
                return
            payload = rec["payload"]
            out_path = rec["output_path"]
            frames = rec["frames"]
            prompt = rec["prompt"]

        started = time.monotonic()
        self._update_job(job_id, status="in_progress", progress=2, started_mono=started)
        tmp_dir = tempfile.mkdtemp(prefix=f"tela_job_{job_id}_", dir=self.work_dir)

        try:
            eff_opts, decoded_sheets, width, height, prompt_neg, cfg_scale = self._build_options_and_media(payload, tmp_dir)
            self._update_job(job_id, progress=5)

            # Prepare ctypes buffers (kept alive across tela_render)
            rgb_arrays = []
            sheet_structs = (TelaPicture * len(decoded_sheets))() if decoded_sheets else None
            for i, sh in enumerate(decoded_sheets):
                buf = (ctypes.c_uint8 * len(sh["rgb"])).from_buffer_copy(sh["rgb"])
                rgb_arrays.append(buf)
                sheet_structs[i] = TelaPicture(
                    rgb=buf,
                    width=sh["width"],
                    height=sh["height"],
                    megapixels=sh["megapixels"],
                    window_mask=sh["window_mask"],
                )

            seed = int(payload.get("seed") or 0)
            if seed <= 0:
                seed = random.randint(1, (1 << 31) - 1)

            prompt_bytes = prompt.encode("utf-8")
            prompt_neg_bytes = prompt_neg.encode("utf-8") if prompt_neg else None

            inp = TelaInputs()
            inp.prompt = prompt_bytes
            inp.prompt_neg = prompt_neg_bytes
            inp.cfg_scale = cfg_scale
            inp.width = width
            inp.height = height
            inp.frames = frames
            inp.seed = seed
            if decoded_sheets and sheet_structs is not None:
                inp.sheet = rgb_arrays[0]
                inp.sheet_width = decoded_sheets[0]["width"]
                inp.sheet_height = decoded_sheets[0]["height"]
                inp.sheets = sheet_structs
                inp.sheet_count = len(decoded_sheets)

            def on_progress(_ctx, ev_ptr) -> None:
                if not ev_ptr:
                    return
                ev = ev_ptr.contents
                stage = int(ev.stage)
                pct = None
                if stage == TELA_STAGE_ENCODE_START:
                    pct = 8
                elif stage == TELA_STAGE_ENCODE_DONE:
                    pct = 16
                elif stage == TELA_STAGE_SAMPLE_START:
                    pct = 18
                elif stage in (TELA_STAGE_BLOCK, TELA_STAGE_STEP_X0):
                    total_steps = max(1, int(ev.steps))
                    cur_step = max(0, int(ev.step))
                    if stage == TELA_STAGE_BLOCK and ev.blocks > 0:
                        frac = (cur_step + float(ev.block) / float(ev.blocks)) / float(total_steps)
                    else:
                        frac = float(cur_step + 1) / float(total_steps)
                    pct = max(18, min(84, int(18 + frac * 66)))
                elif stage == TELA_STAGE_DECODE_START:
                    pct = 86
                elif stage == TELA_STAGE_DECODE_DONE:
                    pct = 95
                elif stage == TELA_STAGE_DONE:
                    pct = 97
                if pct is not None:
                    self._update_job(job_id, progress=pct)

            cb = PROGRESS_CB_TYPE(on_progress)

            with self.render_lock:
                self.active_job_id = job_id
                try:
                    if self.engine is None:
                        open_opts = ["preload-codecs=on"] + eff_opts
                        c_opts = [o.encode("utf-8") for o in open_opts]
                        arr = (ctypes.c_char_p * len(c_opts))(*c_opts)
                        eng = self.lib.tela_open(arr, len(c_opts))
                        if not eng:
                            err_raw = self.lib.tela_error(None)
                            raise RuntimeError(err_raw.decode("utf-8", errors="replace") if err_raw else "tela_open failed")
                        self.engine = eng
                        self.last_options = list(eff_opts)
                        self.vram_loaded = True
                    elif eff_opts != self.last_options:
                        reset_opts = ["reset=on"] + eff_opts
                        c_opts = [o.encode("utf-8") for o in reset_opts]
                        arr = (ctypes.c_char_p * len(c_opts))(*c_opts)
                        rc = int(self.lib.tela_set(self.engine, arr, len(c_opts)))
                        if rc != 0:
                            self.last_options = []
                            err_raw = self.lib.tela_error(self.engine)
                            raise RuntimeError(err_raw.decode("utf-8", errors="replace") if err_raw else "tela_set failed")
                        self.last_options = list(eff_opts)

                    self.vram_loaded = True
                    self.lib.tela_set_progress(self.engine, ctypes.cast(cb, ctypes.c_void_p), None)
                    out = TelaOutputs()
                    try:
                        rc = int(self.lib.tela_render(self.engine, ctypes.byref(inp), ctypes.byref(out)))
                    finally:
                        self.lib.tela_set_progress(self.engine, None, None)

                    if rc != 0:
                        err_raw = self.lib.tela_error(self.engine)
                        raise RuntimeError(err_raw.decode("utf-8", errors="replace") if err_raw else f"tela_render failed (rc={rc})")

                    ospec = TelaOutputSpec()
                    fps = 24.0
                    if int(self.lib.tela_get_output_spec(self.engine, ctypes.byref(ospec))) == 0 and ospec.fps > 0:
                        fps = float(ospec.fps)

                    out_fc = int(out.frame_count)
                    out_w = int(out.width)
                    out_h = int(out.height)
                    if out_fc <= 0 or out_w <= 0 or out_h <= 0 or not out.frames:
                        raise RuntimeError(f"libtela returned empty video output ({out_fc} frames {out_w}x{out_h})")

                    frames_nbytes = out_fc * out_w * out_h * 3
                    frames_bytes = ctypes.string_at(out.frames, frames_nbytes)

                    audio_bytes = None
                    audio_rate = int(out.audio_rate)
                    if out.audio and out.audio_samples > 0 and audio_rate > 0:
                        audio_nbytes = int(out.audio_samples) * 2 * 4  # stereo float32
                        audio_bytes = ctypes.string_at(out.audio, audio_nbytes)

                    self.renders += 1
                    self.last_active_ts = time.monotonic()
                    jlog(
                        "info",
                        "video_render_done",
                        job_id=job_id,
                        frames=out_fc,
                        width=out_w,
                        height=out_h,
                        fps=fps,
                        audio_samples=int(out.audio_samples),
                        encode_ms=round(out.encode_ms, 1),
                        sample_ms=round(out.sample_ms, 1),
                        decode_ms=round(out.decode_ms, 1),
                    )
                finally:
                    self.active_job_id = None

            self._update_job(job_id, progress=98)
            crf = int(payload.get("crf")) if payload.get("crf") is not None else 12
            encode_mp4(
                frames_bytes=frames_bytes,
                frame_count=out_fc,
                width=out_w,
                height=out_h,
                fps=fps,
                audio_bytes=audio_bytes,
                audio_rate=audio_rate,
                crf=crf,
                out_path=out_path,
                tmp_dir=tmp_dir,
            )

            now = int(time.time())
            elapsed = round(time.monotonic() - started, 3)
            self._update_job(
                job_id,
                status="completed",
                progress=100,
                completed_at=now,
                expires_at=now + self.args.job_ttl_s,
                elapsed_s=elapsed,
                error=None,
            )
            jlog("info", "video_job_completed", job_id=job_id, elapsed_s=elapsed)
        except Exception as exc:
            now = int(time.time())
            elapsed = round(time.monotonic() - started, 3)
            msg = str(exc)
            self._update_job(
                job_id,
                status="failed",
                completed_at=now,
                expires_at=now + self.args.job_ttl_s,
                elapsed_s=elapsed,
                error={"code": "server_error", "message": msg},
            )
            jlog("error", "video_job_failed", job_id=job_id, error=msg)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _worker_loop(self) -> None:
        while not self.stop_event.is_set():
            try:
                job_id = self.job_queue.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                self._run_job(job_id)
            finally:
                self.job_queue.task_done()

    def _housekeeper_loop(self) -> None:
        while not self.stop_event.wait(10.0):
            # 1. Idle VRAM unload
            idle_sec = self.args.idle_unload_seconds
            if idle_sec > 0 and self.vram_loaded and self.active_job_id is None:
                if (time.monotonic() - self.last_active_ts) >= idle_sec:
                    if self.render_lock.acquire(blocking=False):
                        try:
                            if self.engine is not None and self.vram_loaded:
                                self.lib.tela_free_vram(self.engine)
                                self.vram_loaded = False
                                jlog("info", "idle VRAM unload completed", idle_s=idle_sec)
                        finally:
                            self.render_lock.release()
            # 2. Expired job cleanup
            now = int(time.time())
            expired_paths: list[str] = []
            with self.jobs_lock:
                expired_ids = [
                    jid for jid, rec in self.jobs.items()
                    if rec.get("expires_at") and now >= rec["expires_at"]
                ]
                for jid in expired_ids:
                    rec = self.jobs.pop(jid, None)
                    if rec and rec.get("output_path"):
                        expired_paths.append(rec["output_path"])
            for p in expired_paths:
                try:
                    if os.path.isfile(p):
                        os.remove(p)
                except OSError:
                    pass

    def shutdown(self) -> None:
        self.stop_event.set()
        if self.engine is not None:
            try:
                self.lib.tela_cancel(self.engine)
            except Exception:
                pass
        with self.render_lock:
            if self.engine is not None:
                try:
                    self.lib.tela_close(self.engine)
                except Exception:
                    pass
                self.engine = None
                self.vram_loaded = False


def make_handler(bridge: TelaBridgeServer):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            return

        def _send_json(self, status: int, data: dict) -> None:
            raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> dict:
            length = int(self.headers.get("Content-Length") or "0")
            if length > MAX_BODY_BYTES:
                raise ValueError(f"Request body exceeds {MAX_BODY_BYTES} bytes")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            if not raw.strip():
                return {}
            parsed = json.loads(raw.decode("utf-8"))
            if not isinstance(parsed, dict):
                raise ValueError("JSON body must be an object")
            return parsed

        def do_GET(self) -> None:
            path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
            if path in ("/health", "/livez", "/readyz"):
                self._send_json(200, bridge.health_payload())
                return
            if path == "/v1/models":
                self._send_json(200, {"object": "list", "data": bridge.list_models()})
                return
            m_content = re.fullmatch(r"/v1/videos/([^/]+)/content", path)
            if m_content:
                job_id = urllib.parse.unquote(m_content.group(1))
                out_path, err = bridge.get_job_output_path(job_id)
                if not out_path:
                    status = 404 if err == "not_found" else 409
                    self._send_json(status, {"error": {"message": f"Video not ready ({err})"}})
                    return
                size = os.path.getsize(out_path)
                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(size))
                self.send_header("Connection", "close")
                self.end_headers()
                with open(out_path, "rb") as f:
                    while True:
                        chunk = f.read(STREAM_CHUNK)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                return
            m_job = re.fullmatch(r"/v1/videos/([^/]+)", path)
            if m_job:
                job_id = urllib.parse.unquote(m_job.group(1))
                job = bridge.get_job(job_id)
                if not job:
                    self._send_json(404, {"error": {"message": f"Job not found: {job_id}"}})
                    return
                self._send_json(200, job)
                return
            self._send_json(404, {"error": {"message": f"Not found: GET {path}"}})

        def do_POST(self) -> None:
            path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
            if path == "/free":
                self._send_json(200, bridge.free_vram())
                return
            if path == "/v1/videos":
                try:
                    body = self._read_json()
                    job = bridge.enqueue_video(body)
                    self._send_json(202, job)
                except ValueError as exc:
                    self._send_json(400, {"error": {"code": "invalid_request", "message": str(exc)}})
                except Exception as exc:
                    self._send_json(500, {"error": {"code": "server_error", "message": str(exc)}})
                return
            self._send_json(404, {"error": {"message": f"Not found: POST {path}"}})

        def do_DELETE(self) -> None:
            path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
            m_job = re.fullmatch(r"/v1/videos/([^/]+)", path)
            if m_job:
                job_id = urllib.parse.unquote(m_job.group(1))
                deleted = bridge.delete_job(job_id)
                self._send_json(200 if deleted else 404, {"id": job_id, "deleted": deleted})
                return
            self._send_json(404, {"error": {"message": f"Not found: DELETE {path}"}})

    return Handler


def parse_args(argv: list[str]) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="AirDirector libtela.so HTTP bridge")
    p.add_argument("--listen", default="127.0.0.1:6009")
    p.add_argument("--lib", default="/opt/tela/lib/libtela.so")
    p.add_argument("--tela-bin", default="/opt/tela/bin/tela")
    p.add_argument("--models", required=True)
    p.add_argument("--tokenizer", default="/opt/tela/assets/qwen2-tokenizer")
    p.add_argument("--work-dir", default="/tmp/tela-work")
    p.add_argument("--spill-dir", default="/tmp/tela-spill")
    p.add_argument("--checkpoint", default="")
    p.add_argument("--quant", action="append", default=[])
    p.add_argument("--spark", default="on")
    p.add_argument("--idle-unload-seconds", type=int, default=300)
    p.add_argument("--job-ttl-s", type=int, default=3600)
    p.add_argument("--max-work-mb", type=int, default=8192)
    p.add_argument("--allow-local-paths", action="store_true")
    p.add_argument("--start-free", action="store_true")
    p.add_argument("--log-format", default="json")
    args, _unknown = p.parse_known_args(argv)
    return args


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    host, _, port_str = args.listen.rpartition(":")
    host = host or "127.0.0.1"
    port = int(port_str)

    bridge = TelaBridgeServer(args)
    httpd = ThreadingHTTPServer((host, port), make_handler(bridge))
    httpd.daemon_threads = True

    def handle_sig(signum, _frame):
        jlog("info", "received shutdown signal", signum=signum)
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, handle_sig)
    signal.signal(signal.SIGINT, handle_sig)

    jlog(
        "info",
        f"listening on {host}:{port} via libtela.so v{bridge.version} (abi={bridge.abi_version}, idle_unload_s={args.idle_unload_seconds})",
        version=bridge.version,
        backend="libtela-bridge",
    )
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
        bridge.shutdown()
        jlog("info", "shutdown complete", renders=bridge.renders)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

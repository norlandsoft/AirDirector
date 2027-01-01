#!/usr/bin/env python3
"""OpenAI-compatible HTTP bridge over official libtela.so (ABI v5).

Workaround for upstream `tela serve` v0.6.0/v0.6.1 regression where
`execute_render` holds the shared admission ledger gate via `ref_grant.back()`
while `load_render_refs -> gpu::require_host_memory -> Ledger::refresh`
attempts to acquire the exclusive gate on the same thread
("cannot upgrade shared ledger gate", upstream PR #576).

By decoding reference images in Python (Pillow fast path with ffmpeg fallback)
and calling the official unmodified `/opt/tela/lib/libtela.so` C API directly,
this bridge preserves full CUDA 13.4 + Blackwell sm_120 + L2 cache hints + warm
host-RAM residency + `/free` VRAM parking while adding:
- Zero-copy streaming RGB24 -> ffmpeg stdin MP4 muxing (no multi-GB raw disk IO)
- Exact 1920x1080 center-crop / Lanczos output normalization
- Incremental `tela_set` for volatile per-job paths (preserves FL2VA warm cache)
- Real-time SSE progress (`/v1/videos/{id}/events`) & live preview (`/preview`)
- Full render telemetry (`encode_ms`, `sample_ms`, `decode_ms`, `mux_ms`, etc.)
- Persistent job ledger (`jobs.json`), `GET /v1/videos`, and `POST /v1/videos/{id}/remix`
"""

from __future__ import annotations

import argparse
import base64
import ctypes
import io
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

try:
    from PIL import Image as PILImage  # type: ignore
except Exception:  # noqa: BLE001
    PILImage = None

BRIDGE_VERSION = "1.7.1"
MAX_BODY_BYTES = 64 * 1024 * 1024
STREAM_CHUNK = 64 * 1024
K_REF_MAX_SHORT_EDGE = 2048
PREVIEW_MIN_INTERVAL_S = 0.8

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

VOLATILE_OPTION_KEYS = frozenset({"first-frame", "last-frame", "prompt-refs"})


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
    """Decodes an image to RGB24 bytes. Uses Pillow in-process when available
    (zero subprocess overhead), falling back to ffmpeg PPM P6 pipe."""
    if PILImage is not None:
        try:
            with PILImage.open(img_path) as im:
                rgb_im = im.convert("RGB")
                w, h = rgb_im.size
                if w > 0 and h > 0:
                    return int(w), int(h), rgb_im.tobytes()
        except Exception:
            pass

    proc = subprocess.run(
        [
            os.environ.get("TELA_FFMPEG", "ffmpeg"), "-v", "error", "-nostdin",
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


def encode_rgb24_to_jpeg(rgb: bytes, width: int, height: int, quality: int = 78) -> bytes | None:
    """Encodes a live preview RGB24 frame into JPEG bytes."""
    if width <= 0 or height <= 0 or len(rgb) < width * height * 3:
        return None
    if PILImage is not None:
        try:
            im = PILImage.frombytes("RGB", (width, height), rgb[:width * height * 3])
            if width > 640:
                ratio = 640.0 / float(width)
                im = im.resize((640, max(2, int(round(height * ratio)))), PILImage.BILINEAR)
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=quality, optimize=False)
            return buf.getvalue()
        except Exception:
            pass
    try:
        proc = subprocess.run(
            [
                os.environ.get("TELA_FFMPEG", "ffmpeg"), "-v", "error", "-nostdin",
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}",
                "-i", "pipe:0",
                "-vf", "scale='min(640,iw)':-2",
                "-frames:v", "1",
                "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "6",
                "pipe:1",
            ],
            input=rgb[:width * height * 3],
            capture_output=True,
            timeout=10,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout:
            return proc.stdout
    except Exception:
        pass
    return None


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


def build_output_vf(src_w: int, src_h: int, target_w: int, target_h: int) -> str | None:
    """Computes an ffmpeg `-vf` expression to normalize output resolution cleanly.

    - For minor 32-px alignment padding (e.g. 1920x1088 -> 1920x1080), performs
      lossless centered crop with zero resampling blur.
    - For true resolution scaling (e.g. 1536x864 -> 1920x1080), applies Lanczos
      aspect-preserving scale + center crop matching ComfyUI V78/V80.
    """
    if target_w <= 0 or target_h <= 0:
        return None
    if src_w == target_w and src_h == target_h:
        return None
    if (
        src_w >= target_w
        and src_h >= target_h
        and (src_w - target_w) <= 32
        and (src_h - target_h) <= 32
    ):
        x = (src_w - target_w) // 2
        y = (src_h - target_h) // 2
        return f"crop={target_w}:{target_h}:{x}:{y}"
    return (
        f"scale={target_w}:{target_h}:flags=lanczos:force_original_aspect_ratio=increase,"
        f"crop={target_w}:{target_h}"
    )


def split_tela_options(opts: list[str]) -> tuple[list[str], dict[str, str]]:
    """Splits Tela options into structural options vs per-job volatile keys
    (`first-frame`, `last-frame`, `prompt-refs`) so consecutive FL2VA jobs can
    apply incremental `tela_set` without triggering `reset=on` cache thrashing."""
    structural: list[str] = []
    volatile: dict[str, str] = {}
    for entry in opts:
        key, sep, val = entry.partition("=")
        if sep and key in VOLATILE_OPTION_KEYS:
            volatile[key] = val
        else:
            structural.append(entry)
    return structural, volatile


def compute_tela_set_delta(
    prev_structural: list[str],
    prev_volatile: dict[str, str],
    next_opts: list[str],
) -> tuple[str, list[str]]:
    """Determines whether engine options need no change (`noop`), an incremental
    `tela_set` (`incremental`), or a full reset (`reset`)."""
    next_structural, next_volatile = split_tela_options(next_opts)
    if next_structural == prev_structural and next_volatile == prev_volatile:
        return "noop", []
    if next_structural == prev_structural and set(next_volatile.keys()) == set(prev_volatile.keys()):
        delta = [f"{k}={v}" for k, v in next_volatile.items() if prev_volatile.get(k) != v]
        if delta:
            return "incremental", delta
        return "noop", []
    return "reset", ["reset=on"] + next_opts


def _build_ffmpeg_mux_cmd(
    width: int,
    height: int,
    fps: float,
    raw_audio_path: str | None,
    audio_rate: int,
    crf: int,
    tmp_mp4: str,
    target_w: int = 0,
    target_h: int = 0,
    preset: str = "fast",
) -> list[str]:
    ffmpeg_bin = os.environ.get("TELA_FFMPEG", "ffmpeg")
    cmd = [
        ffmpeg_bin, "-y", "-v", "error",
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{width}x{height}",
        "-r", f"{fps:.6f}",
        "-i", "pipe:0",
    ]
    has_audio = bool(raw_audio_path) and audio_rate > 0
    if has_audio and raw_audio_path:
        cmd += [
            "-f", "f32le",
            "-ar", str(audio_rate),
            "-ac", "2",
            "-i", raw_audio_path,
        ]

    vf = build_output_vf(width, height, target_w, target_h)
    if vf:
        cmd += ["-vf", vf]

    cmd += [
        "-c:v", "libx264",
        "-preset", preset,
        "-crf", str(max(0, min(51, int(crf)))),
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
    ]
    if has_audio:
        cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    else:
        cmd += ["-an"]
    cmd.append(tmp_mp4)
    return cmd


def encode_mp4_stream(
    frames_ptr,
    frame_count: int,
    width: int,
    height: int,
    fps: float,
    audio_bytes: bytes | None,
    audio_rate: int,
    crf: int,
    out_path: str,
    tmp_dir: str,
    target_w: int = 0,
    target_h: int = 0,
    preset: str = "veryfast",
    raw_rgb_bytes: bytes | None = None,
) -> tuple[int, int]:
    """Streams RGB24 frames directly from a ctypes pointer (or detached bytes snapshot) into ffmpeg stdin.
    Eliminates multi-GB raw .rgb24 temp disk IO."""
    raw_audio = None
    if audio_bytes and audio_rate > 0:
        raw_audio = os.path.join(tmp_dir, "audio.f32le")
        with open(raw_audio, "wb") as af:
            af.write(audio_bytes)

    tmp_mp4 = out_path + ".tmp.mp4"
    err_log = os.path.join(tmp_dir, "ffmpeg_mux.err")
    cmd = _build_ffmpeg_mux_cmd(
        width=width,
        height=height,
        fps=fps,
        raw_audio_path=raw_audio,
        audio_rate=audio_rate,
        crf=crf,
        tmp_mp4=tmp_mp4,
        target_w=target_w,
        target_h=target_h,
        preset=preset,
    )

    frame_nbytes = width * height * 3
    base_addr = None if raw_rgb_bytes is not None else ctypes.cast(frames_ptr, ctypes.c_void_p).value
    if raw_rgb_bytes is None and not base_addr:
        raise RuntimeError("libtela returned null frames pointer")

    with open(err_log, "wb") as err_fp:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=err_fp,
        )
        broken_pipe = False
        try:
            assert proc.stdin is not None
            if raw_rgb_bytes is not None:
                mv = memoryview(raw_rgb_bytes)
                for i in range(frame_count):
                    start = i * frame_nbytes
                    proc.stdin.write(mv[start:start + frame_nbytes])
            else:
                for i in range(frame_count):
                    chunk = ctypes.string_at(base_addr + i * frame_nbytes, frame_nbytes)
                    proc.stdin.write(chunk)
        except BrokenPipeError:
            broken_pipe = True
        finally:
            if proc.stdin is not None:
                try:
                    proc.stdin.close()
                except OSError:
                    pass

        try:
            rc = proc.wait(timeout=300)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise RuntimeError("ffmpeg streaming MP4 mux timed out (>300s)")

    if rc != 0 or broken_pipe:
        err_text = ""
        try:
            with open(err_log, "r", encoding="utf-8", errors="replace") as ef:
                err_text = ef.read().strip()
        except OSError:
            pass
        try:
            os.remove(tmp_mp4)
        except OSError:
            pass
        raise RuntimeError(f"ffmpeg MP4 mux failed (exit {rc}): {err_text}")

    os.replace(tmp_mp4, out_path)
    final_w = target_w if (target_w > 0 and target_h > 0) else width
    final_h = target_h if (target_w > 0 and target_h > 0) else height
    return final_w, final_h


def encode_png_frame(
    frames_ptr,
    width: int,
    height: int,
    out_path: str,
    tmp_dir: str,
    target_w: int = 0,
    target_h: int = 0,
    raw_rgb_bytes: bytes | None = None,
) -> tuple[int, int]:
    """Encodes frame 0 from a libtela RGB24 ctypes pointer (or detached bytes snapshot) directly into a lossless PNG.
    Supports lossless centered crop for minor 32-px alignment padding (e.g. 1920x1088 -> 1920x1080,
    3840x2176 -> 3840x2160) and Lanczos cover-scale + center crop for arbitrary target sizes."""
    frame_nbytes = width * height * 3
    if raw_rgb_bytes is not None:
        rgb = raw_rgb_bytes[:frame_nbytes]
    else:
        base_addr = ctypes.cast(frames_ptr, ctypes.c_void_p).value
        if not base_addr:
            raise RuntimeError("libtela returned null frames pointer for image")
        rgb = ctypes.string_at(base_addr, frame_nbytes)
    tmp_png = out_path + ".tmp.png"

    final_w = target_w if (target_w > 0 and target_h > 0) else width
    final_h = target_h if (target_w > 0 and target_h > 0) else height

    if PILImage is not None:
        im = PILImage.frombytes("RGB", (width, height), rgb)
        if target_w > 0 and target_h > 0 and (width != target_w or height != target_h):
            if (
                width >= target_w
                and height >= target_h
                and (width - target_w) <= 32
                and (height - target_h) <= 32
            ):
                x = (width - target_w) // 2
                y = (height - target_h) // 2
                im = im.crop((x, y, x + target_w, y + target_h))
            else:
                scale = max(float(target_w) / float(width), float(target_h) / float(height))
                rw = max(target_w, int(round(width * scale)))
                rh = max(target_h, int(round(height * scale)))
                resampling = getattr(PILImage, "Resampling", PILImage).LANCZOS
                im = im.resize((rw, rh), resampling)
                x = (rw - target_w) // 2
                y = (rh - target_h) // 2
                im = im.crop((x, y, x + target_w, y + target_h))
        im.save(tmp_png, format="PNG", compress_level=4)
        os.replace(tmp_png, out_path)
        return final_w, final_h

    ffmpeg_bin = os.environ.get("TELA_FFMPEG", "ffmpeg")
    cmd = [
        ffmpeg_bin, "-y", "-v", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{width}x{height}",
        "-i", "pipe:0",
    ]
    vf = build_output_vf(width, height, target_w, target_h)
    if vf:
        cmd += ["-vf", vf]
    cmd += ["-frames:v", "1", "-c:v", "png", tmp_png]
    proc = subprocess.run(cmd, input=rgb, capture_output=True, timeout=120, check=False)
    if proc.returncode != 0:
        err_text = proc.stderr.decode("utf-8", errors="replace").strip()
        try:
            os.remove(tmp_png)
        except OSError:
            pass
        raise RuntimeError(f"ffmpeg PNG encode failed (exit {proc.returncode}): {err_text}")
    os.replace(tmp_png, out_path)
    return final_w, final_h


def encode_png_bytes(
    frame_bytes: bytes,
    width: int,
    height: int,
    out_path: str,
    tmp_dir: str,
    target_w: int = 0,
    target_h: int = 0,
) -> tuple[int, int]:
    """Direct bytes wrapper for tests."""
    arr = (ctypes.c_uint8 * len(frame_bytes)).from_buffer_copy(frame_bytes)
    return encode_png_frame(
        frames_ptr=arr,
        width=width,
        height=height,
        out_path=out_path,
        tmp_dir=tmp_dir,
        target_w=target_w,
        target_h=target_h,
    )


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
    target_w: int = 0,
    target_h: int = 0,
    preset: str = "fast",
) -> tuple[int, int]:
    """Streaming bytes wrapper for tests / direct callers."""
    arr = (ctypes.c_uint8 * len(frames_bytes)).from_buffer_copy(frames_bytes)
    return encode_mp4_stream(
        frames_ptr=arr,
        frame_count=frame_count,
        width=width,
        height=height,
        fps=fps,
        audio_bytes=audio_bytes,
        audio_rate=audio_rate,
        crf=crf,
        out_path=out_path,
        tmp_dir=tmp_dir,
        target_w=target_w,
        target_h=target_h,
        preset=preset,
    )


def _strip_large_payload_fields(payload: dict) -> dict:
    """Produces a compact copy of a request payload safe for jobs.json persistence
    and remix reuse (retains local file paths, strips embedded base64 blobs)."""
    slim: dict = {}
    for k, v in payload.items():
        if k in ("refs", "images") and isinstance(v, list):
            kept = []
            for item in v:
                if isinstance(item, dict):
                    data_str = str(item.get("data") or "")
                    if data_str and not data_str.startswith("data:") and len(data_str) < 2048:
                        kept.append(dict(item))
                elif isinstance(item, str) and not item.startswith("data:") and len(item) < 2048:
                    kept.append(item)
            if kept:
                slim[k] = kept
            continue
        if k in ("first-frame", "first_frame", "last-frame", "last_frame"):
            if isinstance(v, str) and not v.startswith("data:") and len(v) < 2048:
                slim[k] = v
            continue
        slim[k] = v
    return slim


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
        self.jobs_file = os.path.join(self.work_dir, "jobs.json")

        self.render_lock = threading.Lock()
        self.jobs_lock = threading.Lock()
        self.events_cond = threading.Condition(self.jobs_lock)
        self.engine: int | None = None
        self.last_structural_opts: list[str] = []
        self.last_volatile_opts: dict[str, str] = {}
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
        self._load_persisted_jobs()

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

    def _load_persisted_jobs(self) -> None:
        if not os.path.isfile(self.jobs_file):
            return
        try:
            with open(self.jobs_file, "r", encoding="utf-8") as f:
                raw = json.load(f)
            items = raw.get("jobs", []) if isinstance(raw, dict) else []
            now = int(time.time())
            restored = 0
            for item in items:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                jid = str(item["id"])
                out_path = str(item.get("output_path") or os.path.join(self.work_dir, f"{jid}.mp4"))
                status = str(item.get("status") or "failed")
                if status in ("queued", "in_progress"):
                    status = "failed"
                    item["error"] = {"code": "bridge_restarted", "message": "Tela bridge restarted while job was running"}
                    item["completed_at"] = now
                if status == "completed" and not os.path.isfile(out_path):
                    continue
                if item.get("expires_at") and now >= int(item["expires_at"]):
                    continue
                item["status"] = status
                item["output_path"] = out_path
                item["preview_available"] = False
                item["preview_jpeg"] = None
                item["event_seq"] = 0
                item["cancelled"] = False
                self.jobs[jid] = item
                restored += 1
            if restored > 0:
                jlog("info", "restored persisted jobs", count=restored)
        except Exception as exc:
            jlog("warn", "failed to load persisted jobs.json", error=str(exc))

    def _persist_jobs_locked(self) -> None:
        snapshot = []
        for rec in self.jobs.values():
            snapshot.append({
                "id": rec["id"],
                "object": rec.get("object", "video"),
                "kind": rec.get("kind", "video"),
                "status": rec["status"],
                "stage": rec.get("stage", "queued"),
                "progress": rec["progress"],
                "step": rec.get("step", 0),
                "steps": rec.get("steps", 0),
                "created_at": rec["created_at"],
                "completed_at": rec["completed_at"],
                "expires_at": rec["expires_at"],
                "elapsed_s": rec["elapsed_s"],
                "error": rec["error"],
                "model": rec["model"],
                "prompt": rec["prompt"],
                "size": rec["size"],
                "frames": rec["frames"],
                "output_path": rec["output_path"],
                "metrics": rec.get("metrics"),
                "remix_base": rec.get("remix_base"),
            })
        tmp = self.jobs_file + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"jobs": snapshot[-200:]}, f, ensure_ascii=False)
            os.replace(tmp, self.jobs_file)
        except OSError:
            pass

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
            "bridge_version": BRIDGE_VERSION,
            "abi_version": self.abi_version,
            "backend": "libtela-bridge",
            "gpu": self._gpu_name,
            "idle_unload_seconds": self.args.idle_unload_seconds,
            "vram_budget": self.args.vram_budget or "auto",
            "gpu_limit": self.args.gpu_limit,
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
        return self._enqueue_job(body, kind="video")

    def enqueue_image(self, body: dict) -> dict:
        return self._enqueue_job(body, kind="image")

    def _enqueue_job(self, body: dict, kind: str = "video") -> dict:
        prompt = str(body.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("Missing required 'prompt' field")

        is_image = kind == "image"
        prefix = "img" if is_image else "vid"
        ext = "png" if is_image else "mp4"
        job_id = f"{prefix}_{int(time.time())}_{uuid.uuid4().hex[:8]}"
        now = int(time.time())
        size_str = str(body.get("size") or ("1920x1088" if is_image else "1280x736"))
        if is_image:
            frames = 1
        else:
            frames = int(body.get("frames") or 0)
            if frames <= 0 and body.get("seconds"):
                frames = max(5, int(round(float(body["seconds"]) * 24.0)))
        model = str(body.get("model") or self.args.checkpoint or "")

        rec = {
            "id": job_id,
            "object": "image" if is_image else "video",
            "kind": "image" if is_image else "video",
            "status": "queued",
            "stage": "queued",
            "progress": 0,
            "step": 0,
            "steps": int(body.get("steps") or (6 if is_image else 0)),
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
            "preview_jpeg": None,
            "metrics": None,
            "event_seq": 0,
            "payload": body,
            "remix_base": _strip_large_payload_fields(body),
            "output_path": os.path.join(self.work_dir, f"{job_id}.{ext}"),
            "cancelled": False,
        }
        with self.jobs_lock:
            self.jobs[job_id] = rec
            self._persist_jobs_locked()
            self.events_cond.notify_all()
        self.job_queue.put(job_id)
        return self._public_job(rec)

    def remix_video(self, source_job_id: str, overrides: dict) -> dict:
        with self.jobs_lock:
            src = self.jobs.get(source_job_id)
            if not src:
                raise KeyError(f"Source video job not found: {source_job_id}")
            base = dict(src.get("remix_base") or src.get("payload") or {})
        merged = dict(base)
        for k, v in overrides.items():
            if v is not None:
                merged[k] = v
        if not str(merged.get("prompt") or "").strip():
            raise ValueError("Remix requires a non-empty 'prompt'")
        return self.enqueue_video(merged)

    def list_jobs(self, limit: int = 100, kind: str | None = None) -> list[dict]:
        with self.jobs_lock:
            items = [
                r for r in self.jobs.values()
                if kind is None or r.get("kind", "video") == kind
            ]
            items.sort(key=lambda r: int(r.get("created_at") or 0), reverse=True)
            return [self._public_job(r) for r in items[:max(1, min(500, limit))]]

    def get_job(self, job_id: str) -> dict | None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if not rec:
                return None
            return self._public_job(rec)

    def get_job_preview(self, job_id: str) -> bytes | None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if not rec:
                return None
            return rec.get("preview_jpeg")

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
            self._persist_jobs_locked()
            self.events_cond.notify_all()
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
            "object": rec.get("object", "video"),
            "status": rec["status"],
            "stage": rec.get("stage", rec["status"]),
            "progress": rec["progress"],
            "step": rec.get("step", 0),
            "steps": rec.get("steps", 0),
            "created_at": rec["created_at"],
            "completed_at": rec["completed_at"],
            "expires_at": rec["expires_at"],
            "elapsed_s": elapsed,
            "error": rec["error"],
            "model": rec["model"],
            "prompt": rec["prompt"],
            "size": rec["size"],
            "frames": rec["frames"],
            "preview_available": bool(rec.get("preview_available", False)),
            "metrics": rec.get("metrics"),
        }

    def _update_job(self, job_id: str, persist: bool = False, **fields) -> None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if rec:
                rec.update(fields)
                rec["event_seq"] = int(rec.get("event_seq", 0)) + 1
                if persist:
                    self._persist_jobs_locked()
                self.events_cond.notify_all()

    def _build_options_and_media(
        self, payload: dict, tmp_dir: str, kind: str = "video"
    ) -> tuple[list[str], list[dict], int, int, int, int, str | None, float]:
        is_image = kind == "image"
        opts: list[str] = [
            f"models={self.args.models}",
            f"spill-dir={self.spill_dir}",
        ]
        if self.args.tokenizer and os.path.isdir(self.args.tokenizer):
            opts.append(f"tokenizer={self.args.tokenizer}")
        if self.args.vram_budget and self.args.vram_budget.lower() != "auto":
            opts.append(f"vram-budget={self.args.vram_budget}")
        if self.args.gpu_limit and 10 <= int(self.args.gpu_limit) < 100:
            opts.append(f"gpu-limit={int(self.args.gpu_limit)}")

        model = str(payload.get("model") or self.args.checkpoint or "").strip()
        if model and model.lower() not in ("default", "tela"):
            opts.append(f"checkpoint={model}")
        is_h3_image_model = is_image or ("h3_image" in model.lower()) or ("h3-image" in model.lower())

        for q in (self.args.quant or []):
            opts.append(f"quant={q}")

        width, height, mp_text = parse_output_size(payload.get("size"))
        if mp_text:
            opts.append(f"megapixels={mp_text}")

        out_size_raw = payload.get("output-size") or payload.get("output_size")
        target_w, target_h, _ = parse_output_size(out_size_raw) if out_size_raw else (0, 0, None)

        spark = payload.get("spark") if payload.get("spark") is not None else self.args.spark
        if spark:
            opts.append(f"spark={spark}")
        if payload.get("spark-warmup") is not None:
            opts.append(f"spark-warmup={payload['spark-warmup']}")
        elif payload.get("spark_warmup") is not None:
            opts.append(f"spark-warmup={payload['spark_warmup']}")

        # H3-Image uses dedicated image VAE (`image-vae=auto`) and disables audio generation
        image_vae = payload.get("image-vae") or payload.get("image_vae")
        if image_vae is not None and str(image_vae).strip() != "":
            opts.append(f"image-vae={str(image_vae).strip()}")
        elif is_h3_image_model:
            opts.append("image-vae=auto")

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
                # Guard against upstream Tela v0.6.0/v0.6.1 SpillFrameSink bug (#573/#577):
                # inline chained `upscaler=relayvsr` inside libtela `tela_render` aborts with
                # `checked_rgb_bytes: dimensions must be positive` after base generation.
                if key_opt == "upscaler" and self.version.startswith(("0.6.0", "0.6.1")):
                    jlog(
                        "warn",
                        "ignoring inline upscaler on Tela 0.6.x (upstream bug #573/#577); use 2-pass /api/tela/upscale",
                        upscaler=str(val),
                        version=self.version,
                    )
                    continue
                opts.append(f"{key_opt}={val}")
            elif key_opt == "audio" and is_h3_image_model:
                opts.append("audio=none")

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

        # Optional pre-encoded refmod modules (list of paths or names)
        raw_refmods = payload.get("refmods") or []
        if isinstance(raw_refmods, str):
            raw_refmods = [raw_refmods]
        if isinstance(raw_refmods, list):
            for rm in raw_refmods:
                s = str(rm).strip()
                if s:
                    opts.append(f"refmod={s}")

        # Optional audio / video motion references via official Tela option syntax
        audio_ref = payload.get("audio-ref") or payload.get("audio_ref")
        if isinstance(audio_ref, str) and audio_ref.strip():
            if self.args.allow_local_paths and os.path.isfile(audio_ref.strip()):
                opts.append(f"audio-ref={audio_ref.strip()}")

        guide_video = payload.get("guide") or payload.get("guide_video")
        if isinstance(guide_video, str) and guide_video.strip():
            if self.args.allow_local_paths and os.path.isfile(guide_video.strip()):
                opts.append(f"guide={guide_video.strip()}")

        raw_options = payload.get("options") or []
        has_lora_none = False
        cleaned_options: list[str] = []
        if isinstance(raw_options, list):
            for entry in raw_options:
                s = str(entry).strip()
                if not s or s.lower().startswith("quant="):
                    continue
                if s.lower() == "lora=none":
                    has_lora_none = True
                cleaned_options.append(s)
        # Always prepend lora=none so previous request LoRAs never silently stick
        if not has_lora_none:
            opts.append("lora=none")
        opts.extend(cleaned_options)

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
        return opts, decoded_sheets, width, height, target_w, target_h, prompt_neg_str, cfg_val

    def _apply_engine_options(self, eff_opts: list[str]) -> None:
        next_structural, next_volatile = split_tela_options(eff_opts)
        if self.engine is None:
            open_opts = ["preload-codecs=on"] + eff_opts
            c_opts = [o.encode("utf-8") for o in open_opts]
            arr = (ctypes.c_char_p * len(c_opts))(*c_opts)
            eng = self.lib.tela_open(arr, len(c_opts))
            if not eng:
                err_raw = self.lib.tela_error(None)
                raise RuntimeError(err_raw.decode("utf-8", errors="replace") if err_raw else "tela_open failed")
            self.engine = eng
            self.last_structural_opts = next_structural
            self.last_volatile_opts = next_volatile
            self.vram_loaded = True
            return

        action, set_opts = compute_tela_set_delta(
            self.last_structural_opts,
            self.last_volatile_opts,
            eff_opts,
        )
        if action == "noop":
            return

        c_opts = [o.encode("utf-8") for o in set_opts]
        arr = (ctypes.c_char_p * len(c_opts))(*c_opts)
        rc = int(self.lib.tela_set(self.engine, arr, len(c_opts)))
        if rc != 0 and action == "incremental":
            # Safe fallback to full reset if libtela rejects incremental volatile update
            full_opts = ["reset=on"] + eff_opts
            c_full = [o.encode("utf-8") for o in full_opts]
            arr_full = (ctypes.c_char_p * len(c_full))(*c_full)
            rc = int(self.lib.tela_set(self.engine, arr_full, len(c_full)))
        if rc != 0:
            self.last_structural_opts = []
            self.last_volatile_opts = {}
            err_raw = self.lib.tela_error(self.engine)
            raise RuntimeError(err_raw.decode("utf-8", errors="replace") if err_raw else "tela_set failed")

        self.last_structural_opts = next_structural
        self.last_volatile_opts = next_volatile

    def _run_job(self, job_id: str) -> None:
        with self.jobs_lock:
            rec = self.jobs.get(job_id)
            if not rec or rec.get("cancelled"):
                return
            payload = rec["payload"]
            out_path = rec["output_path"]
            frames = rec["frames"]
            prompt = rec["prompt"]
            kind = str(rec.get("kind") or "video")

        started = time.monotonic()
        self._update_job(job_id, status="in_progress", stage="preparing", progress=2, started_mono=started)
        tmp_dir = tempfile.mkdtemp(prefix=f"tela_job_{job_id}_", dir=self.work_dir)

        try:
            eff_opts, decoded_sheets, width, height, target_w, target_h, prompt_neg, cfg_scale = (
                self._build_options_and_media(payload, tmp_dir, kind=kind)
            )
            self._update_job(job_id, stage="encoding", progress=5)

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

            last_preview_ts = [0.0]
            observed_spark = [False]

            def on_progress(_ctx, ev_ptr) -> None:
                if not ev_ptr:
                    return
                ev = ev_ptr.contents
                stage = int(ev.stage)
                if ev.is_spark:
                    observed_spark[0] = True
                pct = None
                stage_name = None
                step_num = int(ev.step)
                total_steps = int(ev.steps)

                if stage == TELA_STAGE_CALIBRATE:
                    stage_name = "calibrating"
                    pct = 6
                elif stage == TELA_STAGE_ENCODE_START:
                    stage_name = "encoding"
                    pct = 8
                elif stage == TELA_STAGE_ENCODE_DONE:
                    stage_name = "encoding"
                    pct = 16
                elif stage == TELA_STAGE_SAMPLE_START:
                    stage_name = "sampling"
                    pct = 18
                elif stage in (TELA_STAGE_BLOCK, TELA_STAGE_STEP_X0):
                    stage_name = "sampling"
                    denom = max(1, total_steps)
                    cur_step = max(0, step_num)
                    if stage == TELA_STAGE_BLOCK and ev.blocks > 0:
                        frac = (cur_step + float(ev.block) / float(ev.blocks)) / float(denom)
                    else:
                        frac = float(cur_step + 1) / float(denom)
                    pct = max(18, min(84, int(18 + frac * 66)))
                elif stage == TELA_STAGE_DECODE_START:
                    stage_name = "decoding"
                    pct = 86
                elif stage == TELA_STAGE_DECODE_DONE:
                    stage_name = "decoding"
                    pct = 94
                elif stage == TELA_STAGE_DONE:
                    stage_name = "muxing"
                    pct = 96

                update_fields: dict = {}
                if pct is not None:
                    update_fields["progress"] = pct
                if stage_name is not None:
                    update_fields["stage"] = stage_name
                if total_steps > 0:
                    update_fields["steps"] = total_steps
                    update_fields["step"] = min(total_steps, max(0, step_num + (1 if stage == TELA_STAGE_STEP_X0 else 0)))

                # Capture live intermediate preview frame when libtela provides decoded_rgb
                now_mono = time.monotonic()
                if (
                    ev.decoded_rgb
                    and ev.decoded_w > 0
                    and ev.decoded_h > 0
                    and (now_mono - last_preview_ts[0]) >= PREVIEW_MIN_INTERVAL_S
                ):
                    try:
                        dw, dh = int(ev.decoded_w), int(ev.decoded_h)
                        rgb_preview = ctypes.string_at(ev.decoded_rgb, dw * dh * 3)
                        jpeg = encode_rgb24_to_jpeg(rgb_preview, dw, dh)
                        if jpeg:
                            last_preview_ts[0] = now_mono
                            update_fields["preview_jpeg"] = jpeg
                            update_fields["preview_available"] = True
                    except Exception:
                        pass

                if update_fields:
                    self._update_job(job_id, **update_fields)

            cb = PROGRESS_CB_TYPE(on_progress)

            with self.render_lock:
                self.active_job_id = job_id
                try:
                    self._apply_engine_options(eff_opts)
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

                    audio_bytes = None
                    audio_rate = int(out.audio_rate)
                    if out.audio and out.audio_samples > 0 and audio_rate > 0:
                        audio_nbytes = int(out.audio_samples) * 2 * 4  # stereo float32
                        audio_bytes = ctypes.string_at(out.audio, audio_nbytes)

                    self._update_job(job_id, stage="muxing", progress=97)
                    raw_total_bytes = out_fc * out_w * out_h * 3
                    detached_rgb: bytes | None = None
                    # Decouple CPU PNG/MP4 encoding from GPU render_lock whenever buffer <= 256MB
                    # (all H3-Image renders and Draft/short videos) so GPU starts the next shot immediately!
                    detach_limit_bytes = int(os.environ.get("TELA_DETACH_MUX_MAX_MB", "256")) * 1024 * 1024
                    if kind == "image" or raw_total_bytes <= detach_limit_bytes:
                        base_addr = ctypes.cast(out.frames, ctypes.c_void_p).value
                        if not base_addr:
                            raise RuntimeError("libtela returned null frames pointer")
                        detached_rgb = ctypes.string_at(base_addr, raw_total_bytes)

                    base_metrics = {
                        "frames": out_fc,
                        "raw_width": out_w,
                        "raw_height": out_h,
                        "fps": fps,
                        "audio_samples": int(out.audio_samples),
                        "is_cache_hit": bool(out.is_cache_hit),
                        "is_spark": observed_spark[0],
                        "encode_ms": round(float(out.encode_ms), 1),
                        "pack_ms": round(float(out.pack_ms), 1),
                        "sample_ms": round(float(out.sample_ms), 1),
                        "decode_ms": round(float(out.decode_ms), 1),
                        "restore_ms": round(float(out.restore_ms), 1),
                        "peak_bytes": int(out.peak_bytes),
                    }

                    mux_started = time.monotonic()
                    if detached_rgb is None:
                        crf = int(payload.get("crf")) if payload.get("crf") is not None else 12
                        final_w, final_h = encode_mp4_stream(
                            frames_ptr=out.frames,
                            frame_count=out_fc,
                            width=out_w,
                            height=out_h,
                            fps=fps,
                            audio_bytes=audio_bytes,
                            audio_rate=audio_rate,
                            crf=crf,
                            out_path=out_path,
                            tmp_dir=tmp_dir,
                            target_w=target_w,
                            target_h=target_h,
                            preset=self.args.video_preset,
                        )
                        mux_ms = round((time.monotonic() - mux_started) * 1000.0, 1)
                    self.renders += 1
                    self.last_active_ts = time.monotonic()
                finally:
                    self.active_job_id = None

            # Detached CPU muxing runs OUTSIDE render_lock so GPU can immediately render the next queued shot
            if detached_rgb is not None:
                mux_started = time.monotonic()
                if kind == "image":
                    final_w, final_h = encode_png_frame(
                        frames_ptr=None,
                        width=out_w,
                        height=out_h,
                        out_path=out_path,
                        tmp_dir=tmp_dir,
                        target_w=target_w,
                        target_h=target_h,
                        raw_rgb_bytes=detached_rgb,
                    )
                else:
                    crf = int(payload.get("crf")) if payload.get("crf") is not None else 12
                    final_w, final_h = encode_mp4_stream(
                        frames_ptr=None,
                        frame_count=out_fc,
                        width=out_w,
                        height=out_h,
                        fps=fps,
                        audio_bytes=audio_bytes,
                        audio_rate=audio_rate,
                        crf=crf,
                        out_path=out_path,
                        tmp_dir=tmp_dir,
                        target_w=target_w,
                        target_h=target_h,
                        preset=self.args.video_preset,
                        raw_rgb_bytes=detached_rgb,
                    )
                mux_ms = round((time.monotonic() - mux_started) * 1000.0, 1)

            metrics = {
                **base_metrics,
                "output_width": final_w,
                "output_height": final_h,
                "mux_ms": mux_ms,
                "mux_detached": detached_rgb is not None,
            }
            jlog("info", "video_render_done", job_id=job_id, **metrics)

            now = int(time.time())
            elapsed = round(time.monotonic() - started, 3)
            self._update_job(
                job_id,
                persist=True,
                status="completed",
                stage="completed",
                progress=100,
                completed_at=now,
                expires_at=now + self.args.job_ttl_s,
                elapsed_s=elapsed,
                error=None,
                size=f"{final_w}x{final_h}",
                metrics=metrics,
            )
            jlog("info", "video_job_completed", job_id=job_id, elapsed_s=elapsed)
        except Exception as exc:
            now = int(time.time())
            elapsed = round(time.monotonic() - started, 3)
            msg = str(exc)
            self._update_job(
                job_id,
                persist=True,
                status="failed",
                stage="failed",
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
                if expired_ids:
                    self._persist_jobs_locked()
            for p in expired_paths:
                try:
                    if os.path.isfile(p):
                        os.remove(p)
                except OSError:
                    pass

    def shutdown(self) -> None:
        self.stop_event.set()
        with self.jobs_lock:
            self.events_cond.notify_all()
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

        def _stream_job_events(self, job_id: str) -> None:
            initial = bridge.get_job(job_id)
            if not initial:
                self._send_json(404, {"error": {"message": f"Job not found: {job_id}"}})
                return

            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()

            last_seq = -1
            try:
                while not bridge.stop_event.is_set():
                    with bridge.events_cond:
                        rec = bridge.jobs.get(job_id)
                        if not rec:
                            break
                        cur_seq = int(rec.get("event_seq", 0))
                        if cur_seq == last_seq and rec["status"] not in ("completed", "failed"):
                            bridge.events_cond.wait(timeout=15.0)
                            rec = bridge.jobs.get(job_id)
                            if not rec:
                                break
                            cur_seq = int(rec.get("event_seq", 0))
                        snap = bridge._public_job(rec)

                    if cur_seq != last_seq:
                        last_seq = cur_seq
                        ev_name = snap["status"] if snap["status"] in ("completed", "failed") else "progress"
                        frame = f"event: {ev_name}\ndata: {json.dumps(snap, ensure_ascii=False)}\n\n"
                        self.wfile.write(frame.encode("utf-8"))
                        self.wfile.flush()
                    else:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()

                    if snap["status"] in ("completed", "failed"):
                        break
            except (BrokenPipeError, ConnectionResetError, OSError):
                return

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path.rstrip("/") or "/"
            if path in ("/health", "/livez", "/readyz"):
                self._send_json(200, bridge.health_payload())
                return
            if path == "/v1/models":
                self._send_json(200, {"object": "list", "data": bridge.list_models()})
                return
            if path == "/v1/videos":
                qs = urllib.parse.parse_qs(parsed.query)
                limit = int(qs.get("limit", ["100"])[0])
                self._send_json(200, {"object": "list", "data": bridge.list_jobs(limit, kind="video")})
                return
            if path == "/v1/images":
                qs = urllib.parse.parse_qs(parsed.query)
                limit = int(qs.get("limit", ["100"])[0])
                self._send_json(200, {"object": "list", "data": bridge.list_jobs(limit, kind="image")})
                return
            m_events = re.fullmatch(r"/v1/(?:videos|images)/([^/]+)/events", path)
            if m_events:
                job_id = urllib.parse.unquote(m_events.group(1))
                self._stream_job_events(job_id)
                return
            m_preview = re.fullmatch(r"/v1/(?:videos|images)/([^/]+)/preview", path)
            if m_preview:
                job_id = urllib.parse.unquote(m_preview.group(1))
                jpeg = bridge.get_job_preview(job_id)
                if not jpeg:
                    self._send_json(404, {"error": {"message": "Preview not available yet"}})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(jpeg)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(jpeg)
                return
            m_content = re.fullmatch(r"/v1/(videos|images)/([^/]+)/content", path)
            if m_content:
                res_kind = m_content.group(1)
                job_id = urllib.parse.unquote(m_content.group(2))
                out_path, err = bridge.get_job_output_path(job_id)
                if not out_path:
                    status = 404 if err == "not_found" else 409
                    self._send_json(status, {"error": {"message": f"Output not ready ({err})"}})
                    return
                size = os.path.getsize(out_path)
                ctype = "image/png" if (res_kind == "images" or out_path.endswith(".png")) else "video/mp4"
                self.send_response(200)
                self.send_header("Content-Type", ctype)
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
            m_job = re.fullmatch(r"/v1/(?:videos|images)/([^/]+)", path)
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
            if path in ("/v1/images", "/v1/images/generations"):
                try:
                    body = self._read_json()
                    job = bridge.enqueue_image(body)
                    self._send_json(202, job)
                except ValueError as exc:
                    self._send_json(400, {"error": {"code": "invalid_request", "message": str(exc)}})
                except Exception as exc:
                    self._send_json(500, {"error": {"code": "server_error", "message": str(exc)}})
                return
            m_remix = re.fullmatch(r"/v1/videos/([^/]+)/remix", path)
            if m_remix:
                source_id = urllib.parse.unquote(m_remix.group(1))
                try:
                    body = self._read_json()
                    job = bridge.remix_video(source_id, body)
                    self._send_json(202, job)
                except KeyError as exc:
                    self._send_json(404, {"error": {"code": "not_found", "message": str(exc)}})
                except ValueError as exc:
                    self._send_json(400, {"error": {"code": "invalid_request", "message": str(exc)}})
                except Exception as exc:
                    self._send_json(500, {"error": {"code": "server_error", "message": str(exc)}})
                return
            self._send_json(404, {"error": {"message": f"Not found: POST {path}"}})

        def do_DELETE(self) -> None:
            path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
            m_job = re.fullmatch(r"/v1/(?:videos|images)/([^/]+)", path)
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
    p.add_argument("--vram-budget", default="auto")
    p.add_argument("--gpu-limit", type=int, default=100)
    p.add_argument("--video-preset", default=os.environ.get("TELA_VIDEO_PRESET", "veryfast"))
    p.add_argument("--idle-unload-seconds", type=int, default=int(os.environ.get("TELA_IDLE_UNLOAD_SECONDS", "1800")))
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

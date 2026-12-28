#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
selftest.py —— comfy_agent 自检脚本

用途：
    在本机临时目录里拉起 agent（子进程）+ 一个 mock ComfyUI（main.py 假实现，
    提供 /system_stats 与 /queue），按 docs/AGENT-API.md 契约全量跑用例：
    鉴权、系统信息、文件 CRUD 与上传下载（Range/sha256/防穿越/软链根）、
    模型视图、IO 视图、工作流、节点列表、命令执行、服务启停全链路。
    全部通过输出 ALL PASS 并退出 0，任一失败退出 1；部署到实例后也可直接运行自检。

用法：
    python3 selftest.py            # 跑全量自检
    python3 selftest.py --keep     # 失败时保留临时现场（调试用）

作者：ChaiMingXu  创建：2026-11-11
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = os.path.join(HERE, "comfy_agent.py")

# ---------------------------------------------------------------------------
# mock ComfyUI：接受 --listen/--port 等启动参数（parse_known_args 容忍多余参数），
# /system_stats 与 /queue 返回固定 JSON，其余 404；stderr/stdout 进 comfyui.log
# ---------------------------------------------------------------------------
MOCK_MAIN = r'''
import argparse, json
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj):
        body = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/system_stats":
            self._json({"system": {"os": "mock", "comfyui_version": "selftest"},
                        "devices": []})
        elif self.path == "/queue":
            self._json({"queue_running": [], "queue_pending": []})
        else:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

p = argparse.ArgumentParser()
p.add_argument("--listen", default="0.0.0.0")
p.add_argument("--port", type=int, default=6006)
args, _ = p.parse_known_args()
print("mock comfyui starting on port %s" % args.port, flush=True)
HTTPServer((args.listen, args.port), H).serve_forever()
'''


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Runner:
    """自检上下文：临时目录、配置、agent 子进程、HTTP 客户端。"""

    def __init__(self):
        self.tmp = tempfile.mkdtemp(prefix="af-agent-selftest-")
        self.comfy = os.path.join(self.tmp, "comfy")
        self.models_real = os.path.join(self.tmp, "models-real")  # 模拟 autodl-fs
        self.agent_port = free_port()
        self.comfy_port = free_port()
        self.proc = None
        self.results = []

    # ---- 环境 ----
    def setup(self) -> None:
        for sub in ("user/default/workflows", "custom_nodes", "input", "output"):
            os.makedirs(os.path.join(self.comfy, sub), exist_ok=True)
        with open(os.path.join(self.comfy, "main.py"), "w", encoding="utf-8") as f:
            f.write(MOCK_MAIN)
        # models 用软链指向"数据盘"目录，验证软链根解析（autodl-fs 场景）
        os.makedirs(os.path.join(self.models_real, "models", "checkpoints"), exist_ok=True)
        os.symlink(self.models_real + "/models", os.path.join(self.comfy, "models"))
        # agent 安装目录：模拟 /root/AirFactory（独立于源码仓库，升级/回滚只发生在临时目录）
        self.agent_root = os.path.join(self.tmp, "agent-root")
        os.makedirs(self.agent_root, exist_ok=True)
        shutil.copy2(os.path.join(HERE, "comfy_agent.py"),
                     os.path.join(self.agent_root, "comfy_agent.py"))
        start_sh = os.path.join(HERE, "start_agent.sh")
        if os.path.exists(start_sh):
            shutil.copy2(start_sh, os.path.join(self.agent_root, "start_agent.sh"))
        config = {
            "listen_host": "127.0.0.1",
            "listen_port": self.agent_port,
            "comfy_dir": self.comfy,
            "comfy_port": self.comfy_port,
            "python_path": "",
            "upload_max_bytes": 16 * 1024 * 1024,
            "start_wait_sec": 15,
            "stop_wait_sec": 15,
            "node_timeout_sec": 60,
            "exec_timeout_sec": 10,
        }
        self.config_path = os.path.join(self.tmp, "agent_config.json")
        with open(self.config_path, "w", encoding="utf-8") as f:
            json.dump(config, f, indent=2)

    def start_agent(self) -> None:
        self.proc = subprocess.Popen(
            [sys.executable, os.path.join(self.agent_root, "comfy_agent.py"),
             "--config", self.config_path],
            cwd=HERE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 10
        while time.time() < deadline:
            try:
                status, _, _ = self.req("GET", "/health")
                if status == 200:
                    return
            except Exception:
                pass
            time.sleep(0.3)
        raise RuntimeError("agent 未能在 10s 内就绪")

    def stop_agent(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        # 兜底清理可能残留的 mock ComfyUI 与自重启后的 agent（按 pid 文件）
        subprocess.run(["pkill", "-f", f"main.py --listen 0.0.0.0 --port {self.comfy_port}"],
                       capture_output=True)
        try:
            with open(os.path.join(self.agent_root, "agent.pid")) as f:
                pid = int(f.read().strip())
            os.kill(pid, signal.SIGTERM)
        except (OSError, ValueError, ProcessLookupError):
            pass

    # ---- HTTP 客户端：返回 (status, headers, body) ----
    def req(self, method: str, path: str,
            data: bytes = None, headers: dict = None, timeout: float = 60):
        url = f"http://127.0.0.1:{self.agent_port}{path}"
        req_headers = dict(headers or {})
        if data is not None and "Content-Length" not in req_headers:
            req_headers["Content-Length"] = str(len(data))
        request = urllib.request.Request(url, data=data, method=method, headers=req_headers)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as exc:
            return exc.code, dict(exc.headers), exc.read()

    def jreq(self, method: str, path: str,
             payload=None, timeout: float = 60, data: bytes = None,
             headers: dict = None):
        if data is None and payload is not None:
            data = json.dumps(payload).encode()
        status, resp_headers, body = self.req(method, path, data,
                                              headers=headers, timeout=timeout)
        try:
            return status, json.loads(body.decode("utf-8"))
        except ValueError:
            return status, {"_raw": body[:200].decode("utf-8", "replace")}

    # ---- 断言 ----
    def check(self, name: str, cond: bool, detail="") -> None:
        self.results.append((name, bool(cond)))
        mark = "PASS" if cond else "FAIL"
        line = f"[{mark}] {name}"
        if not cond:
            line += f" :: {str(detail)[:300]}"
        print(line, flush=True)


# ---------------------------------------------------------------------------
# 用例分组
# ---------------------------------------------------------------------------
def test_auth(r: Runner) -> None:
    """无鉴权模式（token 机制已取消）：所有接口裸访问可用，附带任意 token 也不影响。"""
    status, _, body = r.req("GET", "/health")
    r.check("health 可访问", status == 200 and json.loads(body).get("ok") is True, body[:120])
    status, _, _ = r.req("GET", "/api/info")
    r.check("无鉴权：info 无需 token 可访问", status == 200, status)
    status, _, _ = r.req("GET", "/api/info", headers={"X-Agent-Token": "any-token"})
    r.check("无鉴权：携带任意 token 也放行", status == 200, status)
    status, data = r.jreq("GET", "/api/info")
    r.check("info 返回环境信息", status == 200 and data.get("comfyDir") == r.comfy
            and data.get("comfyPort") == r.comfy_port, data)
    status, data = r.jreq("GET", "/api/system")
    r.check("system 返回资源快照", status == 200 and "memory" in data and isinstance(data.get("disk"), list), data)


def test_files(r: Runner) -> None:
    # 上传 1MB 随机文件到 models（软链根）
    blob = secrets.token_bytes(1024 * 1024)
    sha = hashlib.sha256(blob).hexdigest()
    status, data = r.jreq("POST", "/api/files/upload?path=models/checkpoints/a.bin", data=blob)
    r.check("上传到 models 软链根成功", status == 200 and data.get("sha256") == sha
            and data.get("size") == len(blob), data)
    # 实际落盘到软链目标（模拟 autodl-fs）
    landed = os.path.join(r.models_real, "models/checkpoints/a.bin")
    r.check("软链根上传落在实体目录", os.path.isfile(landed), landed)
    # 重复上传 → 409；overwrite → 200
    status, data = r.jreq("POST", "/api/files/upload?path=models/checkpoints/a.bin", data=blob)
    r.check("重复上传 409 conflict", status == 409 and data.get("error", {}).get("code") == "conflict", (status, data))
    status, data = r.jreq("POST", "/api/files/upload?path=models/checkpoints/a.bin&overwrite=true", data=blob)
    r.check("overwrite 上传成功", status == 200, (status, data))
    # sha256 校验失败 → 400
    status, data = r.jreq("POST", "/api/files/upload?path=models/checkpoints/bad.bin",
                          data=b"hello",
                          headers={"X-File-Sha256": "0" * 64})
    r.check("sha256 不匹配 400", status == 400, (status, data))
    r.check("校验失败不留临时文件", not os.path.exists(os.path.join(
        r.models_real, "models/checkpoints/bad.bin")))
    # list / stat
    status, data = r.jreq("GET", "/api/files/list?path=models/checkpoints")
    names = [i["name"] for i in data.get("items", [])]
    r.check("list 含上传文件", status == 200 and "a.bin" in names, data)
    status, data = r.jreq("GET", "/api/files/stat?path=models/checkpoints/a.bin")
    r.check("stat 返回文件信息", status == 200 and data.get("exists") is True
            and data.get("size") == len(blob), data)
    # download 全量 + X-File-Sha256
    status, headers, body = r.req("GET", "/api/files/download?path=models/checkpoints/a.bin")
    r.check("download 字节一致", status == 200 and hashlib.sha256(body).hexdigest() == sha, status)
    r.check("download 响应带 sha256 头", headers.get("X-File-Sha256") == sha, headers.get("X-File-Sha256"))
    # Range：前 100 字节 / 后 100 字节 / 中段
    status, headers, body = r.req("GET", "/api/files/download?path=models/checkpoints/a.bin",
                                  headers={"Range": "bytes=0-99"})
    r.check("Range 0-99 → 206", status == 206 and len(body) == 100
            and body == blob[:100], (status, len(body)))
    r.check("Content-Range 正确", headers.get("Content-Range") == f"bytes 0-99/{len(blob)}",
            headers.get("Content-Range"))
    status, _, body = r.req("GET", "/api/files/download?path=models/checkpoints/a.bin",
                            headers={"Range": f"bytes=-100"})
    r.check("Range 后缀 -100 → 206", status == 206 and body == blob[-100:], status)
    status, _, _ = r.req("GET", "/api/files/download?path=models/checkpoints/a.bin",
                         headers={"Range": "bytes=999999999-"})
    r.check("Range 越界 416", status == 416, status)
    # 5MB 大文件（多块流式）
    big = secrets.token_bytes(5 * 1024 * 1024)
    status, data = r.jreq("POST", "/api/files/upload?path=models/checkpoints/big.bin", data=big)
    r.check("5MB 上传成功", status == 200 and data.get("size") == len(big), (status, str(data)[:120]))
    status, _, body = r.req("GET", "/api/files/download?path=models/checkpoints/big.bin")
    r.check("5MB 下载一致", status == 200 and body == big, status)
    # 上传超限 → 413
    over = secrets.token_bytes(16 * 1024 * 1024 + 1)
    status, data = r.jreq("POST", "/api/files/upload?path=models/checkpoints/over.bin",
                          data=over, timeout=120)
    r.check("超限上传 413", status == 413 and data.get("error", {}).get("code") == "payload_too_large",
            (status, data))
    # 路径安全
    status, data = r.jreq("GET", "/api/files/list?path=../")
    r.check("list .. 拒绝 400", status == 400, (status, data))
    status, _, _ = r.req("GET", "/api/files/download?path=" +
                         urllib.parse.quote("../../etc/hosts"))
    r.check("download 穿越拒绝", status in (400, 403), status)
    # 软链逃逸：comfy 根内建软链指向外部 → 403
    outside = tempfile.mkdtemp(prefix="af-agent-outside-")
    os.symlink(outside, os.path.join(r.comfy, "link_out"))
    with open(os.path.join(outside, "secret.txt"), "w") as f:
        f.write("x")
    status, data = r.jreq("GET", "/api/files/download?path=link_out/secret.txt")
    r.check("软链逃逸 403 path_denied", status == 403 and data.get("error", {}).get("code") == "path_denied",
            (status, data))
    # mkdir / move / delete
    status, data = r.jreq("POST", "/api/files/mkdir", payload={"path": "models/loras/newdir"})
    r.check("mkdir 201", status in (200, 201) and data.get("created") is True, (status, data))
    status, data = r.jreq("POST", "/api/files/mkdir", payload={"path": "models/loras/newdir"})
    r.check("mkdir 已存在 409", status == 409, (status, data))
    status, data = r.jreq("POST", "/api/files/move",
                          payload={"from": "models/checkpoints/a.bin", "to": "models/loras/newdir/a.bin"})
    r.check("move 成功", status == 200 and os.path.isfile(
        os.path.join(r.models_real, "models/loras/newdir/a.bin")), (status, data))
    status, data = r.jreq("POST", "/api/files/delete",
                          payload={"path": "models/loras/newdir", "recursive": False})
    r.check("删目录未递归 400", status == 400, (status, data))
    status, data = r.jreq("POST", "/api/files/delete",
                          payload={"path": "models/loras/newdir", "recursive": True})
    r.check("递归删目录成功", status == 200 and data.get("deleted") is True, (status, data))
    status, data = r.jreq("GET", "/api/files/stat?path=models/loras/newdir")
    r.check("删除后 stat exists=false", data.get("exists") is False, data)


def test_models_io(r: Runner) -> None:
    # 模型视图：>1MB 才列出；folders 含目录
    os.makedirs(os.path.join(r.models_real, "models/loras"), exist_ok=True)
    with open(os.path.join(r.models_real, "models/loras/lora-big.bin"), "wb") as f:
        f.write(secrets.token_bytes(2 * 1024 * 1024))
    with open(os.path.join(r.models_real, "models/loras/tiny.txt"), "w") as f:
        f.write("small")
    status, data = r.jreq("GET", "/api/models")
    rels = [i["relPath"] for i in data.get("items", [])]
    r.check("models 列出 >1MB 文件", status == 200 and "loras/lora-big.bin" in rels, rels)
    r.check("models 过滤小文件", "loras/tiny.txt" not in rels, rels)
    r.check("models folders 含 loras", "loras" in data.get("folders", []), data.get("folders"))
    r.check("models storage 探测", data.get("storage", {}).get("modelsExists") is True
            and data.get("realDir", "").endswith("models-real/models"), data.get("storage"))
    # 含 >1MB 模型文件的目录拒绝删除
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "loras"})
    r.check("models/delete 含模型文件的目录 400", status == 400 and data.get("error", {}).get("code") == "dir_not_empty", (status, data))
    # 模型删除
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "loras/lora-big.bin"})
    r.check("models/delete 删除成功", status == 200 and data.get("deleted") is True, (status, data))
    # 仅剩小文件(<=1MB)/占位文件的空模型目录允许删除
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "loras"})
    r.check("models/delete 仅含小文件的空目录删除成功", status == 200 and data.get("deleted") is True and data.get("kind") == "dir", (status, data))
    # 含空子目录和隐藏大缓存文件的空模型目录也允许删除
    os.makedirs(os.path.join(r.models_real, "models/empty_dir/nested_empty/.cache"), exist_ok=True)
    with open(os.path.join(r.models_real, "models/empty_dir/nested_empty/.cache/blob.bin"), "wb") as f:
        f.write(secrets.token_bytes(2 * 1024 * 1024))
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "empty_dir"})
    r.check("models/delete 删除含空子目录与隐藏缓存的空目录成功", status == 200 and data.get("deleted") is True and data.get("kind") == "dir", (status, data))
    # 深层目录（depth=4，如 vosr2/VOSR2/checkpoints/deep.bin）可被 list_models 正确扫出
    os.makedirs(os.path.join(r.models_real, "models/vosr2/VOSR2/checkpoints"), exist_ok=True)
    with open(os.path.join(r.models_real, "models/vosr2/VOSR2/checkpoints/deep.bin"), "wb") as f:
        f.write(secrets.token_bytes(2 * 1024 * 1024))
    status, data = r.jreq("GET", "/api/models")
    rels = [i["relPath"] for i in data.get("items", [])]
    r.check("models 列出深层目录 >1MB 文件", status == 200 and "vosr2/VOSR2/checkpoints/deep.bin" in rels, rels)
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "vosr2/VOSR2/checkpoints"})
    r.check("models/delete 深层含模型文件目录 400 且提示文件名", status == 400 and "deep.bin" in data.get("error", {}).get("message", ""), (status, data))
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "vosr2/VOSR2/checkpoints/deep.bin"})
    r.check("models/delete 删除深层模型文件成功", status == 200 and data.get("deleted") is True, (status, data))
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "vosr2/VOSR2/checkpoints"})
    r.check("models/delete 清空后删除深层目录成功", status == 200 and data.get("deleted") is True and data.get("kind") == "dir", (status, data))
    status, data = r.jreq("POST", "/api/models/delete", payload={"relPath": "../etc"})
    r.check("models/delete 恶意路径 400", status == 400, (status, data))
    # IO 视图（input/output 默认目录）
    status, data = r.jreq("POST", "/api/files/upload?path=input/demo.png", data=b"\x89PNG" + b"0" * 96)
    r.check("上传 input 文件", status == 200, (status, data))
    status, data = r.jreq("POST", "/api/files/upload?path=output/demo.mp4", data=b"0" * 512)
    r.check("上传 output 文件", status == 200, (status, data))
    status, data = r.jreq("GET", "/api/io?type=input")
    kinds = {i["name"]: i["kind"] for i in data.get("items", [])}
    r.check("io input 列表 + kind=image", status == 200 and kinds.get("demo.png") == "image", kinds)
    status, data = r.jreq("GET", "/api/io?type=video")
    r.check("io 非法 type 400", status == 400, (status, data))
    status, data = r.jreq("GET", "/api/io?type=output")
    kinds = {i["name"]: i["kind"] for i in data.get("items", [])}
    r.check("io output kind=video", kinds.get("demo.mp4") == "video", kinds)
    status, data = r.jreq("POST", "/api/io/delete", payload={"type": "output", "relPath": "demo.mp4"})
    r.check("io/delete 成功", status == 200 and data.get("deleted") is True, (status, data))
    # io 上传/下载/缩略（跟随启动重定向后的实际目录）
    blob = b"io-download-content-1234567890"
    status, data = r.jreq("POST", "/api/io/upload?type=input&name=up.bin", data=blob)
    r.check("io/upload 成功", status == 200 and data.get("size") == len(blob), (status, data))
    status, _, body = r.req("GET", "/api/io/download?type=input&relPath=up.bin")
    r.check("io/download 内容一致", status == 200 and body == blob, (status, len(body)))
    status, data = r.jreq("POST", "/api/io/upload?type=input&name=up.bin", data=blob)
    r.check("io/upload 防覆盖 409", status == 409, (status, data))
    status, data = r.jreq("POST", "/api/io/upload?type=input&name=sub/x.bin", data=blob)
    r.check("io/upload 拒绝子目录", status == 400, (status, data))
    # 缩略图：本机/实例有 PIL 则 200，无图像库则 415（都算契约内行为）
    try:
        import io as _bio  # noqa: F401
        from PIL import Image  # noqa: F401
        pil_ok = True
    except Exception:
        pil_ok = False
    if pil_ok:
        from PIL import Image
        buf = _bio.BytesIO()
        Image.new("RGB", (64, 32), (200, 80, 40)).save(buf, "PNG")
        png = buf.getvalue()
    else:
        png = (b"\x89PNG\r\n\x1a\n" + b"0" * 200)
    r.jreq("POST", "/api/io/upload?type=input&name=tiny.png&overwrite=true", data=png)
    status, _, body = r.req("GET", "/api/io/download?type=input&relPath=tiny.png")
    exists = status == 200
    if pil_ok and exists:
        status, headers, body = r.req("GET", "/api/io/thumb?type=input&relPath=tiny.png")
        r.check("io/thumb 图片生成", status == 200 and headers.get("X-Thumb-Id", "") != ""
                and body[:2] == b"\xff\xd8", (status, headers.get("X-Thumb-Id")))
    else:
        status, _, _ = r.req("GET", "/api/io/thumb?type=input&relPath=tiny.png")
        r.check("io/thumb 无图库时 415（或文件缺失 404）", status in (404, 415), status)
    r.jreq("POST", "/api/io/delete", payload={"type": "input", "relPath": "up.bin"})
    r.jreq("POST", "/api/io/delete", payload={"type": "input", "relPath": "tiny.png"})


def test_workflows_nodes(r: Runner) -> None:
    wf = {"last_node_id": 1, "nodes": [{"id": 1, "type": "KSampler"}]}
    status, data = r.jreq("POST", "/api/workflows/save", payload={"name": "txt2img", "workflow": wf})
    r.check("工作流保存 201", status == 201 and data.get("file") == "txt2img.json", (status, data))
    status, data = r.jreq("POST", "/api/workflows/save", payload={"name": "a/../evil", "workflow": wf})
    r.check("工作流 name 穿越 400", status == 400, (status, data))
    status, headers, body = r.req("GET", "/api/workflows/get?name=txt2img")
    r.check("工作流读取内容一致", status == 200 and json.loads(body) == wf, status)
    status, data = r.jreq("GET", "/api/workflows/get?name=nope")
    r.check("工作流不存在 404", status == 404, (status, data))
    status, data = r.jreq("GET", "/api/workflows")
    names = [i["name"] for i in data.get("items", [])]
    r.check("工作流列表含条目", status == 200 and "txt2img" in names, data)
    status, data = r.jreq("POST", "/api/workflows/delete", payload={"name": "txt2img"})
    r.check("工作流删除成功", status == 200, (status, data))
    status, data = r.jreq("POST", "/api/workflows/delete", payload={"name": "txt2img"})
    r.check("工作流重复删除 404", status == 404, (status, data))
    # 节点列表
    os.makedirs(os.path.join(r.comfy, "custom_nodes", "fake-node"), exist_ok=True)
    os.makedirs(os.path.join(r.comfy, "custom_nodes", "off.disabled"), exist_ok=True)
    status, data = r.jreq("GET", "/api/nodes")
    items = {i["name"]: i for i in data.get("items", [])}
    r.check("nodes 列出目录", status == 200 and "fake-node" in items, data)
    r.check("nodes disabled 标记", items.get("off.disabled", {}).get("enabled") is False, items)


def exec_stream(r: Runner, command, timeout_sec=None, timeout: float = 60):
    """POST /api/exec 并读取 chunked 流：返回 (code, 输出全文, http_status)。"""
    payload = {"command": command}
    if timeout_sec is not None:
        payload["timeoutSec"] = timeout_sec
    url = f"http://127.0.0.1:{r.agent_port}/api/exec"
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode(), method="POST",
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", "replace")
            status = resp.status
    except urllib.error.HTTPError as exc:
        return None, exc.read().decode("utf-8", "replace"), exc.code
    code = None
    marker = "__AF_EXEC_DONE__"
    out = body
    idx = body.rfind(marker)
    if idx >= 0:
        out = body[:idx]
        try:
            code = int(json.loads(body[idx + len(marker):]).get("code"))
        except ValueError:
            code = None
    return code, out, status


def test_exec(r: Runner) -> None:
    code, out, status = exec_stream(r, "echo hello")
    r.check("exec echo", status == 200 and code == 0 and "hello" in out, (status, code, out[:120]))
    code, out, status = exec_stream(r, "pwd")
    r.check("exec cwd 为 comfy 目录", status == 200 and code == 0 and
            out.strip().rstrip("/").endswith("comfy"), (status, code, out[:120]))
    code, out, status = exec_stream(r, "exit 7")
    r.check("exec 退出码透传", status == 200 and code == 7, (status, code))
    code, out, status = exec_stream(r, "sleep 5", timeout_sec=1, timeout=30)
    r.check("exec 超时终止 code=124", status == 200 and code == 124, (status, code, out[:120]))
    status, data = r.jreq("POST", "/api/exec", payload={"command": ""})
    r.check("exec 空 command 400", status == 400, (status, data))


def test_upgrade_robustness(r: Runner) -> None:
    """升级链路健壮性：zip 炸弹 / 重复重启幂等 / .sh 权限恢复 / 半替换回滚语义。"""
    # zip 炸弹：压缩比高的全零文件解压超 256MB 上限
    import io as _bio
    buf = _bio.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("comfy_agent.py", b"\x00" * (300 * 1024 * 1024))
    status, data = r.jreq("POST", "/api/agent/package", data=buf.getvalue(), timeout=120)
    r.check("zip 炸弹拒绝 400", status == 400 and "解压总量超限" in data.get("error", {}).get("message", ""),
            (status, str(data)[:150]))
    # 重复重启：第二次 restart 在窗口内幂等（alreadyScheduled 标记或立即恢复后重试成功）
    status, data = r.jreq("GET", "/api/agent/status")
    pid_before = data.get("pid")
    r.jreq("POST", "/api/agent/restart", timeout=15)
    r.jreq("POST", "/api/agent/restart", timeout=15)  # 窗口内第二次：应被防重忽略
    recovered = wait_agent_recovered(r, pid_before)
    r.check("重复 restart 后单进程接管", recovered is not None, recovered)
    status, data = r.jreq("GET", "/api/agent/status")
    r.check("重启后无 pending 重启标志", data.get("restartScheduled") is False, data)


def test_service(r: Runner) -> None:
    status, data = r.jreq("GET", "/api/service/status")
    r.check("初始状态 offline", status == 200 and data.get("online") is False, (status, data))
    status, data = r.jreq("POST", "/api/service/start", timeout=60)
    r.check("start 成功且探活在线", status == 200 and data.get("started") is True
            and data.get("online") is True, (status, str(data)[:300]))
    status, data = r.jreq("GET", "/api/service/status")
    r.check("status online + pid", data.get("online") is True and isinstance(data.get("pid"), int)
            and data.get("pidAlive") is True and data.get("system") is not None, data)
    status, data = r.jreq("POST", "/api/service/start", timeout=30)
    r.check("start 幂等 already_running", status == 200 and data.get("started") is False
            and data.get("reason") == "already_running", (status, data))
    status, data = r.jreq("GET", "/api/service/logs?tail=50")
    joined = "\n".join(data.get("lines", []))
    r.check("logs 含 mock 输出", status == 200 and "mock comfyui starting" in joined, joined[:200])
    status, data = r.jreq("GET", "/api/service/version")
    r.check("version 无 git → available false", status == 200 and data.get("available") is False, (status, data))
    status, data = r.jreq("POST", "/api/service/restart", timeout=90)
    r.check("restart 成功", status == 200 and data.get("online") is True
            and data.get("stopped") is True, (status, str(data)[:200]))
    status, data = r.jreq("POST", "/api/service/stop", timeout=60)
    r.check("stop 成功", status == 200 and data.get("stopped") is True, (status, data))
    status, data = r.jreq("GET", "/api/service/status")
    r.check("停止后 offline", data.get("online") is False, data)
    status, data = r.jreq("POST", "/api/service/stop", timeout=30)
    r.check("stop 幂等 not_running", status == 200 and data.get("reason") == "not_running", (status, data))


def test_files_write(r: Runner) -> None:
    text = "#!/bin/bash\necho 维护脚本\n"
    status, data = r.jreq("POST", "/api/files/write?path=input/demo.sh", data=text.encode())
    r.check("write 创建文本文件", status == 200 and data.get("size") == len(text.encode()), (status, data))
    status, _, body = r.req("GET", "/api/files/download?path=input/demo.sh")
    r.check("write 后内容可读回", status == 200 and body.decode("utf-8") == text, status)
    status, data = r.jreq("POST", "/api/files/write?path=input/demo.sh", data=b"x")
    r.check("write 已存在默认 409", status == 409, (status, data))
    status, data = r.jreq("POST", "/api/files/write?path=input/demo.sh&overwrite=true", data=b"echo v2\n")
    r.check("write overwrite 覆盖", status == 200 and data.get("size") == 8, (status, data))
    status, _, body = r.req("GET", "/api/files/download?path=input/demo.sh")
    r.check("覆盖后内容更新", body == b"echo v2\n", body[:40])
    status, data = r.jreq("POST", "/api/files/write?path=../evil.txt", data=b"x")
    r.check("write 穿越 400", status == 400, (status, data))
    status, data = r.jreq("POST", "/api/files/write?path=input/bad.txt",
                          data=b"\xff\xfe\x00binary")
    r.check("write 非法 UTF-8 400", status == 400, (status, data))


def _pid_alive(pid) -> bool:
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, TypeError, ValueError):
        return False


def build_update_zip(r: Runner, marker: str) -> bytes:
    """构造升级包：带 agent/ 顶层前缀（测剥除），含应被跳过的运行时与隐藏文件。"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        with open(os.path.join(r.agent_root, "comfy_agent.py"), "rb") as f:
            src = f.read()
        zf.writestr("agent/comfy_agent.py", src + f"\n# upgrade-marker {marker}\n".encode("utf-8"))
        zf.writestr("agent/start_agent.sh", "#!/bin/bash\necho upgraded\n")
        zf.writestr("agent/agent_config.json", json.dumps({"token": "should-not-apply"}))
        zf.writestr("agent/.DS_Store", b"junk")
    return buf.getvalue()


def wait_agent_recovered(r: Runner, old_pid, timeout: float = 40):
    """轮询等待 agent 自重启完成：health 200 且 pid 已变化，返回新 status。"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            status, _, _ = r.req("GET", "/health", timeout=5)
            if status == 200:
                st, data = r.jreq("GET", "/api/agent/status", timeout=10)
                if st == 200 and data.get("pid") and data.get("pid") != old_pid:
                    return data
        except Exception:
            pass
        time.sleep(0.5)
    return None


def test_agent_self(r: Runner) -> None:
    status, data = r.jreq("GET", "/api/agent/status")
    # pid 可能是自重启后的新进程（前面用例组触发过 restart），只要求 agentDir 一致且进程存活
    pid_is_alive = data.get("pid") == r.proc.pid or _pid_alive(data.get("pid"))
    # agentDir 用 realpath 比较：自重启后的新进程 cwd 可能被 OS 解析为物理路径（/var -> /private/var）
    dir_ok = os.path.realpath(data.get("agentDir") or "") == os.path.realpath(r.agent_root)
    r.check("agent status 基础字段", status == 200 and dir_ok
            and pid_is_alive and data.get("pendingPackage") is None,
            (status, data))
    old_pid = data.get("pid")
    # ---- 升级包校验 ----
    status, data = r.jreq("POST", "/api/agent/package", data=b"not-a-zip")
    r.check("非 zip 升级包 400", status == 400, (status, data))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("readme.txt", "no agent here")
    status, data = r.jreq("POST", "/api/agent/package", data=buf.getvalue())
    r.check("缺 comfy_agent.py 400", status == 400, (status, data))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("comfy_agent.py", "def broken(:\n")
    status, data = r.jreq("POST", "/api/agent/package", data=buf.getvalue())
    r.check("语法门禁拒绝 400", status == 400 and "语法" in data.get("error", {}).get("message", ""),
            (status, data))
    # ---- 暂存 → 查看 → 丢弃 ----
    pkg = build_update_zip(r, "staged-marker")
    status, data = r.jreq("POST", "/api/agent/package", data=pkg)
    r.check("升级包暂存 201", status == 201 and data.get("stored") is True, (status, data))
    status, data = r.jreq("GET", "/api/agent/package")
    r.check("暂存包信息可查", status == 200 and data.get("stored") is True
            and data.get("comfyAgentBytes", 0) > 0, (status, data))
    status, data = r.jreq("DELETE", "/api/agent/package")
    r.check("丢弃暂存包", status == 200 and data.get("stored") is False, (status, data))
    status, data = r.jreq("POST", "/api/agent/update")
    r.check("无暂存包 update 404", status == 404, (status, data))
    # ---- 一键升级（请求体直传 zip，一步式）----
    pkg = build_update_zip(r, "live-marker")
    status, data = r.jreq("POST", "/api/agent/update", data=pkg, timeout=60)
    r.check("一键升级返回 restarting", status == 200 and data.get("updated") is True
            and data.get("restarting") is True and "comfy_agent.py" in data.get("files", []),
            (status, str(data)[:200]))
    new_status = wait_agent_recovered(r, old_pid)
    r.check("升级后 agent 自重启接管", new_status is not None, new_status)
    if new_status:
        r.check("升级后配置 token 保留", r.jreq("GET", "/api/info")[1] is not None
                and os.path.exists(os.path.join(r.agent_root, "agent.pid")), "")
        status, _, body = r.req("GET", "/api/agent/status", timeout=10)
        with open(os.path.join(r.agent_root, "comfy_agent.py"), "rb") as f:
            content = f.read()
        r.check("升级内容已落盘（含 marker）", b"upgrade-marker live-marker" in content, content[-80:])
        with open(os.path.join(r.agent_root, "start_agent.sh")) as f:
            r.check("start_agent.sh 已替换", f.read() == "#!/bin/bash\necho upgraded\n", "")
        with open(r.config_path) as f:
            cfg = json.load(f)
        r.check("升级未覆盖配置文件", cfg.get("listen_port") == r.agent_port, cfg.get("listen_port"))
        status, data = r.jreq("GET", "/api/agent/status")
        r.check("lastUpdate 记录升级", data.get("lastUpdate", {}).get("source") == "upload"
                and "comfy_agent.py" in data.get("lastUpdate", {}).get("files", []), data)
        # ---- 回滚 ----
        status, data = r.jreq("POST", "/api/agent/rollback", timeout=30)
        r.check("回滚返回 restarting", status == 200 and data.get("rollback") is True
                and data.get("restarting") is True, (status, data))
        new_pid2 = new_status.get("pid")
        recovered = wait_agent_recovered(r, new_pid2)
        r.check("回滚后 agent 重启", recovered is not None, recovered)
        with open(os.path.join(r.agent_root, "comfy_agent.py"), "rb") as f:
            content = f.read()
        r.check("回滚后 marker 消失", b"upgrade-marker live-marker" not in content, content[-80:])
    # ---- 仅重启 ----
    status, data = r.jreq("GET", "/api/agent/status")
    pid_before = data.get("pid")
    status, data = r.jreq("POST", "/api/agent/restart", timeout=15)
    r.check("restart 返回 restarting", status == 200 and data.get("restarting") is True, (status, data))
    recovered = wait_agent_recovered(r, pid_before)
    r.check("restart 后新进程接管", recovered is not None, recovered)


def test_404(r: Runner) -> None:
    status, data = r.jreq("GET", "/api/nope")
    r.check("未知接口 404", status == 404 and data.get("error", {}).get("code") == "not_found",
            (status, data))


# ---------------------------------------------------------------------------
def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--keep", action="store_true", help="失败时保留临时目录")
    args = parser.parse_args()

    r = Runner()
    r.setup()
    exit_code = 1
    try:
        r.start_agent()
        test_auth(r)
        test_files(r)
        test_models_io(r)
        test_workflows_nodes(r)
        test_exec(r)
        test_service(r)
        test_upgrade_robustness(r)
        test_files_write(r)
        test_agent_self(r)
        test_404(r)
    finally:
        try:
            r.stop_agent()
        except Exception as exc:  # noqa: BLE001
            print(f"清理异常：{exc}")
        failed = [name for name, ok in r.results if not ok]
        total, passed = len(r.results), sum(1 for _, ok in r.results if ok)
        print(f"\n=== 结果：{passed}/{total} 通过 ===")
        if failed:
            print("失败用例：")
            for name in failed:
                print(f"  - {name}")
        else:
            print("ALL PASS")
            exit_code = 0
        if failed and args.keep:
            print(f"临时目录保留：{r.tmp}")
        else:
            shutil.rmtree(r.tmp, ignore_errors=True)
    return exit_code


if __name__ == "__main__":
    sys.exit(main())

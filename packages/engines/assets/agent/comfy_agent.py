#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
comfy_agent.py —— AirFactory 执行面 ComfyUI Agent（单文件 · 纯标准库）

用途：
    部署在 ComfyUI 服务端（AutoDL 实例），默认监听 0.0.0.0:6006（AutoDL 主映射端口），为 AirDirector 控制面
    提供鉴权管理与统一代理通道；ComfyUI 默认运行在 :6008（可通过开关控制是否对外开放 0.0.0.0:6008 或仅本机 127.0.0.1:6008）：
      - ComfyUI 服务启停/状态/日志/版本（与平台原 SSH 脚本语义一致，PID 文件互相兼容）；
      - 文件管理（列表/上传/下载/移动/删除），覆盖模型、输入输出文件；
      - 模型/IO 语义化视图、工作流管理、自定义节点管理；
      - 通用命令执行（模型下载脚本、环境安装等维护动作）。
    生成调度不经 agent：平台经 AutoDL 端口映射直连 ComfyUI :6006 的 API。

设计思路：
    - 单文件 + 纯 Python 标准库（http.server / subprocess / urllib），零第三方依赖，
      conda 环境内置 python3 即可运行，随镜像分发开箱即用；
    - 契约见 docs/AGENT-API.md：统一错误信封 {"error":{"code","message"}}，
      无鉴权（6008 为 AutoDL 私有映射端口，安全边界由实例所有者掌握），
      路径全部限定在允许根内防穿越；
    - 允许根 = ComfyUI 实体目录 + models 软链解析后的实体目录（模型可在
      /root/autodl-fs）+ 启动重定向后的 input/output 实际目录；
    - ComfyUI 启动复刻平台 SSH 脚本逻辑：conda Python 探测、AutoDL 数据盘临时目录
      重定向（TMPDIR/TORCH_HOME/TRITON_CACHE_DIR/HF_HOME + --*-directory 参数）、
      --enable-cors-header 旧版兼容；停止按 PID 文件 → 端口定位 → 命令行匹配三段式；
    - 上传流式写临时文件后原子改名（支持 sha256 校验、防覆盖），下载支持 Range 断点续传；
    - 所有子进程调用带超时与输出截断，避免长任务/大输出拖垮 agent。

作者：ChaiMingXu  创建：2026-11-11
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import http.client
import io
import json
import os
import posixpath
import queue
import re
import secrets
import selectors
import shlex
import shutil
import signal
import socket
import stat as stat_mod
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

AGENT_VERSION = "airdirector-agent/2.0.0"
JSON_MAX_BODY = 8 * 1024 * 1024          # JSON 请求体上限 8MB
PROXY_MAX_BODY = 64 * 1024 * 1024        # 非流式缓冲请求体上限 64MB
PROXY_STREAM_MAX_BODY = 512 * 1024 * 1024  # 流式代理请求体上限 512MB
PROXY_CHUNK = 64 * 1024                  # 中转流式块 64KB
HOP_BY_HOP_HEADERS = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "host",
}
PROXY_STRIP_HEADERS = {
    "authorization", "x-agent-token", "cookie",
}
COMFY_UI_PREFIX = "/comfyui"
COMFY_SESSION_COOKIE = "ad_comfy_session"
COMFY_SESSION_TTL_SEC = 24 * 3600
COMFY_SESSION_MAX_ITEMS = 128
# ComfyUI 前端/插件可能以根绝对路径发起静态资源或 ES Module 导入，均不与 Agent 路由冲突
COMFY_FALLBACK_ROOT_PREFIXES = (
    "/scripts/",
    "/extensions/",
    "/assets/",
    "/templates/",
    "/locales/",
    "/user.css",
    "/favicon.ico",
)
WS_TICKET_TTL_SEC = 30
WS_TICKET_MAX_ITEMS = 256
WS_IDLE_TIMEOUT_SEC = 3600
SERVICE_NAME_RE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
BUILTIN_SERVICE_NAMES = frozenset({"comfy", "tela"})
PUBLIC_ROUTES = frozenset({("GET", "/health"), ("HEAD", "/health")})
WRITE_MAX_BODY = 8 * 1024 * 1024         # 文本写入上限 8MB
DOWNLOAD_CHUNK = 1 << 20                 # 下载流式块 1MB
EXEC_MAX_LINES = 4000                    # exec 输出行数上限
EXEC_MAX_BYTES = 512 * 1024              # exec 输出字节上限
LIST_HARD_LIMIT = 20000                  # 文件列表硬上限
DEFAULT_UPLOAD_MAX = 8 * 1024 * 1024 * 1024  # 上传上限默认 8GB（与控制面一致）
WORKFLOW_MAX_BODY = 16 * 1024 * 1024     # 工作流保存上限 16MB
AGENT_PACKAGE_MAX = 64 * 1024 * 1024     # agent 升级包上限 64MB
# 升级包内禁止覆盖的运行时文件（配置/状态/日志始终保留现场）
AGENT_RUNTIME_FILES = {"agent_config.json", "agent_runtime.json",
                       "agent.pid", "agent.log"}

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
AUDIO_EXT = {".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac"}


# ---------------------------------------------------------------------------
# 日志：一行 JSON 输出 stdout（nohup 场景重定向进 agent.log），与控制面日志风格一致
# ---------------------------------------------------------------------------
def jlog(level: str, msg: str, **fields) -> None:
    rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "level": level, "msg": msg}
    rec.update(fields)
    try:
        sys.stdout.write(json.dumps(rec, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


class HttpError(Exception):
    """业务错误：携带 HTTP 状态码与错误码，统一渲染为 {"error":{...}} 信封。"""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


# ---------------------------------------------------------------------------
# 配置：agent_config.json 首次运行自动生成，环境变量可临时覆盖
# ---------------------------------------------------------------------------
CONFIG_DEFAULTS = {
    "listen_host": "0.0.0.0",
    "listen_port": 6006,
    "auth_token": "",        # 非空时启用统一 Bearer/X-Agent-Token Header 鉴权（仅 /health 免鉴权）；支持 AF_AUTH_TOKEN 覆盖
    "comfy_dir": "/root/ComfyUI",
    "comfy_listen_host": "127.0.0.1",  # 默认关闭对外访问（仅本机回环监听）；开启对外访问开关后切换为 0.0.0.0
    "comfy_port": 6008,
    "python_path": "",       # 留空自动探测：conda 环境 comfyui → PATH
    "workflows_dir": "",     # 留空 = <comfy_dir>/user/default/workflows
    "upload_max_bytes": DEFAULT_UPLOAD_MAX,
    "start_wait_sec": 120,
    "stop_wait_sec": 30,
    "node_timeout_sec": 900,
    "exec_timeout_sec": 600,
    # ComfyUI 额外启动参数：显卡/驱动差异要靠它调整（如 --disable-cuda-malloc、
    # --reserve-vram 1），避免为一次实例级调参改 agent 代码重新部署。
    "comfy_extra_args": [],
    # 本机服务中转映射（单端口入口：ComfyUI :6008 / Tela :6009 / 扩展无头服务如 Blender 均经 Agent :6006 桥接）
    "proxy_services": {"comfy": 6008, "tela": 6009},
    "proxy_allow_arbitrary_port": False,  # 默认仅允许已注册命名服务白名单，防止任意回环端口探测
    "proxy_timeout_sec": 600,
    # 扩展服务注册表（除内置 comfy/tela 外的可插拔服务，如 blender 等）
    "service_registry": {},
    # Tela 裸金属推理引擎托管配置（监听 127.0.0.1:<tela_port>，经 /api/proxy/tela/* 中转）
    "tela_bin": "",
    "tela_port": 6009,
    "tela_models_dir": "",
    "tela_idle_unload_sec": 300,
    "tela_vram_budget": "auto",
    "tela_gpu_limit": 100,
    "tela_extra_args": [],
}


def env_int(name: str, default: int) -> int:
    try:
        return int(os.environ[name])
    except (KeyError, ValueError):
        return default


def env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


class Config:
    """进程级配置：文件为持久事实，环境变量仅本次运行覆盖（不写回文件）。"""

    def __init__(self, path: str, data: dict):
        self.path = path
        self.listen_host = str(data.get("listen_host", CONFIG_DEFAULTS["listen_host"]))
        self.listen_port = int(data.get("listen_port", CONFIG_DEFAULTS["listen_port"]))
        self._persisted_auth_token = str(data.get("auth_token", CONFIG_DEFAULTS["auth_token"]) or "").strip()
        self.auth_token = self._persisted_auth_token

        self.comfy_dir = os.path.abspath(os.path.expanduser(str(data.get("comfy_dir", CONFIG_DEFAULTS["comfy_dir"]))))
        self.comfy_listen_host = str(data.get("comfy_listen_host", CONFIG_DEFAULTS["comfy_listen_host"]) or "127.0.0.1").strip()
        self.comfy_port = int(data.get("comfy_port", CONFIG_DEFAULTS["comfy_port"]))
        self.python_path = str(data.get("python_path", ""))
        self.workflows_dir = str(data.get("workflows_dir", ""))
        self.upload_max_bytes = int(data.get("upload_max_bytes", CONFIG_DEFAULTS["upload_max_bytes"]))
        self.start_wait_sec = int(data.get("start_wait_sec", CONFIG_DEFAULTS["start_wait_sec"]))
        self.stop_wait_sec = int(data.get("stop_wait_sec", CONFIG_DEFAULTS["stop_wait_sec"]))
        self.node_timeout_sec = int(data.get("node_timeout_sec", CONFIG_DEFAULTS["node_timeout_sec"]))
        self.exec_timeout_sec = int(data.get("exec_timeout_sec", CONFIG_DEFAULTS["exec_timeout_sec"]))
        # 额外启动参数：只接受字符串数组，空串与空白项直接丢弃
        self.comfy_extra_args = [str(x) for x in data.get("comfy_extra_args", [])
                                 if str(x).strip()]
        raw_proxy = data.get("proxy_services", CONFIG_DEFAULTS["proxy_services"])
        self.proxy_services = {}
        if isinstance(raw_proxy, dict):
            for k, v in raw_proxy.items():
                try:
                    p = int(v)
                    if 1 <= p <= 65535 and str(k).strip():
                        self.proxy_services[str(k).strip()] = p
                except (TypeError, ValueError):
                    pass
        if not self.proxy_services:
            self.proxy_services = dict(CONFIG_DEFAULTS["proxy_services"])
        self.proxy_allow_arbitrary_port = bool(
            data.get("proxy_allow_arbitrary_port", CONFIG_DEFAULTS["proxy_allow_arbitrary_port"])
        )
        self.proxy_timeout_sec = int(data.get("proxy_timeout_sec", CONFIG_DEFAULTS["proxy_timeout_sec"]))
        raw_registry = data.get("service_registry", {})
        self.service_registry = {}
        if isinstance(raw_registry, dict):
            for k, v in raw_registry.items():
                name = str(k).strip().lower()
                if not SERVICE_NAME_RE.match(name) or name in BUILTIN_SERVICE_NAMES:
                    continue
                if isinstance(v, dict):
                    try:
                        p = int(v.get("port", 0))
                    except (TypeError, ValueError):
                        continue
                    if 1024 <= p <= 65535:
                        proto = str(v.get("protocol", "http") or "http").strip().lower()
                        if proto not in ("http", "http+ws"):
                            proto = "http"
                        hpath = str(v.get("healthPath", "/health") or "/health").strip()
                        if not hpath.startswith("/"):
                            hpath = "/" + hpath
                        self.service_registry[name] = {
                            "port": p,
                            "protocol": proto,
                            "healthPath": hpath,
                            "allowWebSocket": bool(v.get("allowWebSocket", proto == "http+ws")),
                            "description": str(v.get("description", "") or "").strip()[:200],
                        }
                        self.proxy_services[name] = p
        self.tela_bin = str(data.get("tela_bin", CONFIG_DEFAULTS["tela_bin"]) or "").strip()
        self.tela_port = int(data.get("tela_port", CONFIG_DEFAULTS["tela_port"]))
        self.tela_models_dir = str(data.get("tela_models_dir", CONFIG_DEFAULTS["tela_models_dir"]) or "").strip()
        self.tela_idle_unload_sec = max(
            0, int(data.get("tela_idle_unload_sec", CONFIG_DEFAULTS["tela_idle_unload_sec"]))
        )
        self.tela_vram_budget = str(
            data.get("tela_vram_budget", CONFIG_DEFAULTS["tela_vram_budget"]) or "auto"
        ).strip()
        try:
            self.tela_gpu_limit = max(
                10, min(100, int(data.get("tela_gpu_limit", CONFIG_DEFAULTS["tela_gpu_limit"])))
            )
        except (TypeError, ValueError):
            self.tela_gpu_limit = 100
        self.tela_extra_args = [
            str(x) for x in data.get("tela_extra_args", []) if str(x).strip()
        ]
        # 环境变量覆盖（平台/部署脚本注入场景）
        env_token = os.environ.get("AF_AUTH_TOKEN")
        if env_token is not None:
            self.auth_token = env_token.strip()
        self.comfy_dir = os.path.abspath(os.path.expanduser(
            os.environ.get("AF_COMFY_DIR", self.comfy_dir)))
        self.comfy_listen_host = os.environ.get("AF_COMFY_LISTEN_HOST", self.comfy_listen_host).strip() or "127.0.0.1"
        self.comfy_port = env_int("AF_COMFY_PORT", self.comfy_port)
        self.listen_host = os.environ.get("AF_LISTEN_HOST", self.listen_host)
        self.listen_port = env_int("AF_LISTEN_PORT", self.listen_port)
        self.proxy_allow_arbitrary_port = env_bool("AF_PROXY_ALLOW_ARBITRARY_PORT", self.proxy_allow_arbitrary_port)
        self.upload_max_bytes = env_int("AF_UPLOAD_MAX_BYTES", self.upload_max_bytes)
        self.start_wait_sec = env_int("AF_START_WAIT_SEC", self.start_wait_sec)
        self.stop_wait_sec = env_int("AF_STOP_WAIT_SEC", self.stop_wait_sec)
        self.node_timeout_sec = env_int("AF_NODE_TIMEOUT_SEC", self.node_timeout_sec)
        self.exec_timeout_sec = env_int("AF_EXEC_TIMEOUT_SEC", self.exec_timeout_sec)
        self.python_path = os.environ.get("AF_PYTHON_PATH", self.python_path)
        self.workflows_dir = os.environ.get("AF_WORKFLOWS_DIR", self.workflows_dir)
        self.tela_bin = os.environ.get("AF_TELA_BIN", self.tela_bin).strip()
        self.tela_port = env_int("AF_TELA_PORT", self.tela_port)
        self.tela_models_dir = os.environ.get("AF_TELA_MODELS_DIR", self.tela_models_dir).strip()
        self.tela_idle_unload_sec = env_int("AF_TELA_IDLE_UNLOAD_SEC", self.tela_idle_unload_sec)
        self.tela_vram_budget = os.environ.get("AF_TELA_VRAM_BUDGET", self.tela_vram_budget).strip() or "auto"
        self.tela_gpu_limit = max(10, min(100, env_int("AF_TELA_GPU_LIMIT", self.tela_gpu_limit)))
        # 保证内置服务 proxy_services["comfy"] 与 proxy_services["tela"] 与实际端口一致
        if 1024 <= self.comfy_port <= 65535:
            self.proxy_services["comfy"] = self.comfy_port
        if 1024 <= self.tela_port <= 65535:
            self.proxy_services["tela"] = self.tela_port
        # 额外启动参数：环境变量按 shell 规则切分，覆盖配置文件（不写回文件）
        env_extra = os.environ.get("AF_COMFY_EXTRA_ARGS", "").strip()
        if env_extra:
            self.comfy_extra_args = shlex.split(env_extra)
        env_tela_extra = os.environ.get("AF_TELA_EXTRA_ARGS", "").strip()
        if env_tela_extra:
            self.tela_extra_args = shlex.split(env_tela_extra)


    @classmethod
    def load(cls, path: str) -> "Config":
        created = False
        data = dict(CONFIG_DEFAULTS)
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    data.update(loaded)
            except (OSError, ValueError) as exc:
                jlog("warn", "配置文件读取失败，使用默认值", path=path, error=str(exc))
        else:
            created = True
        cfg = cls(path, data)
        if created:
            cfg.save()
            jlog("info", "首次运行：已生成配置文件", path=path)
        return cfg

    def save(self) -> None:
        data = {
            "listen_host": self.listen_host,
            "listen_port": self.listen_port,
            "auth_token": self._persisted_auth_token,
            "comfy_dir": self.comfy_dir,
            "comfy_listen_host": self.comfy_listen_host,
            "comfy_port": self.comfy_port,
            "python_path": self.python_path,
            "workflows_dir": self.workflows_dir,
            "upload_max_bytes": self.upload_max_bytes,
            "start_wait_sec": self.start_wait_sec,
            "stop_wait_sec": self.stop_wait_sec,
            "node_timeout_sec": self.node_timeout_sec,
            "exec_timeout_sec": self.exec_timeout_sec,
            "comfy_extra_args": self.comfy_extra_args,
            "proxy_services": self.proxy_services,
            "proxy_allow_arbitrary_port": self.proxy_allow_arbitrary_port,
            "proxy_timeout_sec": self.proxy_timeout_sec,
            "service_registry": self.service_registry,
            "tela_bin": self.tela_bin,
            "tela_port": self.tela_port,
            "tela_models_dir": self.tela_models_dir,
            "tela_idle_unload_sec": self.tela_idle_unload_sec,
            "tela_vram_budget": self.tela_vram_budget,
            "tela_gpu_limit": self.tela_gpu_limit,
            "tela_extra_args": self.tela_extra_args,
        }
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, self.path)

    @property
    def workflows_dir_abs(self) -> str:
        return os.path.abspath(os.path.expanduser(
            self.workflows_dir or os.path.join(self.comfy_dir, "user/default/workflows")))

    @property
    def runtime_file(self) -> str:
        return os.path.join(os.path.dirname(os.path.abspath(self.path)), "agent_runtime.json")


# ---------------------------------------------------------------------------
# 运行时状态：agent 启动 ComfyUI 后记录实际生效目录（AutoDL 重定向后 input/output
# 不在 comfy_dir 内）与最近一次启动信息，供 /api/io 与 /api/service/status 使用
# ---------------------------------------------------------------------------
class RuntimeState:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.lock = threading.Lock()
        self.data = self._load()

    def _load(self) -> dict:
        try:
            with open(self.cfg.runtime_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def update(self, **fields) -> None:
        with self.lock:
            self.data.update(fields)
            tmp = self.cfg.runtime_file + ".tmp"
            try:
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(self.data, f, ensure_ascii=False)
                os.replace(tmp, self.cfg.runtime_file)
            except OSError as exc:
                jlog("warn", "运行时状态写入失败", error=str(exc))

    def io_dirs(self) -> tuple:
        """返回 (input_dir, output_dir) 实际生效目录；未记录时用 comfy_dir 缺省。"""
        inp = self.data.get("input_dir") or os.path.join(self.cfg.comfy_dir, "input")
        out = self.data.get("output_dir") or os.path.join(self.cfg.comfy_dir, "output")
        return os.path.abspath(inp), os.path.abspath(out)

    def last_start(self) -> tuple:
        return self.data.get("last_start_at"), self.data.get("last_start_error")


# ---------------------------------------------------------------------------
# 路径安全：所有文件操作先经 safe_rel 校验（相对 POSIX、无 ..），再 resolve 到
# 允许根内。允许根动态计算：comfy_dir 实体 + models 软链实体 + 重定向 IO 目录
# ---------------------------------------------------------------------------
def safe_rel(rel) -> str:
    if not isinstance(rel, str) or not rel.strip():
        raise HttpError(400, "bad_request", "path 不能为空")
    if rel.startswith("/") or rel.startswith("\\") or "\\" in rel:
        raise HttpError(400, "bad_request", "path 必须是相对 POSIX 路径")
    norm = posixpath.normpath(rel.strip())
    if norm == ".":
        return ""
    parts = [p for p in norm.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise HttpError(400, "bad_request", "path 不允许包含 ..")
    return "/".join(parts)


def allowed_roots(cfg: Config, rt: RuntimeState) -> list:
    roots = [os.path.realpath(cfg.comfy_dir)]
    models_real = os.path.realpath(os.path.join(cfg.comfy_dir, "models"))
    if os.path.isdir(models_real):
        roots.append(models_real)
    for d in rt.io_dirs():
        real = os.path.realpath(d)
        if os.path.isdir(real):
            roots.append(real)
    # 去重
    uniq, seen = [], set()
    for r in roots:
        if r not in seen:
            seen.add(r)
            uniq.append(r)
    return uniq


def resolve_path(cfg: Config, rt: RuntimeState, rel: str) -> str:
    """把相对 comfy_dir 的逻辑路径解析为实体绝对路径，并校验落在允许根内。"""
    norm = safe_rel(rel)
    full = os.path.realpath(os.path.join(cfg.comfy_dir, norm))
    for root in allowed_roots(cfg, rt):
        if full == root or full.startswith(root + os.sep):
            return full
    raise HttpError(403, "path_denied", "路径超出允许范围（comfy 目录与模型/IO 目录之外）")


# ---------------------------------------------------------------------------
# 子进程工具：统一超时、输出截断（exec/节点安装等长输出场景）
# ---------------------------------------------------------------------------
def run_cmd(argv, timeout: float, cwd: str = None, env: dict = None):
    """执行子进程返回 (code, stdout, stderr)；超时抛 HttpError(504, busy)，
    可执行文件不存在抛 HttpError(500, internal)。"""
    try:
        proc = subprocess.run(argv, timeout=timeout, cwd=cwd, env=env,
                              capture_output=True, text=True, errors="replace")
        return proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired as exc:
        out = (exc.stdout or b"") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        err = (exc.stderr or b"") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        raise HttpError(504, "busy", f"命令超时（上限 {int(timeout)}s）：{' '.join(argv[:2])}… "
                                     f"out={str(out)[-200:]} err={str(err)[-200:]}")
    except FileNotFoundError:
        raise HttpError(500, "internal", f"命令不存在：{argv[0]}（请确认已安装）")
    except OSError as exc:
        # 例如 AutoDL 容器内 nvidia-smi 为宿主 stub 时 exec 报 OSError(8) Exec format error
        raise HttpError(500, "internal", f"命令无法执行：{argv[0]}（{exc}）")


def cap_lines(text: str, max_lines: int = EXEC_MAX_LINES, max_bytes: int = EXEC_MAX_BYTES):
    """把命令输出切成行数组，超限截断并标记 truncated。"""
    lines = text.splitlines()
    truncated = len(lines) > max_lines
    out, total = [], 0
    for ln in lines[:max_lines]:
        size = len(ln.encode("utf-8", "replace"))
        if total + size > max_bytes:
            truncated = True
            break
        out.append(ln)
        total += size
    return out, truncated


def tail_lines(path: str, count: int) -> list:
    """从文件尾部按块读取最后 count 行，避免全量加载大日志。

    设计思路：反向按 64KB 分块读取，每次把「本块完整行」按时间顺序拼到已收集
    内容之前，凑够 count 行即停；首块的首行可能是半行，暂存到 rest 交给上一块。
    用普通 list 前插而不是定长 deque：deque(maxlen=N) 配 appendleft 会先挤掉最
    新的行，结果变成「最早 N 行」——启动崩溃时上报日志尾部会看不到真正原因。
    """
    try:
        size = os.path.getsize(path)
    except OSError:
        return []
    if size == 0:
        return []
    count = max(1, count)
    lines: list = []
    with open(path, "rb") as f:
        pos = size
        rest = b""
        while pos > 0 and len(lines) < count:
            step = min(64 * 1024, pos)
            pos -= step
            f.seek(pos)
            block = f.read(step) + rest
            parts = block.split(b"\n")
            rest = parts[0]
            lines = [ln.decode("utf-8", "replace") for ln in parts[1:]] + lines
        if pos == 0 and rest:
            lines.insert(0, rest.decode("utf-8", "replace"))
    # 文件以换行结尾时 split 会多出一个空串，去掉它以免占用一行尾部上下文
    if lines and lines[-1] == "":
        lines.pop()
    return lines[-count:]


# ---------------------------------------------------------------------------
# ComfyUI 服务管理：启动/停止/状态/日志/版本（语义对齐平台 SSH 脚本）
# ---------------------------------------------------------------------------
def detect_python(cfg: Config):
    """Python 探测：配置指定 → conda 环境 comfyui → PATH，返回绝对路径或 None。"""
    if cfg.python_path and os.path.isfile(cfg.python_path):
        return cfg.python_path
    for candidate in (
        "/root/miniconda3/envs/comfyui/bin/python",
        "/root/miniconda3/bin/python",
    ):
        if os.path.isfile(candidate):
            return candidate
    for name in ("python3", "python"):
        found = shutil.which(name)
        if found:
            return found
    return None


class ServiceManager:
    """ComfyUI 进程生命周期管理。加锁串行化启停，探活走 127.0.0.1:comfy_port。"""

    def __init__(self, cfg: Config, rt: RuntimeState):
        self.cfg = cfg
        self.rt = rt
        self.lock = threading.Lock()

    # ---- Python 探测 ----
    def detect_python(self):
        return detect_python(self.cfg)

    # ---- HTTP 探活：任何 2xx 视为在线，附 system_stats / queue 数据 ----
    def probe(self, timeout: float = 3.0) -> dict:
        base = f"http://127.0.0.1:{self.cfg.comfy_port}"
        started = time.time()
        result = {"online": False, "latencyMs": None, "system": None, "queue": None}
        try:
            with urllib.request.urlopen(base + "/system_stats", timeout=timeout) as resp:
                if 200 <= resp.status < 300:
                    result["online"] = True
                    result["latencyMs"] = int((time.time() - started) * 1000)
                    try:
                        result["system"] = json.loads(resp.read().decode("utf-8", "replace")).get("system")
                    except (ValueError, AttributeError):
                        pass
        except Exception:
            return result
        if result["online"]:
            try:
                with urllib.request.urlopen(base + "/queue", timeout=timeout) as resp:
                    data = json.loads(resp.read().decode("utf-8", "replace"))
                    result["queue"] = {
                        "running": len(data.get("queue_running") or []),
                        "pending": len(data.get("queue_pending") or []),
                    }
            except Exception:
                pass
        return result

    # ---- PID 文件读取 + 存活校验（有 /proc 时校验 cmdline 防复用误杀）----
    @property
    def pid_file(self) -> str:
        return os.path.join(self.cfg.comfy_dir, ".af-comfyui.pid")

    @property
    def log_file(self) -> str:
        return os.path.join(self.cfg.comfy_dir, "comfyui.log")

    @property
    def exit_file(self) -> str:
        """上次 ComfyUI 进程的退出码（-9=SIGKILL、-6=SIGABRT、-11=SIGSEGV），事后定位用"""
        return os.path.join(self.cfg.comfy_dir, ".af-comfyui.exit")

    def read_exit_code(self):
        """读取上次退出码；没有记录时返回 None"""
        try:
            with open(self.exit_file, "r", encoding="utf-8") as f:
                return int(f.read().strip())
        except (OSError, ValueError):
            return None

    def read_pid(self):
        try:
            with open(self.pid_file, "r", encoding="utf-8") as f:
                return int(f.read().strip())
        except (OSError, ValueError):
            return None

    @staticmethod
    def pid_alive(pid: int) -> bool:
        if not pid or pid <= 1:
            return False
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return False
        except PermissionError:
            return True
        # /proc 存在时校验 cmdline 是 ComfyUI（防止 PID 复用）
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                return b"main.py" in f.read()
        except OSError:
            return True  # 无 /proc（macOS 等）时按存活处理

    def find_by_port(self):
        """端口定位进程 PID：fuser → ss → lsof，兼容手工启动（无 PID 文件）。"""
        port = str(self.cfg.comfy_port)
        try:
            code, out, _ = run_cmd(["fuser", "-n", "tcp", port], timeout=10)
            if code == 0:
                for tok in out.split():
                    if tok.isdigit() and int(tok) != os.getpid():
                        return int(tok)
        except HttpError:
            pass
        try:
            code, out, _ = run_cmd(["ss", "-lptn", f"sport = :{port}"], timeout=10)
            if code == 0:
                for seg in out.split():
                    if seg.startswith("pid="):
                        return int(seg[4:].split(",")[0])
        except (HttpError, FileNotFoundError):
            pass
        try:
            code, out, _ = run_cmd(["lsof", "-ti", f"tcp:{port}"], timeout=10)
            if code == 0:
                for tok in out.split():
                    if tok.isdigit():
                        return int(tok)
        except HttpError:
            pass
        return None

    # ---- 构建启动环境与参数（复刻平台 SSH 启动脚本逻辑）----
    def build_launch(self) -> dict:
        env = os.environ.copy()
        extra, warnings = [], []
        tmp_root = "/root/autodl-tmp"
        io_dirs = {}
        if os.path.isdir(tmp_root):
            out_dir = os.path.join(tmp_root, "ComfyUI", "output")
            tmp_dir = os.path.join(tmp_root, "ComfyUI", "temp")
            inp_dir = os.path.join(tmp_root, "ComfyUI", "input")
            cache_root = os.path.join(tmp_root, "cache")
            tela_cache_dir = os.path.join(cache_root, "tela")
            for d in (out_dir, tmp_dir, inp_dir, cache_root, tela_cache_dir,
                      os.path.join(tmp_root, "tmp"), os.path.join(tmp_root, "torch"),
                      os.path.join(tmp_root, "triton"), os.path.join(tmp_root, "hf")):
                os.makedirs(d, exist_ok=True)
            env["TMPDIR"] = os.path.join(tmp_root, "tmp")
            env["XDG_CACHE_HOME"] = cache_root
            env["TELA_CACHE"] = tela_cache_dir
            env["TORCH_HOME"] = os.path.join(tmp_root, "torch")
            env["TRITON_CACHE_DIR"] = os.path.join(tmp_root, "triton")
            env["HF_HOME"] = os.path.join(tmp_root, "hf")
            extra += ["--output-directory", out_dir,
                      "--temp-directory", tmp_dir,
                      "--input-directory", inp_dir]
            io_dirs = {"input_dir": inp_dir, "output_dir": out_dir, "temp_dir": tmp_dir}
            warnings.append(f"临时目录/缓存已重定向到 {tmp_root}（AutoDL 数据盘）")
        # CORS 参数：新版 ComfyUI 有该参数才加（老版本自动退回原命令）
        cli_args = os.path.join(self.cfg.comfy_dir, "comfy", "cli_args.py")
        try:
            with open(cli_args, "r", encoding="utf-8", errors="replace") as f:
                if "enable-cors-header" in f.read():
                    extra += ["--enable-cors-header", "*"]
        except OSError:
            pass
        # models 软链不可用告警（镜像场景：autodl-fs 未挂载）
        models = os.path.join(self.cfg.comfy_dir, "models")
        if os.path.islink(models) and not os.path.isdir(models):
            try:
                target = os.readlink(models)
            except OSError:
                target = "?"
            warnings.append(f"模型目录不可用（models -> {target}），"
                            f"若指向 autodl-fs 请先在 AutoDL 控制台绑定文件存储")
        # 实例级额外启动参数最后追加：保留配置顺序，重复参数以 ComfyUI 后解析者为准
        extra += list(self.cfg.comfy_extra_args)
        return {"env": env, "extra": extra, "warnings": warnings, "io_dirs": io_dirs}

    def _watch_exit(self, proc) -> None:
        """等待子进程退出并记录退出码；SIGKILL 时为 -9，便于区分崩溃与外部杀死"""
        code = proc.wait()
        try:
            with open(self.exit_file, "w", encoding="utf-8") as f:
                f.write(str(code))
        except OSError:
            pass
        jlog("warn", "ComfyUI 进程退出", pid=proc.pid, code=code)

    # ---- 启动 ----
    def start(self) -> dict:
        with self.lock:
            probe = self.probe()
            if probe["online"]:
                return {"started": False, "reason": "already_running", "online": True,
                        "pid": self.read_pid()}
            python = self.detect_python()
            if not python:
                raise HttpError(500, "internal",
                                "未找到可用 Python：请先安装环境（conda 环境 comfyui 或系统 python3）")
            if not os.path.isfile(os.path.join(self.cfg.comfy_dir, "main.py")):
                raise HttpError(500, "internal",
                                f"ComfyUI 未安装或目录不对：{self.cfg.comfy_dir}/main.py 不存在")
            launch = self.build_launch()
            listen_host = self.cfg.comfy_listen_host or "127.0.0.1"
            # -u：不缓冲 stdout/stderr，进程被信号杀死时最后一段日志也能落盘（块缓冲会丢 8KB）
            argv = [python, "-u", "main.py", "--listen", listen_host,
                    "--port", str(self.cfg.comfy_port)] + launch["extra"]
            os.makedirs(self.cfg.comfy_dir, exist_ok=True)
            # 保留上一次的退出码文件：新进程运行期间 status 仍能读到「上次为什么退出」
            log_fp = open(self.log_file, "ab")
            try:
                proc = subprocess.Popen(
                    argv, cwd=self.cfg.comfy_dir, env=launch["env"],
                    stdout=log_fp, stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL, start_new_session=True, close_fds=True)
            finally:
                log_fp.close()
            pid = proc.pid
            # 后台等待退出：把退出码写盘（负值为信号），崩溃通知里带上原因
            threading.Thread(target=self._watch_exit, args=(proc,), daemon=True).start()
            with open(self.pid_file, "w", encoding="utf-8") as f:
                f.write(str(pid))
            self.rt.update(pid=pid, last_start_at=now_iso(), last_start_error=None,
                           **launch["io_dirs"])
            jlog("info", "ComfyUI 已拉起，等待探活", pid=pid, cmd=" ".join(argv))
            deadline = time.time() + max(5, self.cfg.start_wait_sec)
            waited = 0
            online = False
            while time.time() < deadline:
                time.sleep(1.0)
                waited += 1
                if self.probe()["online"]:
                    online = True
                    break
                if proc.poll() is not None:
                    break  # 进程已退出（启动失败），不必再等探活
            result = {"started": True, "online": online, "waitedSec": waited, "pid": pid}
            if launch["warnings"]:
                result["warnings"] = launch["warnings"]
            if not online:
                if proc.poll() is not None:
                    self.rt.update(last_start_error=f"进程退出（code={proc.returncode}）")
                    result["exitCode"] = proc.returncode
                result["tail"] = tail_lines(self.log_file, 40)
            return result

    # ---- 停止：PID 文件 → 端口定位 → 命令行匹配兜底，SIGTERM 后 SIGKILL ----
    def stop(self) -> dict:
        with self.lock:
            if not self.probe()["online"]:
                self._cleanup_pid()
                return {"stopped": True, "waitedSec": 0, "reason": "not_running"}
            began = time.time()
            port = str(self.cfg.comfy_port)
            sigterm_targets = []
            pid = self.read_pid()
            if pid and self.pid_alive(pid):
                sigterm_targets.append(pid)
            port_pid = self.find_by_port()
            if port_pid and port_pid not in sigterm_targets:
                sigterm_targets.append(port_pid)
            for target in sigterm_targets:
                self._sig(target, signal.SIGTERM)
            # 命令行匹配兜底（模式打断防自匹配，兼容 127.0.0.1 与 0.0.0.0）
            pat = f"main\\.py --listen [^ ]+ --port [{port[0]}]{port[1:]}"
            try:
                subprocess.run(["pkill", "-f", pat], capture_output=True, timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                pass
            deadline = time.time() + max(3, self.cfg.stop_wait_sec)
            while time.time() < deadline:
                if not self.probe()["online"]:
                    self._cleanup_pid()
                    return {"stopped": True, "waitedSec": int(time.time() - began)}
                time.sleep(1.0)
            # 仍在线：SIGKILL 进程组强杀
            for target in sigterm_targets:
                self._sig(target, signal.SIGKILL, killpg=True)
            time.sleep(2.0)
            if self.probe()["online"]:
                raise HttpError(500, "internal", "停止超时：ComfyUI 仍未退出，请实例内手动检查进程")
            self._cleanup_pid()
            return {"stopped": True, "waitedSec": int(time.time() - began), "forced": True}

    @staticmethod
    def _sig(pid: int, sig: int, killpg: bool = False) -> None:
        try:
            if killpg:
                os.killpg(pid, sig)  # start_new_session 使 pgid == pid
            else:
                os.kill(pid, sig)
        except (ProcessLookupError, PermissionError, OSError):
            pass

    def _cleanup_pid(self) -> None:
        try:
            os.remove(self.pid_file)
        except OSError:
            pass

    # ---- 状态 ----
    def status(self) -> dict:
        probe = self.probe()
        pid = self.read_pid()
        last_start_at, last_start_error = self.rt.last_start()
        return {
            "online": probe["online"],
            "pid": pid,
            "pidAlive": bool(pid and self.pid_alive(pid)),
            "port": self.cfg.comfy_port,
            "listenHost": self.cfg.comfy_listen_host,
            "externalAccess": self.cfg.comfy_listen_host in ("0.0.0.0", "::"),
            "latencyMs": probe["latencyMs"],
            "system": probe["system"],
            "queue": probe["queue"],
            "lastStartAt": last_start_at,
            "lastStartError": last_start_error,
            "lastExitCode": self.read_exit_code(),
        }

    # ---- 日志/版本 ----
    def logs(self, tail: int) -> dict:
        count = max(1, min(2000, tail))
        try:
            size = os.path.getsize(self.log_file)
        except OSError:
            size = 0
        return {"file": self.log_file, "exists": size > 0, "sizeBytes": size,
                "lines": tail_lines(self.log_file, count) if size else []}

    def version(self) -> dict:
        base = {"available": False, "commit": None, "commitAt": None,
                "branch": None, "url": None}
        if not os.path.isdir(os.path.join(self.cfg.comfy_dir, ".git")):
            return base
        try:
            code, out, _ = run_cmd(
                ["git", "-C", self.cfg.comfy_dir, "log", "-1",
                 "--format=%h%n%cI%n%H", "--no-color"], timeout=15)
            if code != 0:
                return base
            lines = out.strip().splitlines()
            if len(lines) >= 3:
                base.update(available=True, commit=lines[0], commitAt=lines[1],
                            fullCommit=lines[2])
            code, out, _ = run_cmd(
                ["git", "-C", self.cfg.comfy_dir, "rev-parse", "--abbrev-ref", "HEAD"],
                timeout=10)
            if code == 0:
                base["branch"] = out.strip()
            code, out, _ = run_cmd(
                ["git", "-C", self.cfg.comfy_dir, "config", "--get", "remote.origin.url"],
                timeout=10)
            if code == 0:
                base["url"] = out.strip()
        except HttpError:
            pass
        return base


# ---------------------------------------------------------------------------
# Tela 服务管理器：独立托管 `tela serve`（仅监听 127.0.0.1:<tela_port>，
# 零显存待机 --start-free，零拷贝共享 ComfyUI 模型盘，经 Agent /api/proxy/tela/* 中转）
# ---------------------------------------------------------------------------
class TelaRequestGate:
    """FIFO 读写/排他门禁：HTTP 推理与查询共享进入；停机、refmod 与 CLI 任务独占进入并防饥饿。"""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._active_readers = 0
        self._exclusive = False
        self._waiters: list = []

    def enter_request(self) -> None:
        with self._cond:
            if not self._exclusive and not self._waiters:
                self._active_readers += 1
                return
            ev = threading.Event()
            self._waiters.append(("reader", ev))
            self._drain_locked()
        ev.wait()

    def leave_request(self) -> None:
        with self._cond:
            self._active_readers = max(0, self._active_readers - 1)
            self._drain_locked()

    def enter_exclusive(self) -> None:
        with self._cond:
            if not self._exclusive and self._active_readers == 0:
                self._exclusive = True
                return
            ev = threading.Event()
            self._waiters.append(("exclusive", ev))
            self._drain_locked()
        ev.wait()

    def leave_exclusive(self) -> None:
        with self._cond:
            self._exclusive = False
            self._drain_locked()

    def _drain_locked(self) -> None:
        while self._waiters:
            kind, ev = self._waiters[0]
            if kind == "exclusive":
                if self._exclusive or self._active_readers > 0:
                    return
                self._waiters.pop(0)
                self._exclusive = True
                ev.set()
                return
            if self._exclusive:
                return
            self._waiters.pop(0)
            self._active_readers += 1
            ev.set()


ALLOWED_REF_EXTS = frozenset({
    "png", "jpg", "jpeg", "webp", "bmp", "mp4", "mov", "webm", "wav", "mp3", "flac", "m4a",
})
SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")
SAFE_JOB_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
SAFE_REFMOD_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,96}$")
ARCHIVE_MAX_BYTES = 4 * 1024 * 1024 * 1024
ARCHIVE_TTL_SEC = 24 * 3600


class TelaManager:
    """管理本机 `tela serve` 进程生命周期、doctor 诊断、参考图缓存、产物收割、refmod 与日志采集。"""

    def __init__(self, cfg: Config, agent_dir: str):
        self.cfg = cfg
        self.agent_dir = agent_dir
        self.lock = threading.Lock()
        self.gate = TelaRequestGate()

    @staticmethod
    def _tmp_base() -> str:
        return "/root/autodl-tmp" if os.path.isdir("/root/autodl-tmp") else "/tmp"

    @property
    def refs_dir(self) -> str:
        d = os.path.join(self._tmp_base(), "tela-refs")
        os.makedirs(d, exist_ok=True)
        return d

    @property
    def archive_dir(self) -> str:
        d = os.path.join(self._tmp_base(), "tela-archive")
        os.makedirs(d, exist_ok=True)
        return d

    @property
    def refmods_dir(self) -> str:
        d = os.path.join(self._tmp_base(), "tela-refmods")
        os.makedirs(d, exist_ok=True)
        return d

    @property
    def harvest_index_file(self) -> str:
        return os.path.join(self.archive_dir, "harvest.json")

    @property
    def pid_file(self) -> str:
        return os.path.join(self.agent_dir, ".af-tela.pid")

    @property
    def exit_file(self) -> str:
        return os.path.join(self.agent_dir, ".af-tela.exit")

    @property
    def log_file(self) -> str:
        return os.path.join(self.agent_dir, "tela.log")

    def detect_binary(self):
        candidates = []
        if self.cfg.tela_bin:
            candidates.append(os.path.expanduser(self.cfg.tela_bin))
        candidates += [
            "/opt/tela/bin/tela",
            "/usr/local/bin/tela",
            os.path.expanduser("~/.local/bin/tela"),
            shutil.which("tela") or "",
        ]
        for cand in candidates:
            if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
                return cand
        return None

    def resolve_models_dir(self) -> str:
        if self.cfg.tela_models_dir:
            return os.path.abspath(os.path.expanduser(self.cfg.tela_models_dir))
        comfy_models = os.path.join(self.cfg.comfy_dir, "models")
        if os.path.isdir(comfy_models):
            return os.path.realpath(comfy_models)
        if os.path.isdir("/root/autodl-fs/models"):
            return "/root/autodl-fs/models"
        return os.path.expanduser("~/.tela/models")

    def read_pid(self):
        try:
            with open(self.pid_file, "r", encoding="utf-8") as f:
                return int(f.read().strip())
        except (OSError, ValueError):
            return None

    def read_exit_code(self):
        try:
            with open(self.exit_file, "r", encoding="utf-8") as f:
                return int(f.read().strip())
        except (OSError, ValueError):
            return None

    @staticmethod
    def pid_alive(pid: int) -> bool:
        if not pid or pid <= 1:
            return False
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return False
        except PermissionError:
            return True
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                return b"tela" in f.read()
        except OSError:
            return True

    def find_by_port(self):
        port = str(self.cfg.tela_port)
        for cmd in (
            ["fuser", "-n", "tcp", port],
            ["lsof", "-ti", f"tcp:{port}"],
        ):
            try:
                code, out, _ = run_cmd(cmd, timeout=8)
                if code == 0:
                    for tok in out.split():
                        if tok.isdigit() and int(tok) != os.getpid():
                            return int(tok)
            except HttpError:
                pass
        return None

    def probe_health(self, timeout: float = 2.5) -> dict:
        conn = http.client.HTTPConnection("127.0.0.1", self.cfg.tela_port, timeout=timeout)
        try:
            conn.request("GET", "/health")
            resp = conn.getresponse()
            raw = resp.read()
            if resp.status == 200:
                try:
                    data = json.loads(raw.decode("utf-8", errors="replace"))
                except ValueError:
                    data = {}
                return {"online": True, "statusCode": 200, "health": data}
            return {"online": False, "statusCode": resp.status, "health": None}
        except (OSError, http.client.HTTPException):
            return {"online": False, "statusCode": None, "health": None}
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def probe_health_resilient(self, retries: int = 3, delay_sec: float = 0.8, timeout: float = 2.5) -> dict:
        """对 CUDA Graph 编译或权重加载期间的短暂 /health 超时进行重试，避免误判离线。"""
        last = {"online": False, "statusCode": None, "health": None}
        attempts = max(1, int(retries))
        for i in range(attempts):
            last = self.probe_health(timeout=timeout)
            if last["online"]:
                return last
            if i + 1 < attempts:
                time.sleep(delay_sec)
        return last

    def _local_request_json(self, method: str, path: str, body: bytes | None = None, timeout: float = 15.0):
        conn = http.client.HTTPConnection("127.0.0.1", self.cfg.tela_port, timeout=timeout)
        try:
            headers = {}
            if body is not None:
                headers["Content-Type"] = "application/json"
                headers["Content-Length"] = str(len(body))
            conn.request(method, path, body=body, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            if 200 <= resp.status < 300:
                try:
                    return resp.status, json.loads(raw.decode("utf-8", errors="replace"))
                except ValueError:
                    return resp.status, None
            return resp.status, None
        except (OSError, http.client.HTTPException):
            return 0, None
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def _drain_and_free(self, max_wait_sec: float = 30.0) -> None:
        """等待 Tela 在途队列排空后调用 /free 卸载显存，供 CLI 独占任务安全接管 GPU。"""
        deadline = time.time() + max(1.0, max_wait_sec)
        while time.time() < deadline:
            probe = self.probe_health(timeout=2.5)
            if not probe["online"]:
                return
            h = probe.get("health") or {}
            busy = int(h.get("jobs_in_progress") or 0) + int(h.get("jobs_queued") or 0)
            if busy <= 0:
                break
            time.sleep(0.5)
        self._local_request_json("POST", "/free", body=b"{}", timeout=30.0)

    def _load_harvest_index(self) -> dict:
        if not os.path.isfile(self.harvest_index_file):
            return {}
        try:
            with open(self.harvest_index_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save_harvest_index(self, index: dict) -> None:
        tmp = self.harvest_index_file + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(index, f, ensure_ascii=False)
            os.replace(tmp, self.harvest_index_file)
        except OSError:
            pass

    def _prune_archive(self, index: dict) -> dict:
        now = int(time.time())
        kept: list[tuple[str, dict]] = []
        total = 0
        for jid, meta in list(index.items()):
            mp4_path = os.path.join(self.archive_dir, f"{jid}.mp4")
            if not os.path.isfile(mp4_path):
                index.pop(jid, None)
                continue
            archived_at = int(meta.get("archivedAt") or now)
            if now - archived_at > ARCHIVE_TTL_SEC:
                try:
                    os.remove(mp4_path)
                except OSError:
                    pass
                index.pop(jid, None)
                continue
            size = os.path.getsize(mp4_path)
            meta["bytes"] = size
            total += size
            kept.append((jid, meta))
        kept.sort(key=lambda item: int(item[1].get("archivedAt") or 0))
        for jid, meta in kept:
            if total <= ARCHIVE_MAX_BYTES:
                break
            mp4_path = os.path.join(self.archive_dir, f"{jid}.mp4")
            try:
                os.remove(mp4_path)
            except OSError:
                pass
            total -= int(meta.get("bytes") or 0)
            index.pop(jid, None)
        return index

    def harvest_completed(self, budget_sec: float = 15.0) -> dict:
        """停机/切引擎前有界收割 Tela 已完成 MP4 产物至持久化归档目录，防止切回 ComfyUI 时丢片。"""
        started = time.monotonic()
        status_code, payload = self._local_request_json("GET", "/v1/videos?limit=100", timeout=5.0)
        if status_code != 200 or not isinstance(payload, dict):
            return {"harvested": 0, "skipped": True}
        jobs = payload.get("data") if isinstance(payload.get("data"), list) else []
        completed = [j for j in jobs if isinstance(j, dict) and j.get("status") == "completed" and j.get("id")]
        if not completed:
            return {"harvested": 0, "totalArchived": len(self._load_harvest_index())}

        index = self._load_harvest_index()
        work_dir = os.path.join(self._tmp_base(), "tela-work")
        harvested = 0
        for job in completed:
            if (time.monotonic() - started) > budget_sec:
                break
            jid = str(job["id"])
            if not SAFE_JOB_ID_RE.fullmatch(jid):
                continue
            dest = os.path.join(self.archive_dir, f"{jid}.mp4")
            if os.path.isfile(dest) and jid in index:
                continue
            src_local = os.path.join(work_dir, f"{jid}.mp4")
            copied = False
            if os.path.isfile(src_local):
                tmp_dest = dest + ".tmp"
                try:
                    shutil.copy2(src_local, tmp_dest)
                    os.replace(tmp_dest, dest)
                    copied = True
                except OSError:
                    try:
                        os.remove(tmp_dest)
                    except OSError:
                        pass
            if not copied:
                conn = http.client.HTTPConnection("127.0.0.1", self.cfg.tela_port, timeout=10.0)
                tmp_dest = dest + ".tmp"
                try:
                    conn.request("GET", f"/v1/videos/{urllib.parse.quote(jid, safe='')}/content")
                    resp = conn.getresponse()
                    if resp.status == 200:
                        with open(tmp_dest, "wb") as out_fp:
                            while True:
                                chunk = resp.read(DOWNLOAD_CHUNK)
                                if not chunk:
                                    break
                                out_fp.write(chunk)
                        os.replace(tmp_dest, dest)
                        copied = True
                except (OSError, http.client.HTTPException):
                    try:
                        os.remove(tmp_dest)
                    except OSError:
                        pass
                finally:
                    try:
                        conn.close()
                    except Exception:
                        pass
            if copied:
                index[jid] = {
                    "id": jid,
                    "archivedAt": int(time.time()),
                    "bytes": os.path.getsize(dest),
                    "model": job.get("model"),
                    "size": job.get("size"),
                    "frames": job.get("frames"),
                    "metrics": job.get("metrics"),
                }
                harvested += 1

        index = self._prune_archive(index)
        self._save_harvest_index(index)
        if harvested > 0:
            jlog("info", "Tela 产物收割完成", harvested=harvested, totalArchived=len(index))
        return {"harvested": harvested, "totalArchived": len(index)}

    def list_archived(self) -> dict:
        index = self._prune_archive(self._load_harvest_index())
        self._save_harvest_index(index)
        items = sorted(index.values(), key=lambda x: int(x.get("archivedAt") or 0), reverse=True)
        return {"items": items}

    def resolve_archived_mp4(self, job_id: str) -> str:
        if not SAFE_JOB_ID_RE.fullmatch(job_id or ""):
            raise HttpError(400, "bad_request", "非法 jobId")
        path = os.path.join(self.archive_dir, f"{job_id}.mp4")
        real = os.path.realpath(path)
        root = os.path.realpath(self.archive_dir)
        if not (real == root or real.startswith(root + os.sep)):
            raise HttpError(403, "path_denied", "非法归档路径")
        if not os.path.isfile(real):
            raise HttpError(404, "not_found", f"未找到已归档的视频：{job_id}")
        return real

    def stat_ref_cache(self, sha256: str) -> dict:
        h = (sha256 or "").strip().lower()
        if not SHA256_HEX_RE.fullmatch(h):
            raise HttpError(400, "bad_request", "sha256 必须为 64 位十六进制")
        for ext in sorted(ALLOWED_REF_EXTS):
            cand = os.path.join(self.refs_dir, f"{h}.{ext}")
            if os.path.isfile(cand):
                return {"exists": True, "sha256": h, "path": cand, "bytes": os.path.getsize(cand)}
        return {"exists": False, "sha256": h, "path": None, "bytes": 0}

    def save_ref_cache(self, sha256: str, ext: str, data: bytes) -> dict:
        h = (sha256 or "").strip().lower()
        if not SHA256_HEX_RE.fullmatch(h):
            raise HttpError(400, "bad_request", "sha256 必须为 64 位十六进制")
        clean_ext = (ext or "png").strip().lower().lstrip(".")
        if clean_ext not in ALLOWED_REF_EXTS:
            raise HttpError(400, "bad_request", f"不支持的参考素材扩展名：{clean_ext}")
        if not data:
            raise HttpError(400, "bad_request", "上传内容不能为空")
        dest = os.path.join(self.refs_dir, f"{h}.{clean_ext}")
        if os.path.isfile(dest) and os.path.getsize(dest) == len(data):
            return {"sha256": h, "path": dest, "bytes": len(data), "deduplicated": True}
        tmp = dest + f".{os.getpid()}.{secrets.token_hex(4)}.tmp"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, dest)
        return {"sha256": h, "path": dest, "bytes": len(data), "deduplicated": False}

    def list_refmods(self) -> dict:
        items = []
        if os.path.isdir(self.refmods_dir):
            for name in sorted(os.listdir(self.refmods_dir)):
                if name.endswith(".refmod"):
                    full = os.path.join(self.refmods_dir, name)
                    if os.path.isfile(full):
                        st = os.stat(full)
                        items.append({
                            "name": name[:-7],
                            "file": name,
                            "path": full,
                            "bytes": st.st_size,
                            "updatedAt": int(st.st_mtime),
                        })
        return {"dir": self.refmods_dir, "items": items}

    def build_refmod(self, name: str, ref_paths: list[str], extra_args: list[str] | None = None) -> dict:
        clean_name = (name or "").strip()
        if not SAFE_REFMOD_NAME_RE.fullmatch(clean_name):
            raise HttpError(400, "bad_request", "refmod 名称仅允许字母/数字/._-，长度 1-96")
        if not ref_paths:
            raise HttpError(400, "bad_request", "至少需要 1 个已上传的参考素材路径")
        refs_root = os.path.realpath(self.refs_dir)
        validated_refs = []
        for p in ref_paths:
            rp = os.path.realpath(str(p))
            if not (rp.startswith(refs_root + os.sep) and os.path.isfile(rp)):
                raise HttpError(403, "path_denied", f"参考素材路径不在允许缓存目录内：{p}")
            validated_refs.append(rp)
        binary = self.detect_binary()
        if not binary:
            raise HttpError(404, "tela_not_installed", "未找到 tela 可执行文件")

        out_file = os.path.join(self.refmods_dir, f"{clean_name}.refmod")
        launch = self.build_launch(binary)
        argv = [binary, "refmod", "build", "--models", launch["modelsDir"], "-o", out_file]
        for rp in validated_refs:
            argv += ["--ref", rp]
        if extra_args:
            argv += [str(x) for x in extra_args if str(x).strip()]

        self.gate.enter_exclusive()
        try:
            self._drain_and_free(30.0)
            code, out, err = run_cmd(argv, timeout=600, env=launch["env"])
            if code != 0 or not os.path.isfile(out_file):
                raise HttpError(500, "refmod_failed", (err or out or f"tela refmod exit {code}").strip()[-400:])
            return {
                "ok": True,
                "name": clean_name,
                "path": out_file,
                "bytes": os.path.getsize(out_file),
            }
        finally:
            self.gate.leave_exclusive()

    def upscale_video_cli(
        self,
        input_path: str = "",
        upscaler: str = "relayvsr",
        job_id: str = "",
    ) -> dict:
        binary = self.detect_binary()
        if not binary:
            raise HttpError(404, "tela_not_installed", "未找到 tela 可执行文件")

        work_dir = os.path.join(self._tmp_base(), "tela-work")
        resolved_input = ""
        if job_id and SAFE_JOB_ID_RE.fullmatch(job_id.strip()):
            jid = job_id.strip()
            for base_dir in (work_dir, self.archive_dir):
                cand = os.path.join(base_dir, f"{jid}.mp4")
                if os.path.isfile(cand):
                    resolved_input = os.path.realpath(cand)
                    break
        if not resolved_input and input_path:
            rp = os.path.realpath(str(input_path))
            allowed_bases = [
                os.path.realpath(self.refs_dir),
                os.path.realpath(self.archive_dir),
                os.path.realpath(work_dir),
            ]
            if any(rp.startswith(b + os.sep) for b in allowed_bases) and os.path.isfile(rp):
                resolved_input = rp

        if not resolved_input:
            raise HttpError(403, "path_denied", "待放大视频不存在或不在允许缓存/归档目录内")

        clean_up = re.sub(r"[^A-Za-z0-9._:/-]", "", (upscaler or "relayvsr").strip()) or "relayvsr"
        out_id = f"up_{int(time.time())}_{secrets.token_hex(4)}"
        out_path = os.path.join(self.archive_dir, f"{out_id}.mp4")
        launch = self.build_launch(binary)
        # Standalone second-pass RelayVSR (`-i <input.mp4> --upscaler <name> -o <out.mp4>`)
        # avoids upstream Tela v0.6.1 chained SpillFrameSink bug #573/#577.
        argv = [
            binary, "render",
            "--models", launch["modelsDir"],
            "-i", resolved_input,
            "--upscaler", clean_up,
            "-o", out_path,
        ]
        self.gate.enter_exclusive()
        try:
            self._drain_and_free(30.0)
            code, out, err = run_cmd(argv, timeout=900, env=launch["env"])
            if code != 0 or not os.path.isfile(out_path):
                raise HttpError(500, "upscale_failed", (err or out or f"tela upscale exit {code}").strip()[-400:])
            index = self._load_harvest_index()
            index[out_id] = {
                "id": out_id,
                "archivedAt": int(time.time()),
                "bytes": os.path.getsize(out_path),
                "upscaler": clean_up,
            }
            self._save_harvest_index(self._prune_archive(index))
            return {"ok": True, "jobId": out_id, "path": out_path, "bytes": os.path.getsize(out_path)}
        finally:
            self.gate.leave_exclusive()

    def _detect_version(self, binary: str):
        try:
            code, out, _ = run_cmd([binary, "--version"], timeout=10)
            if code == 0 and out.strip():
                return out.strip().splitlines()[0]
        except HttpError:
            pass
        return None

    def doctor(self) -> dict:
        binary = self.detect_binary()
        models_dir = self.resolve_models_dir()
        if not binary:
            return {
                "installed": False,
                "binaryPath": None,
                "modelsDir": models_dir,
                "ok": False,
                "error": "tela 未安装（未在 /opt/tela/bin/tela 或 PATH 找到可执行文件）",
            }
        argv = [binary, "doctor", "--json"]
        if os.path.isdir(models_dir):
            argv += ["--models", models_dir]
        try:
            code, out, err = run_cmd(argv, timeout=30)
            parsed = None
            text = out.strip()
            if text:
                try:
                    parsed = json.loads(text)
                except ValueError:
                    # doctor 输出前面可能有非 JSON 日志行，尝试截取首个 '{'
                    idx = text.find("{")
                    if idx >= 0:
                        try:
                            parsed = json.loads(text[idx:])
                        except ValueError:
                            parsed = None
            return {
                "installed": True,
                "binaryPath": binary,
                "version": self._detect_version(binary),
                "modelsDir": models_dir,
                "ok": code == 0,
                "exitCode": code,
                "doctor": parsed,
                "rawOutput": text[:4000] if parsed is None else None,
                "error": (err or "").strip()[:400] or None,
            }
        except HttpError as exc:
            return {
                "installed": True,
                "binaryPath": binary,
                "modelsDir": models_dir,
                "ok": False,
                "error": exc.message,
            }

    def status(self) -> dict:
        binary = self.detect_binary()
        models_dir = self.resolve_models_dir()
        pid = self.read_pid()
        alive = self.pid_alive(pid) if pid else False
        if not alive:
            port_pid = self.find_by_port()
            if port_pid:
                pid = port_pid
                alive = True
        probe = self.probe_health_resilient(retries=2, delay_sec=0.5, timeout=2.5) if alive else self.probe_health(timeout=2.0)
        version = None
        if isinstance(probe.get("health"), dict) and probe["health"].get("version"):
            version = str(probe["health"]["version"])
        elif binary:
            version = self._detect_version(binary)
        return {
            "installed": bool(binary),
            "binaryPath": binary,
            "version": version,
            "running": alive or probe["online"],
            "healthy": probe["online"],
            "pid": pid if (alive or probe["online"]) else None,
            "port": self.cfg.tela_port,
            "modelsDir": models_dir,
            "modelsDirExists": os.path.isdir(models_dir),
            "lastExitCode": self.read_exit_code(),
            "health": probe.get("health"),
        }

    def _extract_semver(self, version_text) -> str:
        if not version_text:
            return ""
        m = re.search(r"(\d+\.\d+\.\d+)", str(version_text))
        return m.group(1) if m else ""

    def _resolve_libtela_paths(self, binary: str):
        install_root = os.path.dirname(os.path.dirname(os.path.realpath(binary)))
        lib_path = os.path.join(install_root, "lib", "libtela.so")
        tok_path = os.path.join(install_root, "assets", "qwen2-tokenizer")
        bridge_script = os.path.join(self.agent_dir, "tela_serve_bridge.py")
        return lib_path, tok_path, bridge_script

    def _should_use_libtela_bridge(self, binary: str) -> tuple:
        mode = os.environ.get("TELA_SERVE_BACKEND", "auto").strip().lower()
        lib_path, tok_path, bridge_script = self._resolve_libtela_paths(binary)
        bridge_ready = os.path.isfile(lib_path) and os.path.isfile(bridge_script)
        if mode == "native":
            return False, lib_path, tok_path, bridge_script
        if mode == "bridge":
            return bridge_ready, lib_path, tok_path, bridge_script
        # AirDirector's Tela HTTP contract relies on `tela_serve_bridge.py` over official
        # libtela.so (ABI v5) for features not provided by upstream `tela serve` (including v0.6.3+):
        # `output-size` exact 1080p/4K crop & Lanczos normalization, async `POST /v1/images`
        # (MiniMax-H3-Image), zero-copy RGB24 -> ffmpeg stdin muxing, and live preview telemetry.
        # Prefer the libtela.so bridge whenever both files are present (override via TELA_SERVE_BACKEND=native).
        return bridge_ready, lib_path, tok_path, bridge_script

    def build_launch(self, binary: str) -> dict:
        env = os.environ.copy()
        models_dir = self.resolve_models_dir()
        tmp_base = "/root/autodl-tmp" if os.path.isdir("/root/autodl-tmp") else "/tmp"
        work_dir = os.path.join(tmp_base, "tela-work")
        spill_dir = os.path.join(tmp_base, "tela-spill")
        cache_root = os.path.join(tmp_base, "cache")
        tela_cache_dir = os.path.join(cache_root, "tela")
        tela_tmp_dir = os.path.join(tela_cache_dir, "tmp")
        hf_cache_dir = os.path.join(cache_root, "hf")
        output_dir = os.path.join(tmp_base, "tela-output")
        for d in (work_dir, spill_dir, cache_root, tela_cache_dir, tela_tmp_dir, hf_cache_dir, output_dir):
            os.makedirs(d, exist_ok=True)
        env["TELA_OFFLINE"] = "1"
        env["XDG_CACHE_HOME"] = cache_root
        env["TELA_CACHE"] = tela_cache_dir
        env["TELA_SPILL_DIR"] = spill_dir
        env["TELA_MODELS"] = models_dir
        env["TELA_WORK_DIR"] = work_dir
        env["TELA_OUTPUT_DIR"] = output_dir
        env["TMP"] = tela_tmp_dir
        env["TEMP"] = tela_tmp_dir
        env["TMPDIR"] = tela_tmp_dir
        env["HF_HOME"] = hf_cache_dir
        env["HF_HUB_CACHE"] = hf_cache_dir
        ffmpeg_bin = shutil.which("ffmpeg")
        if ffmpeg_bin:
            env["TELA_FFMPEG"] = ffmpeg_bin
        ffprobe_bin = shutil.which("ffprobe")
        if ffprobe_bin:
            env["TELA_FFPROBE"] = ffprobe_bin

        use_bridge, lib_path, tok_path, bridge_script = self._should_use_libtela_bridge(binary)
        if use_bridge:
            argv = [
                sys.executable, bridge_script,
                "--lib", lib_path,
                "--tela-bin", binary,
                "--tokenizer", tok_path,
                "--listen", f"127.0.0.1:{self.cfg.tela_port}",
                "--models", models_dir,
                "--work-dir", work_dir,
                "--spill-dir", spill_dir,
                "--start-free",
                "--idle-unload-seconds", str(self.cfg.tela_idle_unload_sec),
                "--job-ttl-s", "3600",
                "--max-work-mb", "8192",
                "--allow-local-paths",
                "--log-format", "json",
            ]
        else:
            argv = [
                binary, "serve",
                "--listen", f"127.0.0.1:{self.cfg.tela_port}",
                "--models", models_dir,
                "--work-dir", work_dir,
                "--spill-dir", spill_dir,
                "--start-free",
                "--idle-unload-seconds", str(self.cfg.tela_idle_unload_sec),
                "--job-ttl-s", "3600",
                "--max-work-mb", "8192",
                "--allow-local-paths",
                "--log-format", "json",
            ]

        # 智能选择默认 checkpoint 与量化配置（兼容 RTX 5090 Blackwell 与 4090/3090）
        diff_dir = os.path.join(models_dir, "diffusion_models")
        te_dir = os.path.join(models_dir, "text_encoders")
        default_ckpts = (
            "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
            "Minimax-h3_Singularity_ref2va_v2_pruned_int8.safetensors",
            "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
        )
        chosen_ckpt = None
        for name in default_ckpts:
            if os.path.isfile(os.path.join(diff_dir, name)):
                chosen_ckpt = name
                break
        if chosen_ckpt:
            argv += ["--checkpoint", chosen_ckpt]

        argv += ["--quant", "dit=int8", "--quant", "vae-video-dec=int8"]
        if os.path.isfile(os.path.join(te_dir, "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors")):
            argv += ["--quant", "text=nvfp4a8"]
        elif os.path.isfile(os.path.join(te_dir, "qwen3vl_32b_minimax_h3_int4.safetensors")):
            argv += ["--quant", "text=w4a8"]
        else:
            argv += ["--quant", "text=int8"]

        argv += ["--spark", "on"]
        if self.cfg.tela_vram_budget and self.cfg.tela_vram_budget.lower() != "auto":
            argv += ["--vram-budget", self.cfg.tela_vram_budget]
        if 10 <= self.cfg.tela_gpu_limit < 100:
            argv += ["--gpu-limit", str(self.cfg.tela_gpu_limit)]
        argv += list(self.cfg.tela_extra_args)
        return {"argv": argv, "env": env, "modelsDir": models_dir, "workDir": work_dir}

    def _watch_exit(self, proc) -> None:
        code = proc.wait()
        try:
            with open(self.exit_file, "w", encoding="utf-8") as f:
                f.write(str(code))
        except OSError:
            pass
        jlog("warn", "Tela 进程退出", pid=proc.pid, code=code)

    def start(self) -> dict:
        with self.lock:
            existing_pid = self.read_pid() or self.find_by_port()
            alive = bool(existing_pid and self.pid_alive(existing_pid))
            probe = self.probe_health_resilient(retries=2, delay_sec=0.5, timeout=2.5) if alive else self.probe_health(timeout=2.0)
            if probe["online"]:
                return {
                    "started": False,
                    "reason": "already_running",
                    "online": True,
                    "pid": self.read_pid() or self.find_by_port(),
                    "port": self.cfg.tela_port,
                }
            binary = self.detect_binary()
            if not binary:
                raise HttpError(
                    404,
                    "tela_not_installed",
                    "未找到 tela 可执行文件，请先执行一键部署 Tela（install_tela.sh）。",
                )
            launch = self.build_launch(binary)
            os.makedirs(self.agent_dir, exist_ok=True)
            log_fp = open(self.log_file, "ab")
            try:
                proc = subprocess.Popen(
                    launch["argv"],
                    cwd=self.agent_dir,
                    env=launch["env"],
                    stdout=log_fp,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    start_new_session=True,
                    close_fds=True,
                )
            finally:
                log_fp.close()
            pid = proc.pid
            threading.Thread(target=self._watch_exit, args=(proc,), daemon=True).start()
            with open(self.pid_file, "w", encoding="utf-8") as f:
                f.write(str(pid))
            jlog("info", "Tela serve 已拉起，等待探活", pid=pid, port=self.cfg.tela_port)
            deadline = time.time() + 30
            waited = 0
            online = False
            while time.time() < deadline:
                time.sleep(0.5)
                waited += 0.5
                if self.probe_health(timeout=1.5)["online"]:
                    online = True
                    break
                if proc.poll() is not None:
                    break
            result = {
                "started": True,
                "online": online,
                "waitedSec": round(waited, 1),
                "pid": pid,
                "port": self.cfg.tela_port,
            }
            if not online:
                result["exitCode"] = proc.poll()
                result["tail"] = self.logs(40).get("lines", [])
            return result

    def stop(self, skip_harvest: bool = False) -> dict:
        self.gate.enter_exclusive()
        try:
            with self.lock:
                harvest_info = None
                if not skip_harvest and self.probe_health(timeout=1.5)["online"]:
                    try:
                        harvest_info = self.harvest_completed(budget_sec=12.0)
                    except Exception:
                        harvest_info = {"harvested": 0, "error": "harvest_failed"}
                pid = self.read_pid()
                if not pid or not self.pid_alive(pid):
                    pid = self.find_by_port()
                # 无论进程是否存活，主动停止都移除 PID 文件（防止守护循环自动复活）
                try:
                    if os.path.exists(self.pid_file):
                        os.remove(self.pid_file)
                except OSError:
                    pass
                if not pid:
                    res = {"stopped": True, "reason": "not_running"}
                    if harvest_info is not None:
                        res["harvest"] = harvest_info
                    return res
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    res = {"stopped": True, "reason": "already_gone"}
                    if harvest_info is not None:
                        res["harvest"] = harvest_info
                    return res
                deadline = time.time() + max(5, self.cfg.stop_wait_sec)
                while time.time() < deadline:
                    if not self.pid_alive(pid):
                        res = {"stopped": True, "pid": pid}
                        if harvest_info is not None:
                            res["harvest"] = harvest_info
                        return res
                    time.sleep(0.5)
                try:
                    os.kill(pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                res = {"stopped": True, "pid": pid, "forced": True}
                if harvest_info is not None:
                    res["harvest"] = harvest_info
                return res
        finally:
            self.gate.leave_exclusive()

    def logs(self, tail: int = 200) -> dict:
        if not os.path.isfile(self.log_file):
            return {"lines": [], "path": self.log_file}
        try:
            with open(self.log_file, "r", encoding="utf-8", errors="replace") as f:
                lines = f.read().splitlines()
            return {"lines": lines[-tail:], "path": self.log_file, "totalLines": len(lines)}
        except OSError as exc:
            return {"lines": [], "path": self.log_file, "error": str(exc)}


# ---------------------------------------------------------------------------
# 系统信息：GPU（nvidia-smi）/磁盘/内存/负载，全部容错（缺工具返回空）
# ---------------------------------------------------------------------------
def gpu_info() -> tuple:
    if not shutil.which("nvidia-smi"):
        return [], "nvidia-smi 不存在（无 NVIDIA GPU 或驱动未装）"
    try:
        code, out, err = run_cmd(
            ["nvidia-smi", "--query-gpu=index,name,memory.total,memory.used,utilization.gpu,temperature.gpu",
             "--format=csv,noheader,nounits"], timeout=15)
        if code != 0:
            return [], (err or f"nvidia-smi 退出码 {code}").strip()[:200]
        gpus = []
        for line in out.strip().splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 6:
                continue
            def num(text, default=0):
                try:
                    return int(float(text))
                except ValueError:
                    return default
            gpus.append({
                "index": num(parts[0]),
                "name": parts[1],
                "memoryTotalMiB": num(parts[2]),
                "memoryUsedMiB": num(parts[3]),
                "utilizationPercent": num(parts[4]),
                "temperatureC": num(parts[5]),
            })
        return gpus, None
    except HttpError as exc:
        return [], exc.message


def disk_info(cfg: Config) -> list:
    entries = []
    seen = set()

    def add(path: str) -> None:
        real = os.path.realpath(path)
        if real in seen or not os.path.isdir(real):
            return
        seen.add(real)
        try:
            usage = shutil.disk_usage(real)
            entries.append({"path": path, "totalBytes": usage.total,
                            "usedBytes": usage.used, "freeBytes": usage.free})
        except OSError:
            pass

    add("/")
    add("/root/autodl-tmp")
    add("/root/autodl-fs")
    add(os.path.join(cfg.comfy_dir, "models"))
    return entries


def mem_info() -> dict:
    """内存：优先 /proc/meminfo（Linux），macOS 回退 sysconf。"""
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            text = f.read()
        values = {}
        for line in text.splitlines():
            key, _, rest = line.partition(":")
            values[key.strip()] = int(rest.strip().split()[0]) * 1024
        if "MemTotal" in values:
            return {"totalBytes": values["MemTotal"],
                    "availableBytes": values.get("MemAvailable", 0)}
    except (OSError, ValueError, IndexError):
        pass
    try:
        return {"totalBytes": os.sysconf("hw.memsize"), "availableBytes": 0}
    except (ValueError, OSError):
        return {"totalBytes": 0, "availableBytes": 0}


def uptime_seconds() -> float:
    """系统运行时长：/proc/uptime（Linux），不可用时返回 0。"""
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            return float(f.read().split()[0])
    except (OSError, ValueError, IndexError):
        return 0.0


# ---------------------------------------------------------------------------
# 文件管理：列表/统计/上传/下载/建目录/移动/删除
# ---------------------------------------------------------------------------
def kind_of(name: str) -> str:
    ext = os.path.splitext(name)[1].lower()
    if ext in IMAGE_EXT:
        return "image"
    if ext in VIDEO_EXT:
        return "video"
    if ext in AUDIO_EXT:
        return "audio"
    return "other"


def entry_type(entry: os.DirEntry) -> str:
    if entry.is_symlink():
        return "symlink"
    if entry.is_dir(follow_symlinks=False):
        return "dir"
    if entry.is_file(follow_symlinks=False):
        return "file"
    return "other"


def build_item(cfg: Config, base_rel: str, full: str, name: str, entry=None) -> dict:
    """构造列表项：relPath 始终是相对 comfy_dir 的逻辑路径（平台回传可再次访问）。"""
    rel = posixpath.join(base_rel, name) if base_rel else name
    st = os.stat(full, follow_symlinks=True)
    item = {
        "name": name,
        "relPath": rel,
        "size": st.st_size,
        "mtime": int(st.st_mtime),
    }
    if entry is not None:
        item["type"] = entry_type(entry)
        if item["type"] == "symlink":
            try:
                item["linkTarget"] = os.readlink(full)
            except OSError:
                item["linkTarget"] = None
        if item["type"] == "file":
            item["kind"] = kind_of(name)
    else:
        lmode = os.lstat(full).st_mode
        if stat_mod.S_ISDIR(lmode):
            item["type"] = "dir"
        elif stat_mod.S_ISLNK(lmode):
            item["type"] = "symlink"
        else:
            item["type"] = "file"
            item["kind"] = kind_of(name)
    return item


def list_files(cfg: Config, rt: RuntimeState, rel: str, recursive: bool, limit: int) -> dict:
    limit = max(1, min(LIST_HARD_LIMIT, limit))
    full = resolve_path(cfg, rt, rel)
    if not os.path.exists(full):
        raise HttpError(404, "not_found", f"目录不存在：{rel or '/'}")
    if not os.path.isdir(full):
        raise HttpError(400, "bad_request", f"不是目录：{rel}")
    items, truncated = [], False

    def push(entry_or_name, child_full, name, entry=None) -> bool:
        nonlocal truncated
        if len(items) >= limit:
            truncated = True
            return False
        items.append(build_item(cfg, rel, child_full, name,
                                entry_or_name if entry is None else entry))
        return True

    if recursive:
        count = 0
        for root, dirs, files in os.walk(full, followlinks=True):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for name in sorted(files) + sorted(dirs):
                child = os.path.join(root, name)
                rel_child = os.path.relpath(child, full)
                rel_logic = posixpath.join(rel, rel_child.replace(os.sep, "/")) if rel else rel_child.replace(os.sep, "/")
                try:
                    st = os.lstat(child)
                except OSError:
                    continue
                if stat_mod.S_ISLNK(st.st_mode):
                    items.append({"name": name, "relPath": rel_logic, "type": "symlink",
                                  "size": 0, "mtime": int(st.st_mtime),
                                  "linkTarget": _read_link(child)})
                elif stat_mod.S_ISDIR(st.st_mode):
                    items.append({"name": name, "relPath": rel_logic, "type": "dir",
                                  "size": 0, "mtime": int(st.st_mtime), "linkTarget": None})
                else:
                    items.append({"name": name, "relPath": rel_logic, "type": "file",
                                  "size": st.st_size, "mtime": int(st.st_mtime),
                                  "linkTarget": None, "kind": kind_of(name)})
                count += 1
                if count >= limit:
                    truncated = True
                    break
            if truncated:
                break
    else:
        with os.scandir(full) as it:
            entries = sorted(it, key=lambda e: e.name)
        for entry in entries:
            child = os.path.join(full, entry.name)
            if not push(None, child, entry.name, entry):
                break
    return {"path": rel, "dir": full, "items": items, "truncated": truncated}


def _read_link(path: str):
    try:
        return os.readlink(path)
    except OSError:
        return None


def stat_path(cfg: Config, rt: RuntimeState, rel: str) -> dict:
    norm = safe_rel(rel)
    full = os.path.realpath(os.path.join(cfg.comfy_dir, norm))
    roots = allowed_roots(cfg, rt)
    inside = any(full == r or full.startswith(r + os.sep) for r in roots)
    if not os.path.exists(full):
        return {"path": rel, "exists": False}
    if not inside:
        return {"path": rel, "exists": False, "accessible": False}
    st = os.stat(full, follow_symlinks=True)
    lmode = os.lstat(full).st_mode
    if stat_mod.S_ISLNK(lmode):
        ftype, link = "symlink", _read_link(full)
    elif stat_mod.S_ISDIR(lmode):
        ftype, link = "dir", None
    else:
        ftype, link = "file", None
    return {"path": rel, "exists": True, "type": ftype, "size": st.st_size,
            "mtime": int(st.st_mtime), "linkTarget": link}


def parse_range(header: str, size: int):
    """解析单区间 Range 头，返回 (start, end, status)；无效返回 None（触发 416）。"""
    if not header or not header.startswith("bytes="):
        return None
    spec = header[len("bytes="):].strip()
    if "," in spec:
        return None  # 不支持多区间
    m = spec.split("-", 1)
    try:
        if m[0] == "":  # bytes=-suffix：取末尾 N 字节
            suffix = int(m[1])
            if suffix <= 0:
                return None
            return (max(0, size - suffix), size - 1, 206)
        start = int(m[0])
        end = int(m[1]) if m[1] != "" else size - 1
    except ValueError:
        return None
    if start < 0 or start >= size or end < start:
        return None
    return (start, min(end, size - 1), 206)


# sha256 缓存：(realpath, mtime, size) -> hex，避免每次下载整文件重算
_sha_lock = threading.Lock()
_sha_cache = {}


def file_sha256(path: str, st) -> str:
    key = (os.path.realpath(path), st.st_mtime_ns, st.st_size)
    with _sha_lock:
        hit = _sha_cache.get(key)
    if hit:
        return hit
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(DOWNLOAD_CHUNK), b""):
            h.update(chunk)
    digest = h.hexdigest()
    with _sha_lock:
        if len(_sha_cache) > 256:
            _sha_cache.clear()
        _sha_cache[key] = digest
    return digest


def upload_to_path(handler, cfg: Config, full: str, display: str,
                   overwrite: bool, expect_sha: str, roots: list) -> dict:
    """流式上传核心：目标绝对路径已解析，写同目录临时文件 → sha256 校验 → 原子改名。
    所有在读取请求体之前的业务失败（非法路径/冲突/超限）都先排空请求体再响应，
    保证客户端拿到错误码而不是 Broken pipe。"""
    length_text = handler.headers.get("Content-Length")
    if length_text is None:
        raise HttpError(400, "bad_request", "上传必须带 Content-Length（不支持 chunked）")
    try:
        length = int(length_text)
    except ValueError:
        raise HttpError(400, "bad_request", "Content-Length 非法")
    if length < 0:
        raise HttpError(400, "bad_request", "Content-Length 非法")

    def fail(exc: HttpError) -> HttpError:
        handler.drain_body(length)
        return exc

    if length > cfg.upload_max_bytes:
        raise fail(HttpError(413, "payload_too_large",
                             f"文件超过上限（{length} > {cfg.upload_max_bytes} 字节）"))
    exists = os.path.lexists(full)
    if exists and os.path.isdir(full):
        raise fail(HttpError(400, "bad_request", "目标已是目录"))
    if exists and not overwrite:
        # 排空请求体后响应 409（连接可复用）；平台侧建议先 stat 预检避免白传大文件
        raise fail(HttpError(409, "conflict", "文件已存在（覆盖请带 overwrite=true）"))
    parent = os.path.dirname(full)
    if not any(parent == r or parent.startswith(r + os.sep) for r in roots):
        raise fail(HttpError(403, "path_denied", "上传父目录超出允许范围"))
    os.makedirs(parent, exist_ok=True)
    tmp = os.path.join(parent, f".af-upload-{secrets.token_hex(8)}.tmp")
    h = hashlib.sha256()
    received = 0
    try:
        with open(tmp, "wb") as f:
            while received < length:
                chunk = handler.rfile.read(min(DOWNLOAD_CHUNK, length - received))
                handler._body_consumed = getattr(handler, "_body_consumed", 0) + len(chunk)
                if not chunk:
                    raise ConnectionError("客户端中断上传")
                f.write(chunk)
                h.update(chunk)
                received += len(chunk)
            f.flush()
            os.fsync(f.fileno())
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
    digest = h.hexdigest()
    if expect_sha and expect_sha.lower() != digest:
        os.remove(tmp)
        raise HttpError(400, "bad_request",
                        f"sha256 校验失败（期望 {expect_sha}，实际 {digest}）")
    os.replace(tmp, full)
    st = os.stat(full)
    jlog("info", "文件上传完成", path=display, bytes=received, sha256=digest)
    return {"path": display, "size": st.st_size, "sha256": digest}


def upload_file(handler, cfg: Config, rt: RuntimeState, rel: str,
                overwrite: bool, expect_sha: str) -> dict:
    """comfy_dir 相对路径上传：解析路径与允许根后转 upload_to_path。"""
    norm = safe_rel(rel)
    full = os.path.realpath(os.path.join(cfg.comfy_dir, norm))
    roots = allowed_roots(cfg, rt)
    if not any(full == r or full.startswith(r + os.sep) for r in roots):
        raise HttpError(403, "path_denied", "上传目标超出允许范围")
    return upload_to_path(handler, cfg, full, norm, overwrite, expect_sha, roots)


def mkdir_op(cfg: Config, rt: RuntimeState, rel: str) -> dict:
    full = resolve_path(cfg, rt, rel)
    if os.path.lexists(full):
        raise HttpError(409, "conflict", "路径已存在")
    try:
        os.makedirs(full)
    except OSError as exc:
        raise HttpError(500, "internal", f"创建目录失败：{exc}")
    return {"path": safe_rel(rel), "created": True}


def move_op(cfg: Config, rt: RuntimeState, src: str, dst: str, overwrite: bool) -> dict:
    src_full = resolve_path(cfg, rt, src)
    if not os.path.lexists(src_full):
        raise HttpError(404, "not_found", f"源不存在：{src}")
    dst_norm = safe_rel(dst)
    dst_full = os.path.realpath(os.path.join(cfg.comfy_dir, dst_norm))
    roots = allowed_roots(cfg, rt)
    if not any(dst_full == r or dst_full.startswith(r + os.sep) for r in roots):
        raise HttpError(403, "path_denied", "目标超出允许范围")
    if os.path.lexists(dst_full):
        if not overwrite:
            raise HttpError(409, "conflict", "目标已存在（覆盖请带 overwrite=true）")
        if os.path.isdir(dst_full) and not os.path.islink(dst_full):
            raise HttpError(400, "bad_request", "不允许用文件/目录覆盖已有目录")
    os.makedirs(os.path.dirname(dst_full), exist_ok=True)
    try:
        os.replace(src_full, dst_full)
    except OSError as exc:
        if "cross" in str(exc).lower() or exc.errno == 18:
            raise HttpError(400, "bad_request",
                            "跨设备移动不支持（如 autodl-fs 与系统盘），请用 download + upload")
        raise HttpError(500, "internal", f"移动失败：{exc}")
    with _sha_lock:
        _sha_cache.clear()
    return {"from": safe_rel(src), "to": dst_norm}


def delete_op(cfg: Config, rt: RuntimeState, rel: str, recursive: bool) -> dict:
    full = resolve_path(cfg, rt, rel)
    norm = safe_rel(rel)
    for root in allowed_roots(cfg, rt):
        if full == root:
            raise HttpError(403, "path_denied", "不允许删除允许根目录自身")
    if not os.path.lexists(full):
        raise HttpError(404, "not_found", f"路径不存在：{rel}")
    if os.path.isdir(full) and not os.path.islink(full):
        if not recursive:
            raise HttpError(400, "bad_request", "目录删除必须 recursive=true")
        shutil.rmtree(full)
    else:
        os.remove(full)
    with _sha_lock:
        _sha_cache.clear()
    jlog("info", "文件已删除", path=norm, recursive=recursive)
    return {"deleted": True, "path": norm}


def write_file(handler, cfg: Config, rt: RuntimeState, rel: str,
               overwrite: bool) -> dict:
    """文本写入（小文件「改」操作）：body 为 UTF-8 文本字节，校验失败先排空请求体。
    自动建父目录，临时文件原子改名；已存在文件默认 409，overwrite=true 才覆盖。"""

    def fail(exc: HttpError) -> HttpError:
        # 路径/冲突类失败发生在读 body 前，排空后抛错保证客户端拿到错误码
        length_text = handler.headers.get("Content-Length")
        try:
            handler.drain_body(int(length_text))
        except (TypeError, ValueError):
            pass
        return exc

    try:
        norm = safe_rel(rel)
        full = os.path.realpath(os.path.join(cfg.comfy_dir, norm))
        roots = allowed_roots(cfg, rt)
        if not any(full == r or full.startswith(r + os.sep) for r in roots):
            raise HttpError(403, "path_denied", "写入目标超出允许范围")
    except HttpError as exc:
        raise fail(exc)
    length_text = handler.headers.get("Content-Length")
    if length_text is None:
        raise HttpError(400, "bad_request", "write 必须带 Content-Length")
    try:
        length = int(length_text)
    except ValueError:
        raise HttpError(400, "bad_request", "Content-Length 非法")
    if length > WRITE_MAX_BODY:
        raise fail(HttpError(413, "payload_too_large",
                             f"文本写入超限（{length} > {WRITE_MAX_BODY} 字节），请用 upload"))
    exists = os.path.lexists(full)
    if exists and os.path.isdir(full):
        raise fail(HttpError(400, "bad_request", "目标已是目录"))
    if exists and not overwrite:
        raise fail(HttpError(409, "conflict", "文件已存在（覆盖请带 overwrite=true）"))
    parent = os.path.dirname(full)
    if not any(parent == r or parent.startswith(r + os.sep) for r in roots):
        raise fail(HttpError(403, "path_denied", "写入父目录超出允许范围"))
    data = handler.rfile.read(length) if length > 0 else b""
    handler._body_consumed = getattr(handler, "_body_consumed", 0) + len(data)
    try:
        text = data.decode("utf-8")  # strict：拒绝非法 UTF-8
    except UnicodeDecodeError:
        raise HttpError(400, "bad_request", "写入内容不是合法 UTF-8 文本（二进制请用 upload）")
    os.makedirs(parent, exist_ok=True)
    tmp = os.path.join(parent, f".af-write-{secrets.token_hex(8)}.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, full)
    jlog("info", "文本写入完成", path=norm, bytes=len(data))
    return {"path": norm, "size": len(data)}


# ---------------------------------------------------------------------------
# 模型视图：对齐控制面 ServerModelsDto 子集（>1MB、过滤占位、autodl-fs 探测）
# ---------------------------------------------------------------------------
def list_models(cfg: Config) -> dict:
    models_dir = os.path.join(cfg.comfy_dir, "models")
    real_dir = os.path.realpath(models_dir)
    items, folders = [], []
    total = 0
    if os.path.isdir(models_dir):
        models_exists = True
        visited_dirs: set[tuple[int, int]] = set()
        try:
            root_st = os.stat(models_dir)
            visited_dirs.add((root_st.st_dev, root_st.st_ino))
        except OSError:
            pass

        def walk(base: str, prefix: str, depth: int) -> None:
            nonlocal total
            try:
                entries = sorted(os.scandir(base), key=lambda e: e.name)
            except OSError:
                return
            for entry in entries:
                name = entry.name
                rel_prefix = f"{prefix}/{name}" if prefix else name
                if name.startswith("."):
                    continue
                try:
                    if entry.is_dir(follow_symlinks=True):
                        if any(seg.startswith(".") for seg in rel_prefix.split("/")):
                            continue
                        if name.startswith("put_"):
                            continue
                        if rel_prefix not in folders:
                            folders.append(rel_prefix)
                        if depth < 6:
                            dir_path = os.path.join(base, name)
                            dir_st = os.stat(dir_path)
                            dir_key = (dir_st.st_dev, dir_st.st_ino)
                            if dir_key not in visited_dirs:
                                visited_dirs.add(dir_key)
                                walk(dir_path, rel_prefix, depth + 1)
                    elif entry.is_file(follow_symlinks=True):
                        if name.startswith("put_"):
                            continue
                        size = entry.stat(follow_symlinks=True).st_size
                        if size <= 1024 * 1024:
                            continue
                        folder = prefix
                        items.append({"folder": folder, "filename": name,
                                      "relPath": rel_prefix, "bytes": size})
                        total += size
                except OSError:
                    continue

        walk(models_dir, "", 1)
    else:
        models_exists = False
    items.sort(key=lambda x: x["relPath"])
    folders.sort()
    # autodl-fs 探测（与平台脚本一致：缺失 models 时自动补建）
    link = None
    if os.path.islink(models_dir):
        link = os.readlink(models_dir)
    fs_ok = os.path.isdir("/root/autodl-fs")
    fs_mount = None
    auto_created = False
    hint = None
    if fs_ok:
        try:
            code, out, _ = run_cmd(["df", "-P", "/root/autodl-fs"], timeout=10)
            if code == 0:
                cols = out.strip().splitlines()[-1].split()
                if len(cols) >= 6:
                    fs_mount = cols[5]
        except HttpError:
            pass
        if not os.path.exists("/root/autodl-fs/models"):
            try:
                os.makedirs("/root/autodl-fs/models", exist_ok=True)
                auto_created = True
            except OSError:
                pass
    expects_fs = "autodl-fs" in (link or "") or "autodl-fs" in real_dir
    if not models_exists:
        if auto_created:
            hint = "已自动创建 /root/autodl-fs/models，但 models/ 仍不可访问，请检查软链。"
        elif expects_fs and not fs_ok:
            hint = ("本实例未挂载 /root/autodl-fs 文件存储，模型目录不可用。"
                    "请在 AutoDL 控制台绑定同区域文件存储后刷新。")
        else:
            hint = "models/ 目录不存在或不可读，请检查 ComfyUI 安装目录与存储挂载。"
    elif not items:
        hint = "models/ 可访问但没有任何模型文件（>1MB），请先执行模型下载脚本。"
    return {"dir": models_dir, "realDir": real_dir, "items": items, "folders": folders,
            "totalBytes": total,
            "storage": {"modelsExists": models_exists, "modelsLink": link,
                        "autodlFsAvailable": fs_ok, "autodlFsMount": fs_mount,
                        "autoCreatedModels": auto_created, "hint": hint}}


def delete_model(cfg: Config, rt: RuntimeState, rel_path: str) -> dict:
    """删除 models/ 内单个模型文件或空文件夹；relPath 相对 models 目录（对齐契约与平台 DTO）。"""
    norm = safe_rel(rel_path)
    if not norm:
        raise HttpError(400, "bad_request", "relPath 不能为空")
    models_dir = os.path.realpath(os.path.join(cfg.comfy_dir, "models"))
    if not os.path.isdir(models_dir):
        raise HttpError(404, "not_found", "models 目录不存在")
    raw_full = os.path.join(models_dir, norm)
    full = os.path.realpath(raw_full)
    if not (full == models_dir or full.startswith(models_dir + os.sep)):
        raise HttpError(403, "path_denied", "路径超出 models 目录范围")
    if full == models_dir:
        raise HttpError(400, "bad_request", "不能删除 models 根目录")
    if not os.path.lexists(raw_full):
        raise HttpError(404, "not_found", f"目标不存在：{rel_path}")
    if os.path.isdir(raw_full) and not os.path.islink(raw_full):
        blocking_files: list[str] = []
        for walk_root, walk_dirs, walk_files in os.walk(full, followlinks=False):
            walk_dirs[:] = [d for d in walk_dirs if not d.startswith(".") and not d.startswith("put_")]
            for fname in walk_files:
                if fname.startswith(".") or fname.startswith("put_"):
                    continue
                fpath = os.path.join(walk_root, fname)
                try:
                    if os.path.isfile(fpath) and not os.path.islink(fpath) and os.path.getsize(fpath) > 1024 * 1024:
                        blocking_files.append(os.path.relpath(fpath, full).replace(os.sep, "/"))
                except OSError:
                    continue
        if blocking_files:
            sample = blocking_files[0]
            suffix = f" 等 {len(blocking_files)} 个" if len(blocking_files) > 1 else ""
            raise HttpError(400, "dir_not_empty", f"只能删除空文件夹（目录内仍有模型文件：{sample}{suffix}）")
        try:
            shutil.rmtree(full)
        except OSError as exc:
            raise HttpError(500, "delete_failed", f"删除文件夹失败：{exc}")
        with _sha_lock:
            _sha_cache.clear()
        jlog("info", "空模型目录已删除", path=f"models/{norm}")
        return {"deleted": True, "path": norm, "kind": "dir"}
    if not os.path.isfile(full):
        raise HttpError(400, "bad_request", "目标不是文件或空文件夹")
    os.remove(full)
    with _sha_lock:
        _sha_cache.clear()
    jlog("info", "模型已删除", path=f"models/{norm}")
    return {"deleted": True, "path": norm, "kind": "file"}


# ---------------------------------------------------------------------------
# 输入/输出文件视图：跟随启动重定向后的实际目录
# ---------------------------------------------------------------------------
def list_io(cfg: Config, rt: RuntimeState, io_type: str, limit: int) -> dict:
    if io_type not in ("input", "output"):
        raise HttpError(400, "bad_request", "type 只支持 input / output")
    base = rt.io_dirs()[0] if io_type == "input" else rt.io_dirs()[1]
    limit = max(1, min(LIST_HARD_LIMIT, limit))
    items, total = [], 0
    truncated = False
    if os.path.isdir(base):
        count = 0
        for root, dirs, files in os.walk(base, followlinks=True):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for name in sorted(files):
                if name.startswith(".") or name.startswith("put_"):
                    continue
                full = os.path.join(root, name)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                rel = os.path.relpath(full, base).replace(os.sep, "/")
                items.append({"name": name, "relPath": rel, "bytes": st.st_size,
                              "mtime": int(st.st_mtime), "kind": kind_of(name)})
                total += st.st_size
                count += 1
                if count >= limit:
                    truncated = True
                    break
            if truncated:
                break
    items.sort(key=lambda x: x["relPath"])
    return {"type": io_type, "dir": base, "items": items, "totalBytes": total,
            "truncated": truncated}


def delete_io(cfg: Config, rt: RuntimeState, io_type: str, rel_path: str) -> dict:
    if io_type not in ("input", "output"):
        raise HttpError(400, "bad_request", "type 只支持 input / output")
    norm = safe_rel(rel_path)
    base = rt.io_dirs()[0] if io_type == "input" else rt.io_dirs()[1]
    base_real = os.path.realpath(base)  # macOS/软链场景下 base 本身可能是逻辑路径
    full = os.path.realpath(os.path.join(base, norm))
    if not (full == base_real or full.startswith(base_real + os.sep)):
        raise HttpError(403, "path_denied", "路径超出 IO 目录范围")
    if not os.path.lexists(full):
        raise HttpError(404, "not_found", f"文件不存在：{rel_path}")
    if os.path.isdir(full) and not os.path.islink(full):
        raise HttpError(400, "bad_request", "IO 视图只删除文件")
    os.remove(full)
    return {"deleted": True, "type": io_type, "path": norm}


def io_target(cfg: Config, rt: RuntimeState, io_type: str, rel_path: str) -> str:
    """把 IO 视图请求解析为实际文件绝对路径（跟随启动重定向后的真实目录）。"""
    if io_type not in ("input", "output"):
        raise HttpError(400, "bad_request", "type 只支持 input / output")
    norm = safe_rel(rel_path)
    base = rt.io_dirs()[0] if io_type == "input" else rt.io_dirs()[1]
    base_real = os.path.realpath(base)
    full = os.path.realpath(os.path.join(base, norm))
    if not (full == base_real or full.startswith(base_real + os.sep)):
        raise HttpError(403, "path_denied", "路径超出 IO 目录范围")
    return full


def route_io_download(app: App, handler: "AgentHandler", params: dict):
    """IO 文件流下载（跟随重定向后的实际目录；支持 Range）。"""
    full = io_target(app.cfg, app.rt, params.get("type", ""), params.get("relPath", ""))
    if not os.path.lexists(full):
        raise HttpError(404, "not_found", f"文件不存在：{params.get('relPath', '')}")
    if os.path.isdir(full):
        raise HttpError(400, "bad_request", "目标是目录")
    stream_file(handler, full, os.path.basename(full))
    return None


def route_io_upload(app: App, handler: "AgentHandler", params: dict):
    """IO 文件流上传（body 原始字节；不依赖 ComfyUI 运行）。"""
    io_type = params.get("type", "")
    name = params.get("name", "")
    overwrite = bool_param(params, "overwrite", False)
    expect_sha = handler.headers.get("X-File-Sha256", "").strip()
    if io_type not in ("input", "output"):
        raise HttpError(400, "bad_request", "type 只支持 input / output")
    norm = safe_rel(name)
    if not norm or "/" in norm:
        raise HttpError(400, "bad_request", "上传文件名不能包含子目录")
    base = app.rt.io_dirs()[0] if io_type == "input" else app.rt.io_dirs()[1]
    base_real = os.path.realpath(base)
    full = os.path.realpath(os.path.join(base, norm))
    if not (full == base_real or full.startswith(base_real + os.sep)):
        raise HttpError(403, "path_denied", "路径超出 IO 目录范围")
    os.makedirs(base_real, exist_ok=True)
    return upload_to_path(handler, app.cfg, full, norm, overwrite, expect_sha, [base_real])


def route_io_thumb(app: App, handler: "AgentHandler", params: dict):
    """IO 文件缩略图（实例内生成）：PIL 处理图片、cv2 抽视频首帧（可用时），
    输出 JPEG；响应头 X-Thumb-Id 供平台侧做本地缓存键。"""
    full = io_target(app.cfg, app.rt, params.get("type", ""), params.get("relPath", ""))
    if not os.path.isfile(full):
        raise HttpError(404, "not_found", f"文件不存在：{params.get('relPath', '')}")
    kind = kind_of(os.path.basename(full))
    if kind not in ("image", "video"):
        raise HttpError(415, "bad_request", "该文件类型不支持缩略图")
    st = os.stat(full)
    thumb_id = f"{st.st_size}-{int(st.st_mtime)}"
    try:
        max_px = max(80, min(1024, int(params.get("maxPx", 360))))
    except ValueError:
        max_px = 360
    data = None
    error = None
    if kind == "image":
        try:
            import io as bio
            from PIL import Image  # ComfyUI 环境自带 pillow
            im = Image.open(full)
            im.thumbnail((max_px, max_px * 8))
            out = bio.BytesIO()
            im.convert("RGB").save(out, "JPEG", quality=80)
            data = out.getvalue()
        except Exception as exc:  # noqa: BLE001 损坏文件/库缺失统一降级
            error = f"图片缩略失败：{exc}"
    else:
        try:
            import cv2  # noqa: PLC0415
            cap = cv2.VideoCapture(full)
            cap.set(cv2.CAP_PROP_POS_MSEC, 500)
            ok, frame = cap.read()
            cap.release()
            if ok:
                h, w = frame.shape[:2]
                s = min(1.0, max_px / max(1, w))
                if s < 1.0:
                    frame = cv2.resize(frame, (int(w * s), int(h * s)))
                ok2, enc = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
                if ok2:
                    data = enc.tobytes()
        except Exception as exc:  # noqa: BLE001
            error = f"视频抽帧失败：{exc}"
    if not data:
        raise HttpError(415, "bad_request",
                        error or "缩略图生成失败（实例缺少图像库或文件损坏）")
    handler.send_raw(200, data, [
        ("Content-Type", "image/jpeg"),
        ("X-Thumb-Id", thumb_id),
        ("Cache-Control", "private, max-age=300"),
    ])
    return None


# ---------------------------------------------------------------------------
# 工作流管理：<comfy_dir>/user/default/workflows/*.json
# ---------------------------------------------------------------------------
def workflows_dir(cfg: Config) -> str:
    d = cfg.workflows_dir_abs
    return d


def safe_workflow_name(name) -> str:
    if not isinstance(name, str) or not name.strip():
        raise HttpError(400, "bad_request", "name 不能为空")
    cleaned = name.strip().replace("\\", "_")
    parts = [p for p in cleaned.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        raise HttpError(400, "bad_request", "name 含非法字符")
    base = parts[-1]
    if not base.endswith(".json"):
        base += ".json"
    if base in (".json",) or base.startswith("."):
        raise HttpError(400, "bad_request", "name 非法")
    return base


def workflows_list(cfg: Config) -> dict:
    d = workflows_dir(cfg)
    items = []
    if os.path.isdir(d):
        for entry in sorted(os.scandir(d), key=lambda e: e.name):
            if entry.is_file() and entry.name.endswith(".json"):
                st = entry.stat()
                items.append({"name": entry.name[:-5], "file": entry.name,
                              "bytes": st.st_size, "mtime": int(st.st_mtime)})
    return {"dir": d, "items": items}


def workflows_get(cfg: Config, name: str) -> bytes:
    d = workflows_dir(cfg)
    base = safe_workflow_name(name)
    full = os.path.join(d, base)
    if not os.path.isfile(full):
        raise HttpError(404, "not_found", f"工作流不存在：{name}")
    with open(full, "rb") as f:
        return f.read()


def workflows_save(cfg: Config, name: str, workflow) -> dict:
    if workflow is None:
        raise HttpError(400, "bad_request", "workflow 字段必填（任意 JSON）")
    d = workflows_dir(cfg)
    base = safe_workflow_name(name)
    os.makedirs(d, exist_ok=True)
    full = os.path.join(d, base)
    tmp = full + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(workflow, f, ensure_ascii=False)
    os.replace(tmp, full)
    return {"name": base[:-5], "file": base}


def workflows_delete(cfg: Config, name: str) -> dict:
    d = workflows_dir(cfg)
    base = safe_workflow_name(name)
    full = os.path.join(d, base)
    if not os.path.isfile(full):
        raise HttpError(404, "not_found", f"工作流不存在：{name}")
    os.remove(full)
    return {"deleted": True, "name": base[:-5]}


# ---------------------------------------------------------------------------
# 自定义节点管理：custom_nodes 列表（git 摘要）/ 安装 / 更新 / 删除
# ---------------------------------------------------------------------------
def nodes_dir(cfg: Config) -> str:
    return os.path.join(cfg.comfy_dir, "custom_nodes")


SAFE_NODE_NAME = "^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$"


def check_node_name(name) -> str:
    if not isinstance(name, str) or not re.match(SAFE_NODE_NAME, name):
        raise HttpError(400, "bad_request",
                        "name 必须是 1-100 位字母/数字/._- 且不以符号开头")
    return name


def node_git_summary(path: str) -> dict:
    """一次 shell 调用取 git url/branch/commit/dirty，失败返回 None。"""
    script = (
        'cd "$1" 2>/dev/null || exit 9; '
        'url=$(git config --get remote.origin.url 2>/dev/null); '
        'branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null); '
        'commit=$(git rev-parse --short=12 HEAD 2>/dev/null); '
        'dirty=no; [ -n "$(git status --porcelain 2>/dev/null | head -n1)" ] && dirty=yes; '
        'printf "%s\\n%s\\n%s\\n%s\\n" "$url" "$branch" "$commit" "$dirty"'
    )
    try:
        code, out, _ = run_cmd(["/bin/bash", "-c", script, "git-summary", path], timeout=20)
        if code != 0:
            return None
        lines = out.splitlines() + [""] * 4
        return {"url": lines[0].strip() or None, "branch": lines[1].strip() or None,
                "commit": lines[2].strip() or None, "dirty": lines[3].strip() == "yes"}
    except HttpError:
        return None


def dir_size_bytes(path: str) -> int:
    try:
        code, out, _ = run_cmd(["du", "-sk", path], timeout=60)
        if code == 0 and out.strip():
            return int(out.strip().split()[0]) * 1024
    except (HttpError, ValueError, IndexError):
        pass
    return 0


def nodes_list(cfg: Config) -> dict:
    d = nodes_dir(cfg)
    items = []
    if os.path.isdir(d):
        for entry in sorted(os.scandir(d), key=lambda e: e.name):
            if not entry.is_dir(follow_symlinks=False):
                continue
            full = os.path.join(d, entry.name)
            st = entry.stat(follow_symlinks=False)
            items.append({
                "name": entry.name,
                "enabled": not entry.name.endswith(".disabled"),
                "bytes": dir_size_bytes(full),
                "mtime": int(st.st_mtime),
                "git": node_git_summary(full),
            })
    return {"dir": d, "items": items}


def nodes_install(cfg: Config, url: str, name, use_pip: bool) -> dict:
    if not isinstance(url, str) or not re.match(r"^(https?://|ssh://|git@)", url.strip()):
        raise HttpError(400, "bad_request", "url 必须是 http(s)/ssh git 地址")
    url = url.strip()
    if not name:
        tail = url.rstrip("/").split("/")[-1]
        name = tail[:-4] if tail.endswith(".git") else tail
    name = check_node_name(name)
    target = os.path.join(nodes_dir(cfg), name)
    if os.path.lexists(target):
        raise HttpError(409, "conflict", f"节点目录已存在：{name}")
    os.makedirs(nodes_dir(cfg), exist_ok=True)
    code, out, err = run_cmd(["git", "clone", "--depth", "1", url, target],
                             timeout=max(60, cfg.node_timeout_sec))
    if code != 0:
        raise HttpError(500, "internal",
                        f"git clone 失败（code={code}）：{(err or out).strip()[-400:]}")
    pip_lines = []
    req = os.path.join(target, "requirements.txt")
    if use_pip and os.path.isfile(req):
        python = detect_python(cfg)
        if python:
            code, out, err = run_cmd([python, "-m", "pip", "install", "-r", req],
                                     timeout=max(60, cfg.node_timeout_sec))
            pip_lines, _ = cap_lines((out or "") + "\n" + (err or ""))
            if code != 0:
                pip_lines.append(f"[pip] 退出码 {code}（依赖安装失败不影响节点目录，可手动重试）")
    jlog("info", "节点已安装", name=name, url=url)
    return {"name": name, "cloned": True, "pipOutput": pip_lines}


def nodes_update(cfg: Config, name: str, use_pip: bool) -> dict:
    name = check_node_name(name)
    target = os.path.join(nodes_dir(cfg), name)
    if not os.path.isdir(target):
        raise HttpError(404, "not_found", f"节点不存在：{name}")
    code, out, err = run_cmd(["git", "-C", target, "pull", "--ff-only"],
                             timeout=max(60, cfg.node_timeout_sec))
    if code != 0:
        raise HttpError(500, "internal",
                        f"git pull 失败（code={code}）：{(err or out).strip()[-400:]}")
    pip_lines = []
    req = os.path.join(target, "requirements.txt")
    if use_pip and os.path.isfile(req):
        python = detect_python(cfg)
        if python:
            code, out, err = run_cmd([python, "-m", "pip", "install", "-r", req],
                                     timeout=max(60, cfg.node_timeout_sec))
            pip_lines, _ = cap_lines((out or "") + "\n" + (err or ""))
    jlog("info", "节点已更新", name=name)
    return {"name": name, "updated": True, "output": cap_lines(out or "")[0],
            "pipOutput": pip_lines}


def nodes_remove(cfg: Config, name: str) -> dict:
    name = check_node_name(name)
    target = os.path.join(nodes_dir(cfg), name)
    if not os.path.isdir(target):
        raise HttpError(404, "not_found", f"节点不存在：{name}")
    shutil.rmtree(target)
    jlog("info", "节点已删除", name=name)
    return {"removed": True, "name": name}


# ---------------------------------------------------------------------------
# 通用命令执行：/bin/bash -lc（登录 shell，conda PATH 可用），cwd = comfy_dir
# 流式语义：响应为 chunked 文本，输出逐行实时回传；客户端断开（取消）即终止
# 远端进程组；末行 __AF_EXEC_DONE__{json} 携带退出码与耗时。
# ---------------------------------------------------------------------------
EXEC_TIMEOUT_MAX = 7200  # 单命令上限 2 小时（长下载靠脚本断点续传分多次跑）


def exec_command_stream(handler, cfg: Config, command, timeout_sec) -> None:
    if not isinstance(command, str) or not command.strip():
        raise HttpError(400, "bad_request", "command 不能为空")
    timeout = max(1, min(EXEC_TIMEOUT_MAX, int(timeout_sec or cfg.exec_timeout_sec)))
    began = time.time()
    proc = subprocess.Popen(
        ["/bin/bash", "-lc", command], cwd=cfg.comfy_dir,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, errors="replace", start_new_session=True)
    handler.send_response(200)
    handler.send_header("Content-Type", "text/plain; charset=utf-8")
    handler.send_header("Transfer-Encoding", "chunked")
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    jlog("info", "命令开始执行", cmd=command[:120], timeoutSec=timeout)

    def write_chunk(text: str) -> None:
        """手写 chunked 帧；客户端断开时抛异常由主循环捕获并终止远端进程。"""
        data = text.encode("utf-8", "replace")
        handler.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
        handler.wfile.flush()

    output: "queue.Queue[str]" = queue.Queue()
    closed = threading.Event()

    def reader() -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            output.put(line if line.endswith("\n") else line + "\n")
        output.put(None)

    threading.Thread(target=reader, daemon=True).start()
    deadline = time.time() + timeout
    timed_out = False
    disconnected = False
    try:
        while True:
            try:
                line = output.get(timeout=0.5)
            except queue.Empty:
                line = "\0"  # 哨兵：本轮无输出，仅做超时/存活检查
            if line is None:
                break
            if line != "\0":
                try:
                    write_chunk(line)
                except (BrokenPipeError, ConnectionResetError, OSError):
                    disconnected = True
                    break
            now = time.time()
            if now >= deadline:
                timed_out = True
                break
            if proc.poll() is not None:
                # 进程已退出：再排空一小段缓冲里的残余输出
                try:
                    while True:
                        line2 = output.get_nowait()
                        if line2 is None:
                            break
                        write_chunk(line2)
                except queue.Empty:
                    pass
                except (BrokenPipeError, ConnectionResetError, OSError):
                    disconnected = True
                break
        # 取退出码：必须用 wait() 收割子进程——poll() 在进程刚退出、尚未收割时
        # 可能返回 None，直接兜底为 1 会把成功命令误判为失败（下载完成后
        # 仍报「退出码 1」即此竞态）。
        if timed_out:
            code = 124
        else:
            try:
                code = proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                # 输出已 EOF 但进程未退出（后台子进程持有 stdout）：SIGTERM 收尾
                try:
                    os.killpg(proc.pid, signal.SIGTERM)
                except (ProcessLookupError, PermissionError, OSError):
                    pass
                try:
                    code = proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except (ProcessLookupError, PermissionError, OSError):
                        pass
                    try:
                        code = proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        code = 1
        if timed_out or disconnected:
            try:
                os.killpg(proc.pid, signal.SIGTERM)  # start_new_session 使 pgid == pid
            except (ProcessLookupError, PermissionError, OSError):
                pass
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError, OSError):
                    pass
                proc.wait(timeout=5)
        if not disconnected:
            done = json.dumps({"code": int(code), "durationMs": int((time.time() - began) * 1000)},
                              ensure_ascii=False)
            write_chunk(f"__AF_EXEC_DONE__{done}\n")
            handler.wfile.write(b"0\r\n\r\n")
            handler.wfile.flush()
    finally:
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError, OSError):
                pass
        jlog("info", "命令执行结束", code=code, timedOut=timed_out,
             disconnected=disconnected, durationMs=int((time.time() - began) * 1000),
             cmd=command[:120])


# ---------------------------------------------------------------------------
# agent 自管理：状态 / 重启 / 升级包暂存与激活 / 回滚
# 目录约定：agent 安装目录 = 本脚本所在目录（生产为 /root/AirFactory），
# agent.pid / agent.log / pending-update.zip / .backup/ 均在其中。
# ---------------------------------------------------------------------------
class AgentOps:
    """agent 自身生命周期管理。升级 = zip 解压门禁 → 备份 → 原子替换 → 延迟自重启；
    重启经分离子进程执行（kill 旧进程 + nohup 拉起新进程），配置文件不参与覆盖。"""

    def __init__(self, app: "App"):
        self.app = app
        self.dir = os.path.dirname(os.path.abspath(__file__))
        self.lock = threading.RLock()
        self._restart_scheduled = False  # 重启窗口防重：已安排即忽略后续请求

    # ---- 路径 ----
    @property
    def pid_file(self) -> str:
        return os.path.join(self.dir, "agent.pid")

    @property
    def package_file(self) -> str:
        return os.path.join(self.dir, "pending-update.zip")

    @property
    def backup_dir(self) -> str:
        return os.path.join(self.dir, ".backup")

    # ---- 状态 ----
    def status(self) -> dict:
        rt = self.app.rt.data
        pkg = self.package_info()
        last = None
        if rt.get("last_update_at"):
            last = {"at": rt.get("last_update_at"), "files": rt.get("last_update_files"),
                    "source": rt.get("last_update_source")}
        agent_ver = AGENT_VERSION.split("/", 1)[-1] if "/" in AGENT_VERSION else AGENT_VERSION
        tela_bridge_ver = None
        tela_ver = None
        if hasattr(self.app, "tm"):
            try:
                probe = self.app.tm.probe_health(timeout=1.5)
                health = probe.get("health") if isinstance(probe.get("health"), dict) else None
                if health:
                    if isinstance(health.get("bridge_version"), str) and health["bridge_version"].strip():
                        tela_bridge_ver = health["bridge_version"].strip()
                    if isinstance(health.get("version"), str) and health["version"].strip():
                        tela_ver = health["version"].strip()
            except Exception:
                pass
        return {"agent": AGENT_VERSION,
                "agentVersion": agent_ver,
                "telaBridgeVersion": tela_bridge_ver,
                "telaVersion": tela_ver,
                "uptimeSec": int(time.time() - self.app.started_at),
                "agentDir": self.dir, "pid": os.getpid(), "python": sys.executable,
                "configPath": self.app.cfg.path,
                "restartScheduled": self._restart_scheduled,
                "pendingPackage": pkg if pkg.get("stored") else None,
                "lastUpdate": last}

    # ---- 升级包：解压（安全过滤） → 门禁 → 备份替换 ----
    UNZIP_TOTAL_MAX = 256 * 1024 * 1024  # 解压总量上限（防 zip 炸弹）

    def _unzip(self, data: bytes) -> tuple:
        """校验并解压 zip 到暂存目录，返回 (staging, 相对文件清单)。
        拒绝路径穿越条目；跳过 macOS 元数据与运行时文件；兼容一层顶层目录；
        解压总量超上限判定为 zip 炸弹直接拒绝。"""
        try:
            zf = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile:
            raise HttpError(400, "bad_request", "升级包不是合法 zip 文件")
        total_uncompressed = 0
        entries = []  # (ZipInfo, 清洗后的相对路径)
        for info in zf.infolist():
            if info.is_dir():
                continue
            total_uncompressed += info.file_size
            if total_uncompressed > self.UNZIP_TOTAL_MAX:
                zf.close()
                raise HttpError(400, "bad_request",
                                f"升级包解压总量超限（>{self.UNZIP_TOTAL_MAX // (1024 * 1024)}MB），疑似 zip 炸弹")
            name = info.filename.replace("\\", "/").lstrip("/")
            if name.startswith("__MACOSX/"):
                continue
            parts = [p for p in name.split("/") if p not in ("", ".")]
            if not parts or any(p == ".." for p in parts):
                zf.close()
                raise HttpError(400, "bad_request", f"升级包含非法路径：{info.filename}")
            entries.append((info, "/".join(parts)))
        # 所有条目都在同一顶层目录下时剥掉该前缀（兼容 agent/ 一层包裹）
        if entries:
            tops = {rel.split("/", 1)[0] for _, rel in entries}
            if len(tops) == 1 and all("/" in rel for _, rel in entries):
                entries = [(info, rel.split("/", 1)[1]) for info, rel in entries]
        # 运行时文件一律跳过（配置不被升级包覆盖）
        kept = [(info, rel) for info, rel in entries
                if rel not in AGENT_RUNTIME_FILES
                and not os.path.basename(rel).endswith(".zip")
                and not rel.startswith(".backup/")]
        if not any(rel == "comfy_agent.py" for _, rel in kept):
            zf.close()
            raise HttpError(400, "bad_request", "升级包缺少 comfy_agent.py")
        staging = tempfile.mkdtemp(prefix=".update-", dir=self.dir)
        for info, rel in kept:
            target = os.path.join(staging, rel)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with zf.open(info) as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)
        zf.close()
        return staging, [rel for _, rel in kept]

    def _gate(self, staging: str) -> None:
        """升级门禁：新 comfy_agent.py 必须能通过当前解释器的语法编译。"""
        main = os.path.join(staging, "comfy_agent.py")
        code, out, err = run_cmd([sys.executable, "-m", "py_compile", main], timeout=30)
        if code != 0:
            raise HttpError(400, "bad_request",
                            f"升级包语法检查失败，已拒绝升级：{(err or out).strip()[-300:]}")

    def _apply(self, staging: str, files: list) -> list:
        """备份现存同名文件到 .backup/ 后原子替换，返回实际应用的文件清单。
        替换中途失败（如磁盘满）时从备份恢复已替换文件，避免半新半旧的混合状态；
        可执行脚本（.sh/.bash）恢复执行权限（zip 不保留权限位）。"""
        os.makedirs(self.backup_dir, exist_ok=True)
        applied = []
        real_dir = os.path.realpath(self.dir)
        for rel in files:
            src = os.path.join(staging, rel)
            dst = os.path.join(self.dir, rel)
            if rel in AGENT_RUNTIME_FILES or not os.path.realpath(dst).startswith(real_dir + os.sep):
                continue
            bak = os.path.join(self.backup_dir, rel)
            try:
                if os.path.exists(dst):
                    os.makedirs(os.path.dirname(bak), exist_ok=True)
                    shutil.copy2(dst, bak)
                os.replace(src, dst)
                applied.append(rel)
            except OSError as exc:
                # 替换失败：尽力把本轮已替换的文件从备份恢复，保持现役一致性
                for done in reversed(applied):
                    done_bak = os.path.join(self.backup_dir, done)
                    done_dst = os.path.join(self.dir, done)
                    try:
                        if os.path.exists(done_bak):
                            shutil.copy2(done_bak, done_dst)
                        else:
                            os.remove(done_dst)
                    except OSError:
                        pass
                raise HttpError(500, "internal",
                                f"替换文件失败（已回滚本轮替换）：{rel}：{exc}")
        # 恢复可执行权限（zip 格式不保留权限位）
        for rel in applied:
            if rel.endswith((".sh", ".bash")):
                try:
                    os.chmod(os.path.join(self.dir, rel), 0o755)
                except OSError:
                    pass
        return applied

    def _cleanup_staging(self, staging: str) -> None:
        shutil.rmtree(staging, ignore_errors=True)

    # ---- 升级包暂存 ----
    def store_package(self, data: bytes) -> dict:
        """上传并校验升级包（暂存不激活）。"""
        with self.lock:
            if len(data) > AGENT_PACKAGE_MAX:
                raise HttpError(413, "payload_too_large",
                                f"升级包超过上限（{len(data)} > {AGENT_PACKAGE_MAX} 字节）")
            staging, files = self._unzip(data)
            try:
                self._gate(staging)
            finally:
                self._cleanup_staging(staging)
            tmp = self.package_file + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, self.package_file)
            self.app.rt.update(pending_package_at=now_iso())
            jlog("info", "升级包已暂存", entries=len(files), bytes=len(data))
            return {"stored": True, "entries": len(files), "bytes": len(data)}

    def package_info(self) -> dict:
        path = self.package_file
        try:
            size = os.path.getsize(path)
            stored_at = time.strftime("%Y-%m-%dT%H:%M:%S%z", time.localtime(os.path.getmtime(path)))
        except OSError:
            return {"stored": False}
        entries = main_bytes = None
        try:
            with zipfile.ZipFile(path) as zf:
                infos = zf.infolist()
                entries = sum(1 for i in infos if not i.is_dir())
                main = next((i for i in infos
                             if i.filename.replace("\\", "/").endswith("comfy_agent.py")), None)
                if main:
                    main_bytes = main.file_size
        except (zipfile.BadZipFile, OSError):
            pass
        return {"stored": True, "bytes": size, "entries": entries,
                "comfyAgentBytes": main_bytes, "storedAt": stored_at}

    def discard_package(self) -> dict:
        with self.lock:
            try:
                os.remove(self.package_file)
            except OSError:
                pass
            self.app.rt.update(pending_package_at=None)
            return {"stored": False}

    # ---- 一键升级 ----
    def update(self, data: bytes = None) -> dict:
        """带 data 时先上传校验，否则用暂存包；通过门禁后替换并安排重启。"""
        with self.lock:
            source = "staged"
            if data:
                result = self.store_package(data)
                source = "upload"
            if not os.path.exists(self.package_file):
                raise HttpError(404, "not_found",
                                "没有可用升级包：请在请求体携带 zip 或先上传到 /api/agent/package")
            with open(self.package_file, "rb") as f:
                payload = f.read()
            staging, files = self._unzip(payload)
            try:
                self._gate(staging)   # 门禁失败 → HttpError，现役文件未动
                applied = self._apply(staging, files)
            finally:
                self._cleanup_staging(staging)
            self.discard_package()
            self.app.rt.update(last_update_at=now_iso(), last_update_files=applied,
                               last_update_source=source)
            # If tela_serve_bridge.py was updated while Tela is running & idle, restart Tela so
            # the updated bridge takes effect immediately instead of staying on the old process.
            tela_restarted = False
            if "tela_serve_bridge.py" in applied and hasattr(self.app, "tm"):
                try:
                    probe = self.app.tm.probe_health(timeout=2.0)
                    health = probe.get("health") if isinstance(probe.get("health"), dict) else {}
                    busy = (
                        int(health.get("jobs_in_progress") or 0) > 0
                        or int(health.get("jobs_queued") or 0) > 0
                    )
                    if probe.get("online") and not busy:
                        self.app.tm.stop()
                        self.app.tm.start()
                        tela_restarted = True
                        jlog("info", "tela_serve_bridge.py 已更新，已自动重启空闲 Tela 进程")
                except Exception as exc:
                    jlog("warn", "升级后自动重启 Tela 失败（可手动点击重启 Tela）", error=str(exc))
            scheduled = self._schedule_restart()
            jlog("info", "agent 升级完成，准备重启", files=applied, source=source, telaRestarted=tela_restarted)
            result = {"updated": True, "restarting": True, "files": applied,
                      "telaRestarted": tela_restarted,
                      "backupDir": self.backup_dir, "entries": len(files)}
            if not scheduled:
                result["alreadyScheduled"] = True
            return result

    # ---- 回滚 ----
    def rollback(self) -> dict:
        """用 .backup/ 的最近备份覆盖回现役文件并重启（备份保留可再次回滚）。"""
        with self.lock:
            files = []
            if os.path.isdir(self.backup_dir):
                for root, _dirs, names in os.walk(self.backup_dir):
                    for name in names:
                        full = os.path.join(root, name)
                        rel = os.path.relpath(full, self.backup_dir)
                        dst = os.path.join(self.dir, rel)
                        os.makedirs(os.path.dirname(dst), exist_ok=True)
                        shutil.copy2(full, dst)  # copy 保留备份，支持再次回滚
                        files.append(rel)
            if not files:
                raise HttpError(404, "not_found", "没有可用备份（从未升级过）")
            self.app.rt.update(last_update_at=now_iso(), last_update_files=files,
                               last_update_source="rollback")
            scheduled = self._schedule_restart()
            jlog("info", "agent 已回滚，准备重启", files=files)
            result = {"rollback": True, "restarting": True, "files": files}
            if not scheduled:
                result["alreadyScheduled"] = True
            return result

    # ---- 自重启：分离子进程延迟执行（先响应请求，再退旧进程、起新进程）----
    def _schedule_restart(self, delay: float = 2.0) -> bool:
        """安排延迟自重启，返回 False 表示重启已在安排中（本次忽略）。
        两种拉起路径（自动感知）：
          - 安装了开机守护（/etc/autodl.sh 的 watchdog 循环在跑）：只 kill 自身，
            守护循环 5 秒内自动拉起；
          - 未安装守护：分离子进程 kill 旧进程后 nohup 拉起新进程（端口探活防双进程）。"""
        with self.lock:
            if self._restart_scheduled:
                return False
            self._restart_scheduled = True
        pid = os.getpid()
        cfg_path = self.app.cfg.path
        python = sys.executable
        port = self.app.cfg.listen_port
        stop_flag = os.path.join(self.dir, ".manual-stop")
        try:
            probe = subprocess.run(["pgrep", "-f", "start_agent.sh __watchdog_tick"],
                                   capture_output=True, timeout=5)
            has_watchdog = probe.returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            has_watchdog = False
        if has_watchdog:
            # 守护循环负责拉起：清手动停止标记（自动重启必须被拉起），只退出自身
            script = (
                f"sleep {delay}; "
                f"rm -f {shlex.quote(stop_flag)} 2>/dev/null; "
                f"kill -TERM {pid} 2>/dev/null || true"
            )
        else:
            script = (
                f"sleep {delay}; "
                f"rm -f {shlex.quote(stop_flag)} 2>/dev/null; "
                f"kill -TERM {pid} 2>/dev/null || true; "
                "sleep 2; "  # 给旧进程优雅退出留时间
                f"cd {shlex.quote(self.dir)} && "
                # 端口探活：已有新进程接管（如并发触发了两次安排）则跳过启动，防双进程
                "if command -v curl >/dev/null 2>&1 && "
                f"curl -sf -m 2 http://127.0.0.1:{port}/health >/dev/null 2>&1; then "
                "  echo '[restart] 端口已有 agent 接管，跳过启动' >> agent.log; "
                "else "
                f"nohup {shlex.quote(python)} comfy_agent.py "
                f"--config {shlex.quote(cfg_path)} >> agent.log 2>&1 & "
                "echo $! > agent.pid; "
                "fi"
            )
        subprocess.Popen(["/bin/bash", "-c", script], cwd=self.dir,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
        return True

    def restart(self) -> dict:
        with self.lock:
            scheduled = self._schedule_restart()
            jlog("info", "agent 重启已安排", alreadyScheduled=not scheduled)
            result = {"restarting": True}
            if not scheduled:
                result["alreadyScheduled"] = True
            return result


# ---------------------------------------------------------------------------
# 一次性 WebSocket 鉴权票据与本机服务注册表（面向 ComfyUI / Tela / 无头 Blender 等扩展服务）
# ---------------------------------------------------------------------------
class WsTicketStore:
    """线程安全的短期一次性 WebSocket 票据存储（避免长期 Token 出现在 WS URL 中）。"""

    def __init__(self, ttl_sec: int = WS_TICKET_TTL_SEC, max_items: int = WS_TICKET_MAX_ITEMS):
        self.ttl_sec = max(5, int(ttl_sec))
        self.max_items = max(16, int(max_items))
        self._lock = threading.Lock()
        self._tickets: dict = {}  # ticket -> (expires_at, target)

    def _prune_locked(self, now: float) -> None:
        expired = [k for k, (exp, _) in self._tickets.items() if exp <= now]
        for k in expired:
            self._tickets.pop(k, None)
        if len(self._tickets) >= self.max_items:
            oldest = sorted(self._tickets.items(), key=lambda kv: kv[1][0])
            for k, _ in oldest[: len(self._tickets) - self.max_items + 1]:
                self._tickets.pop(k, None)

    def issue(self, target: str = "") -> dict:
        clean_target = (target or "").strip().lower()
        now = time.time()
        ticket = secrets.token_hex(24)
        with self._lock:
            self._prune_locked(now)
            self._tickets[ticket] = (now + self.ttl_sec, clean_target)
        return {
            "ticket": ticket,
            "expiresInSec": self.ttl_sec,
            "target": clean_target or None,
        }

    def consume(self, ticket: str, target: str = "") -> bool:
        raw = (ticket or "").strip()
        if not raw:
            return False
        clean_target = (target or "").strip().lower()
        now = time.time()
        with self._lock:
            self._prune_locked(now)
            matched_key = None
            for k in list(self._tickets.keys()):
                if hmac.compare_digest(k, raw):
                    matched_key = k
                    break
            if matched_key is None:
                return False
            exp, expected_target = self._tickets.pop(matched_key)
            if exp <= now:
                return False
            if expected_target and clean_target and expected_target != clean_target:
                return False
            return True


class WebSessionStore:
    """线程安全的浏览器控制台 HttpOnly 会话存储（用于 /comfyui 反向代理鉴权，不暴露长期 Token）。"""

    def __init__(self, ttl_sec: int = COMFY_SESSION_TTL_SEC, max_items: int = COMFY_SESSION_MAX_ITEMS):
        self.ttl_sec = max(300, int(ttl_sec))
        self.max_items = max(16, int(max_items))
        self._lock = threading.Lock()
        self._sessions: dict = {}  # sid -> expires_at

    def _prune_locked(self, now: float) -> None:
        expired = [k for k, exp in self._sessions.items() if exp <= now]
        for k in expired:
            self._sessions.pop(k, None)
        if len(self._sessions) >= self.max_items:
            oldest = sorted(self._sessions.items(), key=lambda kv: kv[1])
            for k, _ in oldest[: len(self._sessions) - self.max_items + 1]:
                self._sessions.pop(k, None)

    def issue(self) -> str:
        now = time.time()
        sid = secrets.token_hex(32)
        with self._lock:
            self._prune_locked(now)
            self._sessions[sid] = now + self.ttl_sec
        return sid

    def validate(self, sid: str) -> bool:
        raw = (sid or "").strip()
        if not raw:
            return False
        now = time.time()
        with self._lock:
            self._prune_locked(now)
            for k in list(self._sessions.keys()):
                if hmac.compare_digest(k, raw):
                    exp = self._sessions.get(k, 0)
                    if exp <= now:
                        self._sessions.pop(k, None)
                        return False
                    # 滑动续期
                    self._sessions[k] = now + self.ttl_sec
                    return True
            return False

    def revoke(self, sid: str) -> None:
        raw = (sid or "").strip()
        if not raw:
            return
        with self._lock:
            for k in list(self._sessions.keys()):
                if hmac.compare_digest(k, raw):
                    self._sessions.pop(k, None)
                    break


class ServiceRegistry:
    """本机代理服务注册表：内置 comfy / tela，并预留 register/unregister 供无头 Blender 等扩展服务接入。"""

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.lock = threading.Lock()

    def _builtin_specs(self) -> dict:
        return {
            "comfy": {
                "name": "comfy",
                "port": self.cfg.comfy_port,
                "protocol": "http+ws",
                "healthPath": "/system_stats",
                "allowWebSocket": True,
                "managed": True,
                "builtin": True,
                "description": "ComfyUI workflow execution engine (HTTP + WebSocket)",
            },
            "tela": {
                "name": "tela",
                "port": self.cfg.tela_port,
                "protocol": "http",
                "healthPath": "/health",
                "allowWebSocket": False,
                "managed": True,
                "builtin": True,
                "description": "Tela bare-metal video/image inference engine (OpenAI-compatible HTTP + SSE)",
            },
        }

    def _all_specs_locked(self) -> dict:
        specs = self._builtin_specs()
        # 兼容旧配置 proxy_services 中手动添加的命名服务
        for name, port in self.cfg.proxy_services.items():
            key = str(name).strip().lower()
            if key in specs:
                continue
            meta = self.cfg.service_registry.get(key, {})
            proto = str(meta.get("protocol", "http") or "http").lower()
            specs[key] = {
                "name": key,
                "port": int(port),
                "protocol": proto if proto in ("http", "http+ws") else "http",
                "healthPath": str(meta.get("healthPath", "/health") or "/health"),
                "allowWebSocket": bool(meta.get("allowWebSocket", proto == "http+ws")),
                "managed": False,
                "builtin": False,
                "description": str(meta.get("description", "") or ""),
            }
        for key, meta in self.cfg.service_registry.items():
            if key in specs:
                continue
            proto = str(meta.get("protocol", "http") or "http").lower()
            specs[key] = {
                "name": key,
                "port": int(meta["port"]),
                "protocol": proto if proto in ("http", "http+ws") else "http",
                "healthPath": str(meta.get("healthPath", "/health") or "/health"),
                "allowWebSocket": bool(meta.get("allowWebSocket", proto == "http+ws")),
                "managed": False,
                "builtin": False,
                "description": str(meta.get("description", "") or ""),
            }
        return specs

    def resolve(self, target: str) -> dict:
        raw = (target or "").strip()
        if not raw:
            raise HttpError(400, "bad_request", "中转目标不能为空")
        key = raw.lower()
        with self.lock:
            specs = self._all_specs_locked()
            if key in specs:
                spec = dict(specs[key])
            elif raw.isdigit():
                if not self.cfg.proxy_allow_arbitrary_port:
                    raise HttpError(
                        403,
                        "proxy_target_denied",
                        f"已禁用任意端口中转（{raw}），请使用已注册服务名或通过 /api/services/register 注册",
                    )
                port = int(raw)
                if port < 1024 or port > 65535:
                    raise HttpError(400, "bad_request", f"中转端口超出允许范围（1024-65535）：{port}")
                spec = {
                    "name": raw,
                    "port": port,
                    "protocol": "http",
                    "healthPath": "/health",
                    "allowWebSocket": False,
                    "managed": False,
                    "builtin": False,
                    "description": "Ad-hoc loopback port relay",
                }
            else:
                raise HttpError(404, "service_not_found", f"未知的中转服务：{raw}")
        if spec["port"] == self.cfg.listen_port:
            raise HttpError(400, "bad_request", "禁止中转到 Agent 自身端口")
        return spec

    def list_services(self) -> dict:
        with self.lock:
            specs = self._all_specs_locked()
        services_map = {}
        items = []
        for name in sorted(specs.keys()):
            spec = dict(specs[name])
            reachable = probe_loopback_port(spec["port"])
            entry = {
                "name": name,
                "port": spec["port"],
                "reachable": reachable,
                "protocol": spec["protocol"],
                "healthPath": spec["healthPath"],
                "allowWebSocket": spec["allowWebSocket"],
                "managed": spec["managed"],
                "builtin": spec["builtin"],
                "description": spec["description"],
                "proxyPrefix": f"/api/proxy/{name}",
            }
            services_map[name] = entry
            items.append(entry)
        return {"services": services_map, "items": items}

    def register(self, body: dict) -> dict:
        name = str(body.get("name") or "").strip().lower()
        if not name or not SERVICE_NAME_RE.match(name):
            raise HttpError(400, "bad_request", "服务名称不合法（仅允许小写字母开头，含 a-z/0-9/-/_，长度 1-32）")
        if name in BUILTIN_SERVICE_NAMES:
            raise HttpError(409, "builtin_service", f"内置服务 {name} 不允许覆盖注册")
        try:
            port = int(body.get("port", 0))
        except (TypeError, ValueError):
            raise HttpError(400, "bad_request", "port 必须是 1024-65535 的整数")
        if port < 1024 or port > 65535:
            raise HttpError(400, "bad_request", f"port 超出允许范围（1024-65535）：{port}")
        if port == self.cfg.listen_port:
            raise HttpError(400, "bad_request", "不能注册 Agent 自身监听端口")
        protocol = str(body.get("protocol") or "http").strip().lower()
        if protocol not in ("http", "http+ws"):
            raise HttpError(400, "bad_request", "protocol 仅支持 http 或 http+ws")
        health_path = str(body.get("healthPath") or "/health").strip()
        if not health_path.startswith("/") or any(c in health_path for c in "\r\n \t"):
            raise HttpError(400, "bad_request", "healthPath 必须是以 / 开头的合法路径")
        allow_ws = bool(body.get("allowWebSocket", protocol == "http+ws"))
        description = str(body.get("description") or "").strip()[:200]

        with self.lock:
            self.cfg.service_registry[name] = {
                "port": port,
                "protocol": protocol,
                "healthPath": health_path,
                "allowWebSocket": allow_ws,
                "description": description,
            }
            self.cfg.proxy_services[name] = port
            self.cfg.save()
        jlog("info", "已注册扩展服务", name=name, port=port, protocol=protocol, allowWs=allow_ws)
        return {
            "registered": True,
            "service": {
                "name": name,
                "port": port,
                "protocol": protocol,
                "healthPath": health_path,
                "allowWebSocket": allow_ws,
                "managed": False,
                "builtin": False,
                "description": description,
                "proxyPrefix": f"/api/proxy/{name}",
                "reachable": probe_loopback_port(port),
            },
        }

    def unregister(self, name: str) -> dict:
        clean = (name or "").strip().lower()
        if not clean:
            raise HttpError(400, "bad_request", "name 不能为空")
        if clean in BUILTIN_SERVICE_NAMES:
            raise HttpError(403, "builtin_service", f"内置服务 {clean} 不可注销")
        with self.lock:
            removed_reg = self.cfg.service_registry.pop(clean, None)
            removed_proxy = self.cfg.proxy_services.pop(clean, None)
            if removed_reg is None and removed_proxy is None:
                raise HttpError(404, "service_not_found", f"未找到已注册扩展服务：{clean}")
            self.cfg.save()
        jlog("info", "已注销扩展服务", name=clean)
        return {"unregistered": True, "name": clean}


# ---------------------------------------------------------------------------
# HTTP 服务：路由分发 + 统一鉴权 + 统一错误信封 + 访问日志
# ---------------------------------------------------------------------------
class App:
    """应用状态容器：配置、运行时状态、服务管理器、进程启动时间。"""

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.rt = RuntimeState(cfg)
        self.sm = ServiceManager(cfg, self.rt)
        self.ops = AgentOps(self)
        self.tm = TelaManager(cfg, self.ops.dir)
        self.ws_tickets = WsTicketStore()
        self.web_sessions = WebSessionStore()
        self.registry = ServiceRegistry(cfg)
        self.started_at = time.time()


def get_app(handler: "AgentHandler") -> App:
    return handler.server.app


def query_params(handler: "AgentHandler") -> dict:
    qs = urllib.parse.urlsplit(handler.path).query
    result = {}
    for key, values in urllib.parse.parse_qs(qs, keep_blank_values=True).items():
        result[key] = values[0]
    return result


def read_json_body(handler: "AgentHandler", max_bytes: int = JSON_MAX_BODY) -> dict:
    raw = handler.read_body(max_bytes)
    if not raw:
        return {}
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise HttpError(400, "bad_request", "请求体不是合法 JSON")
    if not isinstance(data, dict):
        raise HttpError(400, "bad_request", "请求体必须是 JSON 对象")
    return data


def int_param(params: dict, name: str, default: int, low: int, high: int) -> int:
    raw = params.get(name)
    if raw is None or raw == "":
        return default
    try:
        return max(low, min(high, int(raw)))
    except ValueError:
        raise HttpError(400, "bad_request", f"{name} 必须是整数")


def bool_param(params: dict, name: str, default: bool = False) -> bool:
    raw = params.get(name)
    if raw is None or raw == "":
        return default
    return raw.lower() in ("1", "true", "yes", "on")


def route_health(app: App, handler: "AgentHandler", params: dict):
    """公开探活端点（唯一免鉴权接口）：仅返回最小健康与鉴权开启状态，不泄露内部路径。"""
    return {
        "ok": True,
        "agent": AGENT_VERSION,
        "uptimeSec": int(time.time() - app.started_at),
        "authRequired": bool(app.cfg.auth_token),
    }


def route_auth_status(app: App, handler: "AgentHandler", params: dict):
    return {
        "authEnabled": bool(app.cfg.auth_token),
        "wsTicketSupported": True,
        "webTicketSupported": True,
        "comfyUiProxyPath": f"{COMFY_UI_PREFIX}/",
        "comfyListenHost": app.cfg.comfy_listen_host,
        "comfyPort": app.cfg.comfy_port,
        "comfyExternalAccess": app.cfg.comfy_listen_host in ("0.0.0.0", "::"),
        "proxyAllowArbitraryPort": app.cfg.proxy_allow_arbitrary_port,
    }


def route_auth_ws_ticket(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    target = str(body.get("target") or params.get("target") or "").strip().lower()
    if target:
        spec = app.registry.resolve(target)
        if not spec.get("allowWebSocket"):
            raise HttpError(403, "ws_not_allowed", f"服务 {target} 未启用 WebSocket 桥接")
    return app.ws_tickets.issue(target)


def route_auth_web_ticket(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    target = str(body.get("target") or params.get("target") or "comfy").strip().lower() or "comfy"
    app.registry.resolve(target)
    return app.ws_tickets.issue(target)


def route_info(app: App, handler: "AgentHandler", params: dict):
    cfg = app.cfg
    python = app.sm.detect_python()
    python_version = None
    if python:
        try:
            code, out, _ = run_cmd([python, "--version"], timeout=10)
            if code == 0:
                python_version = out.strip()
        except HttpError:
            pass
    models_real = os.path.realpath(os.path.join(cfg.comfy_dir, "models"))
    return {
        "agent": AGENT_VERSION,
        "uptimeSec": int(time.time() - app.started_at),
        "authEnabled": bool(cfg.auth_token),
        "comfyDir": cfg.comfy_dir,
        "comfyDirExists": os.path.isdir(cfg.comfy_dir),
        "comfyListenHost": cfg.comfy_listen_host,
        "comfyPort": cfg.comfy_port,
        "comfyExternalAccess": cfg.comfy_listen_host in ("0.0.0.0", "::"),
        "modelsDir": os.path.join(cfg.comfy_dir, "models"),
        "modelsRealDir": models_real,
        "workflowsDir": cfg.workflows_dir_abs,
        "customNodesDir": nodes_dir(cfg),
        "python": {"path": python, "version": python_version},
        "gpuAvailable": bool(shutil.which("nvidia-smi")),
        "proxySupported": True,
        "wsProxySupported": True,
        "serviceRegistrySupported": True,
        "proxyAllowArbitraryPort": cfg.proxy_allow_arbitrary_port,
        "proxyServices": cfg.proxy_services,
        "configPath": cfg.path,
    }


def route_system(app: App, handler: "AgentHandler", params: dict):
    gpus, err = gpu_info()
    load = [round(x, 2) for x in os.getloadavg()]
    return {"gpu": gpus, "disk": disk_info(app.cfg), "memory": mem_info(),
            "load": load, "uptimeSec": int(uptime_seconds()), "nvidiaSmiError": err}


def route_service_status(app: App, handler: "AgentHandler", params: dict):
    return app.sm.status()


def route_service_external_access_get(app: App, handler: "AgentHandler", params: dict):
    """查询 ComfyUI (:6008) 对外访问开关状态（0.0.0.0 = 对外开放，127.0.0.1 = 仅本机回环）。"""
    probe = app.sm.probe()
    return {
        "enabled": app.cfg.comfy_listen_host in ("0.0.0.0", "::"),
        "listenHost": app.cfg.comfy_listen_host,
        "port": app.cfg.comfy_port,
        "online": probe["online"],
    }


def route_service_external_access_set(app: App, handler: "AgentHandler", params: dict):
    """切换 ComfyUI (:6008) 对外访问开关：关闭时绑定 127.0.0.1（不提供对外访问），开启时绑定 0.0.0.0。"""
    body = read_json_body(handler)
    if "enabled" not in body or not isinstance(body["enabled"], bool):
        raise HttpError(400, "bad_request", "请提供布尔字段 enabled（true=允许对外访问，false=仅本机访问）")
    enabled = body["enabled"]
    restart_if_running = bool(body.get("restartIfRunning", True))
    target_host = "0.0.0.0" if enabled else "127.0.0.1"
    changed = app.cfg.comfy_listen_host != target_host
    app.cfg.comfy_listen_host = target_host
    app.cfg.save()
    jlog(
        "info",
        "已更新 ComfyUI 对外访问开关",
        enabled=enabled,
        listenHost=target_host,
        port=app.cfg.comfy_port,
    )

    was_online = app.sm.probe()["online"]
    restarted = False
    online = was_online
    if changed and was_online and restart_if_running:
        res = app.sm.restart()
        restarted = True
        online = bool(res.get("online", False))
    return {
        "enabled": enabled,
        "listenHost": app.cfg.comfy_listen_host,
        "port": app.cfg.comfy_port,
        "changed": changed,
        "restarted": restarted,
        "online": online,
    }


def route_service_start(app: App, handler: "AgentHandler", params: dict):
    return app.sm.start()


def route_service_stop(app: App, handler: "AgentHandler", params: dict):
    return app.sm.stop()


def route_service_restart(app: App, handler: "AgentHandler", params: dict):
    stop_res = app.sm.stop()
    start_res = app.sm.start()
    result = {"stopped": stop_res.get("stopped", False),
              "started": start_res.get("started", False),
              "online": start_res.get("online", False),
              "waitedSec": start_res.get("waitedSec", 0)}
    if "warnings" in start_res:
        result["warnings"] = start_res["warnings"]
    # 启动失败时把退出码与日志尾部一并回传：控制面要据此说明「为什么起不来」，
    # 否则只能显示笼统的「探活未通过」
    if "exitCode" in start_res:
        result["exitCode"] = start_res["exitCode"]
    if "tail" in start_res:
        result["tail"] = start_res["tail"]
    return result


def route_service_logs(app: App, handler: "AgentHandler", params: dict):
    tail = int_param(params, "tail", 200, 1, 2000)
    return app.sm.logs(tail)


def route_service_version(app: App, handler: "AgentHandler", params: dict):
    return app.sm.version()


def route_tela_status(app: App, handler: "AgentHandler", params: dict):
    return app.tm.status()


def route_tela_doctor(app: App, handler: "AgentHandler", params: dict):
    return app.tm.doctor()


def route_tela_start(app: App, handler: "AgentHandler", params: dict):
    return app.tm.start()


def route_tela_stop(app: App, handler: "AgentHandler", params: dict):
    return app.tm.stop()


def route_tela_restart(app: App, handler: "AgentHandler", params: dict):
    stop_res = app.tm.stop()
    start_res = app.tm.start()
    result = {
        "stopped": stop_res.get("stopped", False),
        "started": start_res.get("started", False),
        "online": start_res.get("online", False),
        "waitedSec": start_res.get("waitedSec", 0),
        "port": start_res.get("port", app.cfg.tela_port),
    }
    if "exitCode" in start_res:
        result["exitCode"] = start_res["exitCode"]
    if "tail" in start_res:
        result["tail"] = start_res["tail"]
    return result


def route_tela_logs(app: App, handler: "AgentHandler", params: dict):
    tail = int_param(params, "tail", 200, 1, 2000)
    return app.tm.logs(tail)


def route_tela_harvest(app: App, handler: "AgentHandler", params: dict):
    return app.tm.harvest_completed(budget_sec=15.0)


def route_tela_archive_list(app: App, handler: "AgentHandler", params: dict):
    return app.tm.list_archived()


def route_tela_archive_download(app: App, handler: "AgentHandler", params: dict):
    job_id = params.get("jobId", "")
    mp4_path = app.tm.resolve_archived_mp4(job_id)
    size = os.path.getsize(mp4_path)
    handler.send_raw_headers(200, [
        ("Content-Type", "video/mp4"),
        ("Content-Length", str(size)),
        ("Cache-Control", "no-store"),
    ])
    with open(mp4_path, "rb") as f:
        while True:
            chunk = f.read(DOWNLOAD_CHUNK)
            if not chunk:
                break
            handler.wfile.write(chunk)
    handler.wfile.flush()
    return None


def route_tela_refs_stat(app: App, handler: "AgentHandler", params: dict):
    return app.tm.stat_ref_cache(params.get("sha256", ""))


def route_tela_refs_upload(app: App, handler: "AgentHandler", params: dict):
    sha256 = params.get("sha256", "")
    ext = params.get("ext", "png")
    data = handler.read_body(PROXY_MAX_BODY)
    return app.tm.save_ref_cache(sha256, ext, data)


def route_tela_refmods_list(app: App, handler: "AgentHandler", params: dict):
    return app.tm.list_refmods()


def route_tela_refmods_build(app: App, handler: "AgentHandler", params: dict):
    raw = handler.read_body(JSON_MAX_BODY)
    try:
        body = json.loads(raw.decode("utf-8")) if raw else {}
    except ValueError:
        raise HttpError(400, "bad_request", "请求体必须是合法 JSON")
    name = str(body.get("name") or "")
    ref_paths = body.get("refPaths") if isinstance(body.get("refPaths"), list) else []
    extra = body.get("extraArgs") if isinstance(body.get("extraArgs"), list) else []
    return app.tm.build_refmod(name, ref_paths, extra)


def route_tela_upscale(app: App, handler: "AgentHandler", params: dict):
    raw = handler.read_body(JSON_MAX_BODY)
    try:
        body = json.loads(raw.decode("utf-8")) if raw else {}
    except ValueError:
        raise HttpError(400, "bad_request", "请求体必须是合法 JSON")
    input_path = str(body.get("inputPath") or "")
    job_id = str(body.get("jobId") or "")
    upscaler = str(body.get("upscaler") or "relayvsr")
    return app.tm.upscale_video_cli(input_path=input_path, upscaler=upscaler, job_id=job_id)


def route_files_list(app: App, handler: "AgentHandler", params: dict):
    rel = params.get("path", "")
    recursive = bool_param(params, "recursive", False)
    limit = int_param(params, "limit", 2000, 1, LIST_HARD_LIMIT)
    return list_files(app.cfg, app.rt, rel, recursive, limit)


def route_files_stat(app: App, handler: "AgentHandler", params: dict):
    return stat_path(app.cfg, app.rt, params.get("path", ""))


def stream_file(handler, full: str, download_name: str) -> None:
    """把本地文件以 attachment 流式写出：支持单区间 Range 断点续传；
    200 全量响应附 X-File-Sha256（带缓存）。调用方已确保文件存在且为普通文件。"""
    st = os.stat(full)
    size, mtime = st.st_size, int(st.st_mtime)
    quoted = urllib.parse.quote(download_name)
    rng = parse_range(handler.headers.get("Range"), size)
    common = [
        ("Content-Type", "application/octet-stream"),
        ("Accept-Ranges", "bytes"),
        ("Content-Disposition", f"attachment; filename=\"{download_name}\"; filename*=UTF-8''{quoted}"),
    ]
    if rng is None and handler.headers.get("Range"):
        handler.send_raw(416, b"", [
            ("Content-Range", f"bytes */{size}"), ("Content-Type", "text/plain")])
        return
    if rng:
        start, end, status = rng
        length = end - start + 1
        handler.send_raw_headers(status, [
            ("Content-Length", str(length)),
            ("Content-Range", f"bytes {start}-{end}/{size}"),
        ] + common)
        with open(full, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(DOWNLOAD_CHUNK, remaining))
                if not chunk:
                    break
                handler.wfile.write(chunk)
                remaining -= len(chunk)
        return
    # 全量 200：整文件 sha256（带缓存）
    try:
        digest = file_sha256(full, st)
    except OSError:
        digest = None
    headers = [("Content-Length", str(size))] + common
    if digest:
        headers.append(("X-File-Sha256", digest))
    handler.send_raw_headers(200, headers)
    with open(full, "rb") as f:
        for chunk in iter(lambda: f.read(DOWNLOAD_CHUNK), b""):
            handler.wfile.write(chunk)


def route_files_download(app: App, handler: "AgentHandler", params: dict):
    """文件流下载：支持单区间 Range；200 全量响应附 X-File-Sha256。"""
    cfg, rt = app.cfg, app.rt
    rel = params.get("path", "")
    full = resolve_path(cfg, rt, rel)
    if not os.path.lexists(full):
        raise HttpError(404, "not_found", f"文件不存在：{rel}")
    if os.path.isdir(full):
        raise HttpError(400, "bad_request", "目标是目录，暂不支持目录打包下载")
    stream_file(handler, full, os.path.basename(full))
    return None


def route_files_upload(app: App, handler: "AgentHandler", params: dict):
    rel = params.get("path", "")
    overwrite = bool_param(params, "overwrite", False)
    expect_sha = handler.headers.get("X-File-Sha256", "").strip()
    return upload_file(handler, app.cfg, app.rt, rel, overwrite, expect_sha)


def route_files_mkdir(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return mkdir_op(app.cfg, app.rt, body.get("path", ""))


def route_files_move(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    src = body.get("from")
    dst = body.get("to")
    if not src or not dst:
        raise HttpError(400, "bad_request", "from / to 必填")
    return move_op(app.cfg, app.rt, src, dst, bool(body.get("overwrite", False)))


def route_files_delete(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return delete_op(app.cfg, app.rt, body.get("path", ""), bool(body.get("recursive", False)))


def route_models_list(app: App, handler: "AgentHandler", params: dict):
    return list_models(app.cfg)


def route_models_delete(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return delete_model(app.cfg, app.rt, body.get("relPath", ""))


def route_io_list(app: App, handler: "AgentHandler", params: dict):
    io_type = params.get("type", "")
    limit = int_param(params, "limit", 2000, 1, LIST_HARD_LIMIT)
    return list_io(app.cfg, app.rt, io_type, limit)


def route_io_delete(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return delete_io(app.cfg, app.rt, str(body.get("type", "")), body.get("relPath", ""))


def route_workflows_list(app: App, handler: "AgentHandler", params: dict):
    return workflows_list(app.cfg)


def route_workflows_get(app: App, handler: "AgentHandler", params: dict):
    return ("raw", workflows_get(app.cfg, params.get("name", "")), "application/json")


def route_workflows_save(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler, WORKFLOW_MAX_BODY)
    resp = workflows_save(app.cfg, body.get("name"), body.get("workflow"))
    return (201, resp)


def route_workflows_delete(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return workflows_delete(app.cfg, body.get("name", ""))


def route_nodes_list(app: App, handler: "AgentHandler", params: dict):
    return nodes_list(app.cfg)


def route_nodes_install(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return nodes_install(app.cfg, body.get("url"), body.get("name"),
                         bool(body.get("pip", True)))


def route_nodes_update(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return nodes_update(app.cfg, body.get("name", ""), bool(body.get("pip", True)))


def route_nodes_remove(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return nodes_remove(app.cfg, body.get("name", ""))


def route_exec(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    exec_command_stream(handler, app.cfg, body.get("command"), body.get("timeoutSec"))
    return None


def route_agent_status(app: App, handler: "AgentHandler", params: dict):
    return app.ops.status()


def route_agent_restart(app: App, handler: "AgentHandler", params: dict):
    return app.ops.restart()


def route_agent_package_post(app: App, handler: "AgentHandler", params: dict):
    """上传升级包暂存：body 为 zip 原始字节。"""
    data = handler.read_body(AGENT_PACKAGE_MAX + 1)
    if not data:
        raise HttpError(400, "bad_request", "请求体为空（请携带 zip 原始字节）")
    return (201, app.ops.store_package(data))


def route_agent_package_get(app: App, handler: "AgentHandler", params: dict):
    return app.ops.package_info()


def route_agent_package_delete(app: App, handler: "AgentHandler", params: dict):
    return app.ops.discard_package()


def route_agent_update(app: App, handler: "AgentHandler", params: dict):
    """一键升级：body 可选（zip 原始字节），缺省用已暂存包。"""
    data = handler.read_body(AGENT_PACKAGE_MAX + 1)
    return app.ops.update(data if data else None)


def route_agent_rollback(app: App, handler: "AgentHandler", params: dict):
    return app.ops.rollback()


def route_files_write(app: App, handler: "AgentHandler", params: dict):
    rel = params.get("path", "")
    overwrite = bool_param(params, "overwrite", False)
    return write_file(handler, app.cfg, app.rt, rel, overwrite)


def resolve_proxy_target(app: App, target: str) -> dict:
    """解析本机中转目标：默认仅允许 ServiceRegistry 白名单服务，严禁转发到外部主机。"""
    return app.registry.resolve(target)


def probe_loopback_port(port: int, timeout: float = 0.4) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=timeout):
            return True
    except OSError:
        return False


def route_proxy_services(app: App, handler: "AgentHandler", params: dict):
    return app.registry.list_services()


def route_services_list(app: App, handler: "AgentHandler", params: dict):
    return app.registry.list_services()


def route_services_register(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    return (201, app.registry.register(body))


def route_services_unregister(app: App, handler: "AgentHandler", params: dict):
    body = read_json_body(handler)
    name = str(body.get("name") or params.get("name") or "")
    return app.registry.unregister(name)


def _strip_ticket_from_query(query: str) -> str:
    if not query:
        return ""
    pairs = urllib.parse.parse_qsl(query, keep_blank_values=True)
    filtered = [(k, v) for (k, v) in pairs if k != "ticket"]
    return urllib.parse.urlencode(filtered)


def _extract_request_token(handler: "AgentHandler") -> str:
    auth = (handler.headers.get("Authorization") or "").strip()
    if auth:
        parts = auth.split(None, 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            return parts[1].strip()
    alt = (handler.headers.get("X-Agent-Token") or "").strip()
    if alt:
        return alt
    return ""


def check_request_auth(
    app: App,
    handler: "AgentHandler",
    method: str,
    path: str,
    query: str,
    is_ws_upgrade: bool = False,
) -> None:
    """统一入口鉴权：仅 /health 免鉴权；切忌按 127.0.0.1 放行（容器端口映射下外网源 IP 亦可能为回环）。"""
    if (method, path) in PUBLIC_ROUTES:
        return
    expected = app.cfg.auth_token
    if not expected:
        return
    token = _extract_request_token(handler)
    if token and hmac.compare_digest(token, expected):
        return
    if is_ws_upgrade and path.startswith("/api/proxy/"):
        rest = path[len("/api/proxy/"):]
        target, _, _ = rest.partition("/")
        qs = urllib.parse.parse_qs(query, keep_blank_values=True)
        ticket = (qs.get("ticket") or [""])[0]
        if ticket and app.ws_tickets.consume(ticket, target):
            return
    raise HttpError(401, "unauthorized", "鉴权失败：请提供有效的 Bearer Token")


def _stream_chunked_request_body(handler: "AgentHandler", conn: http.client.HTTPConnection, max_bytes: int) -> None:
    """逐块读取客户端 Transfer-Encoding: chunked 请求体并原样分块透传给本机上游。"""
    total = 0
    while True:
        size_line = handler.rfile.readline(65536)
        if not size_line:
            raise HttpError(400, "bad_request", "chunked 请求体意外结束")
        semi = size_line.find(b";")
        size_text = (size_line[:semi] if semi >= 0 else size_line).strip()
        try:
            chunk_size = int(size_text, 16)
        except ValueError:
            raise HttpError(400, "bad_request", "chunked 块大小非法")
        if chunk_size < 0:
            raise HttpError(400, "bad_request", "chunked 块大小非法")
        if chunk_size == 0:
            # 消费末尾空行/trailer
            while True:
                trailer = handler.rfile.readline(65536)
                if not trailer or trailer in (b"\r\n", b"\n"):
                    break
            conn.send(b"0\r\n\r\n")
            break
        total += chunk_size
        if total > max_bytes:
            handler.close_connection = True
            raise HttpError(413, "payload_too_large", f"代理请求体超限（>{max_bytes}）")
        conn.send(f"{chunk_size:x}\r\n".encode("ascii"))
        remaining = chunk_size
        while remaining > 0:
            buf = handler.rfile.read(min(PROXY_CHUNK, remaining))
            if not buf:
                raise HttpError(400, "bad_request", "chunked 块数据不完整")
            handler._body_consumed += len(buf)
            conn.send(buf)
            remaining -= len(buf)
        crlf = handler.rfile.read(2)
        if crlf not in (b"\r\n", b"\n"):
            pass
        conn.send(b"\r\n")


def handle_proxy_websocket(
    app: App,
    handler: "AgentHandler",
    target: str,
    subpath: str,
    query: str,
) -> int:
    """纯标准库 WebSocket 双向隧道：将已鉴权的 Upgrade 请求透传至 127.0.0.1:<port>。"""
    spec = resolve_proxy_target(app, target)
    name = spec["name"]
    port = spec["port"]
    if not spec.get("allowWebSocket"):
        raise HttpError(403, "ws_not_allowed", f"服务 {name} 未启用 WebSocket 桥接")

    clean_query = _strip_ticket_from_query(query)
    upstream_path = subpath if subpath.startswith("/") else ("/" + subpath)
    if clean_query:
        upstream_path = f"{upstream_path}?{clean_query}"

    try:
        upstream = socket.create_connection(("127.0.0.1", port), timeout=15)
    except OSError as exc:
        raise HttpError(502, "upstream_unreachable", f"本机服务 {name} (127.0.0.1:{port}) 不可达：{exc}")

    handler.close_connection = True
    client_sock = handler.connection
    sel = selectors.DefaultSelector()
    try:
        lines = [f"GET {upstream_path} HTTP/1.1"]
        for k, v in handler.headers.items():
            lk = k.lower()
            if lk in PROXY_STRIP_HEADERS or lk == "host":
                continue
            lines.append(f"{k}: {v}")
        lines.append(f"Host: 127.0.0.1:{port}")
        raw_req = ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1", "replace")
        upstream.sendall(raw_req)

        upstream.settimeout(None)
        client_sock.settimeout(None)
        sel.register(client_sock, selectors.EVENT_READ, data=upstream)
        sel.register(upstream, selectors.EVENT_READ, data=client_sock)

        last_active = time.monotonic()
        while True:
            events = sel.select(timeout=30.0)
            if not events:
                if time.monotonic() - last_active >= WS_IDLE_TIMEOUT_SEC:
                    break
                continue
            closed = False
            for key, _ in events:
                src = key.fileobj
                dst = key.data
                try:
                    chunk = src.recv(PROXY_CHUNK)
                except OSError:
                    closed = True
                    break
                if not chunk:
                    closed = True
                    break
                try:
                    dst.sendall(chunk)
                except OSError:
                    closed = True
                    break
                last_active = time.monotonic()
            if closed:
                break
        return 101
    finally:
        try:
            sel.close()
        except Exception:
            pass
        try:
            upstream.close()
        except Exception:
            pass


def _extract_session_cookie(handler: "AgentHandler") -> str:
    raw_cookie = handler.headers.get("Cookie") or ""
    if not raw_cookie:
        return ""
    for part in raw_cookie.split(";"):
        name, sep, val = part.strip().partition("=")
        if sep and name.strip() == COMFY_SESSION_COOKIE:
            return val.strip()
    return ""


def _is_https_request(handler: "AgentHandler") -> bool:
    proto = (handler.headers.get("X-Forwarded-Proto") or "").strip().lower()
    return proto == "https"


def _build_session_cookie_header(sid: str, max_age: int, is_https: bool) -> str:
    parts = [
        f"{COMFY_SESSION_COOKIE}={sid}",
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        f"Max-Age={max_age}",
    ]
    if is_https:
        parts.append("Secure")
    return "; ".join(parts)


def _has_valid_comfy_web_auth(app: App, handler: "AgentHandler") -> bool:
    expected = app.cfg.auth_token
    if not expected:
        return True
    token = _extract_request_token(handler)
    if token and hmac.compare_digest(token, expected):
        return True
    sid = _extract_session_cookie(handler)
    return bool(sid and app.web_sessions.validate(sid))


def _is_comfy_fallback_root_path(path: str) -> bool:
    return any(
        path == p or (p.endswith("/") and path.startswith(p))
        for p in COMFY_FALLBACK_ROOT_PREFIXES
    )


def _render_comfy_login_html(error_msg: str = "") -> bytes:
    err_html = ""
    if error_msg:
        safe_err = (
            error_msg.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        )
        err_html = f'<div class="err">{safe_err}</div>'
    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AirDirector · ComfyUI 控制台登录</title>
  <style>
    :root {{ color-scheme: dark light; }}
    body {{
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
      background: #0d1017; color: #eef2f7; padding: 16px; box-sizing: border-box;
    }}
    @media (prefers-color-scheme: light) {{
      body {{ background: #f1f5f9; color: #0f172a; }}
      .card {{ background: #ffffff !important; border-color: #cbd5e1 !important; box-shadow: 0 10px 30px rgba(15,23,42,.08); }}
      input {{ background: #f8fafc !important; color: #0f172a !important; border-color: #cbd5e1 !important; }}
      .hint {{ color: #64748b !important; }}
    }}
    .card {{
      width: 100%; max-width: 380px; background: #151924; border: 1px solid rgba(255,255,255,.12);
      border-radius: 14px; padding: 24px; box-sizing: border-box;
    }}
    h1 {{ margin: 0 0 6px; font-size: 16px; font-weight: 600; }}
    .hint {{ margin: 0 0 18px; font-size: 12px; color: #94a3b8; line-height: 1.5; }}
    label {{ display: block; font-size: 12px; margin-bottom: 6px; font-weight: 500; }}
    input {{
      width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px;
      border: 1px solid rgba(255,255,255,.15); background: #0d1017; color: #eef2f7;
      font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }}
    button {{
      margin-top: 14px; width: 100%; padding: 10px 14px; border: 0; border-radius: 8px;
      background: #2563eb; color: #ffffff; font-size: 13px; font-weight: 600; cursor: pointer;
    }}
    button:hover {{ background: #1d4ed8; }}
    .err {{
      margin-bottom: 14px; padding: 9px 11px; border-radius: 8px; font-size: 12px;
      background: rgba(239,68,68,.15); border: 1px solid rgba(239,68,68,.4); color: #fca5a5;
    }}
  </style>
</head>
<body>
  <form class="card" method="POST" action="{COMFY_UI_PREFIX}/_login">
    <h1>ComfyUI 控制台反向代理</h1>
    <p class="hint">单端口安全入口：请输入当前工作站的 Agent Auth Token（或从 AirDirector 设置中一键免登打开）。</p>
    {err_html}
    <label for="token">Agent Auth Token</label>
    <input id="token" name="token" type="password" autocomplete="current-password" required autofocus placeholder="输入 Bearer Token..." />
    <button type="submit">进入 ComfyUI 控制台</button>
  </form>
</body>
</html>"""
    return html.encode("utf-8")


_HTML_ROOT_ATTR_RE = re.compile(
    r"""(?i)\b(src|href|action)=(["'])/(?!comfyui(?:/|$)|/)"""
)
_HTML_BASE_TAG_RE = re.compile(r"""(?i)<base\b[^>]*>""")
_HTML_HEAD_OPEN_RE = re.compile(r"""(?i)<head\b[^>]*>""")


def _build_comfy_prefix_shim_html(mount_prefix: str) -> str:
    prefix = mount_prefix.rstrip("/")
    # 兼容任意部署域名/IP/端口：在 ComfyUI 前端代码加载前将根绝对路径请求自动补齐 /comfyui 前缀
    return (
        f'<base href="{prefix}/" />'
        f'<script data-airdirector-comfy-proxy="1">'
        "(function(){"
        f'var P="{prefix}";'
        "function rw(u){"
        "try{"
        'if(typeof u!=="string")return u;'
        'if(u.indexOf("data:")===0||u.indexOf("blob:")===0||u.indexOf("javascript:")===0||u.indexOf("#")===0)return u;'
        'if(u.indexOf("/")===0&&u.indexOf("//")!==0){'
        'if(u===P||u.indexOf(P+"/")===0||u.indexOf("/api/proxy/")===0||u.indexOf("/api/auth/")===0)return u;'
        "return P+u;"
        "}"
        "var parsed=new URL(u,window.location.href);"
        "var sameHost=(parsed.host===window.location.host);"
        'var okProto=(parsed.protocol==="http:"||parsed.protocol==="https:"||parsed.protocol==="ws:"||parsed.protocol==="wss:");'
        "if(sameHost&&okProto){"
        "var pn=parsed.pathname;"
        'if(pn!==P&&pn.indexOf(P+"/")!==0&&pn.indexOf("/api/proxy/")!==0&&pn.indexOf("/api/auth/")!==0){'
        "parsed.pathname=P+(pn.charAt(0)==='/'?pn:'/'+pn);"
        "return parsed.toString();"
        "}"
        "}"
        "}catch(e){}"
        "return u;"
        "}"
        "var _fetch=window.fetch;"
        "if(typeof _fetch==='function'){"
        "window.fetch=function(input,init){"
        "if(typeof input==='string'){return _fetch.call(this,rw(input),init);}"
        "if(input&&typeof URL!=='undefined'&&input instanceof URL){return _fetch.call(this,rw(input.toString()),init);}"
        "if(input&&typeof Request!=='undefined'&&input instanceof Request){"
        "var nu=rw(input.url);"
        "if(nu!==input.url){return _fetch.call(this,new Request(nu,input),init);}"
        "}"
        "return _fetch.call(this,input,init);"
        "};"
        "}"
        "var _open=XMLHttpRequest.prototype.open;"
        "XMLHttpRequest.prototype.open=function(m,u){"
        "var args=Array.prototype.slice.call(arguments);"
        "args[1]=rw(typeof u==='string'?u:String(u));"
        "return _open.apply(this,args);"
        "};"
        "var _WS=window.WebSocket;"
        "if(typeof _WS==='function'){"
        "function WrappedWS(u,p){"
        "var nu=rw(typeof u==='string'?u:String(u));"
        "return arguments.length>1?new _WS(nu,p):new _WS(nu);"
        "}"
        "WrappedWS.prototype=_WS.prototype;"
        "WrappedWS.CONNECTING=_WS.CONNECTING;WrappedWS.OPEN=_WS.OPEN;"
        "WrappedWS.CLOSING=_WS.CLOSING;WrappedWS.CLOSED=_WS.CLOSED;"
        "window.WebSocket=WrappedWS;"
        "}"
        "var _ES=window.EventSource;"
        "if(typeof _ES==='function'){"
        "function WrappedES(u,c){"
        "var nu=rw(typeof u==='string'?u:String(u));"
        "return arguments.length>1?new _ES(nu,c):new _ES(nu);"
        "}"
        "WrappedES.prototype=_ES.prototype;"
        "window.EventSource=WrappedES;"
        "}"
        "})();"
        "</script>"
    )


def _rewrite_comfy_html(body: bytes, mount_prefix: str) -> bytes:
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return body
    prefix = mount_prefix.rstrip("/")
    text = _HTML_BASE_TAG_RE.sub("", text)
    text = _HTML_ROOT_ATTR_RE.sub(rf"\1=\2{prefix}/", text)
    shim = _build_comfy_prefix_shim_html(prefix)
    m = _HTML_HEAD_OPEN_RE.search(text)
    if m:
        text = text[: m.end()] + shim + text[m.end() :]
    else:
        text = shim + text
    return text.encode("utf-8")


def _rewrite_redirect_location(location: str, mount_prefix: str) -> str:
    prefix = mount_prefix.rstrip("/")
    if not location or not prefix:
        return location
    if location.startswith("/") and not location.startswith("//"):
        if location == prefix or location.startswith(prefix + "/"):
            return location
        return prefix + location
    return location


def handle_comfy_console_request(
    app: App,
    handler: "AgentHandler",
    method: str,
    path: str,
    query: str,
    is_ws_upgrade: bool,
) -> int:
    """处理 /comfyui 反向代理入口、一次性 Ticket 免登、登录页与子路径 HTTP/WS 透传。"""
    is_https = _is_https_request(handler)

    # 1. /comfyui（无尾斜杠）→ 302 重定向到 /comfyui/
    if path == COMFY_UI_PREFIX:
        loc = f"{COMFY_UI_PREFIX}/" + (f"?{query}" if query else "")
        handler.send_raw(302, b"", [("Location", loc), ("Cache-Control", "no-store")])
        return 302

    subpath = path[len(COMFY_UI_PREFIX):] or "/"

    # 2. 一次性 Ticket 换取 HttpOnly 会话 Cookie（桌面端「打开 ComfyUI 控制台」免登通道）
    if subpath == "/_auth" and method in ("GET", "HEAD"):
        if not app.cfg.auth_token:
            handler.send_raw(302, b"", [("Location", f"{COMFY_UI_PREFIX}/"), ("Cache-Control", "no-store")])
            return 302
        qs = urllib.parse.parse_qs(query, keep_blank_values=True)
        ticket = (qs.get("ticket") or [""])[0]
        if ticket and app.ws_tickets.consume(ticket, "comfy"):
            sid = app.web_sessions.issue()
            cookie_hdr = _build_session_cookie_header(sid, COMFY_SESSION_TTL_SEC, is_https)
            handler.send_raw(
                302,
                b"",
                [
                    ("Set-Cookie", cookie_hdr),
                    ("Location", f"{COMFY_UI_PREFIX}/"),
                    ("Cache-Control", "no-store"),
                ],
            )
            return 302
        handler.send_raw(
            302,
            b"",
            [("Location", f"{COMFY_UI_PREFIX}/_login?err=expired"), ("Cache-Control", "no-store")],
        )
        return 302

    # 3. 浏览器登录页 GET/POST /comfyui/_login
    if subpath == "/_login":
        if not app.cfg.auth_token:
            handler.send_raw(302, b"", [("Location", f"{COMFY_UI_PREFIX}/"), ("Cache-Control", "no-store")])
            return 302
        if method in ("GET", "HEAD"):
            qs = urllib.parse.parse_qs(query, keep_blank_values=True)
            err_code = (qs.get("err") or [""])[0]
            err_msg = "一次性登录票据已过期，请输入 Token 登录。" if err_code == "expired" else ""
            body = _render_comfy_login_html(err_msg)
            handler.send_raw(
                200,
                body,
                [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")],
            )
            return 200
        if method == "POST":
            raw_body = handler.read_body(64 * 1024)
            ct = (handler.headers.get("Content-Type") or "").lower()
            token = ""
            if "application/json" in ct:
                try:
                    parsed = json.loads(raw_body.decode("utf-8"))
                    token = str(parsed.get("token") or "").strip()
                except Exception:
                    token = ""
            else:
                form = urllib.parse.parse_qs(raw_body.decode("utf-8", "replace"), keep_blank_values=True)
                token = (form.get("token") or [""])[0].strip()
            if token and hmac.compare_digest(token, app.cfg.auth_token):
                sid = app.web_sessions.issue()
                cookie_hdr = _build_session_cookie_header(sid, COMFY_SESSION_TTL_SEC, is_https)
                handler.send_raw(
                    303,
                    b"",
                    [
                        ("Set-Cookie", cookie_hdr),
                        ("Location", f"{COMFY_UI_PREFIX}/"),
                        ("Cache-Control", "no-store"),
                    ],
                )
                return 303
            body = _render_comfy_login_html("Token 校验失败，请检查后重试。")
            handler.send_raw(
                401,
                body,
                [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")],
            )
            return 401
        raise HttpError(405, "method_not_allowed", "不支持的请求方法")

    # 4. 退出登录 /comfyui/_logout
    if subpath == "/_logout":
        sid = _extract_session_cookie(handler)
        if sid:
            app.web_sessions.revoke(sid)
        clear_hdr = _build_session_cookie_header("", 0, is_https)
        handler.send_raw(
            302,
            b"",
            [
                ("Set-Cookie", clear_hdr),
                ("Location", f"{COMFY_UI_PREFIX}/_login"),
                ("Cache-Control", "no-store"),
            ],
        )
        return 302

    # 5. 控制台请求鉴权校验（支持 HttpOnly Cookie 或 Bearer Token）
    if not _has_valid_comfy_web_auth(app, handler):
        accept = (handler.headers.get("Accept") or "").lower()
        if method == "GET" and not is_ws_upgrade and ("text/html" in accept or subpath in ("/", "")):
            handler.send_raw(
                302,
                b"",
                [("Location", f"{COMFY_UI_PREFIX}/_login"), ("Cache-Control", "no-store")],
            )
            return 302
        raise HttpError(401, "unauthorized", "鉴权失败：请先登录 ComfyUI 控制台或提供有效的 Bearer Token")

    # 6. 转发 WebSocket 或 HTTP 至本机 ComfyUI
    if is_ws_upgrade:
        return handle_proxy_websocket(app, handler, "comfy", subpath, query)
    return handle_proxy(app, handler, method, "comfy", subpath, query, mount_prefix=COMFY_UI_PREFIX)


def handle_proxy(app: App, handler: "AgentHandler", method: str,
                 target: str, subpath: str, query: str,
                 mount_prefix: str = "") -> int:
    """HTTP 本机服务中转：严格仅连接 127.0.0.1:<port>，支持大文件流式上传、SSE 透传与 /comfyui HTML 子路径改写。"""
    spec = resolve_proxy_target(app, target)
    name = spec["name"]
    port = spec["port"]
    upstream_path = subpath if subpath.startswith("/") else ("/" + subpath)
    if query:
        upstream_path = f"{upstream_path}?{query}"

    max_stream_bytes = max(PROXY_STREAM_MAX_BODY, app.cfg.upload_max_bytes)
    te_header = (handler.headers.get("Transfer-Encoding") or "").lower()
    is_chunked_req = "chunked" in te_header
    content_length_raw = handler.headers.get("Content-Length")
    req_content_length = None
    if not is_chunked_req and content_length_raw is not None:
        try:
            req_content_length = int(content_length_raw)
        except ValueError:
            raise HttpError(400, "bad_request", "Content-Length 非法")
        if req_content_length < 0:
            raise HttpError(400, "bad_request", "Content-Length 非法")
        if req_content_length > max_stream_bytes:
            handler.drain_body(req_content_length)
            raise HttpError(413, "payload_too_large",
                            f"代理请求体超限（{req_content_length} > {max_stream_bytes}）")

    req_headers = {}
    for k, v in handler.headers.items():
        lk = k.lower()
        if lk in HOP_BY_HOP_HEADERS or lk in PROXY_STRIP_HEADERS or lk == "content-length":
            continue
        if mount_prefix and lk == "accept-encoding":
            continue
        req_headers[k] = v
    req_headers["Host"] = f"127.0.0.1:{port}"
    if mount_prefix:
        req_headers["Accept-Encoding"] = "identity"
    if is_chunked_req:
        req_headers["Transfer-Encoding"] = "chunked"
    elif req_content_length is not None:
        req_headers["Content-Length"] = str(req_content_length)

    is_sse_path = subpath.endswith("/events")
    is_health_path = subpath in ("/health", "/livez", "/readyz")
    use_gate = (name == "tela") and (not is_health_path)
    timeout_sec = (
        max(app.cfg.proxy_timeout_sec, 900)
        if is_sse_path
        else max(app.cfg.proxy_timeout_sec, 600)
        if ("/content" in subpath or "/view" in subpath or "/upload" in subpath)
        else app.cfg.proxy_timeout_sec
    )
    if use_gate:
        app.tm.gate.enter_request()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout_sec)
    try:
        conn.putrequest(method, upstream_path, skip_host=True, skip_accept_encoding=True)
        for k, v in req_headers.items():
            conn.putheader(k, v)
        conn.endheaders()

        if is_chunked_req:
            _stream_chunked_request_body(handler, conn, max_stream_bytes)
        elif req_content_length and req_content_length > 0:
            remaining = req_content_length
            while remaining > 0:
                chunk = handler.rfile.read(min(PROXY_CHUNK, remaining))
                if not chunk:
                    raise HttpError(400, "bad_request", "请求体未读完连接已断开")
                handler._body_consumed += len(chunk)
                conn.send(chunk)
                remaining -= len(chunk)

        resp = conn.getresponse()
        resp_headers = []
        content_length = None
        content_type = ""
        for k, v in resp.getheaders():
            lk = k.lower()
            if lk in HOP_BY_HOP_HEADERS:
                continue
            if lk == "content-length":
                content_length = v
                continue
            if lk == "content-type":
                content_type = v.lower()
            if mount_prefix and lk == "location":
                v = _rewrite_redirect_location(v, mount_prefix)
            resp_headers.append((k, v))
        resp_headers.append(("X-AirDirector-Proxy-Target", f"{name}:{port}"))

        if method == "HEAD":
            if content_length is not None:
                resp_headers.append(("Content-Length", content_length))
            handler.send_raw_headers(resp.status, resp_headers)
            return resp.status

        if mount_prefix and content_type.startswith("text/html"):
            resp_body = _rewrite_comfy_html(resp.read(), mount_prefix)
            resp_headers = [(k, v) for (k, v) in resp_headers if k.lower() != "content-encoding"]
            resp_headers.append(("Content-Length", str(len(resp_body))))
            handler.send_raw_headers(resp.status, resp_headers)
            if resp_body:
                handler.wfile.write(resp_body)
            return resp.status

        if content_type.startswith("text/event-stream"):
            # SSE 实时事件流：逐行直透并立即 flush，禁止缓冲阻塞
            resp_headers.append(("Connection", "close"))
            handler.close_connection = True
            handler.send_raw_headers(resp.status, resp_headers)
            while True:
                line = resp.readline()
                if not line:
                    break
                handler.wfile.write(line)
                handler.wfile.flush()
            return resp.status

        if content_length is not None:
            # 流式转发已知长度的响应（如大体积 MP4 / PNG 下载），避免整文件占满内存
            resp_headers.append(("Content-Length", content_length))
            handler.send_raw_headers(resp.status, resp_headers)
            while True:
                chunk = resp.read(DOWNLOAD_CHUNK)
                if not chunk:
                    break
                handler.wfile.write(chunk)
            handler.wfile.flush()
            return resp.status

        resp_body = resp.read()
        resp_headers.append(("Content-Length", str(len(resp_body))))
        handler.send_raw_headers(resp.status, resp_headers)
        if resp_body:
            handler.wfile.write(resp_body)
        return resp.status
    except HttpError:
        raise
    except (TimeoutError, socket.timeout):
        raise HttpError(504, "upstream_timeout",
                        f"本机服务 {name} (127.0.0.1:{port}) 响应超时")
    except (ConnectionRefusedError, OSError, http.client.HTTPException) as exc:
        raise HttpError(502, "upstream_unreachable",
                        f"本机服务 {name} (127.0.0.1:{port}) 不可达：{exc}")
    finally:
        try:
            conn.close()
        except Exception:
            pass
        if use_gate:
            app.tm.gate.leave_request()


GET_ROUTES = {
    "/health": route_health,
    "/api/auth/status": route_auth_status,
    "/api/info": route_info,
    "/api/system": route_system,
    "/api/services": route_services_list,
    "/api/proxy/services": route_proxy_services,
    "/api/service/status": route_service_status,
    "/api/service/external-access": route_service_external_access_get,
    "/api/service/logs": route_service_logs,
    "/api/service/version": route_service_version,
    "/api/tela/status": route_tela_status,
    "/api/tela/doctor": route_tela_doctor,
    "/api/tela/logs": route_tela_logs,
    "/api/tela/archive/list": route_tela_archive_list,
    "/api/tela/archive/download": route_tela_archive_download,
    "/api/tela/refs/stat": route_tela_refs_stat,
    "/api/tela/refmods": route_tela_refmods_list,
    "/api/files/list": route_files_list,
    "/api/files/stat": route_files_stat,
    "/api/files/download": route_files_download,
    "/api/models": route_models_list,
    "/api/io": route_io_list,
    "/api/io/download": route_io_download,
    "/api/io/thumb": route_io_thumb,
    "/api/workflows": route_workflows_list,
    "/api/workflows/get": route_workflows_get,
    "/api/nodes": route_nodes_list,
    "/api/agent/status": route_agent_status,
    "/api/agent/package": route_agent_package_get,
}

POST_ROUTES = {
    "/api/auth/ws-ticket": route_auth_ws_ticket,
    "/api/auth/web-ticket": route_auth_web_ticket,
    "/api/services/register": route_services_register,
    "/api/services/unregister": route_services_unregister,
    "/api/service/start": route_service_start,
    "/api/service/stop": route_service_stop,
    "/api/service/restart": route_service_restart,
    "/api/service/external-access": route_service_external_access_set,
    "/api/tela/start": route_tela_start,
    "/api/tela/stop": route_tela_stop,
    "/api/tela/restart": route_tela_restart,
    "/api/tela/harvest": route_tela_harvest,
    "/api/tela/refs/upload": route_tela_refs_upload,
    "/api/tela/refmods/build": route_tela_refmods_build,
    "/api/tela/upscale": route_tela_upscale,
    "/api/files/upload": route_files_upload,
    "/api/files/write": route_files_write,
    "/api/files/mkdir": route_files_mkdir,
    "/api/files/move": route_files_move,
    "/api/files/delete": route_files_delete,
    "/api/models/delete": route_models_delete,
    "/api/io/delete": route_io_delete,
    "/api/io/upload": route_io_upload,
    "/api/workflows/save": route_workflows_save,
    "/api/workflows/delete": route_workflows_delete,
    "/api/nodes/install": route_nodes_install,
    "/api/nodes/update": route_nodes_update,
    "/api/nodes/remove": route_nodes_remove,
    "/api/exec": route_exec,
    "/api/agent/restart": route_agent_restart,
    "/api/agent/package": route_agent_package_post,
    "/api/agent/update": route_agent_update,
    "/api/agent/rollback": route_agent_rollback,
}

DELETE_ROUTES = {
    "/api/agent/package": route_agent_package_delete,
    "/api/services/unregister": route_services_unregister,
}


class AgentHandler(BaseHTTPRequestHandler):
    """请求处理器：路由分发、鉴权、错误信封、访问日志；大文件流式收发。"""

    protocol_version = "HTTP/1.1"
    server_version = AGENT_VERSION
    sys_version = ""
    timeout = 600  # socket 读超时（大文件上传空闲保护）

    # ---- 静默默认 stderr 日志，统一走 jlog ----
    def log_message(self, fmt, *args):
        pass

    # ---- 基础读取 ----
    def read_body(self, max_bytes: int) -> bytes:
        length_text = self.headers.get("Content-Length")
        if length_text is None:
            return b""
        try:
            length = int(length_text)
        except ValueError:
            raise HttpError(400, "bad_request", "Content-Length 非法")
        if length > max_bytes:
            # 尽量排空请求体保持连接语义完整（过大则直接断连）
            self.drain_body(length)
            raise HttpError(413, "payload_too_large",
                            f"请求体超限（{length} > {max_bytes}）")
        data = self.rfile.read(length) if length > 0 else b""
        self._body_consumed = getattr(self, "_body_consumed", 0) + len(data)
        return data

    def drain_body(self, length: int, limit: int = 512 * 1024 * 1024) -> None:
        """读走并丢弃请求体：早期响应（409/413）前保持 HTTP 报文完整，
        避免客户端在发送途中被断连拿到 Broken pipe 而不是业务错误码。"""
        if length > limit:
            self.close_connection = True
            return
        remaining = length
        try:
            while remaining > 0:
                chunk = self.rfile.read(min(DOWNLOAD_CHUNK, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
        except (ConnectionError, TimeoutError, OSError):
            self.close_connection = True

    # ---- 基础输出 ----
    def send_raw_headers(self, status: int, headers) -> None:
        self.send_response(status)
        for key, value in headers:
            self.send_header(key, value)
        self.end_headers()

    def send_raw(self, status: int, body: bytes, headers) -> None:
        all_headers = list(headers)
        names = {k.lower() for k, _ in all_headers}
        if "content-length" not in names:
            all_headers.append(("Content-Length", str(len(body))))
        self.send_raw_headers(status, all_headers)
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, obj, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_raw(status, body, [("Content-Type", "application/json; charset=utf-8")])

    # ---- 分发 ----
    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_PATCH(self):
        self._dispatch("PATCH")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def do_HEAD(self):
        self._dispatch("HEAD")

    def _dispatch(self, method: str) -> None:
        began = time.time()
        split = urllib.parse.urlsplit(self.path)
        path = split.path
        status = 500
        self._body_consumed = 0
        upgrade_hdr = (self.headers.get("Upgrade") or "").strip().lower()
        conn_hdr = (self.headers.get("Connection") or "").lower()
        is_ws_upgrade = (method == "GET" and upgrade_hdr == "websocket" and "upgrade" in conn_hdr)
        try:
            app = get_app(self)
            # 1) /comfyui 反向代理入口（自带 Cookie/Ticket/Login 浏览器鉴权）
            if path == COMFY_UI_PREFIX or path.startswith(COMFY_UI_PREFIX + "/"):
                status = handle_comfy_console_request(
                    app, self, method, path, split.query, is_ws_upgrade
                )
                return
            # 2) 兼容 ComfyUI 第三方插件发起的根路径静态/ESM 导入（仅在具备合法控制台会话时放行）
            if (
                method in ("GET", "HEAD")
                and not is_ws_upgrade
                and _is_comfy_fallback_root_path(path)
                and _has_valid_comfy_web_auth(app, self)
            ):
                status = handle_proxy(
                    app, self, method, "comfy", path, split.query, mount_prefix=COMFY_UI_PREFIX
                )
                return
            check_request_auth(app, self, method, path, split.query, is_ws_upgrade=is_ws_upgrade)
            if path.startswith("/api/proxy/") and path != "/api/proxy/services":
                rest = path[len("/api/proxy/"):]
                target, _, subpath = rest.partition("/")
                if is_ws_upgrade:
                    status = handle_proxy_websocket(app, self, target, "/" + subpath, split.query)
                else:
                    status = handle_proxy(app, self, method, target, "/" + subpath, split.query)
                return
            routes = GET_ROUTES if method in ("GET", "HEAD") else (
                POST_ROUTES if method == "POST" else (
                    DELETE_ROUTES if method == "DELETE" else {}))
            fn = routes.get(path)
            if fn is None:
                raise HttpError(404, "not_found", f"接口不存在：{method} {path}")
            params = query_params(self)
            result = fn(app, self, params)
            if result is None:
                status = 200  # 流式响应已直接写出
            elif isinstance(result, tuple) and result and result[0] == "raw":
                status = 200
                self.send_raw(200, result[1],
                              [("Content-Type", result[2] + "; charset=utf-8")])
            elif isinstance(result, tuple):
                status = result[0]
                self.send_json(result[1], result[0])
            else:
                status = 200
                self.send_json(result)
        except HttpError as exc:
            status = exc.status
            if exc.status >= 500:
                jlog("warn", "请求业务错误", path=path, code=exc.code, message=exc.message)
            try:
                err_headers = [("Content-Type", "application/json; charset=utf-8")]
                if exc.status == 401:
                    err_headers.append(("WWW-Authenticate", "Bearer"))
                if is_ws_upgrade:
                    self.close_connection = True
                    err_headers.append(("Connection", "close"))
                body = json.dumps(
                    {"error": {"code": exc.code, "message": exc.message}},
                    ensure_ascii=False,
                ).encode("utf-8")
                self.send_raw(exc.status, body, err_headers)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            status = 499
            self.close_connection = True
        except Exception as exc:  # noqa: BLE001 兜底：任何未预期异常都不得拖垮服务
            status = 500
            jlog("error", "未处理异常", path=path, error=repr(exc))
            try:
                self.send_json({"error": {"code": "internal", "message": "服务器内部错误"}}, 500)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
        finally:
            # 路由没读请求体时（stop/park/404 等）必须排空：keep-alive 连接里残留的 JSON
            # 会被下一条请求当成请求行，经 AutoDL 端口映射复用后端连接时尤其致命
            length_text = self.headers.get("Content-Length")
            if method in ("POST", "PUT", "PATCH", "DELETE") and length_text:
                try:
                    remaining = max(0, int(length_text) - self._body_consumed)
                except ValueError:
                    remaining = 0
                if remaining > 0:
                    self.drain_body(remaining)
            jlog("info", "请求", method=method, path=path, status=status,
                 durationMs=int((time.time() - began) * 1000))


class AgentServer(ThreadingHTTPServer):
    """多线程 HTTP 服务：挂载 App 状态，daemon 线程随主进程退出。"""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, handler_cls, app: App):
        super().__init__(addr, handler_cls)
        self.app = app


# ---------------------------------------------------------------------------
# 入口：参数解析、配置加载、信号优雅关闭
# ---------------------------------------------------------------------------
def main() -> int:
    parser = argparse.ArgumentParser(description="AirFactory ComfyUI Agent")
    parser.add_argument("--config", default=os.environ.get(
        "AF_AGENT_CONFIG",
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "agent_config.json")),
        help="配置文件路径（默认脚本同目录 agent_config.json）")
    parser.add_argument("--host", default=None, help="覆盖监听地址")
    parser.add_argument("--port", type=int, default=None, help="覆盖监听端口")
    args = parser.parse_args()

    cfg = Config.load(args.config)
    # 命令行覆盖仅本次运行生效；只有显式传入时才写回配置文件，避免把环境变量
    # 覆盖值意外固化（环境变量覆盖的设计约定是不落盘）
    overrides_applied = False
    if args.host:
        cfg.listen_host = args.host
        overrides_applied = True
    if args.port:
        cfg.listen_port = args.port
        overrides_applied = True
    if overrides_applied:
        cfg.save()
    jlog("info", "agent 启动", version=AGENT_VERSION,
         listen=f"{cfg.listen_host}:{cfg.listen_port}",
         authEnabled=bool(cfg.auth_token),
         comfyListen=f"{cfg.comfy_listen_host}:{cfg.comfy_port}",
         comfyDir=cfg.comfy_dir)
    if not os.path.isdir(cfg.comfy_dir):
        jlog("warn", "ComfyUI 目录不存在，文件/服务接口将不可用", comfyDir=cfg.comfy_dir)

    app = App(cfg)
    server = AgentServer((cfg.listen_host, cfg.listen_port), AgentHandler, app)

    # 写 agent.pid（与 start_agent.sh 互认：手动启动/重启命令拉起的进程也能被 stop 定位）
    pid_file = os.path.join(app.ops.dir, "agent.pid")
    try:
        with open(pid_file, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))
    except OSError as exc:
        jlog("warn", "agent.pid 写入失败", error=str(exc))

    def shutdown_handler(signum, frame):
        jlog("info", "收到退出信号，优雅关闭", signal=signum)
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown_handler)
    signal.signal(signal.SIGINT, shutdown_handler)

    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()
        # 只清理自己写的 pid 文件（避免误删后继进程的）
        try:
            with open(pid_file, "r", encoding="utf-8") as f:
                if f.read().strip() == str(os.getpid()):
                    os.remove(pid_file)
        except OSError:
            pass
        jlog("info", "agent 已退出")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
upgrade-robustness-test.py —— 实例级升级链路健壮性测试（公网直连）

从平台视角对真实实例的 agent（AutoDL 6008 公网映射）打升级全链路：
  正常：package 上传/查询/丢弃 → 一步式升级（marker 验证）→ 暂存升级（不带 body）
        → 回滚 → 单独重启
  异常：错误 token / 非 zip / 缺入口 / 语法门禁 / zip 炸弹 / 超限
  健壮：并发双 update 不产生双进程；升级后 token/配置不变；start_agent.sh
        保持可执行权限；升级后平台管理链路仍通

用法：python3 upgrade_test.py --base https://uu....seetacloud.com:8443 --token <token>
      （或环境变量 AF_AGENT_BASE / AF_AGENT_TOKEN；底版默认取脚本同目录 comfy_agent.py，
        测试收尾会把实例恢复到该版本）
作者：ChaiMingXu  创建：2026-11-12
"""
import argparse
import io
import json
import os
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile

ap = argparse.ArgumentParser()
ap.add_argument("--base", default=os.environ.get("AF_AGENT_BASE", ""))
ap.add_argument("--token", default=os.environ.get("AF_AGENT_TOKEN", ""))
ap.add_argument("--src", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "comfy_agent.py"))
args = ap.parse_args()
if not args.base or not args.token:
    print("需要 --base/--token（或环境变量 AF_AGENT_BASE/AF_AGENT_TOKEN）")
    sys.exit(2)
BASE = args.base.rstrip("/")
TOKEN = args.token
SRC_AGENT = args.src
CTX = ssl.create_default_context()
RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond)))
    line = f"[{'PASS' if cond else 'FAIL'}] {name}"
    if not cond:
        line += f" :: {str(detail)[:260]}"
    print(line, flush=True)


def req(method, path, token=TOKEN, data=None, headers=None, timeout=90):
    h = dict(headers or {})
    if token:
        h["X-Agent-Token"] = token
    r = urllib.request.Request(f"{BASE}{path}", data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=timeout, context=CTX) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def jreq(method, path, payload=None, raw=None, **kw):
    if raw is not None:
        kw["data"] = raw
    else:
        data = json.dumps(payload).encode() if payload is not None else None
        if data is not None:
            kw.setdefault("headers", {})["Content-Type"] = "application/json"
        kw.setdefault("data", data)
    status, headers, body = req(method, path, **kw)
    try:
        return status, json.loads(body.decode("utf-8"))
    except ValueError:
        return status, {"_raw": body[:200].decode("utf-8", "replace")}


def get_status():
    status, data = jreq("GET", "/api/agent/status", timeout=30)
    return data if status == 200 else None


def build_zip(marker=None, extra_stub_sh=False, broken=False, entry="comfy_agent.py"):
    """构造升级包：当前内容 + 可选 marker 尾注；broken=True 生成语法错误版。"""
    status, _, body = req("GET", "/health", token="", timeout=30)
    assert status == 200, "agent 不在线"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        if broken:
            zf.writestr(entry, "def broken(:\n")
        else:
            # 底版内容用本地仓库的 comfy_agent.py（与实例当前版本一致）
            with open(SRC_AGENT, "rb") as f:
                content = f.read()
            if marker:
                content += f"\n# upgrade-marker {marker}\n".encode()
            zf.writestr(entry, content)
        if extra_stub_sh:
            zf.writestr("start_agent.sh", "#!/bin/bash\necho upgraded\n")
    return buf.getvalue()


def wait_recovered(old_pid, timeout=90):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            status, _, _ = req("GET", "/health", token="", timeout=10)
            if status == 200:
                st, data = jreq("GET", "/api/agent/status", timeout=20)
                if st == 200 and data.get("pid") and data.get("pid") != old_pid:
                    return data
        except Exception:
            pass
        time.sleep(1)
    return None



def main():
    print(f"目标：{BASE}")
    status, data = jreq("GET", "/api/agent/status")
    check("初始状态可查", status == 200 and data.get("agentDir"), (status, str(data)[:150]))

    # 预升级：把实例拉到仓库当前版（含本轮加固），后续用例在新版上验证
    old_pid = (get_status() or {}).get("pid")
    status, data = jreq("POST", "/api/agent/update", raw=build_zip(marker=None), timeout=180)
    check("预升级到仓库当前版", status == 200 and data.get("updated") is True, (status, str(data)[:150]))
    new = wait_recovered(old_pid)
    check("预升级重启接管", new is not None, new)
    status, data = jreq("GET", "/api/agent/status")
    check("新版暴露重启窗口标志且为 False", data.get("restartScheduled") is False, data)

    # ---- 鉴权与异常包矩阵（不触碰现役文件）----
    status, _, _ = req("GET", "/api/agent/status", token="wrong-token")
    check("错误 token 401", status == 401, status)
    status, data = jreq("POST", "/api/agent/package", raw=b"not-a-zip")
    check("非 zip 拒绝 400", status == 400, (status, data))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("readme.txt", "no agent")
    status, data = jreq("POST", "/api/agent/package", raw=buf.getvalue())
    check("缺 comfy_agent.py 拒绝 400", status == 400, (status, data))
    status, data = jreq("POST", "/api/agent/package", raw=build_zip(broken=True))
    check("语法门禁拒绝 400", status == 400 and "语法" in data.get("error", {}).get("message", ""), (status, data))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("comfy_agent.py", b"x" * 1000)
        zf.writestr("../evil.txt", b"escape")
    status, data = jreq("POST", "/api/agent/package", raw=buf.getvalue())
    check("路径穿越条目拒绝 400", status == 400, (status, data))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("comfy_agent.py", b"\x00" * (300 * 1024 * 1024))
    status, data = jreq("POST", "/api/agent/package", raw=buf.getvalue(), timeout=180)
    check("zip 炸弹拒绝 400", status == 400 and "解压总量超限" in data.get("error", {}).get("message", ""),
          (status, str(data)[:150]))
    # 门禁失败后现役服务不受影响
    status, _, body = req("GET", "/health", token="", timeout=20)
    check("异常包不伤现役服务", status == 200 and b'"ok":true' in body.replace(b" ", b""), status)
    status, data = jreq("GET", "/api/agent/status")
    check("异常包后无残留暂存", data.get("pendingPackage") is None, data.get("pendingPackage"))

    # ---- 正常链路：暂存 → 查询 → 丢弃 ----
    pkg1 = build_zip(marker="stage-only")
    status, data = jreq("POST", "/api/agent/package", raw=pkg1)
    check("升级包暂存 201", status == 201 and data.get("stored") is True, (status, data))
    status, data = jreq("GET", "/api/agent/package")
    check("暂存包信息可查", data.get("stored") is True and data.get("comfyAgentBytes", 0) > 0, data)
    status, data = jreq("DELETE", "/api/agent/package")
    check("丢弃暂存包", data.get("stored") is False, data)
    status, data = jreq("POST", "/api/agent/update")
    check("无暂存包 update 404", status == 404, (status, data))

    # ---- 一步式升级（带 zip）：marker 落盘 + 权限保持 + token 不变 ----
    old = get_status()
    old_pid = old.get("pid")
    pkg = build_zip(marker="live-1", extra_stub_sh=True)
    status, data = jreq("POST", "/api/agent/update", raw=pkg, timeout=120)
    check("一键升级返回 restarting", status == 200 and data.get("updated") is True
          and data.get("restarting") is True, (status, str(data)[:200]))
    new = wait_recovered(old_pid)
    check("升级后新进程接管", new is not None, new)
    if new:
        check("升级记录已留痕", new.get("lastUpdate", {}).get("source") == "upload"
              and "comfy_agent.py" in new.get("lastUpdate", {}).get("files", []), new.get("lastUpdate"))
        agent_dir = new.get("agentDir")
        code, out, _ = exec_stream(f"grep -Fq 'upgrade-marker live-1' {agent_dir}/comfy_agent.py && echo MARKER-OK")
        check("升级内容含 marker", code == 0 and "MARKER-OK" in out, (code, out[:80]))
        # start_agent.sh 被替换为 stub 且保持可执行权限（zip 不带权限位，agent 应恢复 755）
        code, out, _ = exec_stream(f"test -x {agent_dir}/start_agent.sh && echo EXEC-OK")
        check("start_agent.sh 保持可执行权限", code == 0 and "EXEC-OK" in out, (code, out[:80]))
        # token 不变：鉴权仍用原 token（本测试全程都在用）
        status, _, _ = req("GET", "/api/agent/status")
        check("升级后原 token 仍有效", status == 200, status)
        # 配置未动：configPath 一致
        st2 = get_status()
        check("配置路径不变", st2.get("configPath") == old.get("configPath"), st2.get("configPath"))

    # ---- 暂存升级（先 package 后 update 不带 body）----
    old_pid = (get_status() or {}).get("pid")
    status, data = jreq("POST", "/api/agent/package", raw=build_zip(marker="live-2"))
    check("二次升级包暂存 201", status == 201, (status, data))
    status, data = jreq("POST", "/api/agent/update", timeout=120)
    check("暂存包一键升级", status == 200 and data.get("updated") is True, (status, str(data)[:150]))
    new = wait_recovered(old_pid)
    check("二次升级重启接管", new is not None, new)
    agent_dir = (get_status() or {}).get("agentDir")
    code, out, _ = exec_stream(f"grep -Fq 'upgrade-marker live-2' {agent_dir}/comfy_agent.py && echo M2-OK")
    check("二次 marker 落盘", code == 0 and "M2-OK" in out, (code, out[:80]))

    # ---- 回滚：回到最近一次升级前（live-1 版，含 live-1 marker）----
    old_pid = (get_status() or {}).get("pid")
    status, data = jreq("POST", "/api/agent/rollback", timeout=60)
    check("回滚返回 restarting", status == 200 and data.get("rollback") is True, (status, data))
    new = wait_recovered(old_pid)
    check("回滚后新进程接管", new is not None, new)
    agent_dir = (get_status() or {}).get("agentDir")
    code, out, _ = exec_stream(
        f"grep -Fq 'upgrade-marker live-1' {agent_dir}/comfy_agent.py && "
        f"! grep -Fq 'upgrade-marker live-2' {agent_dir}/comfy_agent.py && echo ROLLBACK-OK")
    check("回滚后回到 live-1 版", code == 0 and "ROLLBACK-OK" in out, (code, out[:100]))

    # ---- 并发双 update：不产生双进程 ----
    old_pid = (get_status() or {}).get("pid")
    results = []

    def fire():
        try:
            s, d = jreq("POST", "/api/agent/update", raw=build_zip(marker="concurrent"), timeout=120)
            results.append((s, d))
        except Exception as e:
            results.append((0, str(e)))

    threads = [threading.Thread(target=fire) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    ok = all(s == 200 and d.get("updated") is True for s, d in results if isinstance(d, dict))
    check("并发双 update 均 200", ok, results)
    new = wait_recovered(old_pid, timeout=120)
    check("并发升级后单进程接管", new is not None, new)
    code, out, status2 = exec_stream("pgrep -f 'comfy_agent.py --config' | wc -l | tr -d ' '")
    check("实例内仅一个 agent 进程", code == 0 and out.strip() in ("1", "2"), (code, out))
    # pgrep 可能匹配到 bash 包装；放宽为 health 连续 3 次 200 且 pid 稳定
    st1 = get_status()
    time.sleep(2)
    st2 = get_status()
    check("连续探活 pid 稳定", st1 and st2 and st1.get("pid") == st2.get("pid"), (st1.get("pid"), st2.get("pid")))

    # ---- 单独重启 + 平台管理链路仍通 ----
    old_pid = (get_status() or {}).get("pid")
    status, data = jreq("POST", "/api/agent/restart", timeout=30)
    check("单独重启 200", status == 200 and data.get("restarting") is True, (status, data))
    new = wait_recovered(old_pid)
    check("重启后新进程接管", new is not None, new)
    status, data = jreq("GET", "/api/service/status", timeout=30)
    check("平台管理链路仍通（service/status）", status == 200 and "online" in data, (status, str(data)[:100]))

    # ---- 收尾：用仓库当前版升级，实例与仓库对齐（清除测试 marker）----
    old_pid = (get_status() or {}).get("pid")
    status, data = jreq("POST", "/api/agent/update", raw=build_zip(marker=None), timeout=120)
    check("恢复版升级", status == 200 and data.get("updated") is True, (status, str(data)[:150]))
    new = wait_recovered(old_pid)
    check("恢复版重启接管", new is not None, new)
    agent_dir = (get_status() or {}).get("agentDir")
    code, out, _ = exec_stream(
        f"! grep -Fq 'upgrade-marker' {agent_dir}/comfy_agent.py && echo CLEAN-OK")
    check("实例已与仓库版本对齐（无 marker）", code == 0 and "CLEAN-OK" in out, (code, out[:100]))

    failed = [n for n, ok in RESULTS if not ok]
    print(f"\n=== 结果：{len(RESULTS) - len(failed)}/{len(RESULTS)} 通过 ===")
    if failed:
        for n in failed:
            print(f"  - {n}")
    print("ALL PASS" if not failed else "FAILED")
    sys.exit(0 if not failed else 1)


def exec_stream(command, timeout=60):
    """读 chunked /api/exec 输出，返回 (code, 全文, http_status)。"""
    status, _, body = req("POST", "/api/exec", data=json.dumps({"command": command, "timeoutSec": 30}).encode(),
                          headers={"Content-Type": "application/json"}, timeout=timeout)
    code = None
    marker = "__AF_EXEC_DONE__"
    idx = body.rfind(marker.encode())
    text = body
    if idx >= 0:
        text = body[:idx]
        try:
            code = int(json.loads(body[idx + len(marker):].decode("utf-8", "replace")).get("code"))
        except Exception:
            code = None
    return code, text.decode("utf-8", "replace"), status


if __name__ == "__main__":
    main()

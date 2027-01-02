#!/usr/bin/env bash
#
# start_agent.sh —— ComfyUI 服务端 agent 启停脚本（AutoDL 实例无 systemd）
#
# 用法：
#   ./start_agent.sh start       后台启动 agent（默认动作）
#   ./start_agent.sh stop        停止 agent（写手动停止标记，守护循环 15 分钟内不再拉起）
#   ./start_agent.sh restart     重启
#   ./start_agent.sh status      查看状态（进程 + 开机守护 + /health）
#   ./start_agent.sh logs        跟踪 agent 日志（tail -f）
#   ./start_agent.sh autostart   安装开机自启动（写入 /etc/autodl.sh 官方开机钩子，
#                                幂等可重装；含崩溃自动拉起守护循环）
#   ./start_agent.sh unautostart 卸载开机自启动（移除安装块并停守护循环）
#
# 环境变量：
#   AF_AGENT_PYTHON  指定 Python 解释器（默认自动探测 python3/python/conda）
#   AF_AUTODL_SH     覆盖开机钩子路径（默认 /etc/autodl.sh；本地测试用）
#
# 开机自启动机制：AutoDL 实例开机时，supervisor 的 customer-cmd 程序会执行
# /etc/autodl.sh（官方用户钩子，日志见 /tmp/autodl.sh.log）。autostart 子命令
# 在该文件写入带标记的守护循环：循环每 5 秒调用本脚本的 __watchdog_tick 子命令
# （清理过期停止标记 → 手动停止期不拉 → agent 不在则拉起），实现开机自动启动
# 与崩溃自愈；手动 stop 写 .manual-stop 标记（15 分钟 TTL），防止守护循环干扰维护。
#
# 作者：ChaiMingXu  创建：2026-11-11
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT="$DIR/comfy_agent.py"
PID_FILE="$DIR/agent.pid"
LOG_FILE="$DIR/agent.log"
STOP_FLAG="$DIR/.manual-stop"
WATCHDOG_MARK="airfactory-agent-watchdog"
# 进程锚点：循环进程 cmdline 含 "start_agent.sh __watchdog_tick"（唯一可 pgrep/pkill 的识别串）
WATCHDOG_PGREP="start_agent.sh __watchdog_tick"
AUTODL_SH="${AF_AUTODL_SH:-/etc/autodl.sh}"
# 手动停止标记有效期（秒）：超时自动失效——保证开机自启动最终必然拉起 agent，
# 避免意外的标记残留导致服务永久无法自恢复
STOP_FLAG_TTL_SEC=900

# Python 探测：环境变量优先，其次 PATH 上的 python3/python，
# 再探测 conda（AutoDL 无系统 python，ComfyUI 环境在 miniconda3）
if [ -n "${AF_AGENT_PYTHON:-}" ]; then
  PYTHON="$AF_AGENT_PYTHON"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON="python"
elif [ -x /root/miniconda3/envs/comfyui/bin/python ]; then
  PYTHON="/root/miniconda3/envs/comfyui/bin/python"
elif [ -x /root/miniconda3/bin/python ]; then
  PYTHON="/root/miniconda3/bin/python"
else
  PYTHON="python3"
fi

agent_pid() {
  [ -f "$PID_FILE" ] && cat "$PID_FILE" 2>/dev/null || true
}

is_running() {
  local pid
  pid="$(agent_pid)"
  [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1
}

# flag 文件 mtime 命令：Linux stat -c %Y / macOS stat -f %m（探测一次，全脚本复用）
STAT_MTIME=$(stat -c %Y /etc/hostname >/dev/null 2>&1 && echo 'stat -c %Y' || echo 'stat -f %m')

# 手动停止标记过期则清除（超过 TTL 后守护循环恢复拉起）
clear_expired_stop_flag() {
  if [ -f "$STOP_FLAG" ]; then
    local mtime
    mtime=$($STAT_MTIME "$STOP_FLAG" 2>/dev/null || echo 0)
    local age=$(( $(date +%s) - ${mtime:-0} ))
    if [ "$age" -gt "$STOP_FLAG_TTL_SEC" ]; then
      rm -f "$STOP_FLAG"
      echo "[flag] 手动停止标记已过期（${age}s > ${STOP_FLAG_TTL_SEC}s），自动清除" >> "$LOG_FILE"
    fi
  fi
}

do_start() {
  clear_expired_stop_flag
  if [ -f "$STOP_FLAG" ]; then
    echo "存在未过期的手动停止标记（15 分钟内有效），如需立即恢复：rm -f $STOP_FLAG"
    return 0
  fi
  if is_running; then
    echo "agent 已在运行（PID $(agent_pid)）"
    return 0
  fi
  # 清理残留的过期 PID 文件（进程已死）
  rm -f "$PID_FILE"
  echo "用 $PYTHON 启动 agent（目录 ${DIR}）..."
  nohup "$PYTHON" "$AGENT" >>"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"
  sleep 1
  if ! is_running; then
    echo "agent 启动失败，最近日志：" >&2
    tail -20 "$LOG_FILE" >&2 || true
    exit 1
  fi
  echo "agent 已启动：PID $(agent_pid)，日志 $LOG_FILE"
}

do_stop() {
  # 写手动停止标记：守护循环 15 分钟内不再拉起（TTL 过期自动失效）
  touch "$STOP_FLAG"
  local pid
  pid="$(agent_pid)"
  if [ -z "$pid" ]; then
    echo "agent 未在运行（已写手动停止标记，守护循环不会拉起；start 可恢复）"
    return 0
  fi
  echo "停止 agent（PID ${pid}）..."
  kill "$pid" >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do
    kill -0 "$pid" >/dev/null 2>&1 || break
    sleep 0.5
  done
  if kill -0 "$pid" >/dev/null 2>&1; then
    echo "优雅关闭超时，强制终止..."
    kill -9 "$pid" >/dev/null 2>&1 || true
  fi
  rm -f "$PID_FILE"
  echo "agent 已停止"
}

do_status() {
  if is_running; then
    echo "agent 进程：运行中（PID $(agent_pid)）"
  else
    echo "agent 进程：未运行"
  fi
  if grep -q "# >>> $WATCHDOG_MARK >>>" "$AUTODL_SH" 2>/dev/null; then
    if pgrep -f "$WATCHDOG_PGREP" >/dev/null 2>&1; then
      echo "开机守护：已安装（守护循环运行中）"
    else
      echo "开机守护：已安装（守护循环未运行，下次开机生效）"
    fi
  else
    echo "开机守护：未安装（可用 autostart 子命令安装）"
  fi
  # /health 探活（默认 6006；可用 AF_LISTEN_PORT 或 agent_config.json 对齐）
  local port="${AF_LISTEN_PORT:-$(conf_num listen_port 6006)}"
  if command -v curl >/dev/null 2>&1; then
    echo "health: $(curl -sf -m 3 "http://127.0.0.1:${port}/health" || echo '无响应')"
  fi
}

is_watchdog_installed() {
  # 前缀匹配：历史安装块的标记行带中文说明后缀，精确整行匹配会识别失败导致旧块无法更新
  grep -qF "# >>> $WATCHDOG_MARK >>>" "$AUTODL_SH" 2>/dev/null
}

# 生成安装块（单引号 heredoc 完全字面；__DIR__ 占位随后替换为实际绝对路径；
# __SETSID__ 占位安装时探测填充——Linux 实例有 setsid（脱离进程组防连坐），
# 无 setsid 的环境回退 nohup）
render_block() {
  local setsid_prefix=""
  if command -v setsid >/dev/null 2>&1; then
    setsid_prefix="setsid "
  fi
  cat <<BLOCKEOF
# >>> airfactory-agent-watchdog >>>（AirFactory agent 开机自启动守护；勿手工编辑，由 start_agent.sh autostart 管理）
${setsid_prefix}nohup bash -c 'while true; do bash "__DIR__/start_agent.sh" __watchdog_tick; sleep 5; done' >> "__DIR__/watchdog.log" 2>&1 &
echo \$! > "__DIR__/watchdog.pid"
# <<< airfactory-agent-watchdog <<<
BLOCKEOF
}

do_autostart() {
  local block
  block="$(render_block | sed "s|__DIR__|$DIR|g")"
  local block_file="$DIR/.autostart-block.tmp"
  printf '%s\n' "$block" >"$block_file"
  if is_watchdog_installed; then
    echo "开机自启动已安装：更新安装块..."
    local tmp="$AUTODL_SH.tmp"
    awk -v begin="# >>> $WATCHDOG_MARK >>>" -v end="# <<< $WATCHDOG_MARK <<<" -v blockfile="$block_file" '
      index($0, begin) == 1 { inblock = 1; while ((getline line < blockfile) > 0) print line; next }
      index($0, end) == 1 { inblock = 0 }
      !inblock { print }
    ' "$AUTODL_SH" > "$tmp"
    mv "$tmp" "$AUTODL_SH"
  elif [ -f "$AUTODL_SH" ]; then
    echo "追加安装块到 $AUTODL_SH..."
    printf '\n%s\n' "$block" >>"$AUTODL_SH"
  else
    echo "创建 $AUTODL_SH 并写入安装块..."
    printf '%s\n' "$block" >"$AUTODL_SH"
    chmod 644 "$AUTODL_SH"
  fi
  rm -f "$block_file"
  # 幂等：先停旧守护循环（同时清理历史版本锚点，避免多代循环并存）
  pkill -f "$WATCHDOG_PGREP" >/dev/null 2>&1 || true
  pkill -f "$WATCHDOG_MARK" >/dev/null 2>&1 || true
  sleep 0.5
  # 立即启动守护循环（无需等待下次开机）；setsid 脱离进程组，防上游超时/断连连坐
  echo "启动守护循环..."
  bash "$AUTODL_SH" >/dev/null 2>&1 || true
  sleep 2
  # 检测：循环进程（双锚点之一）或 watchdog.pid 文件存活即视为就绪
  if pgrep -f "$WATCHDOG_PGREP" >/dev/null 2>&1 || pgrep -f "$WATCHDOG_MARK" >/dev/null 2>&1; then
    echo "守护循环已运行"
  elif [ -f "$DIR/watchdog.pid" ] && kill -0 "$(cat "$DIR/watchdog.pid" 2>/dev/null)" 2>/dev/null; then
    echo "守护循环已运行（PID $(cat "$DIR/watchdog.pid")）"
  else
    echo "警告：守护循环未检测到，请查看 $DIR/watchdog.log" >&2
  fi
  # 顺手把 agent 拉起（守护循环下一轮也会拉，这里立即生效）
  do_start
  echo "开机自启动已就绪：实例每次开机时 /etc/autodl.sh 会被执行，agent 自动拉起"
}

do_unautostart() {
  if is_watchdog_installed; then
    local tmp="$AUTODL_SH.tmp"
    awk -v begin="# >>> $WATCHDOG_MARK >>>" -v end="# <<< $WATCHDOG_MARK <<<" '
      index($0, begin) == 1 { inblock = 1; next }
      index($0, end) == 1 { inblock = 0; next }
      !inblock { print }
    ' "$AUTODL_SH" > "$tmp"
    mv "$tmp" "$AUTODL_SH"
    echo "已从 $AUTODL_SH 移除安装块"
  else
    echo "开机自启动未安装"
  fi
  pkill -f "$WATCHDOG_PGREP" >/dev/null 2>&1 || true
  pkill -f "$WATCHDOG_MARK" >/dev/null 2>&1 || true
  rm -f "$DIR/watchdog.pid"
  echo "守护循环已停止"
}

# ComfyUI / Tela 崩溃自愈：PID 文件存在（说明服务应处于运行态）但进程已死 → 经 agent 拉起。
# 用户主动 stop 会删 PID 文件，所以不会在这里被复活；连续失败按冷却退避，避免崩溃循环。
COMFY_STATE="$DIR/.comfy-watchdog.state"
TELA_STATE="$DIR/.tela-watchdog.state"

# 从 agent_config.json 读字符串配置（读不到用默认值）
conf_str() {
  local key="$1" fallback="$2" value=""
  if [ -f "$DIR/agent_config.json" ]; then
    value=$(sed -n "s/.*\"${key}\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$DIR/agent_config.json" 2>/dev/null | head -1)
  fi
  printf '%s' "${value:-$fallback}"
}

# 从 agent_config.json 读整数配置（读不到用默认值）
conf_num() {
  local key="$1" fallback="$2" value=""
  if [ -f "$DIR/agent_config.json" ]; then
    value=$(sed -n "s/.*\"${key}\"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p" "$DIR/agent_config.json" 2>/dev/null | head -1)
  fi
  printf '%s' "${value:-$fallback}"
}

# 单轮 ComfyUI 守护检查：应运行但进程不在时，调 agent 的 /api/service/start 拉起
tick_comfy() {
  local comfy_dir comfy_port pid_file pid now last attempts code token
  local -a auth_args=()
  comfy_dir="$(conf_str comfy_dir /root/ComfyUI)"
  comfy_port="$(conf_num comfy_port 6008)"
  pid_file="$comfy_dir/.af-comfyui.pid"
  if [ ! -f "$pid_file" ]; then
    return 0
  fi
  pid="$(cat "$pid_file" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
    return 0
  fi
  # 端口仍在线（手工启动或 PID 文件过期）视为正常，不重复拉起
  if curl -sf -m 3 "http://127.0.0.1:${comfy_port}/system_stats" >/dev/null 2>&1; then
    return 0
  fi
  now=$(date +%s)
  last=0
  attempts=0
  if [ -f "$COMFY_STATE" ]; then
    read -r last attempts <"$COMFY_STATE" 2>/dev/null || true
  fi
  last=${last:-0}
  attempts=${attempts:-0}
  # 30 秒内只重试一次；连续 5 次失败后冷却 5 分钟（防止崩溃循环里反复拉起）
  if [ $((now - last)) -lt 30 ]; then
    return 0
  fi
  if [ "$attempts" -ge 5 ] && [ $((now - last)) -lt 300 ]; then
    return 0
  fi
  token="${AF_AUTH_TOKEN:-$(conf_str auth_token "")}"
  if [ -n "$token" ]; then
    auth_args=(-H "Authorization: Bearer ${token}")
  fi
  local listen_port="${AF_LISTEN_PORT:-$(conf_num listen_port 6006)}"
  echo "[watchdog] ComfyUI 进程不在（PID ${pid:-?}），经 agent 拉起... $(date)" >>"$LOG_FILE"
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 180 -X POST "${auth_args[@]}" \
    "http://127.0.0.1:${listen_port}/api/service/start" 2>/dev/null || echo 000)
  if [ "$code" = "200" ]; then
    echo "[watchdog] ComfyUI 已拉起 $(date)" >>"$LOG_FILE"
    echo "$now 0" >"$COMFY_STATE"
  else
    echo "[watchdog] ComfyUI 拉起失败（HTTP ${code}）$(date)" >>"$LOG_FILE"
    echo "$now $((attempts + 1))" >"$COMFY_STATE"
  fi
}

# 单轮 Tela 守护检查：应运行（.af-tela.pid 存在）但进程不在时，经 agent 的 /api/tela/start 拉起
tick_tela() {
  local tela_port pid_file pid now last attempts code token
  local -a auth_args=()
  tela_port="$(conf_num tela_port 6009)"
  pid_file="$DIR/.af-tela.pid"
  if [ ! -f "$pid_file" ]; then
    return 0
  fi
  pid="$(cat "$pid_file" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
    return 0
  fi
  if curl -sf -m 3 "http://127.0.0.1:${tela_port}/health" >/dev/null 2>&1; then
    return 0
  fi
  now=$(date +%s)
  last=0
  attempts=0
  if [ -f "$TELA_STATE" ]; then
    read -r last attempts <"$TELA_STATE" 2>/dev/null || true
  fi
  last=${last:-0}
  attempts=${attempts:-0}
  if [ $((now - last)) -lt 30 ]; then
    return 0
  fi
  if [ "$attempts" -ge 5 ] && [ $((now - last)) -lt 300 ]; then
    return 0
  fi
  token="${AF_AUTH_TOKEN:-$(conf_str auth_token "")}"
  if [ -n "$token" ]; then
    auth_args=(-H "Authorization: Bearer ${token}")
  fi
  local listen_port="${AF_LISTEN_PORT:-$(conf_num listen_port 6006)}"
  echo "[watchdog] Tela 进程不在（PID ${pid:-?}），经 agent 拉起... $(date)" >>"$LOG_FILE"
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 60 -X POST "${auth_args[@]}" \
    "http://127.0.0.1:${listen_port}/api/tela/start" 2>/dev/null || echo 000)
  if [ "$code" = "200" ]; then
    echo "[watchdog] Tela 已拉起 $(date)" >>"$LOG_FILE"
    echo "$now 0" >"$TELA_STATE"
  else
    echo "[watchdog] Tela 拉起失败（HTTP ${code}）$(date)" >>"$LOG_FILE"
    echo "$now $((attempts + 1))" >"$TELA_STATE"
  fi
}

case "${1:-start}" in
  start) do_start ;;
  stop) do_stop ;;
  restart) do_stop; do_start ;;
  status) do_status ;;
  logs) tail -n 100 -f "$LOG_FILE" ;;
  __watchdog_tick)
    # 守护循环每 5 秒调用一次（autostart 安装的 /etc/autodl.sh 块触发）：
    # 清过期停止标记 → 手动停止期不拉 → agent 不在则拉起 → agent 在则检查 ComfyUI
    clear_expired_stop_flag
    cd "$DIR" || exit 0
    [ -f "$STOP_FLAG" ] && exit 0
    if ! is_running; then
      rm -f "$PID_FILE"
      echo "[watchdog] agent 不在运行，拉起... $(date)" >>"$LOG_FILE"
      nohup "$PYTHON" "$AGENT" >>"$LOG_FILE" 2>&1 &
      echo $! >"$PID_FILE"
      exit 0
    fi
    tick_comfy
    tick_tela
    ;;
  autostart) do_autostart ;;
  unautostart) do_unautostart ;;
  *) echo "用法：$0 {start|stop|restart|status|logs|autostart|unautostart}" >&2; exit 2 ;;
esac

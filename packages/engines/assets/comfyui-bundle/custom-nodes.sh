#!/usr/bin/env bash
# 自定义节点安装脚本（幂等）。范围：A01 图片 4K 放大（Kandinsky + 存图）、
# V78/V80 视频链路（KJNodes 稀疏注意力、VideoHelperSuite 封装）、
# A21 音色克隆（Qwen3-TTS 零样本克隆）。
# 用法：在 ComfyUI 目录执行 bash custom-nodes.sh
# 作者：ChaiMingXu  创建：2026-11-10
set -u

COMFY_DIR="${1:-$(pwd)}"
NODES_DIR="$COMFY_DIR/custom_nodes"
mkdir -p "$NODES_DIR"

# 平台需要的自定义节点包（name 与 custom_nodes 下的目录名保持一致）
REPOS=(
  "ComfyUI-KJNodes|https://github.com/kijai/ComfyUI-KJNodes"
  "ComfyUI-VideoHelperSuite|https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite"
  "ComfyUI-Qwen-TTS|https://github.com/flybirdxx/ComfyUI-Qwen-TTS"
  # V78/V80 尾步 sigma 精化（H3SigmaRefiner）
  "ComfyUI-YCNodes-MiniMax-H3|https://github.com/yichengup/ComfyUI-YCNodes-MiniMax-H3"
  # V78 Stage 2 Token Hourglass 2K 加速（MiniMaxH3TokenHourglass）
  "ComfyUI-H3-Hourglass|https://github.com/alisson-anjos/ComfyUI-H3-Hourglass"
  # A01 图片 4K 放大：Kandinsky ImageSR 2.0（单文件权重，不依赖 diffusers）+ ItsGemTools（高质量存图）
  # 必须与 provision-service.ts CUSTOM_NODES 保持一致，否则「一键部署」会漏装
  "ComfyUI-Kandinsky-ImageSR2|https://github.com/NidAll/ComfyUI-Kandinsky-ImageSR2"
  "ItsGemTools|https://github.com/gemBeBetter/ComfyUI-ItsGemTools"
  # A12 视频 4K 放大：PolyU-VCLab / OPPO VOVR-Fast（ComfyUI V3 节点，单步修复与 1x/2x/4x 超分）
  "ComfyUI-VOVR|https://github.com/slmonker/ComfyUI-VOVR"
)

PY="python3"
if [ -f /root/miniconda3/etc/profile.d/conda.sh ]; then
  . /root/miniconda3/etc/profile.d/conda.sh
  conda activate comfyui >/dev/null 2>&1 || conda activate base >/dev/null 2>&1 || true
fi
command -v python3 >/dev/null 2>&1 && PY=python3
command -v python >/dev/null 2>&1 && [ "$PY" = "python3" ] && [ ! -x "$(command -v python3)" ] && PY=python

# 节点安装走学术加速：支持的地域由 /etc/network_turbo 注入代理；不支持时保留 gh-proxy 回退
if [ -f /etc/network_turbo ]; then
  # shellcheck disable=SC1091
  . /etc/network_turbo >/dev/null 2>&1 || true
fi
export GIT_HTTP_VERSION=HTTP/1.1
GIT_OPTS=(-c http.version=HTTP/1.1)
PIP_MIRROR="${PIP_MIRROR:-https://pypi.tuna.tsinghua.edu.cn/simple}"

echo "== 自定义节点目录：$NODES_DIR =="
for item in "${REPOS[@]}"; do
  name="${item%%|*}"
  url="${item##*|}"
  dir="$NODES_DIR/$name"
  # 已存在的托管包执行 git pull 更新；节点缺失/入口损坏时按未安装重装
  if [ -d "$dir/.git" ]; then
    echo "[update] $name"
    ( cd "$dir" && timeout -k 10 120 git "${GIT_OPTS[@]}" pull --ff-only ) || echo "[warn] 更新失败，保留现有版本：$name"
  elif [ -f "$dir/__init__.py" ]; then
    echo "[skip] $name 无 git 仓库，保留现有版本"
  else
    echo "[clone] $name"
    # 清理可能残留的卡死 git clone 进程（防止旧进程在 SIGTERM 清理中反复删除目标目录）
    pkill -9 -f "git .*clone.*$dir" 2>/dev/null || true
    ok=0
    # 依次尝试：直连（学术加速生效时可用）→ gh-proxy 镜像；使用 -k 10 确保超时后强制 SIGKILL
    for candidate in "$url" "https://gh-proxy.com/$url" "https://gh-proxy.com/$url"; do
      rm -rf "$dir"
      if timeout -k 10 150 git "${GIT_OPTS[@]}" clone --depth 1 "$candidate" "$dir"; then ok=1; break; fi
      pkill -9 -f "git .*clone.*$dir" 2>/dev/null || true
      echo "[retry] clone 失败：$candidate"
      sleep 3
    done
    if [ "$ok" != "1" ]; then
      # 最后回退：codeload tarball（直连 + gh-proxy），解决 git 协议被干扰/半截仓库问题
      echo "[fallback] tarball $name"
      rm -rf "$dir" /tmp/af_node.tar.gz
      for tar_url in "$url/archive/refs/heads/main.tar.gz" "https://gh-proxy.com/$url/archive/refs/heads/main.tar.gz" "$url/archive/refs/heads/master.tar.gz"; do
        rm -f /tmp/af_node.tar.gz
        if curl -fsSL --max-time 180 --retry 2 -o /tmp/af_node.tar.gz "$tar_url" \
           && tar -tzf /tmp/af_node.tar.gz >/dev/null 2>&1; then
          mkdir -p "$dir"
          if tar -xzf /tmp/af_node.tar.gz -C "$dir" --strip-components=1; then
            ok=1
            break
          fi
        fi
      done
      rm -f /tmp/af_node.tar.gz
    fi
    [ "$ok" = "1" ] || { echo "[warn] clone 失败：$name"; rm -rf "$dir"; continue; }
  fi
  if [ -f "$dir/requirements.txt" ]; then
    echo "[pip] $name"
    # 依赖优先走国内 PyPI 镜像，失败再回默认源
    "$PY" -m pip install -q -i "$PIP_MIRROR" -r "$dir/requirements.txt" 2>/dev/null \
      || "$PY" -m pip install -q -r "$dir/requirements.txt" \
      || echo "[warn] pip 安装失败：$name"
  fi
done

echo "== 自定义节点安装完成 =="

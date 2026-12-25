#!/usr/bin/env bash
# 自定义节点安装脚本（幂等）。范围：A01/A02 图片 4K 放大（VOSR2 + Kandinsky + 存图）、
# A03/A04 局部移除与局部重绘（孤海工具箱 + Masquerade 尺寸节点）、
# V78/V80 视频链路（KJNodes 稀疏注意力、VideoHelperSuite 封装）、
# A21 音色克隆（Qwen3-TTS 零样本克隆）。
# G01-文生图 / G02-参考生图 / A05-图片融合 / A06-抠图 / G20 只用 ComfyUI 内置节点。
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
  # A01 图片 4K 放大：开源 ComfyUI-VOSR2（纯源码跨平台）+ ItsGemTools（高质量存图）
  "ComfyUI-VOSR2|https://github.com/ylchen333/ComfyUI-VOSR2"
  # A02 图片 4K 放大：Kandinsky ImageSR 2.0（单文件权重，不依赖 diffusers）
  # 必须与 comfyProvisionService.CUSTOM_NODES 保持一致，否则「一键部署」会漏装
  "ComfyUI-Kandinsky-ImageSR2|https://github.com/NidAll/ComfyUI-Kandinsky-ImageSR2"
  "ItsGemTools|https://github.com/gemBeBetter/ComfyUI-ItsGemTools"
  # A03/A04 局部移除与局部重绘：孤海工具箱（遮罩裁剪/恢复、Qwen 2.1 条件编码、尺寸节点）
  "Goohaitools-comfyui|https://github.com/goohai/Goohaitools-comfyui"
  # A03/A04 读取裁剪区域宽高（Masquerade 的 Get Image Size）
  "masquerade-nodes-comfyui|https://github.com/BadCafeCode/masquerade-nodes-comfyui"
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
    ( cd "$dir" && timeout 120 git "${GIT_OPTS[@]}" pull --ff-only ) || echo "[warn] 更新失败，保留现有版本：$name"
  elif [ -f "$dir/__init__.py" ]; then
    echo "[skip] $name 无 git 仓库，保留现有版本"
  else
    echo "[clone] $name"
    ok=0
    # 依次尝试：直连（学术加速生效时可用）→ gh-proxy 镜像；均带超时，避免卡死
    for candidate in "$url" "https://gh-proxy.com/$url" "https://gh-proxy.com/$url"; do
      rm -rf "$dir"
      if timeout 150 git "${GIT_OPTS[@]}" clone --depth 1 "$candidate" "$dir"; then ok=1; break; fi
      echo "[retry] clone 失败：$candidate"
      sleep 3
    done
    if [ "$ok" != "1" ]; then
      # 最后回退：codeload tarball（gh-proxy），解决 git 协议被干扰/半截仓库问题
      echo "[fallback] tarball $name"
      rm -rf "$dir" /tmp/af_node.tar.gz
      if curl -sL --retry 3 --retry-all-errors -C - -o /tmp/af_node.tar.gz "https://gh-proxy.com/$url/archive/refs/heads/main.tar.gz" \
         && tar -tzf /tmp/af_node.tar.gz >/dev/null 2>&1; then
        mkdir -p "$dir"
        tar -xzf /tmp/af_node.tar.gz -C "$dir" --strip-components=1 && ok=1
      fi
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

# 孤海工具箱的 TextEncodeQwenImage21GH / GH_MaskCropV2 模块顶层 import cv2；
# 上游 requirements.txt 没显式列出 opencv-python（只靠 mediapipe 间接带入），
# mediapipe 安装失败时这两个节点会加载不出来，这里显式补装（幂等）。
"$PY" -m pip install -q -i "$PIP_MIRROR" opencv-python 2>/dev/null \
  || "$PY" -m pip install -q opencv-python \
  || echo "[warn] opencv-python 安装失败：Goohaitools-comfyui 可能无法加载"

echo "== 自定义节点安装完成 =="

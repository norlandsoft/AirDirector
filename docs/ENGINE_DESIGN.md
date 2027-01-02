# AirDirector 远程算力与双引擎设计文档（AutoDL RTX 5090 · ComfyUI + Tela）

> **文档版本**：v1.3  
> **调研基线**：`/opt/AirFactory` 生产实测实现 + `sfumato-ai/tela`（v0.6.1 ABI v5 & Tela H3-Image `/v1/images`） + 单端口鉴权 Agent (`:6006`) 统一网关  
> **对应架构基线**：[PRD.md](PRD.md)（v2.6） · [ARCHITECTURE.md](ARCHITECTURE.md)（v2.2）  
> **目标算力规格**：AutoDL 远程 GPU 实例（NVIDIA RTX 5090 · 32 GB 显存 · Blackwell `sm_120`）+ 本地无头 Blender 4.x/5.x  
> **更新日期**：2027-01-02

---

## 目录

1. [背景与双引擎融合定位](#1-背景与双引擎融合定位)
2. [总体部署拓扑与双通道通信架构](#2-总体部署拓扑与双通道通信架构)
3. [AutoDL RTX 5090（32GB）引擎部署规范](#3-autodl-rtx-509032gb引擎部署规范)
4. [ComfyUI 与 Tela 双引擎接入与能力路由](#4-comfyui-与-tela-双引擎接入与能力路由)
5. [统一 GPU 调度、显存管理与断线对账](#5-统一-gpu-调度显存管理与断线对账)
6. [资源维护、清单对齐与崩溃自愈](#6-资源维护清单对齐与崩溃自愈)
7. [AirDirector 侧接口契约与落地集成清单](#7-airdirector-侧接口契约与落地集成清单)

---

## 1. 背景与双引擎融合定位

### 1.1 为什么必须引入远程 GPU 双引擎

AirDirector 桌面端运行在本地 macOS 上，负责极简导演前台、SQLite 账本、本地无头 Blender 3D 场地构建、720p VideoToolbox Proxy 审片与 FFmpeg 增量拼接；但 **MiniMax-H3-Image（原生 4K 多参考生图）**、**MiniMax-H3 视频生成（Ref2VA / FL2VA）**、**RelayVSR / VOVR 视频 4K 超分** 等重型模型单主权重即达 20+ GB，本地端侧算力无法承载。

结合对前代项目 `/opt/AirFactory` 的深度调研，本设计构建 **Tela（`sfumato-ai/tela`）+ ComfyUI 双引擎协同体系**（由单端口鉴权 Agent `:6006` 统一桥接）：

| 维度 | Tela 引擎（图像与 H3 视频主力加速） | ComfyUI 引擎（V78/V80/V81 视频、超分与 TTS 生态） | AirDirector 协同策略 |
| :--- | :--- | :--- | :--- |
| **底层实现** | 纯 C++20/CUDA 单二进制 + `libtela.so` ABI v5 桥接（Blackwell NVFP4 / INT8 + Spark 稀疏注意力） | Python + PyTorch + 节点图（支持任意自定义节点生态） | 共存于同一台 AutoDL RTX 5090 实例，受同一 GPU 互斥锁调度 |
| **优势能力** | 统一承接 **MiniMax-H3-Image** 全部生图（资产/4K 三区定妆母版/4 步故事双图素描/镜头首尾帧，共享常驻 Qwen3-VL 32B 编码器）及 **MiniMax-H3 Ref2VA/FL2VA** 极速/1080p 推理 | 覆盖 `V78`/`V80`/`V81` Hourglass 高保真视频母版、`A01` 图片 4K 超分、`A11`/`A12` 视频 4K 超分与 `A21` Qwen3-TTS 音色克隆 | **全部图像资产与首尾帧**默认走 Tela H3-Image；**视频拍摄**支持 Tela（`draft`/`1080p`）与 ComfyUI（`V78`/`V80`/`V81`）按需路由与同引擎聚类调度 |
| **画质与生态权衡** | 6 步蒸馏 `cfg=1.0` 出图极快（2K ~2.3s、4K ~5.9s），无需额外负向引导；视频推理提速约 1.7x–1.8x | 完整自定义节点生态（如 Token Hourglass、Kandinsky ImageSR、Qwen3-TTS），切换大模型时由调度器自动 `/free` 释放显存 | 按模型指纹 `workflowShape` 与引擎家族亲和度合批调度，避免频繁冷重载 |

---

## 2. 总体部署拓扑与单端口鉴权桥接架构

在 `/opt/AirFactory`「管理面 / 数据面分离」基础上升级为 **「单端口鉴权网关（Agent `:6006`）」** 架构：**彻底退役不稳定的 SSH 通道与裸奔外部端口**，ComfyUI（`127.0.0.1:8188`）与 Tela（`127.0.0.1:6009`）均仅监听本机回环，全部控制面 API、ComfyUI HTTP/WS、Web 控制台（一次性票据 + HttpOnly Cookie）及 Tela 推理面统一经 AutoDL 映射的 **Agent `:6006`（Bearer Token 鉴权）** 安全桥接：

```mermaid
flowchart LR
    subgraph LOCAL["本地 macOS · AirDirector Electron 桌面端"]
        UI["Renderer (创作/筹备/分镜/拍摄/剪辑/交付/提示词管理)"]
        WORKER["Main/Worker: TaskScheduler + GpuQueue + Watchdog + Local Blender"]
        DB["project.db / library.db / settings.db (本地真源)"]
    end

    subgraph AUTODL["AutoDL 远程实例 (RTX 5090 32GB · Ubuntu)"]
        AGENT["Python Agent :6006 (唯一外部映射端口 · Bearer Token 鉴权网关)"]
        COMFY["ComfyUI 127.0.0.1:8188 (经 /api/proxy/comfy/* & /comfyui 桥接)"]
        TELA["Tela Engine 127.0.0.1:6009 (经 /api/proxy/tela/* 桥接 · H3-Image & Video)"]
        FS[("/root/autodl-fs/models 持久模型盘")]
        TMP[("/root/autodl-tmp 临时输出/缓存盘")]
    end

    UI <--> WORKER
    WORKER <--> DB
    WORKER -- "HTTPS/WS + Bearer Token (管理面 / ComfyUI / Tela 统一入口)" --> AGENT
    AGENT -- "回环代理 · 进程启停 · 显存互斥切换 · 日志采集" --> COMFY
    AGENT -- "回环代理 · 进程启停 · 显存互斥切换" --> TELA
    COMFY --> FS
    COMFY --> TMP
    TELA --> FS
    TELA --> TMP
```

### 2.1 端口与职责划分

| 端口 | 服务角色 | 访问方式 | 核心职责 |
| :--- | :--- | :--- | :--- |
| **`0.0.0.0:6006`** | 远端统一管理与代理 Agent（`comfy_agent.py`，纯 Python 标准库单文件） | AutoDL 唯一外部映射端口（Bearer Token / HttpOnly Cookie 鉴权） | ComfyUI/Tela 服务启停与日志、`/api/proxy/comfy/*`（HTTP + WS 隧道）与 `/comfyui` Web 控制台（一次性票据登录）、`/api/proxy/tela/*`（600s 超时 + SSE 逐行直透）、GPU/磁盘监控、SHA-256 参考图缓存（`/api/tela/refs/*`）、停机前产物自动收割归档（`/api/tela/harvest`）、`TelaRequestGate` 排他门禁、Agent 自升级与回滚 |
| **`127.0.0.1:8188`** | ComfyUI 数据面（仅本机回环） | 经 Agent `:6006` 鉴权隧道访问（禁止公网直连） | `/prompt` 提交工作流、`/ws` 实时步进进度、`/history` 与 `/queue` 状态对账、`/upload/image` 参考素材上传、`/view` 产物回取、`/free` 显存卸载、`/interrupt` 中断取消 |
| **`127.0.0.1:6009`** | Tela 独立推理服务（仅本机回环） | 经 Agent `:6006` `/api/proxy/tela/*` 透传 | **MiniMax-H3-Image**（`/v1/images`）与 **MiniMax-H3 Ref2VA / FL2VA / RelayVSR**（`/v1/videos`）裸金属加速推理；v0.6.0/v0.6.1 自动启用 `tela_serve_bridge.py` 直调官方 `libtela.so`（ABI v5） |

> **安全边界约束**：所有外部访问均经 Agent `:6006` Token 鉴权（默认禁用 ComfyUI 无鉴权直连回退）；且所有最终产出素材实时回传落盘至本地 `01_brief/`、`02_frames/`、`02_takes/` 并记录 SHA-256，**远程执行面不作为资产真源**。

---

## 3. AutoDL RTX 5090（32GB）引擎部署规范

### 3.1 三盘存储分离布局（防止 30GB 系统盘爆满）

基于 `/opt/AirFactory` 在 AutoDL 上的实测教训，部署前必须严格分离三块存储区域：

| 实例路径 | 存储性质 | 存放内容 | 随「保存镜像」带走？ |
| :--- | :--- | :--- | :--- |
| **`/root/ComfyUI` + `/root/miniconda3/envs/comfyui` + `/root/AirDirector-Agent`** | 系统盘（约 30 GB） | ComfyUI 代码、Python 3.12 环境、PyTorch、编译好的 SageAttention 2.2.0、Tela 二进制、管理 Agent | **是**（环境约 10 GB，模型严禁放此处） |
| **`/root/autodl-fs/models`** | 文件存储（同区域持久，跨实例复用） | 全部大模型权重（MiniMax-H3-Image、MiniMax-H3 Ref2VA/FL2VA、Kandinsky/RelayVSR/VOVR、Qwen3-TTS 等）；`/root/ComfyUI/models` 软链指向此处，Tela 亦直读此处 | **否**（新实例需在控制台绑定同区域原文件存储） |
| **`/root/autodl-tmp`** | 高速数据盘（任务结束可清空） | `pip`/`conda` 缓存、`TMPDIR`、`TORCH_HOME`、`TRITON_CACHE_DIR`、`HF_HOME`、ComfyUI `--output`/`--temp`/`--input-directory`、CUDA 编译工具链 | **否** |

> **新实例断链自检**：用镜像开新实例时，若未绑定原文件存储会导致 `/root/ComfyUI/models` 软链悬空。控制面在调用 `/api/models` 时必须展示 `autodlFsAvailable` 诊断信息；若已挂载新空存储则自动 `mkdir -p /root/autodl-fs/models` 恢复软链可用。

### 3.2 RTX 5090（Blackwell `sm_120`）环境与关键踩坑加固

1. **驱动与 PyTorch 通道**：RTX 5090 需 NVIDIA 驱动 ≥ 580，PyTorch 选用 `cu130` / `cu132` 通道（无卡开机保存镜像阶段可保守选 `cu126`，带卡开机后验证 `torch.cuda.is_available() == True`）。
2. **启动参数加固（`agent_config.json` 的 `comfy_extra_args`）**：
   - `--enable-cors-header '*'`：兼容 ComfyUI 0.44+ 的 Host/Origin 校验中间件，避免控制面打开控制台或直连报 403；
   - `--disable-cuda-malloc --reserve-vram 1`：规避 `cudaMallocAsync` 在 32GB 显存动态卸载场景下触发 `CUDA error: invalid argument` 导致进程直接 abort；
   - 自动重定向 `--output-directory` / `--temp-directory` / `--input-directory` 至 `/root/autodl-tmp/ComfyUI/*`。
3. **SageAttention 2.2.0 源码编译（MiniMax-H3 必备）**：
   - **严禁直接 `pip install sageattention`**（PyPI 仅 1.0.6，缺少 `per_warp_int8_cuda` 等符号，KJNodes 导入时吞掉异常导致运行时报错）；
   - 在 `/root/autodl-tmp` 安装与 PyTorch 同主次版本的 `cuda-nvcc`（如 `13.2.*`），指定 `TORCH_CUDA_ARCH_LIST="12.0a"`（RTX 50 系 `sm_120`）与 `-std=c++20` 编译安装至 `comfyui` 环境（约 60 MB，随镜像带走，运行时不依赖数据盘工具链）。
4. **国内网络与学术加速分流铁律**：
   - **自定义节点克隆（GitHub）**：优先 `source /etc/network_turbo`，失败自动回退 `gh-proxy` 与 tarball；
   - **PyPI 依赖与大模型下载（ModelScope / hf-mirror）**：**严禁开启学术加速**（必须先 `unset http_proxy https_proxy all_proxy`），通过测速自动优选清华/阿里云/中科大/腾讯源，大文件用 `wget -c` 或 `curl`（低速 < 200 KB/s 持续 20s 自动切源），避免 `hf download` 挂死或走 Xet 绕过镜像。

### 3.3 Agent 零 SSH 自升级与回滚机制

直接复用 `agent/comfy_agent.py`（§12）的健壮自管理闭环：
- 打包新版 zip（剔除 `agent_config.json` / `agent.pid` / `agent.log` / `.backup/`），经 `POST /api/agent/update` 上传；
- Agent 执行：**防 zip 炸弹（≤256MB）与路径穿越校验 → `py_compile` 语法门禁（失败立即拒绝，现役零影响）→ 旧版备份至 `.backup/` → 逐文件 `os.replace`（失败自动回滚）→ 恢复 `.sh` 0755 权限 → 防重自重启**；
- 异常时调用 `POST /api/agent/rollback` 一键回滚至上一版本。

---

## 4. ComfyUI 与 Tela 双引擎接入与能力路由

### 4.1 工作流矩阵（继承 AirFactory 5090 实测清单）

AirDirector 在 `packages/engines/assets/comfyui-bundle/` 中内置经过 RTX 5090 32GB 实测通过的 API-format 工作流与参数清单（Manifest）：

| 能力域 | 引擎 / 工作流 ID | 核心模型与参数（RTX 5090 32GB 实测） | 对应 AirDirector 业务场景 |
| :--- | :--- | :--- | :--- |
| **文生图 / 参考生图（主力）** | **Tela `H3-IMAGE`** | `minimax_h3_image_pruned_int8_convrot`（6 步蒸馏、`cfg=1.0`、`sampler=euler`、`shift=3/3`；支持 1–9 张 `<Picture 1..9>`；故事素描走 4 步极速 `fastMode`） | 全部筹备资产、4K 4:3:3 三区定妆母版、分镜故事双图写实素描与镜头参考场景/首尾帧 |
| **参考生视频（主力）** | **Tela / ComfyUI `V78`** | `minimax_h3_ref2va_pruned_int8_convrot` + Ref2V Turbo LoRA；`draft` 极速预览与 `1080p` 两段式母版；参考图 >6 张自动降 `match` 防 15s OOM | 拍摄「参考图模式」（角色/场景多参考一致视频，后台自动经 `video_h3_ingredients` 优化提示词） |
| **首尾帧生视频（主力）** | **Tela / ComfyUI `V80` / `V81`** | `minimax_h3_fl2va_pruned_int8_convrot`（`V80` 基线 / `V81` 4+4 Hourglass + 1920×1088 Stage 2） | 拍摄「首尾帧模式」（后台自动经 `video_h3_frames` 优化帧对齐提示词） |
| **视频 4K 超分** | **ComfyUI `A11` / `A12`** | `A11` RelayVSR x2 (`relayvsr_x2_lightx2v_int8_convrot`) / `A12` VOVR | `Nature` 4K60 风光与 `Film` 4K 母版视频超分 |
| **图片 4K 超分** | **ComfyUI `A01`** | Kandinsky ImageSR 2.0（人物保真，creativity=1）+ 轻锐化 alpha 0.05 | 离线或历史图片 4K 放大 |
| **音色克隆** | **ComfyUI `A21`** | Qwen3-TTS 0.6B 3 秒音色克隆 | 播客/角色音色克隆 |
| **本地 3D 场地构建** | **本地无头 Blender (`ad_arch_kit`)** | 本地 Blender 4.x/5.x 执行 Agent CLI 生成（含自动一轮报错修复）的 `bpy` 单色建模脚本 | 筹备/素材库「场地模型」导出 `venue.glb`、`venue.blend`、`preview.png` 与多机位 `venue_meta.json` |
| **历史兼容生图** | ComfyUI `G01` / `G02`（遗留） | Qwen-Image 2.1（现已由 Tela `H3-IMAGE` 全面替代） | 仅保留历史工作流兼容参考 |

### 4.2 Tela 引擎独立托管架构与优化机制（推荐默认模式）

AirDirector 统一通过 `TelaEngineAdapter` 驱动 Tela，并以 **模式 B：独立常驻服务（`127.0.0.1:6009`，经单端口鉴权 Agent `:6006` `/api/proxy/tela/*` 透明中转）** 作为标准落地形态（模式 A 仅保留兼容接口）：

1. **`libtela.so` ABI v5 桥接与零拷贝流式封装（`tela_serve_bridge.py`）**
   - 针对上游 `tela serve` v0.6.0/v0.6.1 处理多参考图时的锁升级回归（PR #576：`cannot upgrade shared ledger gate`），Agent 自动拉起 `tela_serve_bridge.py` 直接以 `ctypes` 调用官方 `/opt/tela/lib/libtela.so`（ABI v5），待上游 `v0.6.2+` 修复后自动切回原生 `tela serve`；
   - **零大内存/零临时盘流式封装**：按帧从 `out.frames` C 指针直接管道喂入 `ffmpeg stdin`（`-preset fast`），消除 15s 1088p 视频 ~2.27 GB 原始 RGB24 内存拷贝与落盘 IO；
   - **精确 `1920×1080` 成片规格对齐**：`1920×1088 → 1920×1080` 执行无损居中裁切（`crop=1920:1080:0:4`），`1536×864 → 1920×1080` 执行 Lanczos 等比放大裁切，与 ComfyUI `V78/V80` 剪辑轨严格对齐；
   - **增量 `tela_set` 与 `lora=none` 防粘滞**：分离结构参数与每镜易变路径（`first-frame`/`last-frame`/`prompt-refs`），连续 FL2VA 任务仅增量更新避免 `reset=on` 破坏热态缓存；每次请求显式前置 `lora=none` 防止旧 LoRA 跨镜残留；
   - **SSE 事件流、实时去噪预览与任务持久化**：提供 `GET /v1/videos/{id}/events`（SSE 逐行直透）、`GET /v1/videos/{id}/preview`（节流编码 `decoded_rgb` JPEG 供拍摄页实时监看与提前取消止损）、`GET /v1/videos`、`POST /v1/videos/{id}/remix` 及 `jobs.json` 持久化，并回传 `encode_ms`/`sample_ms`/`decode_ms`/`mux_ms`/`is_cache_hit`/`peak_bytes` 遥测写入 Take 元数据。
2. **Agent 控制面护栏（`comfy_agent.py` v1.4.0）**
   - **完整数据盘环境信封与显存护栏**：自动注入 `TELA_CACHE`/`TELA_SPILL_DIR`/`TMP`/`TEMP`/`TMPDIR`/`HF_HOME`/`TELA_WORK_DIR`/`TELA_OUTPUT_DIR`/`TELA_FFMPEG`/`TELA_FFPROBE` 全部重定向至 `/root/autodl-tmp`，并支持配置 `tela_vram_budget`（`--vram-budget`）与 `tela_gpu_limit`（`--gpu-limit`）；
   - **SHA-256 参考素材内容寻址缓存**：新增 `/api/tela/refs/stat` 与 `/api/tela/refs/upload`，客户端按 `sha256` 去重二进制直传至 `/root/autodl-tmp/tela-refs/` 并在请求中传远端本地路径（兼容旧版 Agent 自动回退 Base64 Data URI），彻底消除 33% Base64 膨胀与 64MB JSON 限制，并支持音频参考（`audio-ref`）与视频动作参考（`guide`）；
   - **FIFO 读写/排他门禁（`TelaRequestGate`）与 B 层 CLI 任务**：HTTP 推理/查询共享进入，停机、`POST /api/tela/refmods/build`（预编码高频角色/场景 `.refmod` 模块）与 `POST /api/tela/upscale`（独立原生 RelayVSR 放大）独占进入，先排空在途队列并 `/free` 再执行；
   - **探活容错与停机前产物收割**：`probe_health_resilient()` 容忍 CUDA Graph 编译期短暂超时；双引擎切换（Tela → ComfyUI）调用 `stopTela()` 释放 ~21 GiB Host RAM 前，自动执行有界 `harvest_completed()` 将已完成 MP4 归档至 `/root/autodl-tmp/tela-archive/`，支持客户端断线/切换后经 `reconcileVideoJob()` 零损失认领。

### 4.3 Tela 两档质量预设、分层参考条件与成本护栏映射

- **成本计量适配**：AutoDL 远程 5090 实例按**机时计费**（如 ¥X/小时），区别于云端按次计费 API。`cost_ledger` 同时支持记录「云端按次费用（Gemini / 云 API）」与「AutoDL 按秒折算算力成本（`duration_sec * hourly_rate / 3600`）」，统一纳入顶部成本护栏与 Recipe Hash 去重缓存（命中本地已有成品同样 **¥0.00、0 秒等待**）。
- **Tela 拍摄两档预设（拍摄页可按镜切换，持久化至 `brief.telaQuality`，兼容旧值 `standard`/`master` 自动归入 `1080p`）**：
  - **`draft`（极速）**：单段精确 16:9 `512×288`（零后处理缩放）、优先 4 步 LoRA（Ref2VA 用 `ref2v_turbo_4step` / FL2VA 用 `pdmd_4nfe`）、参考图强制 `match` 缩放、关闭音频分支（`audio=none` 且跳过本地音轨均衡）、`spark-warmup=0`、`crf=23`，以最快速度预览构图、走位与运镜；
  - **`1080p`（最高画质，默认）**：一采对齐精确 16:9 `1024×576`，自动注入与 ComfyUI `BasicScheduler(beta, 0.6, 0.6)` + `MiniMaxH3SigmaShift` 等价的显式 `--knots` 曲线；两段 3D 潜空间放大 `4+4`（≤10s Ref2VA 扩至 `1920×1088`，`>10s` 长镜头与 FL2VA 自动降载至 `1536×864` 防 OOM），一采 `spark-warmup=1.0` 全稠密防重影、二采 `0.35`，最终输出精确 `1920×1080`（`crf=12`）；
  - **`prompt_only` 风格参考分离**：角色/场景/道具/服装及 4K 三区定妆卡走全量参考（Video VAE + Qwen3-VL），色卡（`palettes`/`luts`）与纯光影氛围参考自动标记 `prompt_only: true`（`prompt-refs=sN`），降低无效 latent 与人物重影。
- **默认四级路由策略**：
  - `Tier 1 (Godot Previz)` → 本地 Godot MCP（零费用）；
  - `Tier 2 (Gemini Keyframe)` → Gemini API 或远程 ComfyUI `G01/G02`（离线/低成本替代）；
  - `Tier 3 (H3 Draft)` → 远程 RTX 5090：**Tela `draft` 极速档**验证动态与构图；
  - `Tier 4 (H3 Master)` → 远程 RTX 5090：**Tela `1080p`（最高画质档）** 或 **ComfyUI `V78/V80`**（1080p INT8 8 步 4+4）。

---

## 5. 统一 GPU 调度、显存管理与断线对账

完整吸收 `/opt/AirFactory` 在 `jobScheduler.ts`、`comfyClient.ts` 与 `shotJobRecovery.ts` 中沉淀的 5 项核心调度机制，落入 AirDirector 的 `packages/engines/src/scheduler/`：

### 5.1 单卡严格互斥队列（防 32GB 显存 OOM）

- 按 `gpu:<serverId>` 建立全局互斥队列，单卡默认并发上限 **`maxConcurrentPerNode = 1`**（可配置，但 RTX 5090 32GB 跑 H3 强烈锁定为 1）；
- 避免工作台同时触发首尾帧、参考视频、4K 放大、音色克隆等多个任务并发压爆 32GB 显存；
- 链式后处理（如 `V78` 生成后自动接 `A11` 放大）通过 `bypassQueue: true` 复用外层已持有的 GPU 槽位，杜绝重入队列死锁。

### 5.2 模型指纹亲和度调度与智能 `/free` 换模

- **工作流模型指纹（`workflowShape`）**：仅提取工作流中 `UNETLoader`、`CLIPLoader`、`VAELoader` 的模型文件名排序拼接生成指纹；
- **二级亲和度引擎聚类选任务**：同优先级等待队列中，第一优先挑选 `workflowShape` 完全一致的任务（零 `/free` 复用已加载权重与 LoRA）；第二优先聚类同引擎家族（`tela:*` 与 `comfyui:*` 分别连续执行），最大限度减少跨引擎 `stopTela()` 冷重启次数；最后按 FIFO 调度；
- **按需 `/free` 释放**：仅当 `currentShape !== previousShape` 时才在提交前调用 `POST /free {unload_models:true, free_memory:true}`；小模型工具流（如 A21 音色克隆）可设 `skipModelFree: true` 避免误卸大模型。

### 5.3 双通道进度跟踪与高可靠产物回取

```mermaid
sequenceDiagram
    participant W as AirDirector Utility Process
    participant C as AutoDL ComfyUI (Agent :6006 → 127.0.0.1:8188)
    participant DB as project.db (WAL)

    W->>C: 1. POST /upload/image (最多重试 3 次, 重建 FormData)
    W->>C: 2. 跨模型切换时 POST /free 卸载旧显存
    W->>C: 3. POST /prompt (携带 client_id = ad-<jobId>)
    C-->>W: 返回 prompt_id (落库 external_ref)
    par 双路完成监听
        W->>C: WS /ws 实时接收 progress (500ms 节流推送 UI)
    and 兜底轮询
        W->>C: 每 1.5s GET /history/:promptId (识别 status_str=error/completed)
    end
    W->>C: 4. GET /view 下载产物 (600s 长超时 + 3 次重试, 过滤 temp/input)
    W->>DB: 5. 落盘 02_takes/ + 计算 SHA-256 + 写 takes & cost_ledger
```

### 5.4 进程重启与断线恢复对账（`JobReconciler`）

AirDirector 桌面端关闭或网络抖动后重新打开项目时，自动扫描 `takes` / `jobs` 中未终结的远端任务：
1. **已拿到 `promptId`**：调用 `readPromptState` 依次查询 `/queue` 与 `/history/:promptId`；
   - **关键防误判**：若 AutoDL 网关瞬时返回 404/502 导致查询异常，**绝不判为 `missing`**，保留状态待下一轮重试（避免误杀仍在跑的 15 秒长视频）；
   - 若远端已 `success`：校验 `jobId` 未被新任务覆盖后，通过 `/view` 补拉产物落盘 `02_takes/` 并回写 `project.db`；
   - 若远端 `error` 或确认 `missing`：收口为 `failed`，累计镜头 `fail_streak`（达 2 次触发回退提示）并立即释放 GPU 队列槽位。
2. **尚未拿到 `promptId` 或上次进程遗留的 `queued`**：对比 `startedAt < processStartedAt - 5s`，立即收口为中断失败，防止前端按钮长期锁死。

---

## 6. 资源维护、清单对齐与崩溃自愈

### 6.1 权威资源巡检与一键对齐（`ProvisionService`）

坚持 **「平台内置清单是唯一事实来源，计数只认服务器真实状态」** 原则，连接 AutoDL 实例后并发执行四维检查：

| 检查维度 | 探测接口 | 判定标准 | 自动修复（`provision`） |
| :--- | :--- | :--- | :--- |
| **1. 工作流清单** | `GET /api/workflows` + `GET /api/workflows/get` | 比对 `user/default/workflows/<name>.json` 的规范化 JSON SHA-256 | 推送 UI 格式工作流并回读校验；不删除用户自定义工作流 |
| **2. 自定义节点包** | `GET /api/nodes` + ComfyUI `/object_info` | **目录存在且关键节点类型全部在 `/object_info` 成功加载**（缺任一即标红） | 经 `/api/exec` 幂等执行 `custom-nodes.sh`（git clone/pull + pip）并重启 ComfyUI |
| **3. ComfyUI 核心节点** | ComfyUI `/object_info` | 校验 `MiniMaxH3ReferenceToVideo`、`MiniMaxH3ImageToVideo`、`RelayVSRConditioning`、`VSRDecode` 等核心类型 | 缺失时标红提示升级 ComfyUI（≥ 0.45/0.48），不自动强行 `git pull` |
| **4. 模型与存储健康** | `GET /api/files/stat` + `GET /api/models` | 校验 `models.txt` 中全部模型文件存在性与体积；检查 `/root/autodl-fs` 挂载状态 | 按 `models.txt` 通过 ModelScope / hf-mirror 国内直链断点续传补齐 |

### 6.2 双侧 Watchdog 崩溃自愈（零误杀长视频）

继承 `comfyWatchdogService.ts` 的生产防误杀设计：
- **仅守护 `service_status === 'running'` 的实例**：用户主动停止的实例绝不自动拉起；
- **防重负载误杀机制**：每 **40 秒**探活 `/system_stats`（超时 **20 秒**）；若超时先追加检查 `/queue`，**队列非空则判定正在重负载采样，立即清零失败计数且不重启**；连续失败达到 **2 次** 且 `agent :6006` 可达时，才下发 `POST /api/service/start` 自动拉起，并进入 **180 秒冷却期**；
- 与实例侧 `start_agent.sh` 守护互补，CUDA 异常退出后先探测到的一侧拉起，另一侧见端口已在线自动跳过。

### 6.3 远端资源维护与磁盘清理

在 AirDirector「设置 → 算力工作站」页提供轻量运维视图（全部经单端口鉴权 Agent `:6006` 通信，隐藏底层细节）：
- **实时遥测卡片**：展示 GPU 型号（RTX 5090）、显存占用（如 `24.8 / 32.0 GB`）、温度、利用率，以及 `/`、`/root/autodl-fs`、`/root/autodl-tmp` 三盘剩余空间；
- **一键清理临时盘**：清理 `/root/autodl-tmp/ComfyUI/{output,temp,input}` 中已回传至本地的过期中间产物，释放数据盘空间；
- **手动释放显存 / 重启服务 / 查看尾部日志**：直连 `/free`、`/api/service/restart`、`/api/service/logs?tail=200`。

---

## 7. AirDirector 侧接口契约与落地集成清单

### 7.1 `packages/engines` 目录扩充建议

```text
packages/engines/
├── assets/
│   ├── agent/                       # 远端 Agent 部署包（comfy_agent.py :6006 统一鉴权网关 / tela_serve_bridge.py / install_tela.sh / start_agent.sh / selftest.py）
│   └── comfyui-bundle/              # 唯一事实来源：workflows/api, workflows/ui, manifests, custom-nodes.sh, models.txt
├── src/
│   ├── ad-arch-kit.ts               # 内置 Blender 仿真单色建筑/家具组件库（ad_arch_kit.py）
│   ├── blender-venue.ts             # 本地无头 Blender 3D 场地构建与导出（GLB / blend / preview / Y-up cameras）
│   ├── blender-stage.ts             # 多机位白模执行器
│   ├── remote/
│   │   ├── agent-client.ts          # 封装 :6006 鉴权网关 HTTP + ComfyUI/Tela 代理 + 流式 exec + Range 传输
│   │   ├── comfy-client.ts          # 封装经 Agent 桥接的 ComfyUI (:8188) 数据面 + WS/history 双路等待 + /free + /view 重试
│   │   ├── tela-adapter.ts          # Tela 引擎适配器（MiniMax-H3-Image `/v1/images` + Video `/v1/videos`）
│   │   ├── provision-service.ts     # 四维资源巡检与一键幂等对齐
│   │   └── watchdog-service.ts      # 40s 探活 + 队列免杀 + 2次阈值 + 180s 冷却自愈
│   └── scheduler/
│       └── gpu-job-scheduler.ts     # 多节点 5090 集群互斥队列 + workflowShape 亲和度与故障转移
```

- **MiniMax-H3-Image（Tela Bridge `1.7.0` `/v1/images`）**：与视频共享同一 `libtela.so` 实例及常驻 Qwen3-VL 32B 文本编码器，使用 `minimax_h3_image_pruned_int8_convrot.safetensors`（6-step 蒸馏、`cfg=1.0`、`sampler=euler`、`shift=3/3`、`image-vae=auto`、`audio=none`），支持最多 9 张 `<Picture 1..9>` 参考图、2K（`1920×1080` ~2.3s）与原生 4K（`3840×2160` ~5.9s）无损 PNG 直出；4:3:3 三区定妆母版采用精确 1:1 槽位分辨率（左区 `1536×2160`、中右区 `1152×2160`）并对既有三区参考图自动裁切留白防压扁。
- **FL2VA 短镜头原生 1080p 与 GPU 分相合批（Phase-Batching）**：
  - `FL2VA (V80)` `<=8s` 短镜头 Stage 2 直出原生 `1920×1088 → 1920×1080`（5090 峰值 28.0 GiB），`>8s` 及 `Ref2VA >10s` 自动降载 `1536×864` 保稳定；
  - 批产调度严格采用「本地 Blender 无头多机位白模（Phase A）→ Tela H3-Image 全场资产/空景/双 Seed 首尾帧批跑（Phase B）→ Gate 2 审图 → Tela FL2VA 全场 Draft 粗拍 → Gate 3 串播审片 → 一键批量升 1080p（Phase C）」，消除跨模型 21GB 权重的反复冷重载开销。

### 7.2 面向 `ARCHITECTURE.md` 的联动更新要点

1. **顶部引擎状态灯**：`MiniMax-H3` 状态灯关联至已激活的 AutoDL RTX 5090 节点（显示 `5090 · ComfyUI/Tela Ready` 或 `Busy · 68%`），点击可快速打开节点显存/资源维护面板与一键启停；
2. **严格遵守 AirDirector 铁律**：
   - 远端生成产物下载回本地后，统一存入项目 `02_takes/<ch_code>/` 并以 **POSIX 相对路径 + SHA-256** 写入 `project.db`，绝不在项目库中写入远端 URL 或绝对路径；
   - 任何提交至 AutoDL 5090 的任务同样受「Recipe Hash 缓存去重 → 预算/机时护栏 → 单镜连败 2 次熔断回退」三道关卡约束；
3. **测试验收标准**：
   - 单元测试必测：`workflowShape` 模型指纹计算、二级亲和引擎聚类顺序、`gpu:<serverId>` 单卡互斥锁、网关 404/502 不误判 `missing`、Watchdog 重负载队列免杀逻辑、Tela 两档预设（`draft` / `1080p`）与 Beta `--knots`、`lora=none` 前置清空、`prompt_only` 风格图分离、SSE/预览/归档认领、以及 `tela_serve_bridge.py` 1080p 裁切缩放与增量 `tela_set` 逻辑；
   - 真机联调验证（AutoDL RTX 5090 32GB）：单端口鉴权 Agent `:6006` 桥接 ComfyUI `127.0.0.1:8188` + Tela `127.0.0.1:6009` 联通测试、四维资源巡检全绿、Tela `H3-IMAGE`（2K/4K 与 4:3:3 定妆母版）、Tela `极速 / 1080p` 与 `V78/V80/V81` 实机画质/耗时 AB 对比（含 15s 降载）、实时去噪预览帧及停机收割后断线认领验证。

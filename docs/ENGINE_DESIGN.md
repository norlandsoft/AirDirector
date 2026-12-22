# AirDirector 远程算力与双引擎设计文档（AutoDL RTX 5090 · ComfyUI + Tela）

> **文档版本**：v1.0  
> **调研基线**：`/opt/AirFactory` 生产实测实现（`agent/comfy_agent.py`、`comfyClient.ts`、`jobScheduler.ts`、`comfyWatchdogService.ts`、`comfyProvisionService.ts`、`shotJobRecovery.ts`、`docs/COMFYUI-DEPLOY.md`、`docs/AGENT-API.md`）  
> **对应架构基线**：[PRD.md](PRD.md)（v2.2） · [ARCHITECTURE.md](ARCHITECTURE.md)（v2.0）  
> **目标算力规格**：AutoDL 远程 GPU 实例（NVIDIA RTX 5090 · 32 GB 显存 · Blackwell `sm_120`）  
> **更新日期**：2026-12-21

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

AirDirector 桌面端运行在本地 macOS 上，负责极简导演前台、SQLite 账本、720p VideoToolbox Proxy 审片与 FFmpeg 增量拼接；但 **MiniMax-H3 视频生成（Ref2VA / FL2VA）**、**Qwen-Image 2.1 高精参考生图**、**RelayVSR 视频 4K 超分** 等重型模型单主权重即达 20+ GB，本地端侧算力无法承载。

结合对前代项目 `/opt/AirFactory` 的深度调研，本设计完整继承并演进其经过 **RTX 5090 32GB 真机验证**的 AutoDL 远程算力方案，同时引入新一代 **Tela（`sfumato-ai/tela`）C++20/CUDA 裸金属推理引擎**，构建 **ComfyUI + Tela 双引擎协同体系**：

| 维度 | ComfyUI 引擎（AirFactory 实测主力） | Tela 引擎（MiniMax-H3 专用加速） | AirDirector 协同策略 |
| :--- | :--- | :--- | :--- |
| **底层实现** | Python + PyTorch + 节点图（支持任意自定义节点生态） | 纯 C++20/CUDA 单二进制（零 Python 依赖，支持 Blackwell NVFP4 + Spark 稀疏注意力） | 共存于同一台 AutoDL RTX 5090 实例，受同一 GPU 互斥锁调度 |
| **优势能力** | 覆盖全链路（Qwen-Image 2.1 生图/局部编辑/抠图、MiniMax-H3 INT8 convrot 高保真母版、VOSR2/Kandinsky/RelayVSR 4K 超分、Qwen3-TTS 音色克隆） | MiniMax-H3 推理在 RTX 5090 上提速约 **1.7x–1.8x**，支持低显存流式推理，启动零节点图开销 | **Tier 3 Draft** 优先走 Tela + Spark 极速验证动态；**Tier 4 Master** 走 ComfyUI INT8（或 Tela 高精档）保细节 |
| **画质与生态权衡** | INT8 convrot 画质稳定、无 4-bit 斑块伪影，但切换大模型耗时较长 | NVFP4 速度极快但部分复杂光影/细节存在 4-bit 质量折损，且仅覆盖 H3/放大核心链路 | 按档位与任务类型自动路由，并在创作坞支持导演手动指定后端 |

---

## 2. 总体部署拓扑与双通道通信架构

继承 `/opt/AirFactory` 在 M12 阶段验证定型的 **「管理面 / 数据面双通道直连」** 架构，**彻底退役不稳定的 SSH 通道**，日常启停、文件同步、模型维护、日志排查与工作流执行全部走 HTTP/WS：

```mermaid
flowchart LR
    subgraph LOCAL["本地 macOS · AirDirector Electron 桌面端"]
        UI["Renderer (4 大视图 + 引擎维护页)"]
        WORKER["Utility Process: TaskScheduler + GpuQueue + Watchdog"]
        DB["project.db / library.db (本地资产真源)"]
    end

    subgraph AUTODL["AutoDL 远程实例 (RTX 5090 32GB · Ubuntu)"]
        AGENT["Python Agent :6008 (管理面 · /root/AirDirector-Agent)"]
        COMFY["ComfyUI :6006 (数据面 · 全链路工作流)"]
        TELA["Tela Engine :6009 或 ComfyUI 内嵌节点 (H3 极速推理)"]
        FS[("/root/autodl-fs/models 持久模型盘")]
        TMP[("/root/autodl-tmp 临时输出/缓存盘")]
    end

    UI <--> WORKER
    WORKER <--> DB
    WORKER -- "HTTP 管理面 (启停/文件/节点/模型/自升级)" --> AGENT
    WORKER -- "HTTP/WS 数据面 (/prompt /ws /history /view)" --> COMFY
    WORKER -- "HTTP/CLI 推理面 (Ref2VA / FL2VA / H3-Image)" --> TELA
    AGENT -- "进程启停 · 显存互斥切换 · 日志采集" --> COMFY
    AGENT -- "进程启停 · 显存互斥切换" --> TELA
    COMFY --> FS
    COMFY --> TMP
    TELA --> FS
    TELA --> TMP
```

### 2.1 端口与职责划分

| 端口 | 服务角色 | 平台访问方式 | 核心职责 |
| :--- | :--- | :--- | :--- |
| **`:6008`** | 远端管理 Agent（纯 Python 标准库单文件，源自 `comfy_agent.py`） | AutoDL 自定义服务端口映射 | ComfyUI/Tela 服务启停与日志、GPU/磁盘监控（`/api/system`）、模型/IO 文件断点续传、工作流与自定义节点管理、维护脚本流式执行（`/api/exec`）、Agent 自身 zip 热升级与回滚 |
| **`:6006`** | ComfyUI 数据面（HTTP + WebSocket） | AutoDL 自定义服务端口映射 | `/prompt` 提交工作流、`/ws` 实时步进进度、`/history` 与 `/queue` 状态对账、`/upload/image` 参考素材上传、`/view` 产物回取、`/free` 显存卸载、`/interrupt` 中断取消 |
| **`:6009`**（可选） | Tela 独立推理服务（或通过 ComfyUI 节点复用 `:6006`） | AutoDL 端口映射或经 Agent 代理 | MiniMax-H3 Ref2VA / FL2VA / H3-Image 裸金属加速推理与进度查询 |

> **安全边界约束**：AutoDL 映射出的 `:6008` / `:6006` / `:6009` 等同于实例管理与算力入口，生产环境必须通过**反向代理鉴权 / IP 白名单 / 隧道**限制来源，严禁无保护公网裸奔；且所有最终产出素材必须实时回传落盘至本地 `02_takes/` 并记录 SHA-256，**远程执行面不作为资产真源**。

---

## 3. AutoDL RTX 5090（32GB）引擎部署规范

### 3.1 三盘存储分离布局（防止 30GB 系统盘爆满）

基于 `/opt/AirFactory` 在 AutoDL 上的实测教训，部署前必须严格分离三块存储区域：

| 实例路径 | 存储性质 | 存放内容 | 随「保存镜像」带走？ |
| :--- | :--- | :--- | :--- |
| **`/root/ComfyUI` + `/root/miniconda3/envs/comfyui` + `/root/AirDirector-Agent`** | 系统盘（约 30 GB） | ComfyUI 代码、Python 3.12 环境、PyTorch、编译好的 SageAttention 2.2.0、Tela 二进制、管理 Agent | **是**（环境约 10 GB，模型严禁放此处） |
| **`/root/autodl-fs/models`** | 文件存储（同区域持久，跨实例复用） | 全部大模型权重（MiniMax-H3、Qwen-Image 2.1、VOSR2/Kandinsky/RelayVSR、Qwen3-TTS 等）；`/root/ComfyUI/models` 软链指向此处，Tela 亦直读此处 | **否**（新实例需在控制台绑定同区域原文件存储） |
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

| 能力域 | 工作流 ID | 核心模型与参数（RTX 5090 32GB 实测） | 对应 AirDirector 业务场景 |
| :--- | :--- | :--- | :--- |
| **文生图 / 参考生图** | `G01` / `G02` | Qwen-Image 2.1 (`int8_convrot` + `qwen3vl_8b`)，支持 1–6 张参考图 | 角色设定、场景参考、Tier 2 关键帧（与 Gemini 互补或离线替代） |
| **参考生视频（主力）** | `V78` | `minimax_h3_ref2va_pruned_int8_convrot` + Ref2V Turbo 4step LoRA；480p 预览 4 步（2+2），1080p 正式 6 步（3+3）；参考图 >6 张自动降 `match` 防 15s OOM | Tier 3 草稿 / Tier 4 母版（角色/场景多参考一致视频） |
| **首尾帧生视频** | `V80` | `s3_raw_int8` + DMAD/PDMD 6+0 两段采样（一采 1024×576、二采 1536×864 → lanczos 1080p，15s 约 224s） | 绑定 Godot Previz / Gemini 首尾帧生成运镜可控视频 |
| **视频 4K 超分** | `A11` | `relayvsr_x2_lightx2v_int8_convrot` + `relayvsr_flash_vae_x2_fp32`（1080p → 3840×2160） | `Nature` 4K60 风光与 `Film` 4K 母版第二段放大 |
| **图片 4K 超分** | `A01` / `A02` | VOSR2（通用）/ Kandinsky ImageSR 2.0（人物保真，creativity=1）+ 轻锐化 alpha 0.05 | 关键帧与角色/场景定妆照 4K 交付 |
| **图像精修与配音** | `A03`–`A06` / `A21` | Qwen 2.1 Turbo 局部移除/重绘/融合/抠图；Qwen3-TTS 0.6B 3 秒音色克隆 | 镜头首帧局部修瑕与播客/角色音色克隆 |

### 4.2 Tela 引擎双模式接入方案

Tela（`sfumato-ai/tela`）提供两种与 ComfyUI 协同的部署模式，AirDirector 统一封装为 `TelaEngineAdapter`：

1. **模式 A：ComfyUI 内嵌 Tela 节点模式（推荐首发，零额外端口）**
   - 在 AutoDL 实例的 ComfyUI 中启用 Tela 节点与 `USE TELA H3 ENGINE` 开关（支持 `Spark` 稀疏注意力与 7 种采样器如 `res_multistep`、`dpmpp_2m_sde`），继续复用 `:6006` 队列、`/ws` 进度与 `/interrupt` 取消协议；
   - 优势：无需新增端口映射，与 ComfyUI 共用同一进程显存管理，切换开关即在「Tela + Spark 极速档」与「ComfyUI INT8 原生档」之间无缝切换。
2. **模式 B：Tela 独立常驻服务模式（`:6009`，进阶可选）**
   - 直接在实例部署 Tela 单二进制服务（由 Agent `:6008` 托管启停与状态查询），共享 `/root/autodl-fs/models` 模型目录；
   - **显存互斥协议**：当控制面调度器从 ComfyUI 任务切换至独立 Tela 任务时，先向 ComfyUI `:6006` 发送 `POST /free {unload_models:true, free_memory:true}` 释放 32GB 显存，确认空闲后再派发 Tela 推理任务；反之亦然。

### 4.3 与 AirDirector 四级路由和成本护栏的映射

- **成本计量适配**：AutoDL 远程 5090 实例按**机时计费**（如 ¥X/小时），区别于云端按次计费 API。`cost_ledger` 同时支持记录「云端按次费用（Gemini / 云 API）」与「AutoDL 按秒折算算力成本（`duration_sec * hourly_rate / 3600`）」，统一纳入顶部成本护栏与 Recipe Hash 去重缓存（命中本地已有成品同样 **¥0.00、0 秒等待**）。
- **默认路由策略**：
  - `Tier 1 (Godot Previz)` → 本地 Godot MCP（零费用）；
  - `Tier 2 (Gemini Keyframe)` → Gemini API 或远程 ComfyUI `G01/G02`（离线/低成本替代）；
  - `Tier 3 (H3 Draft)` → 远程 RTX 5090：**Tela + Spark（480p/720p 4 步）** 极速验证动态与构图；
  - `Tier 4 (H3 Master)` → 远程 RTX 5090：**ComfyUI `V78/V80`（1080p INT8 6 步）**，勾选 4K 时自动链式衔接 **`A11` RelayVSR 4K 放大**（放大失败降级保留 1080p 原片并标记 `upscaled: false`）。

---

## 5. 统一 GPU 调度、显存管理与断线对账

完整吸收 `/opt/AirFactory` 在 `jobScheduler.ts`、`comfyClient.ts` 与 `shotJobRecovery.ts` 中沉淀的 5 项核心调度机制，落入 AirDirector 的 `packages/engines/src/scheduler/`：

### 5.1 单卡严格互斥队列（防 32GB 显存 OOM）

- 按 `gpu:<serverId>` 建立全局互斥队列，单卡默认并发上限 **`maxConcurrentPerNode = 1`**（可配置，但 RTX 5090 32GB 跑 H3 强烈锁定为 1）；
- 避免工作台同时触发首尾帧、参考视频、4K 放大、音色克隆等多个任务并发压爆 32GB 显存；
- 链式后处理（如 `V78` 生成后自动接 `A11` 放大）通过 `bypassQueue: true` 复用外层已持有的 GPU 槽位，杜绝重入队列死锁。

### 5.2 模型指纹亲和度调度与智能 `/free` 换模

- **工作流模型指纹（`workflowShape`）**：仅提取工作流中 `UNETLoader`、`CLIPLoader`、`VAELoader` 的模型文件名排序拼接生成指纹；
- **亲和度优先选任务**：同优先级等待队列中，优先挑选与该 GPU 刚执行完的 `workflowFingerprint` 一致的任务（例如连续跑完 5 个 H3 视频镜头后再切去跑 Qwen 图片），避免 21 GB 主模型在 32 GB 卡上反复卸载重载（单次重载耗时数分钟）；
- **按需 `/free` 释放**：仅当 `currentShape !== previousShape` 时才在提交前调用 `POST /free {unload_models:true, free_memory:true}`；小模型工具流（如 A21 音色克隆）可设 `skipModelFree: true` 避免误卸大模型。

### 5.3 双通道进度跟踪与高可靠产物回取

```mermaid
sequenceDiagram
    participant W as AirDirector Utility Process
    participant C as AutoDL ComfyUI (:6006)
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
- **防重负载误杀机制**：每 **40 秒**探活 `/system_stats`（超时 **20 秒**）；若超时先追加检查 `/queue`，**队列非空则判定正在重负载采样，立即清零失败计数且不重启**；连续失败达到 **2 次** 且 `agent :6008` 可达时，才下发 `POST /api/service/start` 自动拉起，并进入 **180 秒冷却期**；
- 与实例侧 `start_agent.sh` 守护互补，CUDA 异常退出后先探测到的一侧拉起，另一侧见端口已在线自动跳过。

### 6.3 远端资源维护与磁盘清理

在 AirDirector「设置 → 远程算力节点」页提供轻量运维视图（全部走 Agent `:6008`，隐藏底层细节）：
- **实时遥测卡片**：展示 GPU 型号（RTX 5090）、显存占用（如 `24.8 / 32.0 GB`）、温度、利用率，以及 `/`、`/root/autodl-fs`、`/root/autodl-tmp` 三盘剩余空间；
- **一键清理临时盘**：清理 `/root/autodl-tmp/ComfyUI/{output,temp,input}` 中已回传至本地的过期中间产物，释放数据盘空间；
- **手动释放显存 / 重启服务 / 查看尾部日志**：直连 `/free`、`/api/service/restart`、`/api/service/logs?tail=200`。

---

## 7. AirDirector 侧接口契约与落地集成清单

### 7.1 `packages/engines` 目录扩充建议

```text
packages/engines/
├── assets/
│   ├── agent/                       # 远端 Agent 部署包（comfy_agent.py / start_agent.sh / selftest.py）
│   └── comfyui-bundle/              # 唯一事实来源：workflows/api, workflows/ui, manifests, custom-nodes.sh, models.txt
├── src/
│   ├── remote/
│   │   ├── agent-client.ts          # 封装 :6008 管理面 HTTP + 流式 exec + Range 传输
│   │   ├── comfy-client.ts          # 封装 :6006 数据面 + WS/history 双路等待 + /free + /view 重试
│   │   ├── tela-adapter.ts          # Tela 引擎适配器（模式 A 节点开关 / 模式 B 独立服务）
│   │   ├── provision-service.ts     # 四维资源巡检与一键幂等对齐
│   │   ├── watchdog-service.ts      # 40s 探活 + 队列免杀 + 2次阈值 + 180s 冷却自愈
│   │   └── job-reconciler.ts        # 启动/断线对账与产物认领
│   └── scheduler/
│       └── gpu-job-scheduler.ts     # gpu:<serverId> 互斥队列 + workflowShape 模型亲和度调度
```

### 7.2 面向 `ARCHITECTURE.md` 的联动更新要点

1. **顶部引擎状态灯**：`MiniMax-H3` 状态灯关联至已激活的 AutoDL RTX 5090 节点（显示 `5090 · ComfyUI/Tela Ready` 或 `Busy · 68%`），点击可快速打开节点显存/资源维护面板与一键启停；
2. **严格遵守 AirDirector 铁律**：
   - 远端生成产物下载回本地后，统一存入项目 `02_takes/<ch_code>/` 并以 **POSIX 相对路径 + SHA-256** 写入 `project.db`，绝不在项目库中写入远端 URL 或绝对路径；
   - 任何提交至 AutoDL 5090 的任务同样受「Recipe Hash 缓存去重 → 预算/机时护栏 → 单镜连败 2 次熔断回退」三道关卡约束；
3. **测试验收标准**：
   - 单元测试必测：`workflowShape` 模型指纹计算、亲和度队列选任务顺序、`gpu:<serverId>` 单卡互斥锁、网关 404/502 不误判 `missing`、Watchdog 重负载队列免杀逻辑；
   - 真机联调验证（AutoDL RTX 5090 32GB）：Agent `:6008` + ComfyUI `:6006` 联通测试、四维资源巡检全绿、`V78`/`V80` + Tela 极速档出片并自动回传本地 `02_takes/`、模拟客户端中途关闭后重启成功认领已完成视频产物。

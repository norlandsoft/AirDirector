# AirDirector 概要设计与架构设计文档

> **文档版本**：v2.2（Electron 桌面端架构版，同步统一提示词管理 4 阶段 23 项配置、拍摄后台 H3 提示词优化缓存、`shot_frames` 独立存储、3D 场地模型及单端口 Agent 鉴权网关）  
> **对应需求基线**：[PRD.md](PRD.md)（v2.6）  
> **原型参考目录**：[docs/UI/](UI/)（01–04 高保真视觉原型）  
> **协作规范基线**：[AGENTS.md](../AGENTS.md)  
> **目标平台**：macOS 桌面端优先（Apple Silicon + VideoToolbox 硬件加速），兼顾跨平台扩展能力  
> **更新日期**：2027-01-02

---

## 目录

1. [架构目标与设计原则](#1-架构目标与设计原则)
2. [Electron 桌面端技术选型](#2-electron-桌面端技术选型)
3. [系统总体架构与进程/IPC 拓扑](#3-系统总体架构与进程ipc-拓扑)
4. [核心功能模块概要设计](#4-核心功能模块概要设计)
5. [数据模型与持久化设计](#5-数据模型与持久化设计)
6. [外部引擎集成与后台任务调度](#6-外部引擎集成与后台任务调度)
7. [UI 架构、视觉系统与 4 大原型页面映射](#7-ui-架构视觉系统与-4-大原型页面映射)
8. [安全性、错误处理与可观测性](#8-安全性错误处理与可观测性)
9. [源码工程结构与分阶段实施路线图](#9-源码工程结构与分阶段实施路线图)

---

## 1. 架构目标与设计原则

AirDirector 定位为个人影视创作者的本地独立导演工作台（Personal Director's Workbench），采用 **Electron + React/TypeScript 极简前台** 搭配 **Node.js 独立后台 Worker + 本地媒体/AI 引擎** 的桌面架构，一站式承接 20–40 分钟长视频与 4K60 风光素材从立项、分镜、分级生成、预演对比到增量导出与便携归档的完整闭环。

本架构设计严格遵守 `PRD.md` 与 `AGENTS.md` 中的五项不可违背铁律：

1. **零绝对路径依赖**：项目内 `project.db`、`project.json` 及所有内部索引严禁写入以 `/` 或盘符开头的绝对路径，统一使用基于项目根目录的 POSIX 相对路径（如 `02_takes/ch02/shot_014_v02.mp4`）。
2. **内容寻址与逻辑引用**：资产去重、配方缓存命中、跨盘重绑（`Relink Offline`）统一以 **SHA-256** 为核心身份标识；跨项目复用仅在 `links` 表写入逻辑引用，不静默拷贝物理大文件。
3. **SQLite WAL 安全与一致性**：数据库统一启用 WAL 模式，所有写操作经由后台串行写队列执行；退出应用或执行归档前强制执行 `PRAGMA wal_checkpoint(TRUNCATE)`，确保磁盘无残留 `-wal` / `-shm` 文件。
4. **成本护栏与缓存优先**：所有云端生成调用（MiniMax-H3、Gemini）前必须串联通过「单镜成本预估 → Recipe Hash 缓存去重 → 日/会话预算上限拦截」；单镜连续失败 2 次强制触发熔断回退提示。
5. **前台极简，后台重型**：UI 隐藏 SQLite、哈希、MCP 端口与 FFmpeg 参数细节；耗时任务（Proxy 生成、章节编码、本地 ASR、dsh 批处理、哈希巡检）一律在后台 Utility Process / 异步队列执行，严禁阻塞 Renderer 渲染与 Main 主进程事件循环。

---

## 2. Electron 桌面端技术选型

| 技术分层 | 选型方案 | 选型理由与业务契合度 |
| :--- | :--- | :--- |
| **桌面端壳与运行时** | **Electron 34+**（Chromium + Node.js 22 LTS） | 成熟的跨平台桌面壳；macOS 下通过 `titleBarStyle: 'hiddenInset'` 实现原生一体化顶栏；内建 `utilityProcess`、`safeStorage` 与自定义媒体协议 |
| **前端框架与构建** | **React 19 + TypeScript 5.x + electron-vite** | 组件化生态完善，极速热更新，与 `docs/UI/` 高保真深色工作台布局高度契合 |
| **样式与设计系统** | **Tailwind CSS v4** + Radix UI Primitives | 精准还原原型深色 NLE 视觉规范、快捷键可访问性与弹窗/开关/下拉交互 |
| **状态与虚拟列表** | **Zustand** + **TanStack Virtual / Table** | 轻量细粒度状态订阅；支撑 20–40 分钟长视频 250+ 镜头在 Grid/Table 双视图下 60fps 流畅滚动 |
| **IPC 契约与校验** | Preload `contextBridge` + **Zod** 共享 Schema | 强类型 IPC 通道，所有跨进程入参/外部 API 响应强制运行时 Schema 校验 |
| **媒体播放与音画交互** | 自定义 `airmedia://` 流式协议（HTTP 206 Range）+ HTML5 `<video>` + `requestVideoFrameCallback` + **Web Audio API** + **Canvas 2D** | 安全播放本地 720p Proxy 与 4K 视频（不开放 `file://`）；支撑 50/50 分屏帧同步、音频波形绘制与实时立体声 VU 电平表 |
| **本地数据库** | **SQLite 3**（`better-sqlite3`，运行于独立 `utilityProcess`） | 同步高性能 C++ 绑定，隔离在后台进程中串行执行，支持 WAL 模式与 `wal_checkpoint(TRUNCATE)` |
| **媒体封装与硬件编码** | 本地 **FFmpeg**（macOS VideoToolbox：`h264_videotoolbox` / `hevc_videotoolbox`）+ `ffprobe` | 支撑 720p 硬件 Proxy 批量构建、章节增量分段编码、`concat (-c copy)` 无损拼接与 4 套多规格导出 |
| **密钥与系统集成** | Electron **`safeStorage`**（底层调用 macOS Keychain）+ Node `fs.statfs` / 磁盘挂载监控 | 凭证密文持久化，零明文落盘；实时展示 SSD / 移动硬盘 / NAS 容量与在线状态 |
| **工程管理与测试** | **pnpm Workspace Monorepo** + **Vitest** + **Playwright (Electron)** + **electron-builder** | 核心业务逻辑抽离为纯 TS 包 `packages/core`，脱离 Electron 独立运行毫秒级单测；打包签名 `.dmg` |

---

## 3. 系统总体架构与进程/IPC 拓扑

### 3.1 Electron 多进程分层架构

```mermaid
flowchart TB
    subgraph RENDERER["渲染进程 Renderer Process (Sandbox · React 19 + TypeScript)"]
        V1["页面 01: Storyboard 主工作台与悬浮创作坞"]
        V2["页面 02: Shot Studio 50/50 分屏精修台"]
        V3["页面 03: Asset Pool 全局公共素材库"]
        V4["页面 04: Assembly & Export 合成与智能归档台"]
        STORE["Zustand Stores & 媒体同步控制器"]
    end

    subgraph PRELOAD["预加载隔离层 Preload (contextIsolation: true)"]
        BRIDGE["window.airDirector 强类型 IPC API"]
    end

    subgraph MAIN["主进程 Main Process (Electron Node)"]
        WIN["BrowserWindow 管理 & 优雅退出钩子"]
        PROTO["airmedia:// 流式媒体协议 (Range 206 + PathGuard)"]
        SEC["Keychain 凭证管理 (safeStorage) & 卷容量监控"]
        IPC["IPC Router (Zod 参数校验)"]
    end

    subgraph WORKER["后台工作进程 Utility Process (AirDirector Backend)"]
        CORE["packages/core: PathGuard / SHA-256 / RecipeHash / BudgetGuard / CircuitBreaker / Relink"]
        DBQ["SerialWriteQueue: project.db & library.db (WAL)"]
        SCHED["TaskScheduler (4级优先级异步队列)"]
        ENG["Engine Adapters: Godot MCP / Gemini / MiniMax-H3 / FFmpeg / Local ASR / dsh"]
    end

    RENDERER --> PRELOAD
    PRELOAD -- "ipcRenderer.invoke / on" --> MAIN
    RENDERER -. "airmedia://project/... (206 Range)" .-> PROTO
    MAIN -- "MessagePort / IPC" --> WORKER
    WORKER --> DBQ
    WORKER --> SCHED
    SCHED --> ENG
```

### 3.2 进程职责与隔离约束

| 进程 | 权限与安全设置 | 核心职责 | 严禁行为 |
| :--- | :--- | :--- | :--- |
| **Renderer** | `sandbox: true`, `nodeIntegration: false`, `contextIsolation: true` | 4 大视图渲染、分屏滑杆/波形/VU 表绘制、快捷键与用户交互 | 禁止直接访问 `fs`、`child_process`、SQLite 或加载未受控 `file://` |
| **Preload** | 最小权限白名单桥接 | 通过 `contextBridge` 暴露受控异步方法与事件订阅（任务进度、引擎心跳、成本变更） | 禁止暴露原始 `ipcRenderer` 对象 |
| **Main** | 受控系统能力 | 窗口管理、原生文件选择对话框、`safeStorage` 密钥托管、`airmedia://` 协议服务、退出前协调 WAL Checkpoint | 禁止在主进程同步执行大文件哈希、SQLite 批量查询或长耗时计算 |
| **Utility Process** | 独立 Node.js 进程 | 承载 `packages/core`、`better-sqlite3` 串行写队列、FFmpeg/ASR/dsh 子进程调度、外部 API 与 MCP 通信 | 崩溃时由 Main 自动检测并安全重启，避免拖垮整个窗口 |

### 3.3 自定义流式媒体协议 `airmedia://`

为满足 Electron 安全沙箱（不禁用 `webSecurity`、不暴露本地绝对路径）且支持 20–40 分钟视频与 4K60 Proxy 的瞬间 Seek 拖拽，主进程通过 `protocol.handle('airmedia', ...)` 注册内部协议：

- `airmedia://project/<projectId>/<posixRelPath>`：经 `RelativePathGuard` 严格校验相对路径合法性后，映射至当前打开项目根目录下的文件。
- `airmedia://library/<assetSha256>`：通过 `library.db` 解析对应全局公共资产文件。
- **Range 流式响应**：完整解析请求头 `Range: bytes=start-end`，返回 `206 Partial Content` + `Content-Range` + `Accept-Ranges: bytes` 的 `ReadableStream`，确保 HTML5 `<video>` 零拷贝随机寻址。

---

## 4. 核心功能模块概要设计

### 4.1 M1：项目骨架、题材预设与存储卷监控（`WorkspaceService`）

- **6 大题材预设初始化**：支持 `film`、`ad`、`nature`、`podcast`、`vlog`、`tutorial` 六类 Preset。新建项目时原子创建标准 5 目录骨架（`01_brief/`、`02_takes/`、`03_edit/`、`04_out/`、`archive/`），写入对应规格的 `project.json` 并初始化 `project.db`。
- **双源元数据同步**：启动时快速扫描 `/opt/AirDirector/projects/`（及用户挂载的外置卷项目）下的 `project.json` 构建左侧项目列表；打开项目后由 `project.db` 担任唯一权威账本，关键汇总变更后以临时文件 + `fs.rename` 原子回写 `project.json`。
- **存储卷状态监控**：定时通过 `fs.statfs` 与挂载点检测（识别 `Local SSD` / `移动硬盘` / `NAS`）向 Renderer 推送卷在线状态与可用容量；低于 **20 GB** 在左下角状态卡片高亮预警。
- **优雅退出协议**：在 `app.on('before-quit')` 中先 `event.preventDefault()`，通知 Utility Process 停止新写入、取消非关键队列、对已打开的 `project.db` 与 `library.db` 执行 `PRAGMA wal_checkpoint(TRUNCATE)`，确认磁盘无残留 `-wal` / `-shm` 文件后再调用 `app.exit(0)`。

### 4.2 M2：零绝对路径防护与内容寻址（`RelativePathGuard` & `HashEngine`）

- **路径规范化与防穿越（Fail-Fast）**：
  - 所有写入数据库或 JSON 的路径必须通过 `RelativePathGuard.toProjectRelative(absPath, projectRoot)`；
  - 严格拦截：以 `/` 或 Windows 盘符（如 `C:`）开头、包含 `..` 路径逃逸、`fs.realpath` 解析后跳出 `projectRoot` 的符号链接；统一输出 POSIX `/` 分隔符。
  - 删除类操作（废片清理、Proxy 清理）额外校验目标必须命中白名单子目录（`02_takes/` 或 `03_edit/`）。
- **流式 SHA-256**：基于 Node `fs.createReadStream` + `crypto.createHash('sha256')` 按 1 MB 缓冲流式计算，避免大视频占用高内存。
- **确定性 Recipe Hash**：将 `model_tier` + 规范化 `prompt` + `context_ir` + 按 key 字典序规范化的 `params_json` + 按升序排列的挂载参考锚点 `file_sha256[]` 序列化为 Canonical JSON 后计算 SHA-256。

### 4.3 M3：四级分级路由、成本护栏与失败熔断（`TieredRoutingEngine`）

```mermaid
flowchart LR
    REQ["悬浮创作坞点击 Generate"] --> EST["1. 单镜成本预估"]
    EST --> HASH["2. 计算 Recipe Hash"]
    HASH --> HIT{"命中本地/历史缓存?"}
    HIT -- "是" --> REUSE["弹窗复用已有文件 (扣费 ¥0.00)"]
    HIT -- "否" --> BUD{"3. 检查日/会话预算"}
    BUD -- "超 100%" --> BLOCK["硬拦截: 需显式二次确认或调高限额"]
    BUD -- "80%-100%" --> WARN["黄色预警后继续"]
    BUD -- "< 80%" --> EXEC["分发至对应档位引擎执行"]
    WARN --> EXEC
    EXEC --> RES{"生成结果 / 审片判定"}
    RES -- "失败或废弃" --> STREAK{"shot.fail_streak >= 2?"}
    STREAK -- "是" --> FB["熔断弹窗: 引导回退 Godot Previz / Gemini Keyframe"]
    STREAK -- "否" --> RETRY["记录失败并允许调参重抽"]
    RES -- "通过" --> SAVE["落盘 02_takes/ + 写 takes & cost_ledger"]
```

- **四档路由**：`Tier 1 Godot Previz`（本地零费用，导白模/线框预演与相机 JSON）→ `Tier 2 Gemini Keyframe`（极低成本，定首尾帧/设定图）→ `Tier 3 H3 Draft`（低成本草稿验证）→ `Tier 4 H3 Master`（高阶/2K 锁定母版）。
- **成本流水与顶部护栏**：所有云端调用写入 `cost_ledger`，顶部常驻 `Today: ¥14.20 / ¥50.00` 实时胶囊，点击展开按引擎/章节维度的费用明细及限额设置。

### 4.4 M4：720p Proxy、50/50 分屏帧同步与音画时间线（`MediaController`）

- **720p 硬件 Proxy 自动管线**：后台调用 FFmpeg（`h264_videotoolbox`、4 Mbps、短 GOP `-g 15` 优化前端 Scrubbing）生成代理，存放于 `03_edit/proxies/<file_sha256_prefix>.mp4`；同时提取轻量化音频波形峰值 JSON 与等距缩略图雪碧图（Filmstrip Sprite），避免 Renderer 反复解码视频抽帧。
- **页面 02：50/50 分屏帧同步对比**：
  - 两个重叠对齐的 `<video>` 元素（底层：Godot MCP 3D Previz 或 Gemini 锁定首帧；顶层：MiniMax-H3 当前版本 Take）通过 `airmedia://` 加载 720p Proxy；
  - 顶层视频通过 CSS `clip-path: inset(0 0 0 ${splitPercent}%)` 受中间拖拽滑杆实时控制（0%–100%）；
  - 统一播放时钟驱动双 `<video>` 同步 Play/Pause/Rate，利用 `requestVideoFrameCallback` 校验双流帧差并在偏差超过半帧时微调校准；支持 `←` / `→` 按 `1 / fps` 精确逐帧步进与 `HH:MM:SS:FF` 时间码显示；
  - 顶层透明 Canvas/SVG 叠加渲染相机元数据 HUD（如 `35mm Anamorphic · Tilt -4.2°`）及三分法/透视辅助网格。
- **页面 01 ASR 驱动条 & 页面 04 三轨粗剪 + 立体声 VU 表**：
  - 页面 01 顶部基于预提取音频峰值用 Canvas 绘制 20–40 分钟全片波形、章节分割线，并将音轨区间与已绑定镜头做差集，橙色高亮 **`B-Roll Gap`**；
  - 页面 04 监看器接入 Web Audio API（`MediaElementAudioSourceNode` → `ChannelSplitterNode(2)` → 双路 `AnalyserNode`），以 60fps 渲染右侧 L/R 立体声 dB 电平表（`0 dB` 至 `-48 dB`）。

### 4.5 M5：章节增量渲染与多规格无损拼接（`IncrementalExportService`）

- **章节内容指纹与缓存判定**：
  - 计算 `chapter_content_hash = SHA256(export_profile + ordered[shot_id, approved_take.file_sha256, in_ms, out_ms] + audio_slice_hash + subtitle_slice_hash)`；
  - 命中 `chapters.cache_hash` 且分段文件存在时标为 **`Cached`（绿色）**，否则标为 **`Re-encode`（橙色）**。
- **增量导出流程**：仅对 `Re-encode` 章节调用 FFmpeg VideoToolbox 编码至 `03_edit/segment_cache/<profile>/<ch_code>.mp4`，随后生成 `concat_list.txt` 并执行 `ffmpeg -f concat -safe 0 -i concat_list.txt -c copy 04_out/<output>.mp4` 实现分钟级/秒级无损拼接。
- **四套内置导出预设**：

| 预设 ID | 显示名称 | 分辨率 / 帧率 | 视频编码器与码率 | 音频参数 |
| :--- | :--- | :--- | :--- | :--- |
| `1080p30_standard_master` | 1080p30 Standard Master | `1920x1080` / 30fps | `h264_videotoolbox` · 15 Mbps | AAC 48kHz · 256 kbps |
| `4k60_nature_master` | 4K60 Nature Master | `3840x2160` / 60fps | `hevc_videotoolbox` · 50 Mbps（45–60 Mbps） | AAC 48kHz · 320 kbps / PCM |
| `1080p60_high_fps` | 1080p60 High-FPS | `1920x1080` / 60fps | `h264_videotoolbox` / `hevc_videotoolbox` · 25 Mbps | AAC 48kHz · 256 kbps |
| `720p30_review_copy` | 720p30 Review Copy | `1280x720` / 30fps | `h264_videotoolbox` · 4 Mbps | AAC 48kHz · 128 kbps |

### 4.6 M6：全局公共素材库、逻辑引用与跨盘重绑（`AssetLibraryService` & `RelinkEngine`）

- **六大分类与 SHA-256 检索**：维护 `/opt/AirDirector/library/library.db`，支持 `Characters`、`Locations`、`LUTs & Grading`、`Sound & BGM`、`Godot Rigs`、`B-Roll Archive` 六大分类、自定义多维智能标签及 SHA-256 精确检索。
- **零复制逻辑引用 (`+ Link`)**：向当前项目 `project.db` 的 `links` 表写入逻辑引用，同步更新 `library.db` 的 `project_refs` 计数（渲染 `Logical Ref: N Projects`），绝不复制物理大文件；支持项目精选 4K60 空镜一键按 SHA-256 去重回流至公共库。
- **`Verify Checksums` 与 `Relink Offline`**：后台流式并发巡检资产完整性；离线重绑时用户通过原生目录选择器指定新根目录，引擎按「文件大小预筛 → 流式 SHA-256 精确匹配」批量重写相对定位提示。

### 4.7 M7：智能归档与安全瘦身（`SmartArchiveService`）

- **瘦身空间实时测算**：动态统计当前项目总占用与启用开关后的预计归档体积（如 `Working: 28.4 GB -> Archived: 11.2 GB (Saved 17.2 GB · 60.5%)`），执行前弹出待删除文件清单预览与二次确认。
- **4 项安全开关严格执行顺序**：
  1. **`Pack archive/refs_snapshot/`**：将 `links` 表所有外部公共资产物化拷贝至 `archive/refs_snapshot/`，回写 `snapshot_rel_path`，并生成 `archive/checksums.sha256`；
  2. **`Prune Unapproved Takes`**：经 `RelativePathGuard` 白名单校验后，仅物理删除 `02_takes/` 下未被锁定（`id != approved_take_id`）的废片，置 `takes.is_pruned = 1`（**完整保留 SQLite 配方与 Seed**）；
  3. **`Clean 720p Proxy & Cache`**：清空 `03_edit/proxies/` 与 `03_edit/segment_cache/`；
  4. **`SQLite WAL Checkpoint`**：执行 `PRAGMA wal_checkpoint(TRUNCATE)` 并校验无残留 `-wal` / `-shm`，更新 `project.json` 的 `last_archive_at`。

---

## 5. 数据模型与持久化设计

### 5.1 项目级数据库 `project.db` 核心表结构

所有路径字段均附加 SQLite `CHECK` 约束，在存储层兜底拦截绝对路径与 `..` 路径穿越。

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE chapters (
    id                TEXT PRIMARY KEY,
    code              TEXT NOT NULL UNIQUE,           -- 如 ch01, SC01
    title             TEXT NOT NULL,
    continuity_note   TEXT NOT NULL DEFAULT '',
    source_unit_id    TEXT,
    source_unit_title TEXT,
    storyline_json    TEXT NOT NULL DEFAULT '',       -- 当前场景故事蓝图 JSON（含每拍六维空间设定及独立落盘 `01_brief/story_sketches/` 的双图写实素描相对路径）
    sort_order        INTEGER NOT NULL,
    cache_status      TEXT NOT NULL DEFAULT 'reencode' CHECK (cache_status IN ('cached', 'reencode')),
    cache_rel_path    TEXT CHECK (cache_rel_path IS NULL OR (cache_rel_path NOT LIKE '/%' AND cache_rel_path NOT LIKE '%..%')),
    cache_hash        TEXT,
    updated_at        TEXT NOT NULL
);

CREATE TABLE project_assets (
    id              TEXT PRIMARY KEY,
    sha256          TEXT NOT NULL,
    category        TEXT NOT NULL CHECK (LENGTH(category) > 0), -- makeup / props_wardrobe / blank_scenes / camera_designs (3D场地模型) / audio_inputs / other（及历史只读兼容 concept_drafts）
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    mime_type       TEXT NOT NULL,
    metadata_json   TEXT NOT NULL DEFAULT '{}',       -- 含 portrait_3zone_4k 规格、venue_3d 机位/GLB 元数据或历史派生血缘字段
    integrity_state TEXT NOT NULL DEFAULT 'ok' CHECK (integrity_state IN ('ok', 'missing', 'corrupted')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE shot_frames (
    id              TEXT PRIMARY KEY,
    chapter_id      TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    shot_id         TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
    slot            TEXT NOT NULL CHECK (slot IN ('scene_ref', 'start', 'end')),
    rel_path        TEXT NOT NULL CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'), -- 隔离存储于 02_frames/
    sha256          TEXT NOT NULL,
    seed            INTEGER,
    prompt          TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL
);

CREATE TABLE prompt_optimization_cache (
    cache_key        TEXT PRIMARY KEY,                -- SHA-256(sourcePrompt + shootMode + durationSec + referenceKeys)
    shot_id          TEXT NOT NULL,
    shoot_mode       TEXT NOT NULL,
    source_prompt    TEXT NOT NULL,
    optimized_prompt TEXT NOT NULL,
    agent_id         TEXT NOT NULL DEFAULT '',
    updated_at       TEXT NOT NULL
);

CREATE TABLE shots (
    id                TEXT PRIMARY KEY,
    chapter_id        TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    shot_no           INTEGER NOT NULL,
    title             TEXT,
    status            TEXT NOT NULL DEFAULT 'gap'
                      CHECK (status IN ('gap', 'previz', 'keyframe', 'draft', 'reviewing', 'master', 'approved', 'archived')),
    approved_take_id  TEXT,
    in_ms             INTEGER NOT NULL DEFAULT 0,
    out_ms            INTEGER,
    asr_start_ms      INTEGER,
    asr_end_ms        INTEGER,
    fail_streak       INTEGER NOT NULL DEFAULT 0,   -- >= 2 触发熔断回退建议
    sort_order        INTEGER NOT NULL,
    updated_at        TEXT NOT NULL,
    UNIQUE(chapter_id, shot_no)
);

CREATE TABLE takes (
    id              TEXT PRIMARY KEY,
    shot_id         TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
    version         TEXT NOT NULL,                  -- 如 v01, v02
    engine          TEXT NOT NULL,                  -- godot / gemini / minimax_h3 / camera_raw
    tier            TEXT NOT NULL,                  -- previz / keyframe / draft / master / import
    prompt          TEXT,
    context_ir      TEXT,
    params_json     TEXT NOT NULL DEFAULT '{}',     -- Seed, Motion Strength, FPS, 焦段/俯仰角等
    recipe_hash     TEXT,                           -- 确定性配方去重哈希
    file_rel_path   TEXT NOT NULL CHECK (file_rel_path NOT LIKE '/%' AND file_rel_path NOT LIKE '%..%'),
    file_sha256     TEXT NOT NULL,
    proxy_rel_path  TEXT CHECK (proxy_rel_path IS NULL OR (proxy_rel_path NOT LIKE '/%' AND proxy_rel_path NOT LIKE '%..%')),
    duration_ms     INTEGER,
    width           INTEGER,
    height          INTEGER,
    fps             REAL,
    is_pruned       INTEGER NOT NULL DEFAULT 0 CHECK (is_pruned IN (0, 1)),
    cost_cny        REAL NOT NULL DEFAULT 0.0,
    created_at      TEXT NOT NULL
);

CREATE TABLE links (
    id                TEXT PRIMARY KEY,
    shot_id           TEXT REFERENCES shots(id) ON DELETE CASCADE, -- NULL 表示项目级引用
    asset_sha256      TEXT NOT NULL,
    asset_category    TEXT NOT NULL,                -- characters / locations / luts / audio / godot_rigs / broll_archive
    hint_rel_path     TEXT NOT NULL CHECK (hint_rel_path NOT LIKE '/%' AND hint_rel_path NOT LIKE '%..%'),
    snapshot_rel_path TEXT CHECK (snapshot_rel_path IS NULL OR (snapshot_rel_path NOT LIKE '/%' AND snapshot_rel_path NOT LIKE '%..%')),
    created_at        TEXT NOT NULL
);

CREATE TABLE cost_ledger (
    id          TEXT PRIMARY KEY,
    created_at  TEXT NOT NULL,
    session_id  TEXT NOT NULL,
    engine      TEXT NOT NULL,
    shot_id     TEXT REFERENCES shots(id) ON DELETE SET NULL,
    take_id     TEXT REFERENCES takes(id) ON DELETE SET NULL,
    amount_cny  REAL NOT NULL DEFAULT 0.0,
    cache_hit   INTEGER NOT NULL DEFAULT 0 CHECK (cache_hit IN (0, 1)),
    note        TEXT
);

CREATE TABLE asr_segments (
    id          TEXT PRIMARY KEY,
    chapter_id  TEXT REFERENCES chapters(id) ON DELETE SET NULL,
    start_ms    INTEGER NOT NULL,
    end_ms      INTEGER NOT NULL,
    text        TEXT NOT NULL,
    speaker     TEXT
);

CREATE TABLE schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);

CREATE INDEX idx_shots_chapter ON shots(chapter_id, sort_order);
CREATE INDEX idx_takes_shot ON takes(shot_id, created_at);
CREATE INDEX idx_takes_recipe_hash ON takes(recipe_hash);
CREATE INDEX idx_takes_file_sha256 ON takes(file_sha256);
CREATE INDEX idx_links_sha256 ON links(asset_sha256);
CREATE INDEX idx_cost_ledger_date ON cost_ledger(created_at);
```

### 5.2 全局公共库 `library.db` 与全局配置库 `settings.db` 核心表结构

- **`settings.db`**（位于工作区 `config/settings.db`，WAL 模式）：包含 `app_settings`（存储 `display`、`agent_cli`、`workstation_security` 与 **`prompt_templates`**——按 4 阶段 23 项工作项、视频类型适配与 Agent CLI 适配三层存储，通过 `parsePromptTemplateSettings` 向后兼容过滤已退役工作项 ID）、`workstations`、`project_locations` 与 `task_history`。

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE assets (
    sha256          TEXT PRIMARY KEY,
    category        TEXT NOT NULL CHECK (category IN ('characters', 'wardrobe', 'props', 'locations', 'luts', 'audio', 'godot_rigs', 'broll_archive', 'palettes', 'skills')),
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    file_size_bytes INTEGER NOT NULL,
    mime_type       TEXT NOT NULL,
    metadata_json   TEXT NOT NULL DEFAULT '{}',     -- 分辨率、fps、地点、光比、授权等
    integrity_state TEXT NOT NULL DEFAULT 'ok' CHECK (integrity_state IN ('ok', 'missing', 'corrupted')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE asset_tags (
    asset_sha256 TEXT NOT NULL REFERENCES assets(sha256) ON DELETE CASCADE,
    tag          TEXT NOT NULL,
    PRIMARY KEY (asset_sha256, tag)
);

CREATE TABLE project_refs (
    asset_sha256  TEXT NOT NULL REFERENCES assets(sha256) ON DELETE CASCADE,
    project_id    TEXT NOT NULL,
    project_title TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    PRIMARY KEY (asset_sha256, project_id)
);

CREATE TABLE schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);

CREATE INDEX idx_assets_category ON assets(category);
CREATE INDEX idx_asset_tags_tag ON asset_tags(tag);
```

---

## 6. 外部引擎集成与后台任务调度

### 6.1 统一引擎适配器接口（TypeScript）

```ts
export interface EngineAdapter {
  readonly engineId: 'godot' | 'gemini' | 'minimax_h3' | 'ffmpeg' | 'local_asr' | 'dsh';
  healthCheck(): Promise<EngineHealthStatus>;
  estimateCost(req: GenerationRequest): Promise<number>;
  execute(
    req: GenerationRequest,
    onProgress: (p: TaskProgress) => void,
    signal: AbortSignal
  ): Promise<GenerationArtifact>;
}
```

### 6.2 引擎通信与降级策略矩阵

| 引擎 | 适配器实现 | 通信与调用方式 | 超时与错误处理 | 离线 / 不可用降级表现 |
| :--- | :--- | :--- | :--- | :--- |
| **Godot MCP** | `GodotMcpAdapter` | 本地 MCP（JSON-RPC over stdio / HTTP SSE） | 心跳 5s 探测；调用超时 60s | 顶部状态灯标灰；不影响已有预演视频的 50/50 对比与审片 |
| **Gemini** | `GeminiImageAdapter` | `fetch` HTTPS API（`safeStorage` 解密 Key） | 超时 90s；429/5xx 有限指数退避（不绕过预算护栏） | 禁用创作坞 `Gemini Keyframe` 档位，提示使用本地参考图或稍后重试 |
| **MiniMax-H3** | `MiniMaxH3Adapter` | `fetch` HTTPS 异步提交 + 轮询任务状态 | 超时可配置；失败计入 `fail_streak` | 离线或预算超限时阻断提交，保留草稿配方待恢复后执行 |
| **dsh Agent** | `DshAgentAdapter` | `child_process.spawn(bin, args, { shell: false })` | 异步后台队列运行，流式解析 stdout 进度 | 未安装/离线时置灰批量套版入口，不阻塞核心创作 |
| **本地 ASR** | `LocalAsrAdapter` | 本地推理 CLI（如 `whisper.cpp`）`spawn(..., { shell: false })` | 纯本地运行，按音频分段回报百分比 | 模型未就绪时引导下载或允许导入 `.srt` 字幕切分章节 |
| **FFmpeg** | `FfmpegAdapter` | `spawn('ffmpeg', args, { shell: false })` + `ffprobe` | 启动自检版本与 `videotoolbox` 硬件编码支持 | 硬件编码不可用时清晰告警并允许降级软件编码（`libx264`/`libx265`） |

### 6.3 后台任务调度队列（`TaskScheduler`）

- 4 级优先级：`interactive`（单镜生成/预演） > `export`（章节编码与无损拼接） > `mediaPrep`（720p Proxy、波形/雪碧图提取、本地 ASR） > `maintenance`（`Verify Checksums`、`dsh` 批处理）。
- 并发池隔离：FFmpeg 编码并发上限 = 2、云端生成并发上限 = 2、SHA-256 哈希巡检并发上限 = 4，避免争抢 Apple Silicon 媒体引擎与磁盘 I/O。
- 所有任务统一通过 `AbortController` 支持前端一键取消，并通过 IPC 事件流实时推送至 Renderer。

---

## 7. UI 架构、视觉系统与 4 大原型页面映射

> **品牌名称统一说明**：`docs/UI/` 中的 4 张原型图沿用了更名前的旧称 `AirPictures` 与路径 `/opt/AirPictures`，前端实现时须统一更正为 **`AirDirector — DIRECTOR WORKBENCH`** 与默认目录 **`/opt/AirDirector`**，其余布局结构、信息密度与视觉层级严格以原型图为准。

### 7.1 深色影视工作台设计系统（Design Tokens）

| Token 类别 | 推荐色值 / 规范 | 适用场景（对照原型） |
| :--- | :--- | :--- |
| **画布底层 (`bg-canvas`)** | `#0F1115` | 应用主背景、视频监看区底色 |
| **面板/侧栏 (`bg-surface`)** | `#161920` / `#1B1F28` | 左侧章节树、右侧 Inspector、顶栏、卡片容器 |
| **浮层/创作坞 (`bg-elevated`)** | `#1E232E` + `backdrop-blur-md` | 底部悬浮创作坞、弹窗、下拉菜单 |
| **分割边框 (`border-subtle`)** | `rgba(255, 255, 255, 0.08)` | 1px 精致区域分隔线与卡片边框 |
| **主交互蓝 (`accent-primary`)** | `#3B82F6` / `#2563EB` | 选中镜头高亮框、`Generate` / `Approve Shot` / `Export` 主按钮、Active 章节 |
| **状态绿 (`status-ok`)** | `#22C55E` | `SQLite Synced`、`Godot MCP: Active`、`Approved`、章节 `Cached ✓`、外置盘在线 |
| **状态橙 (`status-warn`)** | `#F59E0B` | `B-Roll Gap` 虚线槽位、波形缺口高亮、`Reviewing`、章节 `Re-encode ↻`、预算 80% 预警 |
| **字体与等宽数据** | UI 无衬线（SF Pro / Inter）+ 等宽字体（SF Mono / JetBrains Mono） | 时间码 `00:00:04:12`、SHA-256 摘要、Seed、相对路径、费用 `¥14.20` 强制等宽对齐 |

### 7.2 4 大视图与原型组件精确映射

#### 页面 01：主工作台与章节分镜画布（参考 [01_主工作台与章节分镜画布_高保真原型.jpg](UI/01_主工作台与章节分镜画布_高保真原型.jpg)）

- **顶栏 (`TopBar`)**：品牌标识、项目下拉切换器（含题材/规格/总时长/总镜头数摘要）、引擎状态胶囊组（`SQLite` / `Godot MCP` / `MiniMax-H3` / `Gemini`）、成本护栏胶囊（`Today: ¥14.20 / ¥50.00`）、右侧极简 3 按钮（`Build 720p Proxy`、`Archive`、`Export (FFmpeg)`）。
- **左侧边栏 (`WorkbenchSidebar`)**：折叠式 `CHAPTER TREE`（显示章节时长与镜头数，支持新增/排序）、`POWER BINS (SHARED)` 快捷挂载标签（Characters / Sets / LUTs / Audio）、底部存储卷空间监控卡片。
- **主画布区 (`StoryboardWorkspace`)**：
  - 顶部 `VOICEOVER & ASR SCRIPT STRIP`（主音轨波形、章节分割线、橙色高亮 `B-ROLL GAP`、ASR 文本摘要）+ `Grid | Table` 切换；
  - 章节筛选条（`All Shots` / `Godot Previz` / `Gemini Keys` / `H3 Renders` / `Gaps (N)` / `+ Add Shot`）；
  - 虚拟化分镜画布（3 列卡片墙或紧凑分镜表；空镜缺口以橙色虚线卡片呈现；双击镜头进入页面 02）。
- **右侧可折叠详情抽屉 (`ShotQuickInspector`)**：展示当前选中镜头的 Prompt、Seed、Motion、Frame-rate、Duration、相对路径、SQLite 同步状态与当前版本。
- **底部悬浮创作坞 (`FloatingCreationDock`)**：显式展示 `Target: ChXX · Shot XXX (时间区间)`，内含多行 Prompt 输入框、4 档路由下拉、画幅/分辨率、帧率、已挂载参考锚点胶囊与 `Generate` 主按钮。

#### 页面 02：镜头精修与预演对比台（参考 [02_镜头精修与预演对比台_高保真原型.jpg](UI/02_镜头精修与预演对比台_高保真原型.jpg)）

- **顶部主导航**：`Storyboard` | `Shot Studio` | `Asset Pool` | `Sequence & Export` 切换栏 + 当前镜头面包屑。
- **左侧镜头列表 (`SceneShotList`)**：当前场次/章节镜头快速切换列表 + 底部本地磁盘与 SQLite 状态。
- **中央分屏视口与微时间线 (`SplitComparisonStudio`)**：
  - 50/50 分屏对比头部元数据（左：Godot 相机焦段/俯仰角/网格；右：MiniMax-H3 模型/版本/帧率/画幅）；
  - 双 `<video>` 帧级同步视口 + 可拖拽 0%–100% 中间滑杆；
  - 底部微时间线：播控条、精确时间码与帧数（`Frame 108 / 192`）、倍速、`Proxy Active (720p)` 指示灯、音频波形轨与等距分帧缩略图条。
- **右侧精修检查器 (`ShotStudioInspector`)**：`PROMPT & H3-CONTEXT-IR`（含锚定锁定徽章）、`PARAMETERS`（Seed 复制、Motion Strength 滑块、FPS/Duration/Aspect/Resolution）、`FILE & METADATA`、`VERSIONS` 版本切换胶囊（`v01 Draft` / `v02 Master`）、底部 `Regenerate 2K` 与 `✓ Approve Shot` 决策按钮。

#### 页面 03：全局公共素材库与 Power Bins（参考 [03_全局公共素材库与PowerBins_高保真原型.jpg](UI/03_全局公共素材库与PowerBins_高保真原型.jpg)）

- **顶部子导航与工具条**：`All Shared Assets` / `Power Bins` / `Recent Imports` / `Tags & Collections` 切换；操作按钮 `Verify Checksums`、`Relink Offline`、`+ Import Asset`。
- **左侧分类与智能标签栏**：6 大固定分类（带实时资产计数）、`SMART TAGS` 标签云与底部 NAS/外置盘健康状态卡片。
- **主资产网格 (`AssetGrid`)**：支持关键字/标签/SHA-256 精确搜索、格式/排序/列数筛选；4 列资产卡片展示媒体预览（图像、LUT 分屏预览、音频波形、视频、3D 机位）、文件名、`SHA-256` 前缀、`Logical Ref: N Projects` 徽章、标签与 `+ Link` 零复制挂载按钮；底部分页与 `SQLite Index Checkpoint Valid` 状态栏。

#### 页面 04：多规格合成与智能归档台（参考 [04_1080p多规格合成与智能归档台_高保真原型.jpg](UI/04_1080p多规格合成与智能归档台_高保真原型.jpg)）

- **左侧项目与公共库快切栏**：跨题材项目列表 + 公共 Power Bins 快捷区 + 外置盘连接状态。
- **中央监看器与三轨时间线**：
  - 顶部 720p VideoToolbox Proxy 监看器 + 右侧实时立体声 VU 电平表 + 播控进度条；
  - 底部 `Assembly Timeline`：工具栏、`FFmpeg Segment Concat (-c copy)` 徽章、**章节分段缓存条**（绿色 `Cached ✓` / 橙色 `Re-encode ↻`）及 `V1` / `A1` / `S1` 三轨视图。
- **右侧导出与智能归档面板 (`ExportArchivePanel`)**：
  - 4 套多规格导出预设卡片（展示目标规格与预估成片体积）；
  - `SMART ARCHIVE STORAGE SAVINGS` 容量节省实时对比卡片；
  - 4 项安全归档开关（`Prune Unapproved Takes`、`Clean 720p Proxy & Cache`、`SQLite WAL Checkpoint`、`Pack archive/refs_snapshot/`）；
  - 底部预估耗时摘要与 `Export & Smart Archive` 主按钮。

---

## 8. 安全性、错误处理与可观测性

1. **Electron 安全基线**：所有 `BrowserWindow` 强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；配置严格 CSP（仅允许加载应用本地资源与 `airmedia://` 媒体流）。
2. **密钥与日志脱敏**：API Key 经 Electron `safeStorage.encryptString()` 加密（macOS 底层直连 Keychain）后存入受保护的本地配置目录，严禁硬编码或写入 Git；结构化日志器（JSON Lines 滚动文件）输出前强制脱敏 `apiKey`、`Authorization`、`token` 等字段。
3. **命令注入与路径穿越防护**：所有子进程调用（`ffmpeg`、`ffprobe`、`dsh`、本地 ASR）严格使用 `spawn(executable, argsArray, { shell: false })`，禁止任何 shell 字符串拼接；所有项目内读写与删除前强制经过 `RelativePathGuard` 校验。
4. **错误处理与结构化日志**：
   - 可恢复错误（引擎离线、网络超时、外置盘拔出）：前端非阻塞 Toast/状态灯告警 + 明确降级或 `Relink Offline` 引导；
   - 致命与护栏错误（路径越界、预算超 100%、SQLite 损坏）：Fail-Fast 阻断并记录结构化日志（必含 `taskId`、`projectId`、`chapterCode`、`shotNo`、`engine`、`durationMs`、`cacheHit`、`costCny`）。

---

## 9. 源码工程结构与分阶段实施路线图

### 9.1 推荐 Monorepo 工程目录结构（pnpm + electron-vite）

```text
/opt/AirDirector/
├── AGENTS.md
├── package.json                    # pnpm workspace 根配置与脚本
├── pnpm-workspace.yaml
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md             # 本文档（v2.0 Electron 版）
│   └── UI/                         # 01–04 高保真视觉原型
├── packages/
│   ├── shared/                     # 前后端共享 TypeScript 类型与 Zod IPC Schema
│   ├── core/                       # 纯 TS 核心领域内核（零 Electron/DOM 依赖，100% Vitest 单测）
│   │   ├── path-guard/             # RelativePathGuard（零绝对路径/防穿越/删除白名单）
│   │   ├── hashing/                # StreamingSHA256 / RecipeHasher（Canonical JSON）
│   │   ├── database/               # SerialWriteQueue / ProjectDB / LibraryDB / Migrations / Checkpoint
│   │   ├── domain/                 # Preset / BudgetGuard / CircuitBreaker / ChapterFingerprint / RelinkEngine
│   │   └── archive/                # SmartArchivePlanner & Executor
│   └── engines/                    # 后台任务调度器与 6 大外部引擎适配器
│       ├── scheduler/              # TaskScheduler（4级优先级队列 + AbortController）
│       └── adapters/               # GodotMcp / Gemini / MiniMaxH3 / Ffmpeg / LocalAsr / Dsh
└── apps/
    └── desktop/                    # Electron 桌面应用主工程
        ├── src/
        │   ├── main/               # Main Process（窗口、airmedia:// 协议、safeStorage、优雅退出）
        │   ├── preload/            # contextBridge 强类型 IPC 暴露
        │   ├── worker/             # Electron Utility Process（挂载 core + engines）
        │   └── renderer/           # React 19 + Tailwind v4 前端应用
        │       ├── styles/         # 深色影视工作台 Design Tokens
        │       ├── stores/         # Zustand 状态管理
        │       ├── components/     # TopBar, FloatingCreationDock, SplitVideoPlayer, VuMeter, WaveformCanvas
        │       └── views/
        │           ├── workbench/  # 页面 01: 章节树 + ASR 驱动条 + 分镜画布 + 悬浮创作坞
        │           ├── shot-studio/# 页面 02: 50/50 分屏对比 + 微时间线 + 参数/版本检查器
        │           ├── asset-pool/ # 页面 03: 全局 Power Bins + 智能标签 + Verify/Relink
        │           └── assembly/   # 页面 04: 720p 监看/VU表 + 章节缓存条 + 三轨粗剪 + 导出归档
        └── tests/
            ├── unit/               # packages/core & engines Vitest 单元测试
            └── e2e/                # Playwright Electron 端到端冒烟与归档验证
```

### 9.2 分阶段实施与验收路线图（供 Antigravity 迭代交付）

| 阶段 | 核心交付范围 | 必过自动化测试与验收标准 |
| :--- | :--- | :--- |
| **M1：核心领域包与数据底座** | `packages/shared` + `packages/core`：6 题材初始化、5 目录骨架、`RelativePathGuard`、流式 SHA-256 & Recipe Hash、`project.db` / `library.db` WAL 串行写队列与 `wal_checkpoint(TRUNCATE)` | 相对路径防穿越、Recipe Hash 确定性、SQLite 迁移与 Checkpoint 无 `-wal`/`-shm` 残留单测 100% 通过 |
| **M2：引擎适配、成本护栏与 Electron 骨架** | `packages/engines` + `apps/desktop`（Main / Preload / Utility Process）：`airmedia://` Range 流媒体协议、`safeStorage`、任务调度队列、FFmpeg / ASR / Godot MCP / Gemini / H3 / dsh 适配器、预算护栏与连败 2 次熔断 | 缓存命中扣费 `¥0.00`、预算 80%/100% 拦截、连败 2 次熔断、章节 `cached`/`reencode` 判定单测通过 |
| **M3：页面 01–03 前端工作台实现** | 严格对照 `docs/UI/` 原型 01–03：深色 Design Tokens、页面 01（章节树/ASR 空镜缺口/Grid-Table 虚拟化画布/悬浮创作坞）、页面 02（50/50 帧同步分屏对比/微时间线/版本树）、页面 03（Power Bins/`+ Link`/`Relink Offline`） | 250+ 镜头分镜墙流畅滚动；50/50 分屏滑杆与逐帧步进无卡顿；跨盘迁移后项目直开且 `Relink Offline` 按 SHA-256 100% 恢复 |
| **M4：页面 04 增量合成、智能归档与打包** | 严格对照原型 04：720p Proxy 监看与 WebAudio 立体声 VU 表、章节缓存条与三轨粗剪、4 套导出预设（含 4K60 HEVC）、智能归档 4 项开关、`archive/refs_snapshot/` 与 `checksums.sha256`、`before-quit` 优雅退出与 `.dmg` 打包 | 单镜修改仅重编单章并无损拼接；归档后废片与 Proxy 清理、配方完整保留、无 `-wal`/`-shm` 残留且校验全部通过 |

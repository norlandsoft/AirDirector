# AirDirector 前端模块划分与独立原型总览

> **文档版本**：v1.3  
> **适用架构**：Electron 34+ · React 19 · TypeScript 5.x · Tailwind CSS v4 · Zustand  
> **需求与架构基线**：[PRD.md](PRD.md)（v2.5） · [ARCHITECTURE.md](ARCHITECTURE.md)（v2.1） · [ENGINE_DESIGN.md](ENGINE_DESIGN.md)（v1.2）  
> **高保真视觉基准**：[docs/UI/](UI/)（01–04 整体页面原型）  
> **独立子功能原型入口**：[docs/UI/prototypes/index.html](UI/prototypes/index.html)  
> **更新日期**：2026-12-28

---

## 1. 前端总体模块划分（5 大模块 · 17 个子功能）

前端工程（`apps/desktop/src/renderer/`）按业务域拆分为 **5 大一级功能模块** 与 **17 个独立子功能单元**。每个子功能均配有独立可运行的 HTML/CSS 高保真交互原型（位于 `docs/UI/prototypes/`），统一使用 `tokens.css` 深色影视工作台设计系统，并已全面同步 **PRD v2.4（3 档导演掌控模式、节点连线参考画布与独立窗口、10 分类资产库/名导色卡/Skills 零拷贝挂载、按影响补齐提示条、DaVinci Resolve 工程交接）** 与 **ENGINE_DESIGN v1.1（AutoDL RTX 5090 32GB ComfyUI + Tela 独立服务双引擎遥测、Tela 极速/1080p 两档预设与实时去噪预览）**。

```mermaid
flowchart TB
    ROOT["AirDirector Desktop Renderer (React 19 + Zustand)"]
    ROOT --> M0["M0: 全局壳与项目生命周期 (AppShell & Project)"]
    ROOT --> M1["M1: 主工作台与章节分镜画布 (Workbench & Storyboard)"]
    ROOT --> M2["M2: 镜头精修与预演对比台 (Shot Studio)"]
    ROOT --> M3["M3: 全局公共素材库与 Power Bins (Asset Library)"]
    ROOT --> M4["M4: 多规格合成与智能归档台 (Assembly & Archive)"]

    M0 --> M0A["M0.1 顶栏状态与成本护栏"]
    M0 --> M0B["M0.2 新建项目、3档掌控模式与前期质检"]
    M0 --> M0C["M0.3 5090双引擎、可插拔Agent与任务队列"]

    M1 --> M1A["M1.1 章节树/PowerBins/存储卷侧栏"]
    M1 --> M1B["M1.2 人声ASR驱动条与空镜缺口"]
    M1 --> M1C["M1.3 分镜右侧双Tab(故事图文线/镜头卡)与三视图"]
    M1 --> M1D["M1.4 创作坞、色卡隔离约束与三道护栏"]

    M2 --> M2A["M2.1 50/50 帧同步分屏视口与机位HUD"]
    M2 --> M2B["M2.2 底部微时间线与双轨审片"]
    M2 --> M2C["M2.3 参数检查器、版本树与锁定决策"]

    M3 --> M3A["M3.1 8分类资产墙、名导色卡与Skills知识库"]
    M3 --> M3B["M3.2 资产入库/精选回流与详情抽屉"]
    M3 --> M3C["M3.3 哈希巡检与离线跨盘重绑向导"]

    M4 --> M4A["M4.1 720p Proxy监看器与立体声VU表"]
    M4 --> M4B["M4.2 按影响补齐条、章节缓存与三轨时间线"]
    M4 --> M4C["M4.3 5套导出预设(含Resolve交接)与拼接"]
    M4 --> M4D["M4.4 智能归档瘦身与删前确认弹窗"]
```

---

## 2. 模块与子功能详细规格及原型清单

> **使用方式**：双击或用浏览器打开 [docs/UI/prototypes/index.html](UI/prototypes/index.html) 即可在左侧导航树中逐一浏览与交互体验全部 17 个子功能原型，也可直接打开任意单个 `.html` 文件对照开发。

### M0：全局壳与项目生命周期（`views/shell/` & `components/shell/`）

| 子功能编号 | 子功能名称 | 独立原型文件 | 对应 Zustand Store | 核心 IPC 通道 |
| :--- | :--- | :--- | :--- | :--- |
| **M0.1** | 顶栏全局状态与成本护栏 | [m0-1-topbar-status-budget.html](UI/prototypes/m0-1-topbar-status-budget.html) | `useAppStore`, `useBudgetStore` | `app:listProjects`, `engine:healthStream`, `budget:getSummary`, `budget:updateLimits` |
| **M0.2** | 新建项目、6 大题材预设、3 档导演掌控模式与前期质检向导 | [m0-2-new-project-wizard.html](UI/prototypes/m0-2-new-project-wizard.html) | `useProjectStore` | `project:create`, `dialog:selectDirectory` |
| **M0.3** | AutoDL RTX 5090 双引擎遥测、可插拔创作 Agent 与后台任务队列 | [m0-3-settings-tasks-drawer.html](UI/prototypes/m0-3-settings-tasks-drawer.html) | `useSettingsStore`, `useTaskQueueStore` | `settings:get`, `engine:provision`, `engine:healthStream`, `keychain:setSecret`, `tasks:subscribe`, `tasks:cancel` |

### M1：主工作台与章节分镜画布（`views/workbench/`）

| 子功能编号 | 子功能名称 | 独立原型文件 | 对应 Zustand Store | 核心 IPC 通道 |
| :--- | :--- | :--- | :--- | :--- |
| **M1.1** | 左侧章节树、Power Bins 快捷区与存储卷监控 | [m1-1-chapter-tree-sidebar.html](UI/prototypes/m1-1-chapter-tree-sidebar.html) | `useChapterStore`, `useVolumeStore` | `chapter:list`, `chapter:create`, `chapter:reorder`, `volume:statusStream` |
| **M1.2** | 人声 / ASR 脚本驱动条与 B-Roll Gap 定位 | [m1-2-voiceover-asr-strip.html](UI/prototypes/m1-2-voiceover-asr-strip.html) | `useAsrStore`, `useWorkbenchStore` | `asr:importAudio`, `asr:getSegments`, `asr:detectGaps` |
| **M1.3** | 分镜右侧双 Tab（先 `故事`：每场 Blender 多机位 3D 白模工程 → 一键无头渲出 6–8 机位白模图 → `主景母版 + 其余机位批量转写实空景` 构成场级锚点包，同时支持 Agent CLI 素描线稿推演；后 `镜头`：自动继承场级锚点包、单镜 `FrameStudioModal` 精修、**双 Seed 批量首尾帧生产**与 **Gate 2 首尾帧快审台**（双候选键盘秒选、0.3s 闪切/洋葱皮对比、自动画幅/色温/跳变预检）） | [m1-3-storyboard-canvas.html](UI/prototypes/m1-3-storyboard-canvas.html) | `useAppStore` (`chapters`, `shots`) | `chapter:updateStoryline`, `chapter:updateAnchorPack`, `storyline:runBlenderMultiCam`, `storyline:saveSketchPng`, `storyline:saveBlenderScript`, `agents:runTask`, `assets:generateImg2Img`, `frames:batchGenerate`, `frames:runQaCheck`, `shot:listByChapter`, `shot:create`, `shot:reorder` |
| **M1.4** | 底部悬浮创作坞、色卡隔离约束、Tier 3/4 路由与三道防呆护栏 | [m1-4-floating-dock-guardrails.html](UI/prototypes/m1-4-floating-dock-guardrails.html) | `useDockStore`, `useBudgetStore` | `gen:estimateCost`, `gen:checkRecipeCache`, `gen:submit`, `links:attachToShot` |

### M2：镜头精修与预演对比台（`views/shot-studio/`）

| 子功能编号 | 子功能名称 | 独立原型文件 | 对应 Zustand Store | 核心 IPC 通道 |
| :--- | :--- | :--- | :--- | :--- |
| **M2.1** | 50/50 帧级同步分屏对比视口与机位 HUD | [m2-1-split-previz-viewport.html](UI/prototypes/m2-1-split-previz-viewport.html) | `useShotStudioStore` | `airmedia://project/...` (Range 206), `take:getPrevizMeta` |
| **M2.2** | 底部微时间线与双轨审片控制条 | [m2-2-micro-timeline-review.html](UI/prototypes/m2-2-micro-timeline-review.html) | `useShotStudioStore` | `media:getWaveformPeaks`, `media:getFilmstrip`, `shot:updateInOut` |
| **M2.3** | 右侧参数检查器、版本树 Diff、Tela 极速 / 1080p 两档预设与实时去噪预览、**两段式整场批拍（Draft 串播审片 → 一键升 1080p 母版）**与锁定决策 | [m2-3-inspector-version-tree.html](UI/prototypes/m2-3-inspector-version-tree.html) | `useShotStudioStore` | `take:listByShot`, `shoot:generateShot`, `shoot:generationProgress`, `shot:approveTake`, `take:markRejected` |

### M3：全局公共素材库与 Power Bins（`views/asset-pool/`）

| 子功能编号 | 子功能名称 | 独立原型文件 | 对应 Zustand Store | 核心 IPC 通道 |
| :--- | :--- | :--- | :--- | :--- |
| **M3.1** | 公共库 10 分类 + 项目资产库（新增前置分类 `concept_drafts · 素描与白模`、剧情视觉提取工作台 `StoryConceptModal` 与一键「生场景 / 生定妆」血缘派生） | [m3-1-powerbins-asset-grid.html](UI/prototypes/m3-1-powerbins-asset-grid.html) | `useAppStore` | `projectAssets:query`, `library:queryAssets`, `agents:runTask`, `assets:generateImg2Img`, `library:linkToProject` |
| **M3.2** | 资产入库 / 精选空镜回流与详情抽屉 | [m3-2-import-promote-drawer.html](UI/prototypes/m3-2-import-promote-drawer.html) | `useAssetLibraryStore` | `library:importFiles`, `library:promoteShotTake`, `library:getProjectRefs` |
| **M3.3** | 跨盘校验（Verify Checksums）与离线重绑向导 | [m3-3-verify-relink-wizard.html](UI/prototypes/m3-3-verify-relink-wizard.html) | `useAssetLibraryStore` | `library:verifyChecksums`, `library:scanRelinkRoot`, `library:commitRelink` |

### M4：多规格合成与智能归档台（`views/assembly/`）

| 子功能编号 | 子功能名称 | 独立原型文件 | 对应 Zustand Store | 核心 IPC 通道 |
| :--- | :--- | :--- | :--- | :--- |
| **M4.1** | 720p VideoToolbox 监看器与立体声 VU 电平表 | [m4-1-proxy-monitor-vumeter.html](UI/prototypes/m4-1-proxy-monitor-vumeter.html) | `useAssemblyStore` | `airmedia://project/...`, `proxy:buildMissing` |
| **M4.2** | 「按影响补齐」智能提示条、章节分段缓存条与三轨极简时间线（V1/A1/S1） | [m4-2-chapter-cache-timeline.html](UI/prototypes/m4-2-chapter-cache-timeline.html) | `useAssemblyStore`, `useChapterStore` | `assembly:getTimeline`, `assembly:getImpactSummary`, `assembly:patchAffected`, `chapter:getCacheStates`, `asr:updateSubtitle` |
| **M4.3** | 5 套导出预设（含 DaVinci Resolve FCPXML/EDL 交接）与增量无损拼接 | [m4-3-export-presets-panel.html](UI/prototypes/m4-3-export-presets-panel.html) | `useExportStore` | `export:estimateSizes`, `export:startIncremental`, `export:resolveHandoff`, `export:progressStream` |
| **M4.4** | 智能归档瘦身面板与删前清单确认弹窗 | [m4-4-smart-archive-panel.html](UI/prototypes/m4-4-smart-archive-panel.html) | `useArchiveStore` | `archive:planSlimming`, `archive:execute`, `db:walCheckpoint` |

---

## 3. 前端共享组件与设计规范约定

1. **统一 Design Tokens**：所有视图复用 `docs/UI/prototypes/tokens.css` 中的色板、字号、圆角与间距变量，严禁在业务组件内硬编码散落色值。
2. **数据对齐规范**：所有时间码（`00:00:04:12`）、SHA-256 哈希、Seed、相对路径（`02_takes/ch02/shot_014_v02.mp4`）、成本金额（`¥14.20`）必须启用 `font-variant-numeric: tabular-nums` 等宽字体。
3. **跨视图状态一致性**：任何改变镜头状态（如 M2.3 点击 `Approve Shot`）、修改入出点/字幕、或变更三视图/色卡/连线引用的操作，均通过 Utility Process 持久化至 `project.db` 后广播 `project:mutated` 事件，触发 M1 分镜卡状态、M4 「按影响补齐」提示条与章节缓存条（`Cached` → `Re-encode`）同步刷新。
4. **品牌与路径统一**：统一展示 **`AirDirector — DIRECTOR WORKBENCH`**，默认根目录展示 **`/opt/AirDirector`**，所有内部路径列与 FCPXML/EDL 交接清单均仅使用 POSIX 相对路径。
5. **模块耦合边界**：
   - **剧本与分镜松耦合**：分镜（M1）可从剧本导入，也支持独立对场景（Chapter）与镜头（Shot）进行增删改，不与剧本强绑定。
   - **分镜至拍摄/剪辑强关联**：拍摄（Shoot / M2）完全来源于分镜设计，不允许脱离分镜凭空新建拍摄项（必须先在分镜创建场景与镜头）；剪辑（M4）媒体池与 V1 轨道严格按 `shotId` 与分镜/拍摄双向联动。

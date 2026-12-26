# AirDirector 剧本文件格式规范（Shooting Script v1.1）

> **文档状态**：定稿（v1.1）  
> **适用范围**：Gemini（创意与设计端） ↔ AirDirector 导演台（资产绑定与拍摄执行端）  
> **核心升级**：全面适配 AirDirector **6 大视频类型** 的真实组织层级（`episodic` 三层 / `segmented` 两层 / `reel` 扁平一层）  
> **更新日期**：2026-12-22

---

## 1. 核心定位与职责边界

在 AirDirector 工作流中，**「剧本」文件是 Gemini 与导演台之间唯一的标准化交接契约**。

| 维度 | Gemini（创意与设计端） | AirDirector 导演台（执行与资产端） |
| :--- | :--- | :--- |
| **核心职责** | 根据视频类型生成剧情/提纲、合理划分层级（剧集·场景 / 段落 / 镜头）、角色/场景/产品文字设定、分镜 Prompt | 导入校验、自适应展示层级、绑定真实物理图片、调度 **MiniMax-H3 / Tela** 出片、Take 精修锁定、剪辑与交付 |
| **禁止事项** | 禁止写入本地绝对路径；禁止嵌入 Base64 媒体；禁止管理 Take 版本 | 禁止在未解锁情况下静默改写已确认的剧本原稿 |

> **阶段耦合说明**：
> - **剧本 ↔ 分镜（松耦合）**：剧本文件是分镜的来源之一，但导入后分镜与剧本**非强绑定**，导演可在分镜工作台自由增删改场景与镜头，也可不经剧本直接手工创建分镜。
> - **分镜 → 拍摄及下游（强关联）**：从分镜开始进入强关联链路——拍摄内容完全来源于分镜设计，任何拍摄/补拍必须先在分镜中创建对应的场景与镜头，下游剪辑亦按分镜 `shotId` 严格关联。

---

## 2. 六大视频类型的组织层级适配矩阵

不同题材的叙事结构差异巨大，AirDirector 将 6 种类型收敛为 **3 种结构原型（`structure`）**，底层共用一套 Schema，前端界面自动切换对应术语与侧栏形态：

| 视频类型 (`preset`) | 结构原型 (`structure`) | 层级结构与 UI 术语 | 交接文件粒度 | 该类型特有核心字段 | 侧栏形态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`film`（影视短剧）** | `episodic`（三层） | **剧集 → 场景 → 分镜** | 1 集 = 1 文件（`ep01.script.json`）；短片可用单文件 | `episode`、`timeOfDay`、`characterIds`、`locationId`、`dialogue`、`chainFromPrev` | 剧集选择器 + 场景树 |
| **`podcast`（播客访谈）** | `segmented`（两层） | **段落 → 镜头/空镜** | 单文件 | `timeRangeMs`、`speaker`、`transcript`、`isBRollGap` | 段落/时间轴目录 |
| **`vlog`（视频记录）** | `segmented`（两层） | **段落 → 镜头** | 单文件 | `locationName`、`voiceover`、`highlight` | 行程段落列表 |
| **`tutorial`（知识教程）** | `segmented`（两层） | **章节 → 演示/讲解镜** | 单文件 | `keyPoint`、`screenCue`、`narration` | 知识章节目录 |
| **`nature`（风光影像）** | `reel`（一层扁平） | **镜头序列**（无分集/分场） | 单文件 | `locationName`、`lighting`、`weather`、`season`、`promoteToLibrary` | 隐藏多层树，直达镜头墙 |
| **`ad`（广告创意）** | `reel`（一层扁平） | **镜头序列**（无分集/分场） | 单文件 | `aspectVariants`、`productFocus`、`ctaText`、`beatSec` | 隐藏多层树，直达镜头墙 |

---

## 3. 文件命名与存储约定

- **单集 / 扁平类（`nature` / `ad` / `podcast` / `vlog` / `tutorial`）**：
  - 文件名：`{项目简称}.script.json`
  - 项目内归档：`01_brief/script_v001.json`、`01_brief/script_v002.json`
- **多集短剧（`film` + `episodic`）**：
  - 文件名：`{项目简称}-ep01.script.json`、`{项目简称}-ep02.script.json`
  - 项目内归档：`01_brief/ep01/script_v001.json`、`01_brief/ep02/script_v001.json`
  - 可选附带 `01_brief/series.json` 记录剧集总表、全剧人物圣经与跨集世界观。
- **编码与大小**：UTF-8 合法 JSON；20–40 分钟单集（150–250 镜）通常仅 150–400 KB。

---

## 4. 统一顶层数据结构规范（v1.1）

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `format` | `"airdirector-script"` | ✅ | 固定格式标识 |
| `schemaVersion` | `"1.1"` | ✅ | 规范版本号（向后兼容 v1.0 的 `scenes` 写法） |
| `version` | `string` | ✅ | 稿件版本号，如 `"v001"` |
| `status` | `"draft" \| "locked"` | ✅ | `"locked"` 表示确认稿只读保护 |
| `structure` | `"episodic" \| "segmented" \| "reel"` | ✅ | 结构原型，决定 UI 侧栏与层级术语 |
| `meta` | `object` | ✅ | 标题、类型 `preset`、梗概、风格关键词、画幅、帧率（广告可含 `aspectVariants`） |
| `episode` | `object` | 条件 | **仅 `episodic`（影视短剧）必填**：`{ episodeNo, title, totalEpisodes?, hookSummary? }` |
| `assets` | `object` | ⬜ | 待绑定资产清单：`characters[]` / `locations[]` / `props[]`（无文件路径） |
| `story` | `object` | ⬜ | 完整剧本/提纲/口播稿原文（`{ language, markdown }`） |
| `groups` | `Group[]` | ✅ | 统一容器数组：<br>• `episodic`：`group.kind = "scene"`（多个场景）<br>• `segmented`：`group.kind = "segment"` 或 `"section"`（多个段落/章节）<br>• `reel`：仅需 **1 个默认组**（`group.kind = "reel"`）承载所有镜头 |

### 4.1 `groups[]` 公共字段

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `code` | `string` | ✅ | 唯一短码，如 `"sc01"` / `"seg01"` / `"reel01"` |
| `kind` | `"scene" \| "segment" \| "section" \| "reel"` | ✅ | 容器语义类型 |
| `title` | `string` | ✅ | 名称（`reel` 可直接填 `"主序列"` 或片名） |
| `summary` | `string` | ⬜ | 2–3 句局部梗概（供智能体局部注入上下文） |
| `scriptExcerpt` | `string` | ⬜ | 对应剧本/讲稿摘录 |
| `timeOfDay` | `string` | ⬜ | 短剧/Vlog 常用：`"day" \| "night" \| "dawn" \| "dusk"` |
| `timeRangeMs` | `[number, number]` | ⬜ | 播客/教程常用：段落起止时间（毫秒） |
| `keyPoint` | `string` | ⬜ | 教程常用：本节核心知识点 |
| `locationId` | `string` | ⬜ | 关联 `assets.locations[].id` |
| `shots` | `Shot[]` | ✅ | 该组内的分镜开拍单列表 |

### 4.2 `shots[]` 公共字段 + 题材扩展字段

| 字段 | 类型 | 必填 | 适用 | 说明 |
| :--- | :--- | :---: | :--- | :--- |
| `shotUid` | `string` | ✅ | 全部 | 全局稳定唯一键（如 `"ep01_sc01_s010"`、`"reel_s010"`） |
| `shotNo` | `number` | ✅ | 全部 | 排序号，建议按 `10, 20, 30` 间隔编号 |
| `title` | `string` | ✅ | 全部 | 镜头简短标题 |
| `durationSec` | `number` | ✅ | 全部 | 建议时长（秒） |
| `preferredMode` | `"ingredients" \| "frames"` | ✅ | 全部 | 推荐拍摄模式（参考图 / 首尾帧） |
| `prompt` | `string` | ✅ | 全部 | 面向 **H3 / Tela** 的精简视觉提示词 |
| `framing` / `cameraMove` | `string` | ⬜ | 全部 | 景别 / 运镜 |
| `motionStrength` | `number` | ⬜ | 全部 | 运动强度 `0.0 – 1.0` |
| `chainFromPrev` | `boolean` | ⬜ | 全部 | 为 `true` 时提示「承接上一镜尾帧」 |
| `characterIds` / `locationId` / `propIds` | `string[] / string` | ⬜ | 全部 | 引用 `assets` 中的逻辑 ID（`characterIds[0]` 为主锚） |
| `startFramePrompt` / `endFramePrompt` | `string` | ⬜ | 全部 | 首/尾帧静态画面生成提示词 |
| `dialogue` / `emotion` | `string` | ⬜ | 短剧/Vlog | 台词与表演情绪 |
| `speaker` / `isBRollGap` | `string / boolean` | ⬜ | 播客 | 说话人与是否为待补空镜缺口 |
| `screenCue` / `narration` | `string` | ⬜ | 教程 | 录屏/图示提示与旁白 |
| `lighting` / `weather` / `season` / `promoteToLibrary` | `string / boolean` | ⬜ | 风光 | 光比/天气/季节与是否推荐回流全局素材库 |
| `productFocus` / `ctaText` / `aspectVariants` | `string / string[]` | ⬜ | 广告 | 产品卖点、转化文案与套版比例（如 `["16:9","9:16"]`） |

---

## 5. 三种结构原型标准示例

### 示例 A：`film`（影视短剧 · `episodic` 三层）

```json
{
  "format": "airdirector-script",
  "schemaVersion": "1.1",
  "version": "v001",
  "status": "draft",
  "structure": "episodic",
  "meta": {
    "title": "京都雨夜",
    "preset": "film",
    "logline": "两名故人在雨夜街角擦肩后短暂驻足。",
    "styleNotes": "冷暖霓虹对比，湿润石板反光，35mm 胶片颗粒",
    "aspectRatio": "16:9",
    "fps": 30
  },
  "episode": {
    "episodeNo": 1,
    "title": "第一集：雨夜初遇",
    "totalEpisodes": 12,
    "hookSummary": "雨夜街头的一声呼唤揭开尘封往事。"
  },
  "assets": {
    "characters": [
      { "id": "char_linxia", "name": "林夏", "role": "女主", "appearance": "26岁东亚女性，黑色短发，米白风衣", "portraitPrompt": "纯白背景三视图角色定妆照..." }
    ],
    "locations": [
      { "id": "loc_kyoto", "name": "京都雨夜街角", "lighting": "暖黄路灯与青蓝霓虹反射", "platePrompt": "无人街道环境基准图..." }
    ]
  },
  "story": { "language": "zh-CN", "markdown": "# 第一集：雨夜初遇\n\n（外景 / 夜 / 雨）……" },
  "groups": [
    {
      "code": "sc01",
      "kind": "scene",
      "title": "雨夜街角",
      "timeOfDay": "night",
      "locationId": "loc_kyoto",
      "summary": "林夏独行至街角，听到熟悉声音后缓缓回头。",
      "shots": [
        {
          "shotUid": "ep01_sc01_s010",
          "shotNo": 10,
          "title": "雨夜街角全景",
          "framing": "WS",
          "cameraMove": "缓慢推进",
          "durationSec": 5,
          "preferredMode": "ingredients",
          "characterIds": ["char_linxia"],
          "locationId": "loc_kyoto",
          "prompt": "广角电影镜头，雨夜霓虹倒映石板路，林夏撑透明伞走入画面..."
        },
        {
          "shotUid": "ep01_sc01_s020",
          "shotNo": 20,
          "title": "霓虹下的回眸",
          "framing": "CU",
          "durationSec": 4,
          "preferredMode": "frames",
          "chainFromPrev": true,
          "dialogue": "你终于来了。",
          "characterIds": ["char_linxia"],
          "locationId": "loc_kyoto",
          "prompt": "特写镜头，林夏在雨雾与路灯中缓缓回头..."
        }
      ]
    }
  ]
}
```

### 示例 B：`nature`（风光影像 · `reel` 一层扁平）

```json
{
  "format": "airdirector-script",
  "schemaVersion": "1.1",
  "version": "v001",
  "status": "draft",
  "structure": "reel",
  "meta": {
    "title": "冰岛蓝调时刻",
    "preset": "nature",
    "logline": "6 分钟 4K60 高原湖泊与冰川航拍空镜合集。",
    "styleNotes": "IMAX 自然纪实，高动态范围，通透冷暖光比",
    "aspectRatio": "16:9",
    "fps": 60
  },
  "groups": [
    {
      "code": "reel01",
      "kind": "reel",
      "title": "主镜头序列",
      "shots": [
        {
          "shotUid": "reel_s010",
          "shotNo": 10,
          "title": "冰川湖镜面航拍",
          "framing": "EWS",
          "cameraMove": "高空缓推",
          "durationSec": 8,
          "preferredMode": "ingredients",
          "lighting": "blue_hour_sunrise",
          "weather": "thin_mist",
          "season": "autumn",
          "promoteToLibrary": true,
          "prompt": "4K60 航拍，冰岛冰川湖静如镜面，晨雾缭绕松林山谷，金色霞光穿透低云..."
        },
        {
          "shotUid": "reel_s020",
          "shotNo": 20,
          "title": "黑沙滩海浪慢镜",
          "framing": "MS",
          "cameraMove": "低空横移",
          "durationSec": 6,
          "preferredMode": "ingredients",
          "lighting": "overcast",
          "weather": "windy",
          "promoteToLibrary": true,
          "prompt": "4K60 低空横移，白色浪花缓慢涌上湿润火山黑沙滩，层次分明..."
        }
      ]
    }
  ]
}
```

### 示例 C：`tutorial`（知识教程 · `segmented` 两层）

```json
{
  "format": "airdirector-script",
  "schemaVersion": "1.1",
  "version": "v001",
  "status": "draft",
  "structure": "segmented",
  "meta": {
    "title": "电影布光三灯法",
    "preset": "tutorial",
    "logline": "10 分钟讲透主光、辅光与轮廓光的实战布光。",
    "aspectRatio": "16:9",
    "fps": 30
  },
  "story": { "language": "zh-CN", "markdown": "# 讲稿\n\n## 第一节：什么是主光\n……" },
  "groups": [
    {
      "code": "sec01",
      "kind": "section",
      "title": "主光定位与高度",
      "keyPoint": "45° 侧逆主光塑造立体感",
      "timeRangeMs": [0, 120000],
      "shots": [
        {
          "shotUid": "sec01_s010",
          "shotNo": 10,
          "title": "主光示意图动画",
          "durationSec": 6,
          "preferredMode": "frames",
          "screenCue": "俯视灯位图高亮 45° 主光箭头",
          "narration": "先把主光放在人物斜前方 45 度、高于视线一点的位置。",
          "prompt": "极简深色摄影棚俯视布光示意图，人物模型与柔光箱形成 45 度光影过渡..."
        }
      ]
    }
  ]
}
```

*(注：`ad` 广告创意同 `nature` 使用 `reel` 扁平结构，并在 `meta` 或 `shot` 中标注 `aspectVariants`、`productFocus`、`ctaText`；`podcast` / `vlog` 同 `tutorial` 使用 `segmented` 两层结构。)*

---

## 6. 增量导入合并铁律（`v001 → v002`）

1. **原始留痕**：每次导入原样保存至 `01_brief/` 对应版本文件，不覆盖历史版本。
2. **稳定匹配**：优先按 `shotUid` 匹配，其次回退 `(group.code, shotNo)`。
3. **只改设计，不冲成果**：仅更新文本/设计/提示词字段；**绝对保留**已绑定的物理图片、`links` 引用、历史 `takes` 与 `approved_take_id`。
4. **删除保护**：新版中移除的镜头标记为 `archived`，不静默删除物理文件。

---

## 7. 给 Gemini 的通用导出提示词（自动适配 6 大类型）

```text
请严格按照 AirDirector Shooting Script v1.1 规范，将当前项目内容输出为一个可直接保存为 .script.json 的纯 UTF-8 JSON 文件（不要输出注释或多余解释）：

1. 顶层必须包含：format ("airdirector-script")、schemaVersion ("1.1")、version ("v001")、status ("draft")、structure、meta、groups。
2. 请根据项目类型自动选择正确的 structure：
   - film（影视短剧）→ structure: "episodic"（必须包含 episode 对象；groups 中每个元素 kind: "scene"，1 集输出 1 个文件）
   - podcast / vlog / tutorial（播客/Vlog/教程）→ structure: "segmented"（不含 episode；groups 中每个元素 kind: "segment" 或 "section"）
   - nature / ad（风光/广告）→ structure: "reel"（不含 episode；groups 中仅放 1 个默认元素 kind: "reel"，把所有镜头扁平排列在 shots 中）
3. 禁止包含任何本地绝对路径或 Base64 图片数据；assets 中只写逻辑 ID 与文字描述。
4. shots 中每镜必须包含：shotUid（全局稳定唯一键）、shotNo（按 10/20/30 间隔编号）、title、durationSec、preferredMode ("ingredients" 或 "frames")、prompt；并按题材补充对应字段（如短剧加 characterIds/dialogue/chainFromPrev，风光加 lighting/weather/promoteToLibrary，广告加 aspectVariants/productFocus/ctaText，教程加 keyPoint/screenCue/narration）。
5. 输出必须是合法 JSON。
```

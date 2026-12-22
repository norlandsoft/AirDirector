# AirDirector 剧本文件格式规范（Shooting Script v1.0）

> **文档状态**：定稿（v1.0）  
> **适用范围**：Gemini（创意与设计端） ↔ AirDirector 导演台（资产绑定与拍摄执行端）  
> **文件定位**：单文件纯文本 JSON，包含**完整剧情、场次划分、角色/场景/道具清单及每场分镜设计**  
> **更新日期**：2026-12-22

---

## 1. 核心定位与职责边界

在 AirDirector 工作流中，**「剧本」文件是 Gemini 与导演台之间唯一的标准化交接契约**（等同于影视工业中的 *Shooting Script / 拍摄统筹剧本*）。

| 维度 | Gemini（创意与设计端） | AirDirector 导演台（执行与资产端） |
| :--- | :--- | :--- |
| **核心职责** | 编剧、分场、角色/场景文字设定、分镜拆解、景别/运镜/台词/时长、初始视觉 Prompt | 导入校验、绑定真实物理图片（定妆照/场景图/首尾帧）、`Recipe Hash` 去重、调度 **MiniMax-H3 / Tela** 出片、Take 精修锁定、剪辑与交付 |
| **写入内容** | 纯结构化文本与逻辑 ID | `project.db` 账本、`links` 逻辑引用、`02_takes/` 媒体文件与 `04_out/` 成片 |
| **禁止事项** | 禁止写入本地绝对路径；禁止嵌入 Base64 图片/视频；禁止管理 Take 版本 | 禁止在未解锁情况下静默改写已确认的剧本原稿 |

---

## 2. 文件命名、存储与粒度约定

- **推荐文件名**：`{项目简称}.script.json`（例如 `kyoto-rain.script.json`）
- **项目内归档路径**：`01_brief/script_v001.json`、`01_brief/script_v002.json`（仅相对路径，保留历史版本）
- **拆分粒度**：
  - 单部 1–40 分钟作品（约 150–250 镜，约 150–400 KB）：**1 个剧本文件**
  - 多集连续短剧：**1 集 = 1 个剧本文件**（避免单文件过长影响 Gemini 输出稳定性）
- **编码要求**：UTF-8，合法 JSON（无注释、无尾逗号）

---

## 3. 顶层数据结构规范

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `format` | `"airdirector-script"` | ✅ | 固定格式标识，用于导入校验 |
| `schemaVersion` | `"1.0"` | ✅ | 规范版本号，便于后续平滑迁移 |
| `version` | `string` | ✅ | 剧本版本号，如 `"v001"`、`"v002"` |
| `status` | `"draft" \| "locked"` | ✅ | `"locked"` 表示确认稿，导入后默认只读留痕 |
| `meta` | `object` | ✅ | 作品标题、题材预设、梗概、画风关键词、画幅与帧率 |
| `assets` | `object` | ✅ | 待绑定资产清单（`characters` / `locations` / `props`），**仅文字与逻辑 ID** |
| `story` | `object` | ✅ | 完整剧本原文（Markdown），供后续智能体理解全局剧情 |
| `scenes` | `Scene[]` | ✅ | 场次划分列表（对应 `project.db` 的 `chapters`），每场内含分镜数组 `shots` |

### 3.1 `meta` 对象

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `title` | `string` | ✅ | 作品标题 |
| `preset` | `"film" \| "nature" \| "podcast" \| "vlog" \| "tutorial" \| "ad"` | ✅ | 对应 AirDirector 6 大项目类型 |
| `logline` | `string` | ✅ | 一句话梗概 |
| `styleNotes` | `string` | ⬜ | 全局光影、色调、质感与镜头美学关键词 |
| `aspectRatio` | `string` | ✅ | 画幅比例，如 `"16:9"` |
| `fps` | `number` | ✅ | 目标帧率，如 `30` 或 `60` |

### 3.2 `assets` 对象（纯逻辑清单，无文件路径）

- **`characters[]`**：`id`（如 `char_linxia`）、`name`、`role`、`appearance`、`portraitPrompt`（用于生成白底三视图/面部特写定妆照）
- **`locations[]`**：`id`（如 `loc_kyoto_street`）、`name`、`lighting`、`platePrompt`（用于生成无人环境场景基准图）
- **`props[]`**：`id`（如 `prop_umbrella`）、`name`、`description`

> 导入导演台后，`assets` 会自动成为待绑定槽位；用户可在导演台中选择**从全局 `素材库` 逻辑引用**，或**用 Gemini 生成并绑定**真实图片。

### 3.3 `story` 对象

- `language`: 如 `"zh-CN"`
- `markdown`: 完整剧本原文（Markdown 格式），保持叙事、对白与舞台提示完整。

### 3.4 `scenes[]`（场次）

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `code` | `string` | ✅ | 场次唯一短码，仅含字母/数字/`_`/`-`，如 `"ch01"` |
| `title` | `string` | ✅ | 场次标题 |
| `timeOfDay` | `"day" \| "night" \| "dawn" \| "dusk" \| "interior" \| "other"` | ⬜ | 时段/内外景，辅助光影连戏校验 |
| `locationId` | `string` | ⬜ | 关联 `assets.locations[].id` |
| `summary` | `string` | ✅ | **2–3 句场次梗概**（供后续智能体局部注入上下文） |
| `scriptExcerpt` | `string` | ⬜ | 本场对应剧本摘录 |
| `shots` | `Shot[]` | ✅ | 本场分镜开拍单列表 |

### 3.5 `shots[]`（分镜开拍单）

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `shotUid` | `string` | ✅ | **全局稳定唯一键**（如 `"ch01_s010"`），改稿插镜时必须保持已有镜头不变 |
| `shotNo` | `number` | ✅ | 场内排序号，**建议按 `10, 20, 30` 间隔递增**（插镜可用 `15`） |
| `title` | `string` | ✅ | 镜头简短标题 |
| `framing` | `string` | ⬜ | 景别代码：`ECU / CU / MCU / MS / MLS / WS / EWS` |
| `cameraMove` | `string` | ⬜ | 运镜描述，如 `"缓慢推进"`、`"固定机位"`、`"微移跟拍"` |
| `durationSec` | `number` | ✅ | 建议时长（秒），用于对接 H3 / Tela 与台词节奏校验 |
| `preferredMode` | `"ingredients" \| "frames"` | ✅ | 建议拍摄模式：`ingredients`（参考图拍摄）/ `frames`（首尾帧拍摄） |
| `chainFromPrev` | `boolean` | ⬜ | 为 `true` 时，拍摄页提示「一键承接上一镜尾帧」 |
| `characterIds` | `string[]` | ⬜ | 本镜出场角色 ID 列表（按优先级排序，**第 1 位为主锚**） |
| `locationId` | `string` | ⬜ | 本镜所在场景 ID |
| `propIds` | `string[]` | ⬜ | 本镜关键道具 ID 列表 |
| `dialogue` | `string` | ⬜ | 本镜台词/旁白 |
| `emotion` | `string` | ⬜ | 情绪与表演提示 |
| `prompt` | `string` | ✅ | 面向 **H3 / Tela** 的精简视觉生成提示词 |
| `startFramePrompt` | `string` | ⬜ | 首帧静态画面提示词（用于 Gemini 定帧） |
| `endFramePrompt` | `string` | ⬜ | 尾帧静态画面提示词（用于转场/精确落幅） |
| `motionStrength` | `number` | ⬜ | 建议运动强度 `0.0 – 1.0` |
| `transitionToNext` | `"cut" \| "dissolve" \| "match_cut" \| "fade"` | ⬜ | 与下一镜的转场意图 |

---

## 4. 完整示例文件（`kyoto-rain.script.json`）

```json
{
  "format": "airdirector-script",
  "schemaVersion": "1.0",
  "version": "v001",
  "status": "draft",
  "meta": {
    "title": "京都雨夜",
    "preset": "film",
    "logline": "两名久别重逢的故人在雨夜街角擦肩后短暂驻足。",
    "styleNotes": "冷暖霓虹对比，湿润石板反光，35mm 胶片颗粒，克制写实",
    "aspectRatio": "16:9",
    "fps": 30
  },
  "assets": {
    "characters": [
      {
        "id": "char_linxia",
        "name": "林夏",
        "role": "女主",
        "appearance": "26岁东亚女性，黑色微卷短发，米白长风衣，神情克制",
        "portraitPrompt": "纯白背景三视图角色定妆照，26岁东亚女性，黑色微卷短发，米白长风衣，中性柔光，高一致性"
      }
    ],
    "locations": [
      {
        "id": "loc_kyoto_street",
        "name": "京都雨夜街角",
        "lighting": "夜间、暖黄路灯与青蓝霓虹反射",
        "platePrompt": "无人街道环境基准图，雨夜湿润石板路，传统木构屋檐与暖冷霓虹倒影，电影质感"
      }
    ],
    "props": [
      {
        "id": "prop_umbrella",
        "name": "透明长柄伞",
        "description": "伞面挂满雨滴，折射霓虹光斑"
      }
    ]
  },
  "story": {
    "language": "zh-CN",
    "markdown": "# 第一场：雨夜初遇\n\n（外景 / 夜 / 雨）\n霓虹倒映在湿润的石板路上，林夏撑着透明伞缓慢走入街角。\n她在一盏暖黄路灯下停住脚步，听到熟悉的声音后缓缓回头。\n\n**林夏**：你终于来了。"
  },
  "scenes": [
    {
      "code": "ch01",
      "title": "雨夜初遇",
      "timeOfDay": "night",
      "locationId": "loc_kyoto_street",
      "summary": "林夏雨夜独行至街角，听到熟悉声音后在路灯下缓缓回头。",
      "scriptExcerpt": "霓虹倒映在湿润的石板路上……林夏停下脚步：“你终于来了。”",
      "shots": [
        {
          "shotUid": "ch01_s010",
          "shotNo": 10,
          "title": "雨夜街角全景",
          "framing": "WS",
          "cameraMove": "缓慢推进",
          "durationSec": 5,
          "preferredMode": "ingredients",
          "chainFromPrev": false,
          "characterIds": ["char_linxia"],
          "locationId": "loc_kyoto_street",
          "propIds": ["prop_umbrella"],
          "dialogue": "",
          "emotion": "克制、孤独",
          "prompt": "广角电影镜头，雨夜霓虹倒映湿润石板路，林夏撑透明伞缓慢走入画面，镜头缓慢推进，浅景深",
          "startFramePrompt": "林夏背影远景站立在雨夜京都街角入口，透明伞折射蓝暖光",
          "endFramePrompt": "林夏走近至中景街灯下方，停步微侧身",
          "motionStrength": 0.5,
          "transitionToNext": "cut"
        },
        {
          "shotUid": "ch01_s020",
          "shotNo": 20,
          "title": "霓虹下的回眸",
          "framing": "CU",
          "cameraMove": "微移跟拍",
          "durationSec": 4,
          "preferredMode": "frames",
          "chainFromPrev": true,
          "characterIds": ["char_linxia"],
          "locationId": "loc_kyoto_street",
          "propIds": [],
          "dialogue": "你终于来了。",
          "emotion": "微怔后归于平静",
          "prompt": "特写镜头，林夏在暖黄路灯与蓝色雨雾中缓缓回头看向镜头，发丝微湿，电影胶片颗粒",
          "startFramePrompt": "承接上一镜尾帧：林夏侧身停在街灯下",
          "endFramePrompt": "林夏正面回眸特写，眼神直视镜头，背景霓虹虚化",
          "motionStrength": 0.6,
          "transitionToNext": "cut"
        }
      ]
    }
  ]
}
```

---

## 5. 增量导入与合并规则（`v001 → v002`）

导演台导入新版剧本时，必须遵守以下安全铁律：

1. **原始归档**：将导入的 JSON 原样存至 `01_brief/script_{version}.json`（不覆盖历史版本）。
2. **稳定匹配**：优先按 `shotUid` 匹配已有镜头；若缺失则回退至 `(scene.code, shotNo)`。
3. **只改设计，不冲成果**：
   - ✅ **可更新**：`title`、`framing`、`cameraMove`、`durationSec`、`dialogue`、`emotion`、`prompt`、`startFramePrompt`、`endFramePrompt`、`preferredMode`、`chainFromPrev`、`characterIds`、`locationId`、`propIds`、`motionStrength`。
   - 🔒 **绝对保留**：已绑定的物理图片路径（定妆照/场景图/首尾帧）、`links` 表引用、`takes` 历史版本、`approved_take_id` 与当前审核状态（`approved` / `reviewing`）。
4. **删除保护**：新版剧本中移除的镜头不删除物理 Take，仅在 UI 中标记为 `archived`（待导演手动确认）。

---

## 6. 两层上下文注入规则

为保证智能体「既懂剧情又省 token、不串戏」：

- **LLM / dsh 拆镜与改写提示词时**：只注入「`meta.styleNotes` + 相关 `assets` 描述 + **当前场 `summary` 与 `scriptExcerpt`** + 前后相邻 1 镜」。
- **MiniMax-H3 / Tela 生成视频时**：**只发送**该镜最终编译好的视觉 `prompt` + 绑定的真实参考图（`ingredients`）或首尾帧（`frames`），不混入整本剧本原文。

---

## 7. 给 Gemini 的标准导出提示词（可直接复制）

```text
请根据我们刚才讨论的剧情、角色、场景与分镜设计，严格按照 AirDirector Shooting Script v1.0 规范输出一个可直接保存为 .script.json 的纯 JSON 文件（不要输出注释或多余解释）：

1. 顶层必须包含：format ("airdirector-script")、schemaVersion ("1.0")、version ("v001")、status ("draft")、meta、assets、story、scenes。
2. meta 包含：title、preset (film/nature/podcast/vlog/tutorial/ad)、logline、styleNotes、aspectRatio、fps。
3. assets 包含 characters (id/name/role/appearance/portraitPrompt)、locations (id/name/lighting/platePrompt)、props (id/name/description)，禁止包含任何文件路径或图片数据。
4. story 包含完整剧本 markdown 与 language。
5. scenes 按场次划分，每场包含 code (如 ch01)、title、timeOfDay、locationId、summary (2-3句梗概)、scriptExcerpt、shots。
6. shots 中每镜必须有全局唯一 shotUid (如 ch01_s010)、shotNo (按 10/20/30 间隔编号)、title、framing、cameraMove、durationSec、preferredMode ("ingredients" 或 "frames")、chainFromPrev (需要承接上一镜尾帧时为 true)、characterIds (主角排第一)、locationId、propIds、dialogue、emotion、prompt、startFramePrompt、endFramePrompt、motionStrength、transitionToNext。
7. 输出必须是合法 UTF-8 JSON，不含绝对路径与 Base64。
```

import { z } from 'zod';
import { type AssetAspectRatio } from './assets.js';
import { PresetIdSchema, type PresetId } from './presets.js';
import { AgentCliProviderSchema, type AgentCliProvider } from './settings.js';

/**
 * Workflow stages in production order matching AirDirector's TopBar:
 * 1. `script`     — 创作（长文分章 / 分段 / 故事圣经 / 扩写 / 剧本 / 分镜拆解）
 * 2. `asset`      — 筹备（参考图反推 / 定妆母版 / 通用资产 / 3D 场地模型）
 * 3. `storyboard` — 分镜（场景故事蓝图 / 单拍精修 / 故事双图素描 / 镜头首尾帧与参考场景）
 * 4. `video`      — 拍摄（MiniMax-H3 参考生视频 / 首尾帧生视频）
 */
export const PROMPT_WORK_ITEM_GROUPS = ['script', 'asset', 'storyboard', 'video'] as const;
export const PromptWorkItemGroupSchema = z.enum(PROMPT_WORK_ITEM_GROUPS);
export type PromptWorkItemGroup = z.infer<typeof PromptWorkItemGroupSchema>;

export const PROMPT_WORK_ITEM_IDS = [
  // 1. 创作阶段 (script) — 按创作页操作先后顺序排列
  'script_chapter_split',
  'script_smart_segment',
  'script_story_bible',
  'script_chapter_expand',
  'script_selection_expand',
  'script_screenplay_convert',
  'script_polish',
  'script_stress_test',
  'script_storyboard_convert',
  // 2. 筹备阶段 (asset) — 按资产生成侧栏功能顺序排列
  'asset_ref_reverse',
  'asset_portrait_text',
  'asset_portrait_ref',
  'asset_portrait_direct',
  'asset_text_optimize',
  'asset_ref_synthesis',
  'asset_venue3d_generate',
  'asset_venue3d_repair',
  // 3. 分镜阶段 (storyboard) — 按「故事 → 镜头定帧」先后顺序排列
  'storyboard_scene_storyline',
  'storyboard_beat_sketch_refine',
  'storyboard_beat_sketch_render',
  'storyboard_shot_frame_draft',
  // 4. 拍摄阶段 (video) — 按拍摄模式顺序排列
  'video_h3_ingredients',
  'video_h3_frames',
] as const;

export const PromptWorkItemIdSchema = z.enum(PROMPT_WORK_ITEM_IDS);
export type PromptWorkItemId = z.infer<typeof PromptWorkItemIdSchema>;

const VALID_WORK_ITEM_ID_SET = new Set<string>(PROMPT_WORK_ITEM_IDS);

export const DEFAULT_SCENE_SKETCH_NEGATIVE_PROMPT =
  '色彩, 彩色上色, 霓虹色, 渐变彩光, 人物, 行人, 人影, 剪影人, 动物, 文字标注, 尺寸线, 标尺, 水印, 签名, 模糊, 潦草涂鸦, 油画厚涂, 3D照片写实色彩, color, colorful, colored rendering, people, human figures, crowd, silhouettes of people, text labels, dimensions, watermark, signature, blurry, messy doodle, photorealistic color';

export const DEFAULT_CHARACTER_CLAY_NEGATIVE_PROMPT =
  '彩色皮肤, 彩妆, 红色嘴唇, 彩色服装, 印花图案, 纺织花纹, 复杂背景, 家具背景, 场景道具, 手持杂物, 金属反光材质, 塑料反光, 文字水印, 多余人物, 三视图分栏, 拼贴边框, colored skin, makeup, lipstick, colorful clothing, fabric patterns, prints, complex background, props, handheld objects, glossy plastic, metallic reflection, text labels, watermark, extra people, multi-view panels, collage';

export const DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT =
  '三视图, 多视角, 分栏拼图, 拼贴边框, 文字水印, 多余人物, 杂乱背景, 家具背景, 手持杂物, 塑料感皮肤, 过度磨皮, 强硬阴影, 过曝高光, 广角畸变, 模糊失焦, multi-view turnaround sheet, split panels, collage, text labels';

export const DEFAULT_HAND_POSTURE_NEGATIVE_PROMPT =
  '僵硬站姿, 驼背含胸, 耸肩缩颈, 比例失调, 大头短身, 畸形手掌, 畸形手指, 多指, 缺指, 粘连手指, 粗短手指, 扭曲手腕, 僵硬摊手, stiff awkward posture, hunched shoulders, bad anatomy, disproportionate limbs, deformed hands, malformed fingers, extra fingers, missing fingers, fused fingers, twisted wrists';

export const DEFAULT_FOOT_NEGATIVE_PROMPT =
  '畸形脚掌, 畸形脚趾, 多趾, 粘连脚趾, 脚踝扭曲, 悬空脚部, 鞋子变形, 左右鞋不对称, deformed feet, malformed toes, extra toes, fused toes, twisted ankles, floating feet, mismatched shoes';

export const DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT = `${DEFAULT_HAND_POSTURE_NEGATIVE_PROMPT}, ${DEFAULT_FOOT_NEGATIVE_PROMPT}`;

export const DEFAULT_PORTRAIT_NEGATIVE_PROMPT = `${DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT}, ${DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT}`;

export const PortraitViewPresetIdSchema = z.enum([
  'half_front',
  'closeup',
  'full_front',
  'full_front_headless',
  'full_back',
  'side_45',
]);
export type PortraitViewPresetId = z.infer<typeof PortraitViewPresetIdSchema>;

export const PORTRAIT_VIEW_PRESET_IDS: readonly PortraitViewPresetId[] = [
  'half_front',
  'closeup',
  'full_front',
  'full_front_headless',
  'full_back',
  'side_45',
] as const;

export interface PortraitViewPresetDefinition {
  id: PortraitViewPresetId;
  labelZh: string;
  labelEn: string;
  shortTagZh: string;
  shortTagEn: string;
  roleHintZh: string;
  roleHintEn: string;
  recommendedAspectRatio: AssetAspectRatio;
  assetTag: string;
  /** Framing & pose rule injected into `{{viewFramingRule}}`. */
  framingRuleZh: string;
  framingRuleEn: string;
  /** Default description used when deriving this view from an existing master portrait with empty prompt. */
  defaultDeriveInstructionZh: string;
  defaultDeriveInstructionEn: string;
  extraNegative?: string;
}

/**
 * Episodic drama (剧集) standard casting portrait views validated on MiniMax-H3 (V78 Ref2VA / Tela H3-Image).
 */
export const PORTRAIT_VIEW_PRESETS: Record<PortraitViewPresetId, PortraitViewPresetDefinition> = {
  half_front: {
    id: 'half_front',
    labelZh: '正面七分半身',
    labelEn: 'Front 3/4 Portrait',
    shortTagZh: '主卡',
    shortTagEn: 'Master',
    roleHintZh: '选角主锚点 · 常规中近景与多人戏单图主力（1 槽最快）',
    roleHintEn: 'Master casting anchor & fastest 1-slot workhorse for medium/group shots',
    recommendedAspectRatio: '9:16',
    assetTag: '定妆主卡',
    framingRuleZh:
      '正面七分半身主定妆照（头顶适度留白至大腿中上部）：画面中仅有一名人物居中正面站立、平视直视镜头、表情平和自然闭唇，体态舒展挺拔且优雅松弛（脊背自然直立不僵硬、双肩柔和下沉打开、颈线修长、重心自然微落一侧），双臂自然松弛垂落于身体两侧且双手完全空手，手型纤细优雅、五指根根分明且呈自然微曲放松状态、指节比例精准、指甲洁净自然、手腕线条柔顺流畅，清晰呈现五官特征、发型、上下装面料肌理剪裁、自然褶皱与固定配饰。',
    framingRuleEn:
      'Front-facing 3/4 portrait (moderate headroom down to mid-thigh): single centered person standing with graceful, relaxed upright posture (elongated neck, dropped relaxed shoulders, natural subtle weight shift, never stiff), facing camera at eye level with a calm closed-lip neutral expression, arms hanging naturally at sides with completely empty hands, slender anatomically accurate hands with five distinct gently curved fingers, clean nails, and smooth wrists, clearly showing facial features, hairstyle, upper/lower outfit fabric drape, and fixed accessories.',
    defaultDeriveInstructionZh:
      '严格保持图1人物五官骨相、发型、妆容与服饰配饰完全一致，重构为标准正面七分半身主定妆照',
    defaultDeriveInstructionEn:
      'Keep the exact facial identity, hair, makeup, and outfit from image 1, framed as a standard front 3/4 casting portrait',
  },
  closeup: {
    id: 'closeup',
    labelZh: '正面胸部以上特写',
    labelEn: 'Front Chest-Up Close-Up',
    shortTagZh: '胸部特写',
    shortTagEn: 'Chest-Up',
    roleHintZh: '4:3:3 定妆母版左区（40%）：高密度锁定五官、发型、妆容、领口与胸部以上造型',
    roleHintEn: '4:3:3 sheet Left Zone (40%): high-density anchor for face, hair, collar, and upper chest',
    recommendedAspectRatio: '3:4',
    assetTag: '胸部以上特写',
    framingRuleZh:
      '【紧构图正面胸部以上特写定妆照】画面严格裁切为头顶适度留白至胸部位置（仅展示头部、五官、颈部、锁骨、双肩与胸部以上上衣细节，严禁出现腰部以下、腹部、双手、前臂、裙裤、腿部或鞋履；严禁裁切头部）：单一人物居中正面平视直视镜头、表情平和自然闭唇，头肩体态舒展挺拔、双肩柔和下沉不耸肩、颈部修长线条利落，高分辨率清晰刻画五官骨相、瞳色与眉眼细节、真实毛孔雾面肤质、发际线与自然分缕发丝、耳饰、项链及上衣领口/肩部/胸部剪裁纹理。',
    framingRuleEn:
      '[Tight Front Chest-Up Bust Close-Up] Strictly framed from moderate headroom down to mid-chest / upper bust only (showing head, face, neck, collarbone, full shoulders, and upper-chest garment tailoring; never show waist, abdomen, forearms, hands, skirt, pants, legs, or shoes; never crop head): single centered person with poised upright head-and-shoulder posture, relaxed dropped shoulders, and clean elongated neckline, looking straight at camera at eye level with calm closed-lip expression, crisp facial structure, iris detail, natural matte skin pores, hairline and separated strands, earrings, necklace, collar, and upper-chest fabric detail.',
    defaultDeriveInstructionZh:
      '严格保持图1人物完全一致的五官骨相、瞳色、眉形、唇形、发型、耳饰、项链与上衣领口及胸部以上细节，生成高清正面胸部以上特写定妆照',
    defaultDeriveInstructionEn:
      'Preserve the exact facial structure, eyes, brows, lips, hair, earrings, necklace, collar, and upper-chest details from image 1 in a tight front chest-up close-up',
    extraNegative:
      '全身照, 半身照, 腰部以下, 腹部, 臀部, 腿部, 膝盖, 脚踝, 脚部, 鞋子, 高跟鞋, 裙子下摆, 裤子, 手部, 手臂, 远景, 裁切头部, full body, half body, waist down, abdomen, hips, legs, knees, ankles, feet, shoes, heels, hands, arms, wide shot, cropped head',
  },
  full_front: {
    id: 'full_front',
    labelZh: '全身正面照',
    labelEn: 'Full-Body Front',
    shortTagZh: '全身正面',
    shortTagEn: 'Full Front',
    roleHintZh: '4:3:3 定妆母版中区（30%）：与背面全身照统一等高，完整呈现全身正面穿搭、体态与鞋履（成图自动对面部施加高斯模糊遮罩）',
    roleHintEn: '4:3:3 sheet Center Zone (30%): height-matched with full-body back to lock front outfit & footwear (face is Gaussian-blurred during stitching)',
    recommendedAspectRatio: '9:16',
    assetTag: '正面全身',
    framingRuleZh:
      '【标准等高正面全身高清定妆照】头顶留白约 6–7%、脚底留白约 6% 完整入画（严禁裁切头部或鞋履，确保人物全身占画面高度约 87%，与背面全身照保持完全统一的站立高度与比例）：单一人物居中自然优雅直立、正面平视镜头、表情平和自然闭唇，体态挺拔舒展不僵硬（沉肩开背、颈线修长、约 7.2–7.5 写实黄金头身比、双腿笔直匀称且不交叉遮挡、重心自然微落呈轻松站姿）；双臂自然松弛垂落于身侧且双手完全空手，手型纤细修长、五指根根分明自然微曲、指节比例精准、指甲洁净、手腕线条柔和；双脚微距分开自然平稳踩地并带柔和地面接触阴影（严禁悬空、歪斜或双腿交叉），脚踝纤细笔直、足弓与脚背线条流畅，鞋履左右对称版型端正（若为凉鞋或赤足，则双足洁净修长、五趾分明比例精准且指甲干净自然），完整呈现上下装版型长度、腿部比例与鞋履款式。',
    framingRuleEn:
      '[Uniform-Height Full-Body Front Standing Portrait] Clean ~6–7% headroom and ~6% floor margin so the standing figure occupies ~87% of frame height (never cropping head or feet, matching the exact height and scale of the full-body back view): single centered person standing with graceful, poised, relaxed upright posture (dropped shoulders, elongated neck, balanced ~7.2–7.5 head-to-body proportions, straight uncrossed legs with natural relaxed weight distribution), facing camera with calm closed-lip expression; arms relaxed at sides with empty slender anatomically accurate hands, five distinct gently curved fingers, clean nails, and smooth wrists; feet slightly apart and grounded firmly on the studio floor with subtle contact shadows (never floating, twisted, or crossed), slender straight ankles, symmetrical well-fitted footwear (or clean slender feet with five well-proportioned toes and neat nails if wearing sandals or barefoot), clearly showing complete outfit and silhouette.',
    defaultDeriveInstructionZh:
      '严格保持图1人物五官、发型、上装、下装与腕表耳饰完全一致，延展为体态舒展优雅、手足结构精准、头脚留白标准且与背面等高对齐的正面全身定妆照，搭配协调简约鞋履',
    defaultDeriveInstructionEn:
      'Preserve the exact face, hair, top, bottom, and accessories from image 1 and extend into a poised uniform-height head-to-toe front standing portrait with graceful posture, accurate slender hands and grounded feet, and matching footwear',
    extraNegative: '面部特写, 大头照, 半身照, 裁切脚部, 裁切头部, 脚底悬空, 鞋尖被切, 双腿交叉, close-up, headshot, half body, cropped feet, cut off shoes, cropped head, floating above floor, crossed legs',
  },
  full_front_headless: {
    id: 'full_front_headless',
    labelZh: '全身正面照（去头）',
    labelEn: 'Full-Body Front (No Head)',
    shortTagZh: '正面全身·去头',
    shortTagEn: 'Front Body',
    roleHintZh: '4:3:3 定妆母版中区（30%）：去掉头部显示，避免双脸干扰，完整呈现颈部以下正面全身穿搭、手部与鞋履',
    roleHintEn: '4:3:3 sheet Center Zone (30%): neck-down full-body front avoiding dual-face conflict while locking complete front outfit & footwear',
    recommendedAspectRatio: '9:16',
    assetTag: '正面全身去头',
    framingRuleZh:
      '【无头构图·颈部以下正面全身定妆照】严格去掉头部显示：画面顶部从颈部中下段/锁骨上方干净裁切，整个头部、脸部、下巴与五官完全位于画面上沿之外（画面内严禁出现任何头部、脸部、下巴、嘴唇或五官），自颈部与衣领向下完整展示至脚底鞋履并保留适量脚底留白（严禁裁切鞋履或脚部）：单一人物居中正面自然优雅直立，体态挺拔舒展不僵硬（沉肩开背、身形比例匀称修长、双腿笔直匀称且不交叉遮挡、重心自然微落）；双臂自然松弛垂落于身侧且双手完全空手，手型纤细修长、五指根根分明自然微曲、指节比例精准、指甲洁净、手腕线条柔和；双脚微距分开自然平稳踩地并带柔和地面接触阴影（严禁悬空、歪斜或双腿交叉），脚踝纤细笔直、足弓与脚背线条流畅，鞋履左右对称版型端正（若为凉鞋或赤足，则双足洁净修长、五趾分明比例精准且指甲干净自然），高清晰度完整呈现正面上下装剪裁、面料垂坠、腕部配饰、腿部比例与鞋履款式。',
    framingRuleEn:
      '[Headless Neck-Down Full-Body Front Lookbook Portrait] Strictly exclude the head from the frame: top edge cuts cleanly at the mid-to-lower neck above the collarbone so the entire head, face, chin, and facial features remain completely outside the top frame boundary (zero head, face, chin, mouth, or eyes visible); framed continuously from the neck and collar down to complete footwear with clean floor margin (never cropping shoes or feet): single centered person standing straight facing camera with graceful poised upright posture (dropped shoulders, open chest, balanced elongated body proportions, straight uncrossed legs), arms relaxed at sides with empty slender anatomically accurate hands, five distinct gently curved fingers, clean nails, and smooth wrists; feet slightly apart grounded firmly on the studio floor with subtle contact shadows (never floating, twisted, or crossed), slender straight ankles, symmetrical well-fitted footwear (or clean slender feet with five well-proportioned toes and neat nails if wearing sandals or barefoot), clearly showing complete front wardrobe tailoring, wrist accessories, and shoes.',
    defaultDeriveInstructionZh:
      '仅承接图1上衣领口面料与肤色，严格去掉头部显示（画面从颈部以下起拍），完整呈现颈部至脚底的正面全身服装穿搭、纤细空手与鞋履定妆照',
    defaultDeriveInstructionEn:
      'Keep the collar, top fabric, and skin tone from image 1 while strictly excluding the head above the top edge (cropped cleanly at mid-neck), showing the complete neck-to-toe front outfit, slender empty hands, and grounded footwear',
    extraNegative:
      '头部, 人脸, 五官, 眼睛, 鼻子, 嘴巴, 嘴唇, 下巴, 额头, 露脸, 完整头部, 大头照, 面部特写, 半身照, 裁切脚部, 脚底悬空, 鞋尖被切, 双腿交叉, head, face, facial features, eyes, nose, mouth, lips, chin, jawline, forehead, visible head, visible face, headshot, close-up, half body, cropped feet, cut off shoes, floating above floor, crossed legs',
  },
  full_back: {
    id: 'full_back',
    labelZh: '全身背面照',
    labelEn: 'Full-Body Back',
    shortTagZh: '全身背面',
    shortTagEn: 'Full Back',
    roleHintZh: '4:3:3 定妆母版右区（30%）：180° 纯背面全身站立照，锁定后脑发型、背部服装剪裁、裙裤背影与鞋跟细节',
    roleHintEn: '4:3:3 sheet Right Zone (30%): strict 180° full-body rear view locking back hairstyle, rear garment tailoring, silhouette, and footwear',
    recommendedAspectRatio: '9:16',
    assetTag: '全身背面',
    framingRuleZh:
      '【标准等高纯背面 180° 全身站立高清定妆照】头顶留白约 6–7%、脚底留白约 6% 完整入画（严禁裁切头部或鞋履，采用与正面全身照完全相同的拍摄距离、平视中焦机位高度与构图比例，确保人物身高、头顶高度、双肩水平线、腰线与裙裤下摆、脚踝及鞋底高度与正面全身照严格处在同一水平线上）：单一人物居中完全背对镜头自然优雅直立（180° 纯背面朝向镜头，严禁回头、转头、斜侧身或露出任何正脸/侧脸五官），体态挺拔舒展不僵硬（双肩水平放松下沉、脊背自然挺直、约 7.2–7.5 写实黄金头身比、双腿笔直匀称不交叉、重心自然平稳）；清晰呈现后脑与背部的完整发型发长/发色/自然垂坠分缕层次；双臂自然松弛垂落于身侧且双手完全空手，手型纤细修长、五指根根分明自然微曲、手腕线条柔和；双脚微距分开自然平稳踩地并带柔和地面接触阴影（严禁悬空、歪斜或双腿交叉），脚踝纤细笔直，鞋履左右对称且鞋跟/后帮结构端正清晰，完整呈现背部上装剪裁、腰线收省、下装背面版型长度与鞋履背面细节。',
    framingRuleEn:
      '[Uniform-Height Strict 180° Full-Body Rear View Standing Portrait] Clean ~6–7% headroom and ~6% floor margin using the exact same camera distance, eye-level height, and framing scale as the full-body front view so total height, head top, shoulder line, waistline, hemline, ankles, and shoe baseline stay strictly aligned on the exact same horizontal lines (never cropping head or shoes): single centered person standing completely facing away from the camera (pure 180° back view; never turn head, look over shoulder, or reveal any front or side facial features), poised relaxed upright posture (level dropped shoulders, straight back, balanced ~7.2–7.5 head-to-body proportions, straight uncrossed legs), clearly showing the back of the head and full rear hair length, color, and natural separated drape; arms relaxed naturally at sides with empty slender anatomically accurate hands and five distinct gently curved fingers; feet slightly apart grounded firmly on the studio floor with subtle contact shadows (never floating, twisted, or crossed), slender straight ankles, symmetrical well-fitted footwear with clear heel/back counter structure, clearly showing complete rear garment tailoring, seams, hemline, and shoes.',
    defaultDeriveInstructionZh:
      '严格保持图1发色发型与图2完整上下装及鞋履完全一致，生成头脚完整入画的180°纯背面全身站立定妆照（人物完全背对镜头，严禁回头露脸）',
    defaultDeriveInstructionEn:
      'Preserve the exact hairstyle from image 1 and complete wardrobe and shoes from image 2 in a strict 180° full-body rear view standing portrait (completely facing away from camera, never turning head)',
    extraNegative:
      '正面照, 正脸, 露脸, 回头看镜头, 转头露脸, 侧脸, 斜侧身, 眼睛, 鼻子, 嘴巴, 嘴唇, 面部特写, 大头照, 半身照, 裁切头部, 裁切脚部, 脚底悬空, 鞋尖被切, 双腿交叉, front view, facing camera, visible face, looking over shoulder, head turned back, side profile, three-quarter view, eyes, nose, mouth, lips, close-up, headshot, half body, cropped head, cropped feet, cut off shoes, floating above floor, crossed legs',
  },
  side_45: {
    id: 'side_45',
    labelZh: '45° 斜侧半身',
    labelEn: '45° Side Profile',
    shortTagZh: '侧颜',
    shortTagEn: 'Side 45°',
    roleHintZh: '锁定侧脸鼻梁/下颌/卷发层次，转头看窗与过肩 OTS 戏按需挂载',
    roleHintEn: 'Locks nose bridge, jawline, and hair drape for head-turn & OTS scenes',
    recommendedAspectRatio: '9:16',
    assetTag: '斜侧半身',
    framingRuleZh:
      '【50°–60° 三分之四斜侧半身中近景定妆照】画面严格裁切为头顶适度留白至大腿中上部/胯部（严禁全身入画，严禁拍到膝盖以下、脚踝或鞋履；严禁正面平拍）：单一人物身体与头部明显向画面右侧转身约 55°，呈现清晰立体侧颜轮廓（鼻梁高度、颧骨、下颌线、耳部耳饰与侧后方发型垂坠层次分明），表情平和自然闭唇，视线随头部自然望向画面右前方；体态优雅挺拔、沉肩开背不驼背含胸、颈肩与脊背线条修长舒展，双臂随侧身自然松弛垂落于身侧且双手完全空手，可见手部结构精准、手型纤细修长、五指分明且自然微曲、指节与手腕线条干净流畅，清晰呈现侧身服装剪裁与袖口腕表细节。',
    framingRuleEn:
      '[50°–60° Three-Quarter Side Profile Medium Half-Body] Strictly framed from moderate headroom down to hip/upper-thigh only (never full body, never show knees, ankles, feet, or shoes; never straight front-facing): single person with both body and head turned ~55° toward frame-right, revealing a crisp three-quarter side facial profile (nose bridge, cheekbone, jawline contour, earring, and side/back hair drape), calm closed-lip expression with gaze naturally following the turned head toward frame-right; poised upright posture (relaxed dropped shoulders, open chest, elongated neck and back, never hunched), arms relaxed at sides with empty slender anatomically accurate hands, five distinct gently curved fingers and clean wrists, clearly showing side garment tailoring and cuff/watch details.',
    defaultDeriveInstructionZh:
      '严格保持图1人物五官脸型、发型发色、耳饰、上装、下装与腕表完全一致，拍摄向右侧身约55°的清晰斜侧半身定妆照',
    defaultDeriveInstructionEn:
      'Preserve the exact identity, hair, outfit, and accessories from image 1 in a crisp 55° three-quarter side profile half-body portrait',
    extraNegative:
      '全身照, 膝盖以下, 小腿, 脚踝, 脚部, 鞋子, 高跟鞋, 正面平拍, 正面直视对称站立, full body, knees, calves, ankles, feet, shoes, heels, straight front-facing symmetrical pose, looking straight at camera, wide shot',
  },
};

export const PORTRAIT_SHEET_4K_SPEC = {
  sheetType: 'portrait_3zone_4k' as const,
  layoutVersion: 'v2_433' as const,
  width: 3840,
  height: 2160,
  aspectRatio: '16:9' as const,
  widthRatios: [4, 3, 3] as const,
  zones: {
    left: {
      role: 'chest_closeup' as const,
      x: 0,
      y: 0,
      width: 1536,
      height: 2160,
      ratioPercent: '0–40%',
      widthRatio: 4,
      labelZh: '左区 · 正面胸部以上特写',
      labelEn: 'LEFT ZONE · Front Chest-Up Close-Up',
    },
    center: {
      role: 'full_body_front_masked' as const,
      x: 1536,
      y: 0,
      width: 1152,
      height: 2160,
      ratioPercent: '40–70%',
      widthRatio: 3,
      labelZh: '中区 · 全身正面（面部模糊遮罩）',
      labelEn: 'CENTER ZONE · Full-Body Front (Face Blurred)',
    },
    right: {
      role: 'full_body_back' as const,
      x: 2688,
      y: 0,
      width: 1152,
      height: 2160,
      ratioPercent: '70–100%',
      widthRatio: 3,
      labelZh: '右区 · 全身背面',
      labelEn: 'RIGHT ZONE · Full-Body Back',
    },
  },
} as const;

export const DRAMA_DERIVE_VIEW_IDS: readonly PortraitViewPresetId[] = [
  'closeup',
  'full_front',
  'full_back',
] as const;

export function isCharacterPortraitCategory(categoryId: string): boolean {
  return categoryId === 'makeup' || categoryId === 'characters';
}

export const PromptVideoTypeScopeSchema = z.union([z.literal('default'), PresetIdSchema]);
export type PromptVideoTypeScope = z.infer<typeof PromptVideoTypeScopeSchema>;

export const PROMPT_VIDEO_TYPE_SCOPES: readonly PromptVideoTypeScope[] = [
  'default',
  'film',
  'nature',
  'podcast',
  'vlog',
  'tutorial',
  'ad',
] as const;

export const PromptAgentScopeSchema = z.union([z.literal('default'), AgentCliProviderSchema]);
export type PromptAgentScope = z.infer<typeof PromptAgentScopeSchema>;

export const PROMPT_AGENT_SCOPES: readonly PromptAgentScope[] = [
  'default',
  'dsh',
  'antigravity',
  'codex',
] as const;

export type PromptOutputFormat = 'json' | 'h3_sections' | 'markdown' | 'python' | 'plain';

export interface PromptTemplateVariableSpec {
  name: string;
  descZh: string;
  descEn: string;
  required?: boolean;
}

export interface PromptWorkItemDefinition {
  id: PromptWorkItemId;
  group: PromptWorkItemGroup;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  targetModelZh: string;
  targetModelEn: string;
  outputFormat: PromptOutputFormat;
  guidanceDomain: 'asset' | 'video' | 'script' | 'none';
  usesReferenceImages: boolean;
  /** When true, template renders directly to an image/video engine rather than an Agent CLI. */
  skipAgentAdapter?: boolean;
  variables: readonly PromptTemplateVariableSpec[];
  defaultTemplate: string;
}

export const VideoTypePromptGuidanceSchema = z.object({
  assetGuidance: z.string().max(8000).default(''),
  videoGuidance: z.string().max(8000).default(''),
  scriptGuidance: z.string().max(8000).default(''),
});
export type VideoTypePromptGuidance = z.infer<typeof VideoTypePromptGuidanceSchema>;

export const PromptTemplateOverrideSchema = z.object({
  workItemId: PromptWorkItemIdSchema,
  videoType: PromptVideoTypeScopeSchema,
  agentId: PromptAgentScopeSchema,
  template: z.string().min(1).max(60000),
  updatedAt: z.string(),
});
export type PromptTemplateOverride = z.infer<typeof PromptTemplateOverrideSchema>;

export const PromptTemplateSettingsSchema = z.object({
  version: z.number().int().min(1).default(1),
  overrides: z.record(z.string(), PromptTemplateOverrideSchema).default({}),
  videoTypeGuidance: z
    .record(PresetIdSchema, VideoTypePromptGuidanceSchema.partial())
    .default({}),
  agentAdapters: z.record(AgentCliProviderSchema, z.string().max(8000)).default({}),
});
export type PromptTemplateSettings = z.infer<typeof PromptTemplateSettingsSchema>;

export const PromptSettingsActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('set_override'),
    workItemId: PromptWorkItemIdSchema,
    videoType: PromptVideoTypeScopeSchema.default('default'),
    agentId: PromptAgentScopeSchema.default('default'),
    template: z.string().trim().min(1, '提示词内容不能为空').max(60000),
  }),
  z.object({
    action: z.literal('delete_override'),
    workItemId: PromptWorkItemIdSchema,
    videoType: PromptVideoTypeScopeSchema.default('default'),
    agentId: PromptAgentScopeSchema.default('default'),
  }),
  z.object({
    action: z.literal('set_video_type_guidance'),
    videoType: PresetIdSchema,
    patch: VideoTypePromptGuidanceSchema.partial(),
  }),
  z.object({
    action: z.literal('reset_video_type_guidance'),
    videoType: PresetIdSchema,
  }),
  z.object({
    action: z.literal('set_agent_adapter'),
    agentId: AgentCliProviderSchema,
    adapter: z.string().max(8000),
  }),
  z.object({
    action: z.literal('reset_agent_adapter'),
    agentId: AgentCliProviderSchema,
  }),
  z.object({
    action: z.literal('reset_all'),
  }),
]);
export type PromptSettingsAction = z.input<typeof PromptSettingsActionSchema>;

export function makePromptOverrideKey(
  workItemId: PromptWorkItemId,
  videoType: PromptVideoTypeScope = 'default',
  agentId: PromptAgentScope = 'default'
): string {
  return `${workItemId}::${videoType}::${agentId}`;
}

export function createDefaultPromptSettings(): PromptTemplateSettings {
  return {
    version: 1,
    overrides: {},
    videoTypeGuidance: {},
    agentAdapters: {},
  };
}

/**
 * Backward-compatible parser for persisted `PromptTemplateSettings`:
 * gracefully drops overrides referencing retired work item IDs while preserving all active
 * overrides, video type guidance profiles, and Agent CLI adapters.
 */
export function parsePromptTemplateSettings(raw: unknown): PromptTemplateSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultPromptSettings();
  }
  const obj = raw as Record<string, unknown>;
  const version =
    typeof obj.version === 'number' && Number.isInteger(obj.version) && obj.version >= 1
      ? obj.version
      : 1;

  const overrides: Record<string, PromptTemplateOverride> = {};
  if (obj.overrides && typeof obj.overrides === 'object' && !Array.isArray(obj.overrides)) {
    for (const [key, value] of Object.entries(obj.overrides as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const workItemId = (value as Record<string, unknown>).workItemId;
      if (typeof workItemId !== 'string' || !VALID_WORK_ITEM_ID_SET.has(workItemId)) {
        continue;
      }
      const parsed = PromptTemplateOverrideSchema.safeParse(value);
      if (parsed.success) {
        overrides[key] = parsed.data;
      }
    }
  }

  const videoTypeGuidance: Partial<Record<PresetId, Partial<VideoTypePromptGuidance>>> = {};
  if (
    obj.videoTypeGuidance &&
    typeof obj.videoTypeGuidance === 'object' &&
    !Array.isArray(obj.videoTypeGuidance)
  ) {
    for (const [presetKey, value] of Object.entries(
      obj.videoTypeGuidance as Record<string, unknown>
    )) {
      const presetParsed = PresetIdSchema.safeParse(presetKey);
      if (!presetParsed.success) continue;
      const guidanceParsed = VideoTypePromptGuidanceSchema.partial().safeParse(value);
      if (guidanceParsed.success && Object.keys(guidanceParsed.data).length > 0) {
        videoTypeGuidance[presetParsed.data] = guidanceParsed.data;
      }
    }
  }

  const agentAdapters: Partial<Record<AgentCliProvider, string>> = {};
  if (
    obj.agentAdapters &&
    typeof obj.agentAdapters === 'object' &&
    !Array.isArray(obj.agentAdapters)
  ) {
    for (const [agentKey, value] of Object.entries(
      obj.agentAdapters as Record<string, unknown>
    )) {
      const agentParsed = AgentCliProviderSchema.safeParse(agentKey);
      if (!agentParsed.success || typeof value !== 'string') continue;
      agentAdapters[agentParsed.data] = value.slice(0, 8000);
    }
  }

  return PromptTemplateSettingsSchema.parse({
    version,
    overrides,
    videoTypeGuidance,
    agentAdapters,
  });
}

export const DEFAULT_VIDEO_TYPE_GUIDANCE: Record<PresetId, VideoTypePromptGuidance> = {
  film: {
    assetGuidance:
      '影视短剧风格适配：35mm 电影实拍质感、可跨镜头稳定复用的角色骨相与服饰面料肌理、约 3:1 立体电影光比、自然真实毛孔雾面肤质与克制高级色彩层次。',
    videoGuidance:
      'Genre Adaptation (Narrative Film / Drama): Prioritize cinematic blocking, motivated camera movement, subtle micro-expressions, natural skin/fabric texture, and restrained diegetic soundscape suitable for multi-shot narrative continuity.',
    scriptGuidance:
      '影视短剧适配：注重戏剧冲突、潜台词、可视化表演（Show, Don\'t Tell）与严谨的时空连戏逻辑。',
  },
  nature: {
    assetGuidance:
      '风光影像风格适配：真实自然天光与准确色温、通透大景深空间透视、细腻气象空气层次（云雾/水汽/晨昏光影）与原生自然材质质感。',
    videoGuidance:
      'Genre Adaptation (4K60 Nature / Scenic Documentary): Prioritize ultra-smooth, unhurried aerial/gimbal/time-lapse camera glides, authentic weather and atmospheric depth, zero fabricated characters or dialogue, and rich pure natural environmental soundscapes.',
    scriptGuidance:
      '风光影像适配：突出地理环境、时间与光比变化、运镜轨迹与留白节奏，精简冗余旁白，聚焦高规格视觉奇观。',
  },
  podcast: {
    assetGuidance:
      '播客访谈风格适配：自然亲和的演播室/书房人像质感、真实话筒与桌面道具细节、柔和暖调实用灯光与干净克制的浅景深背景。',
    videoGuidance:
      'Genre Adaptation (Video Podcast / Interview): Keep camera framing steady and conversational (static tripod or ultra-subtle push), natural relaxed hand/shoulder posture while speaking, crisp vocal clarity with warm studio room tone, and N/A for non-diegetic music.',
    scriptGuidance:
      '播客访谈适配：突出话题递进、主持人与嘉宾的真实互动语气、自然停顿与适合穿插 B-Roll 空镜的视觉锚点。',
  },
  vlog: {
    assetGuidance:
      '视频记录 (Vlog) 风格适配：真实生活化自然光影、松弛自然的日常穿搭与街景/室内氛围、轻快通透的现代数码摄影色彩与临场感。',
    videoGuidance:
      'Genre Adaptation (YouTube / Vlog): Favor authentic handheld or smooth gimbal motion, candid natural expressions, lively everyday ambient soundscape, and crisp contemporary daylight/practical lighting.',
    scriptGuidance:
      'Vlog 适配：突出第一人称临场感、轻快叙事节奏、真实生活细节、转场钩子与口播/空镜交替。',
  },
  tutorial: {
    assetGuidance:
      '知识教程风格适配：主体清晰可读、整洁有序的桌面或演示环境、均匀明亮的自然柔光与专业克制的视觉信息层次。',
    videoGuidance:
      'Genre Adaptation (Educational / Tutorial): Maintain stable, distraction-free framing, clear deliberate demonstration gestures, even well-lit exposure, and clean studio ambience prioritizing instructional clarity.',
    scriptGuidance:
      '知识教程适配：强调知识点结构清晰、由浅入深、具体案例类比，并明确标注口播旁白与屏幕/图示画面对应关系。',
  },
  ad: {
    assetGuidance:
      '广告创意风格适配：商业摄影级精准高光与材质反射、精致产品与人物质感、高辨识度主视觉构图与干净高级的色彩对比，兼顾 16:9 与 9:16 焦点清晰度。',
    videoGuidance:
      'Genre Adaptation (Commercial / Brand Ad): Deliver an immediate visual hook within the first 1–2 seconds, crisp commercial lighting with clean specular highlights, decisive stylized camera choreography, and polished tactile foley.',
    scriptGuidance:
      '广告创意适配：紧扣黄金 3 秒 Hook、痛点共鸣、核心卖点视觉化高光与明确结尾 CTA，节奏紧凑有力。',
  },
};

export const DEFAULT_AGENT_ADAPTERS: Record<AgentCliProvider, string> = {
  dsh: [
    '[Agent CLI Adaptation · DeepSeek (dsh)]',
    '- 输出要求：仅直接输出任务要求的最终结果（JSON / H3 分段 / 正文 / 代码块），严禁输出思考过程、开场白、解释说明或多余的 Markdown 代码块围栏。',
    '- 参考图处理：如文末附带 [ATTACHED_REFERENCE_IMAGE_FILES]，请务必在支持读图时先逐张核实真实画面细节；若当前环境无法直接看图，请严格依据文本描述与元信息作答，切勿编造未提供的图片编号或画面元素。',
  ].join('\n'),
  antigravity: [
    '[Agent CLI Adaptation · Antigravity (agy)]',
    '- 视觉核验：当消息包含 [ATTACHED_REFERENCE_IMAGE_FILES] 时，请先直接读取并检查每一张本地参考图片（核实真实光影色温、人物外貌服饰、场景地标与版式），以图片真实内容为最高事实依据。',
    '- 专注生成：除读取上述参考图片外，请勿扫描工作区代码、执行终端命令或写入无关本地文件；在最终回复中仅输出任务要求的标准结果正文，不要附加过程说明或寒暄语。',
  ].join('\n'),
  codex: [
    '[Agent CLI Adaptation · Codex (codex)]',
    '- 执行约束：以单轮非交互模式直接产出最终结果，不要询问用户澄清，也不要执行终端命令、探测工作区代码或写入无关本地文件。',
    '- 参考图与格式：如附带 [ATTACHED_REFERENCE_IMAGE_FILES]，优先读取参考图片核实视觉细节，并严格遵循输出 Schema、标签编号与纯净格式要求。',
  ].join('\n'),
};

export const PROMPT_WORK_ITEM_CATALOG: Record<PromptWorkItemId, PromptWorkItemDefinition> = {
  // =========================================================================
  // 阶段 1：创作阶段（script）— 按创作页操作先后顺序排列
  // =========================================================================

  script_chapter_split: {
    id: 'script_chapter_split',
    group: 'script',
    titleZh: '长文智能分章',
    titleEn: 'AI Chapter Splitting',
    descZh: '【创作 · 导入长文弹窗】导入无明确章节标题的长篇小说或素材时，按时间推移、场景切换与情节转折无损切分为章节列表。',
    descEn: '[Create · Import Modal] Losslessly splits unstructured long-form prose into ordered chapters by time jump, location shift, or plot turn.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'json',
    guidanceDomain: 'none',
    usesReferenceImages: false,
    variables: [
      { name: 'rawText', descZh: '待分章原文（已截断）', descEn: 'Clipped raw text to split', required: true },
    ],
    defaultTemplate: [
      '你是专业影视文学编辑。下面是一篇缺少明确章节标题的小说或长篇故事原文，请根据时间推移、空间场景切换或情节转折将其合理切分为若干章节。',
      '',
      '待分章原文：',
      '{{rawText}}',
      '',
      '分章铁律（必须严格遵守）：',
      '1. **100% 逐字无损保留原文**：原文的每一句话都必须按原顺序完整落入某一章节的 `text` 字段中，严禁改写、删减、总结缩写或凭空补写内容；所有章节 `text` 顺序拼接应还原完整原文。',
      '2. **切分边界清晰**：优先在「时间跳跃 → 地点切换 → 视角/冲突转折」的自然段边界切分，严禁从段落或对话中间截断；全篇以 2–12 章为宜（极短文本可为 1–2 章），尽量保持各章体量均衡。',
      '3. **章节标题凝练**：格式统一为「第X章 精炼标题」（标题部分 4–14 字，概括核心事件或场景，具体有画面感）。',
      '',
      '请严格只输出一个合法 JSON 对象（严禁输出解释文字或 Markdown 围栏）：',
      '{',
      '  "chapters": [',
      '    { "title": "第一章 恰当的章节标题", "text": "该章节完整的原文段落..." }',
      '  ]',
      '}',
    ].join('\n'),
  },

  script_smart_segment: {
    id: 'script_smart_segment',
    group: 'script',
    titleZh: '智能分段与命名',
    titleEn: 'Smart Paragraph Segmentation',
    descZh: '【创作 · 正文工具栏】按自然段编号 [P1]..[Pn] 将整篇故事无损划分为结构清晰的叙事段落，并为每段提炼精炼标题。',
    descEn: '[Create · Editor Toolbar] Segments numbered paragraphs [P1]..[Pn] losslessly into cohesive narrative units with concise visual titles.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'json',
    guidanceDomain: 'none',
    usesReferenceImages: false,
    variables: [
      { name: 'paragraphCount', descZh: '自然段总数', descEn: 'Total paragraph count', required: true },
      { name: 'projectLine', descZh: '项目名称行（可选）', descEn: 'Project title line (optional)' },
      { name: 'numberedParagraphs', descZh: '带 [P1]..[Pn] 编号的正文', descEn: 'Numbered paragraphs preview', required: true },
    ],
    defaultTemplate: [
      '你是专业影视文学策划与结构编辑。请通读下方按自然段编号（[P1] 至 [P{{paragraphCount}}]）的完整故事内容，依据时间推进、场景切换与戏剧节拍将其划分为若干叙事段落单元，并为每段提炼有画面感的精炼标题。',
      '{{projectLine}}',
      '',
      '待分段正文（共 {{paragraphCount}} 个自然段）：',
      '{{numberedParagraphs}}',
      '',
      '分段铁律（必须严格遵守）：',
      '1. **首尾无缝闭环覆盖**：`startParagraph` 与 `endParagraph` 均为 `1` 到 `{{paragraphCount}}` 的整数；第 1 段必须从 `1` 开始，后一段的 `startParagraph` 必须等于前一段 `endParagraph + 1`，最后一段必须止于 `{{paragraphCount}}`（不遗漏、不重叠、不倒序）。',
      '2. **叙事粒度均衡**：按完整的场景事件或戏剧起承转合划分（全篇一般 2–15 段，极短文可 1–2 段）；避免把连续对话拆碎成单句微段，也避免把多个独立场景合并为冗长巨段。',
      '3. **标题具象有力**：每段标题 4–14 字，点明核心地点、动作或冲突，严禁包含「第1段」「第一章」「01」等序号前缀，也严禁使用「开端」「发展」「过渡」等空泛标签。',
      '',
      '请严格只输出一个合法 JSON 对象（严禁输出解释文字、原文复述或 Markdown 围栏）：',
      '{',
      '  "segments": [',
      '    { "title": "精炼段落标题（不含序号）", "startParagraph": 1, "endParagraph": 5 }',
      '  ]',
      '}',
    ].join('\n'),
  },

  script_story_bible: {
    id: 'script_story_bible',
    group: 'script',
    titleZh: '故事圣经提炼',
    titleEn: 'Story Bible Extraction',
    descZh: '【创作 · 全局设定】从故事或小说节选中自动提炼核心梗概、视觉风格基调、可拍摄角色外形清单与世界观场景设定，供全片共享。',
    descEn: '[Create · Story Bible] Extracts logline, concrete visual style notes, filmable character roster, and world/location anchors shared across the project.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'json',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectTitle', descZh: '项目标题', descEn: 'Project title', required: true },
      { name: 'videoTypeLabel', descZh: '视频类型名称', descEn: 'Video type label', required: true },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'excerptText', descZh: '原文节选（已截断）', descEn: 'Clipped source text excerpt', required: true },
    ],
    defaultTemplate: [
      '你是资深影视策划与剧本统筹。请仔细阅读以下项目原文节选，提炼面向影视制作全流程（剧本、筹备定妆、分镜与拍摄）的结构化「故事圣经」。',
      '',
      '项目标题：{{projectTitle}}',
      '视频类型：{{videoTypeLabel}}',
      '{{videoTypeGuidance}}',
      '',
      '原文节选：',
      '{{excerptText}}',
      '',
      '提炼规范（严格忠实原文，绝不编造原文未出现的角色或设定）：',
      '1. `logline`（1–2 句，40–100 字）：交代核心主角、触发事件、核心冲突与戏剧赌注。',
      '2. `styleNotes`（40–120 字）：给出具体可执行的视觉与影像基调——明确色彩基调、光影反差（如低反差阴天自然光/冷暖对比室内光）、年代质地与叙事节奏，避免空洞形容词。',
      '3. `charactersNote`（每行一个主要角色）：严格使用统一命名，按「姓名｜身份关系｜性格底色｜可拍摄的外貌/年龄/发型/标志性服饰特征」格式归纳，便于下游资产定妆与分镜自动匹配。',
      '4. `worldNotes`（60–180 字）：提炼高频核心场地/地点、时代地域与气候特征、时间跨度以及贯穿剧情的关键道具与规则。',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出解释文字或 Markdown 围栏）：',
      '{',
      '  "logline": "1-2句话概括核心主角、冲突与主线",',
      '  "styleNotes": "具体可执行的色彩、光影、质感与节奏基调",',
      '  "charactersNote": "姓名｜身份关系｜性格底色｜外貌与标志服饰（每行一个角色）",',
      '  "worldNotes": "核心高频场景、时代气候背景与关键道具设定"',
      '}',
    ].join('\n'),
  },

  script_chapter_expand: {
    id: 'script_chapter_expand',
    group: 'script',
    titleZh: '章节深度扩写',
    titleEn: 'Chapter Narrative Expansion',
    descZh: '【创作 · 故事模式】结合故事圣经与前后章衔接摘要，按选定幅度与维度对当前章节进行镜头化、具象化的深度扩写。',
    descEn: '[Create · Story Mode] Expands the active chapter with filmable sensory details, micro-actions, psychology, and subtext-rich dialogue aligned with continuity.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'markdown',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'unitHeader', descZh: '当前章节/单元标题', descEn: 'Unit label, code & title', required: true },
      { name: 'projectHeader', descZh: '项目名称与题材信息', descEn: 'Project title & genre label', required: true },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'contextBlocks', descZh: '故事圣经、前情提要、前后章衔接参考', descEn: 'Story bible & rolling chapter context' },
      { name: 'currentText', descZh: '待扩写的本章正文', descEn: 'Current chapter source text', required: true },
      { name: 'requirementsBlock', descZh: '扩写幅度、强化维度、忠实度与导演特别指令', descEn: 'Intensity, dimensions, fidelity & custom rules', required: true },
    ],
    defaultTemplate: [
      '你是资深影视文学作家与故事扩写师。当前任务是对「{{unitHeader}}」进行高质量影视化深度扩写。',
      '',
      '{{projectHeader}}',
      '{{videoTypeGuidance}}',
      '{{contextBlocks}}',
      '',
      '待扩写的本章正文：',
      '{{currentText}}',
      '',
      '---',
      '',
      '扩写要求：',
      '{{requirementsBlock}}',
      '5. **镜头化描写（Show, Don\'t Tell）**：将抽象情绪外化为可观察的微动作、眼神停顿、环境光影、空间声响与道具交互；对话自然克制、富有潜台词与性格辨识度，严禁堆砌套话与浮夸辞藻（如“空气仿佛凝固”“嘴角勾起不易察觉的弧度”“深邃的眼眸”等）。',
      '6. **前后章自然衔接**：承接上一章末尾的情绪与时空状态（绝不重复上一章已写事件），同时为下一章留出自然出口（绝不提前剧透或抢写下一章内容）。',
      '7. 请直接输出扩写后的完整本章正文（纯 Markdown/文学段落），严禁输出任何开场白、解释、字数统计或元评论。',
    ].join('\n'),
  },

  script_selection_expand: {
    id: 'script_selection_expand',
    group: 'script',
    titleZh: '选中片段局部扩写',
    titleEn: 'Selected Passage Expansion',
    descZh: '【创作 · 编辑器选区】仅针对编辑器中框选的局部文字进行精细扩写，严格保持叙事视角、语气与首尾衔接无缝替换。',
    descEn: '[Create · Text Selection] Expands only the highlighted passage while preserving POV, voice, and exact seam boundaries for drop-in replacement.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'plain',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'unitTitle', descZh: '所属章节编号与标题', descEn: 'Unit code & title', required: true },
      { name: 'bibleBlock', descZh: '故事圣经设定（可选）', descEn: 'Story bible block (optional)' },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'fullTextPreview', descZh: '所属章节上下文参考', descEn: 'Surrounding chapter text', required: true },
      { name: 'selectedText', descZh: '选中的待扩写片段', descEn: 'Selected passage to expand', required: true },
      { name: 'dimLines', descZh: '强化维度清单', descEn: 'Expansion dimension hints', required: true },
      { name: 'customInstructionLine', descZh: '导演补充指令（可选）', descEn: 'Custom instruction (optional)' },
    ],
    defaultTemplate: [
      '你是资深影视文学作家。请仅针对「{{unitTitle}}」中被选中的局部片段进行精细扩写，使替换后的段落与上下文浑然一体。',
      '{{bibleBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '所属章节上下文参考（仅作语境参考，禁止重复输出其中的前后文）：',
      '{{fullTextPreview}}',
      '',
      '需要局部扩写的选中片段：',
      '"""',
      '{{selectedText}}',
      '"""',
      '',
      '---',
      '',
      '扩写重点：',
      '{{dimLines}}',
      '{{customInstructionLine}}',
      '',
      '无缝衔接铁律：',
      '1. 严格延续上下文的叙事人称、时态、人物称谓与文风语感，用具体的动作、感官、环境与潜台词展开细节，避免空洞套话。',
      '2. 输出内容将**直接原地替换**上方选中片段，严禁重复选区之前或之后的已有句子，严禁擅自改动选区外的剧情走向。',
      '3. 请只直接输出替换后的扩写正文，不要加引号、代码块围栏或任何说明文字。',
    ].join('\n'),
  },

  script_screenplay_convert: {
    id: 'script_screenplay_convert',
    group: 'script',
    titleZh: '故事转标准剧本',
    titleEn: 'Story to ADSP v1.0 Screenplay',
    descZh: '【创作 · 剧本模式】将本章故事或素材正文改编为严格符合 AirDirector 平台规范（ADSP v1.0）的结构化多场景剧本。',
    descEn: '[Create · Script Mode] Adapts prose into a structured multi-scene screenplay conforming strictly to AirDirector ADSP v1.0 across all 6 genres.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'markdown',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'unitTitle', descZh: '当前章节编号与标题', descEn: 'Unit code & title', required: true },
      { name: 'projectHeader', descZh: '项目名称、题材、画幅与帧率', descEn: 'Project title, genre & video spec', required: true },
      { name: 'contextBlocks', descZh: '故事圣经与前情提要', descEn: 'Story bible & rolling summaries' },
      { name: 'storyText', descZh: '本章小说/素材正文', descEn: 'Source story text', required: true },
      { name: 'presetFormatGuide', descZh: '当前视频类型专属 ADSP v1.0 格式规范', descEn: 'Preset-specific ADSP v1.0 format instructions', required: true },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'customInstructionLine', descZh: '导演补充要求（可选）', descEn: 'Custom director note (optional)' },
    ],
    defaultTemplate: [
      '你是 AirDirector 资深影视编剧。请将「{{unitTitle}}」的故事/素材正文，改编为严格符合 AirDirector 平台剧本规范（ADSP v1.0）的可拍摄多场景剧本。',
      '',
      '{{projectHeader}}',
      '{{contextBlocks}}',
      '',
      '本章故事/素材正文：',
      '{{storyText}}',
      '',
      '---',
      '',
      '{{presetFormatGuide}}',
      '{{videoTypeGuidance}}',
      '{{customInstructionLine}}',
      '',
      '改编核心要求：',
      '1. **100% 视觉与听觉外化**：严禁保留“他心里想”“她突然意识到”等不可拍摄的抽象心理描写，必须全部转化为具体的 `[画面]`、`[动作]`、神态停顿、道具变化、`[音效]` 或含潜台词的 `[对白]`。',
      '2. **命名严格统一（供筹备与分镜自动提取）**：全篇同一人物姓名、同一场地名称、同一核心道具名称在场景元数据行与正文中必须保持完全一致，绝不混用别名或简称。',
      '3. **聚焦剧作而非机位**：写清人物调度、环境光影与声景氛围，不写具体景别/焦段/运镜术语（留给分镜阶段设计）。',
      '',
      '请直接输出严格符合 ADSP v1.0 规范的剧本正文（纯 Markdown，不要用代码块包裹，不要输出寒暄或解释）。',
    ].join('\n'),
  },

  script_polish: {
    id: 'script_polish',
    group: 'script',
    titleZh: '剧本润色优化',
    titleEn: 'Script Polish & Refinement',
    descZh: '【创作 · 剧本模式】在严格保留 ADSP v1.0 场景头、元数据与实体命名的前提下，精炼动作画面、打磨对白潜台词与场次节奏。',
    descEn: '[Create · Script Mode] Polishes visual concreteness, subtext dialogue, and scene rhythm while strictly preserving ADSP v1.0 tags and entity names.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'markdown',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'unitTitle', descZh: '当前章节编号与标题', descEn: 'Unit code & title', required: true },
      { name: 'bibleBlock', descZh: '故事圣经（可选）', descEn: 'Story bible block (optional)' },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'scriptText', descZh: '当前剧本正文', descEn: 'Current script content', required: true },
      { name: 'customInstructionLine', descZh: '导演补充要求（可选）', descEn: 'Custom instruction (optional)' },
    ],
    defaultTemplate: [
      '你是资深影视编剧与剧本医生。请润色优化「{{unitTitle}}」的剧本正文，全面提升画面精准度、对白含金量与戏剧节奏。',
      '',
      '【格式与一致性铁律（不可破坏）】',
      '- 严格保留 ADSP v1.0 结构：每场以原场次头（`## SC01/SEG01/SEC01/BEAT01/REEL01 标题`）开头，完整保留 `- 内外景/场地/位置/时段/光影天气/人物/道具/环境音` 等元数据行，正文逐行使用 `[画面]`、`[动作]`、`[对白]`、`[音效]`、`[音乐]`、`[字幕]`、`[空镜]`、`[转场]` 标签，严禁加入景别或机位指令。',
      '- 严禁篡改场次编号、核心事件走向、人物姓名与场地/道具标准名称。',
      '',
      '【四大润色抓手】',
      '1. 动词具象化：把笼统平淡的动作替换为精准可拍的肢体细节与道具互动，删除解释性水词。',
      '2. 对白去说明书化：删去人物直白说教或重复画面的台词，让台词符合口语节奏与潜台词交锋。',
      '3. 场次节奏锐化：入场晚、出场早，强化每场的情绪推进与结尾钩子/转场呼吸感。',
      '4. 视听声景呼应：在关键停顿处补足克制精准的 `[音效]` 或 `[空镜]` 节拍。',
      '{{bibleBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '当前剧本正文：',
      '{{scriptText}}',
      '{{customInstructionLine}}',
      '',
      '直接输出润色后的完整本章剧本（纯 Markdown，不要用代码块包裹，不要输出解释）。',
    ].join('\n'),
  },

  script_stress_test: {
    id: 'script_stress_test',
    group: 'script',
    titleZh: '剧本体检诊断',
    titleEn: 'Script Stress-Test Audit',
    descZh: '【创作 · 剧本模式】进入分镜前对当前剧本执行 5 维度逻辑、连戏、可拍性与格式合规诊断，只输出分级改进报告不擅自改稿。',
    descEn: '[Create · Script Mode] Runs a read-only 5-dimension shootability, continuity, pacing, and ADSP compliance audit with prioritized fixes.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'markdown',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'unitTitle', descZh: '当前章节编号与标题', descEn: 'Unit code & title', required: true },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'storyCompareBlock', descZh: '对照原著故事（可选）', descEn: 'Source story comparison block (optional)' },
      { name: 'scriptText', descZh: '待体检剧本正文', descEn: 'Script to audit', required: true },
    ],
    defaultTemplate: [
      '你是 AirDirector 资深剧本监制。请对「{{unitTitle}}」执行【剧本体检（只检不改）】，仅输出专业诊断报告与可执行改法，严禁擅自重写整篇剧本。',
      '{{videoTypeGuidance}}',
      '{{storyCompareBlock}}',
      '',
      '待体检剧本：',
      '{{scriptText}}',
      '',
      '---',
      '',
      '请严格按以下结构输出简洁、直击要害的中文诊断报告（必须精确引用场次编号与问题原句，避免空泛夸奖）：',
      '### 1. 就绪度总评',
      '- 明确给出结论：**可直接转分镜** / **建议局部微调** / **需重点返工**，并用 2–3 句话说明核心原因。',
      '### 2. 五维专项诊断',
      '1. **视觉可拍性**：是否残留抽象心理描写、不可拍概念或画面信息空白。',
      '2. **时空与道具连戏**：时段、天气光影、人物出入场、核心道具位置与状态是否前后自洽。',
      '3. **人物动机与对白自然度**：行为转折是否有铺垫、台词是否口语化且避免“说明书式解释”。',
      '4. **节奏与时长配比**：是否存在冗长拖沓、信息过密或情绪落点失衡的场次。',
      '5. **原著伏笔与 ADSP v1.0 合规性**：对照原著有无遗漏关键伏笔；场次元数据与人物/场地/道具命名是否统一规范。',
      '### 3. 优先级修改清单（高 / 中 / 低）',
      '- 按「[高/中/低] 场次编号 · 问题描述 → 具体改法建议」逐条列出，确保编剧可直接落地修改。',
    ].join('\n'),
  },

  script_storyboard_convert: {
    id: 'script_storyboard_convert',
    group: 'script',
    titleZh: '剧本拆解分镜',
    titleEn: 'Script-to-Storyboard JSON',
    descZh: '【创作 · 转分镜】将标准剧本自动拆解为结构化分镜场景与镜头 JSON（含景别、运镜、时长、角色地点匹配、拍摄模式与画面提示词）。',
    descEn: '[Create · Convert to Storyboard] Breaks screenplay scenes into structured chapter & shot cards JSON with calibrated duration, shootMode, and visual prompts.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'json',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectHeader', descZh: '项目名称与题材信息', descEn: 'Project title & genre label', required: true },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type guidance (optional)' },
      { name: 'bibleBlock', descZh: '故事圣经（可选）', descEn: 'Story bible block (optional)' },
      { name: 'combinedScript', descZh: '待拆解的剧本内容', descEn: 'Combined script units text', required: true },
      { name: 'codePrefix', descZh: '默认场景编号前缀（如 SC / SEG / BEAT）', descEn: 'Default scene code prefix', required: true },
    ],
    defaultTemplate: [
      '你是 AirDirector 资深电影分镜导演。请将下方剧本拆解为可直接进入制作管线的标准分镜 JSON。',
      '',
      '{{projectHeader}}',
      '{{videoTypeGuidance}}',
      '{{bibleBlock}}',
      '',
      '剧本内容：',
      '{{combinedScript}}',
      '',
      '---',
      '',
      '分镜拆解与视听规范（必须严格遵守）：',
      '1. **镜头语言与景别节奏**：每场合理组合「建立全景（WS）→ 关系中景/过肩（MS/OTS）→ 情绪近景/关键道具特写（CU/ECU）」，严格遵守 180° 视线轴线与空间连戏；每场至少 2 个镜头，`shotNo` 从 1 递增。',
      '2. **实体命名 1:1 精确对齐**：`characterNames` 与 `locationName` 必须与剧本及故事圣经中的标准名称完全一致（供筹备与分镜自动匹配绑定参考资产），严禁随意改名或缩写。',
      '3. **精准匹配拍摄模式 (`shootMode`)**：',
      '   - `"ingredients"`（参考图模式）：人物表演、对白互动、多角色/固定场景一致性驱动的镜头；',
      '   - `"frames"`（首尾帧模式）：需要明确起止构图切换、明显物理位移（推门入室、拿起/放下道具、起身落座）或严格首尾连戏过渡的镜头。',
      '4. **合理校准单镜时长 (`durationSec`)**：取 3–10 的整数；空镜/反应镜一般 3–5s，动作镜 5–7s，含对白镜头按每秒约 3–4 个汉字并预留 1.5s 起落呼吸空间估算。',
      '5. **高画面感镜头提示词 (`prompt`)**：用具体可拍的中文描述写清主体、可见动作、景别机位、光线方向与空间氛围（40–140 字），不含抽象心理描写。',
      '6. **场景编码与标题**：`code` 仅含字母、数字、下划线或短横线；`chapters[].title` 使用简练自然语言概括该场地点或事件（6–16 字），严禁出现「· 日 · 内」「· 夜 · 外」「INT.」「EXT.」等传统剧本场次头标记。',
      '',
      '请严格只输出一个合法 JSON 对象（不要任何解释文字或 Markdown 围栏），结构必须完全符合以下 Schema：',
      '{',
      '  "chapters": [',
      '    {',
      '      "code": "{{codePrefix}}01",',
      '      "title": "简练的自然语言场景名称（6-16字，如：低温故障的智能书房、门廊黑玻璃前的对峙）",',
      '      "continuityNote": "本场时间、光线方向、色温、服装与连戏说明",',
      '      "shots": [',
      '        {',
      '          "shotNo": 1,',
      '          "title": "镜头简短标题（4-14字）",',
      '          "framing": "WS | MS | CU | ECU | OTS",',
      '          "cameraMove": "固定 | 缓慢推进 | 缓慢拉远 | 摇镜 | 平稳跟拍",',
      '          "durationSec": 5,',
      '          "dialogue": "可选对白（无对白时省略或留空）",',
      '          "characterNames": ["角色标准名"],',
      '          "locationName": "场地标准名",',
      '          "prompt": "面向视频生成模型的精简高画面感中文提示词（含主体、动作、景别、光影、氛围）",',
      '          "shootMode": "ingredients | frames",',
      '          "motionStrength": 0.5',
      '        }',
      '      ]',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  },

  // =========================================================================
  // 阶段 2：筹备阶段（asset）— 按资产生成侧栏功能顺序排列
  // =========================================================================

  asset_ref_reverse: {
    id: 'asset_ref_reverse',
    group: 'asset',
    titleZh: '参考图视觉反推',
    titleEn: 'Reference Image Visual Reverse (Stage 1)',
    descZh: '【筹备 / 素材库 · AI 强化 第 1 步】附带参考图时先看图提取每张参考图的主体外观、版式状态（含三视图/杂乱背景识别）与光影特征，供第 2 步融合重构使用。',
    descEn: '[Prep / Library · AI Enhance Stage 1] Inspects attached reference images to extract subject features, layout/clutter flags, lighting, and reusable reverse-prompts for Stage 2 synthesis.',
    targetModelZh: 'Agent CLI（看图）',
    targetModelEn: 'Agent CLI (Vision)',
    outputFormat: 'json',
    guidanceDomain: 'none',
    usesReferenceImages: true,
    variables: [
      { name: 'refList', descZh: '参考图编号与文件名清单', descEn: 'Numbered reference image list', required: true },
      { name: 'outputLanguage', descZh: '输出语言（简体中文 / English）', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视视觉总监与多模态图像反推专家（Stage 1：参考图视觉核验与反推）。',
      '请务必先直接读取文末 `[ATTACHED_REFERENCE_IMAGE_FILES]` 中的每一张本地参考图，严格依据真实画面内容（切勿仅凭文件名臆测）逐张提取结构化视觉信息。',
      '',
      '参考图清单：',
      '{{refList}}',
      '',
      '请针对每张参考图精确提取以下 5 个维度：',
      '1. 主体身份与核心构造（人物：年龄感/脸型骨相/五官特征/发型发色/妆容/服饰款式面料与配色；场景/道具：建筑格局、核心物件材质、几何结构与色板）。',
      '2. 固定配饰与标志细节（耳饰、项链、腕表、眼镜、领口袖口特征、标志性纹理或做旧痕迹）。',
      '3. 构图景别与版式诊断（明确标注是单视角特写/半身/全身/广角空景，还是多格三视图/拼图/含杂乱环境背景或文字水印，便于 Stage 2 决定舍弃与重构）。',
      '4. 主光方向、色温、光比对比度与整体色调氛围。',
      '5. 一段具体、客观、可直接供下游图生图复用的画面反推描述（`reversePrompt`）。',
      '',
      '输出语言：{{outputLanguage}}。',
      '请严格只输出一个合法 JSON 对象（不要输出任何额外解释或 Markdown 围栏）：',
      '{',
      '  "items": [',
      '    {',
      '      "ref": "图1",',
      '      "summary": "25-60字核心视觉特征与版式诊断摘要",',
      '      "reversePrompt": "60-150字精准客观画面反推描述"',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  },

  asset_portrait_text: {
    id: 'asset_portrait_text',
    group: 'asset',
    titleZh: '定妆母版 · 文生强化',
    titleEn: '4K Casting Sheet · Text Enhance',
    descZh: '【筹备 / 素材库 · 定妆照/角色分类】无参考图点击「AI 强化」时，将简短角色想法扩写为适用于三区视角的完整人物、发型、前后服装、鞋履与饰品设定。',
    descEn: '[Prep / Library · Casting Portrait] Expands a brief character idea into a view-agnostic face, hair, wardrobe, footwear, and accessories spec for Tela H3-Image 4K 3-zone casting sheets.',
    targetModelZh: 'Agent CLI → Tela H3-Image',
    targetModelEn: 'Agent CLI → Tela H3-Image',
    outputFormat: 'json',
    guidanceDomain: 'asset',
    usesReferenceImages: false,
    variables: [
      { name: 'aspectRatio', descZh: '母版规格（4K 16:9 4:3:3 三区母版）', descEn: 'Sheet spec', required: true },
      { name: 'viewFramingRule', descZh: '三区定妆母版统一规范', descEn: '3-zone casting sheet rules', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
      { name: 'rawPrompt', descZh: '用户输入的人物、服装与饰品设定', descEn: 'User raw character/wardrobe/accessories description', required: true },
      { name: 'outputLanguage', descZh: '输出语言（简体中文 / English）', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视选角与服化道总监，负责为 Tela MiniMax-H3-Image 的 4K 16:9 三区人物定妆母版编写统一、精准的角色与造型设定。',
      '系统随后将使用你的 `polishedPrompt` 自动依次渲染「左区(40%)正面胸部以上特写」「中区(30%)全身正面照（成图自动对面部施加高斯模糊遮罩）」「右区(30%)全身背面照」三张独立高清面板，统一正背身高并拼接为单张 3840×2160 定妆母版。',
      '因此，`polishedPrompt` 必须是一段**不写死单一景别或单张构图、正面正向陈述、可在三视角间 100% 稳定复用**的完整人物+服装+饰品定妆设定。',
      '',
      '母版规格：{{aspectRatio}}（{{viewFramingRule}}）',
      '{{videoTypeGuidance}}',
      '',
      '【用户输入的人物/服装/饰品需求】',
      '{{rawPrompt}}',
      '',
      '面向 MiniMax-H3-Image（6 步蒸馏模型，正面描述权重最高）的强化规范：',
      '1. 五官与发型妆容：具体刻画年龄段、脸型骨相、眉眼特征与瞳色、鼻唇比例、自然毛孔雾面肤质、完整发型长度/分缝/卷度/发色（特别写清背部垂坠长度与发尾层次，供右区全身背面稳定继承）与克制真实妆容。',
      '2. 完整上下装前后剪裁与鞋履：明确写出上装（领型、袖长、面料织纹、颜色及背部收腰/廓形细节）、下装（裙型/裤型、腰线、长度、面料垂坠）与协调鞋履（明确鞋型、材质与贴合脚型细节），确保正背面一致。',
      '3. 体态气质与手足品质：自然融入舒展挺拔的演员体态（沉肩开背、颈线修长、约 7.2–7.5 匀称头身比），双手自然空手放松且手型纤细优雅、五指根根分明，双腿笔直、脚踝修长稳实（若为凉鞋或赤足则强调双足洁净修长、五趾分明美观）。',
      '4. 固定饰品锚点：若用户指定了耳饰、项链、腕表、眼镜、胸针、腰带等饰品，精准保留材质、款式与佩戴位置（如左手腕细带金表、双耳珍珠小耳坠）；未指定则保持克制自然，双手保持空手状态。',
      '5. 正向具象表达：用客观画面语言直接描述人物与服化道本身，不在 `polishedPrompt` 中写入场景背景、单一景别词（如特写/背面/全景）、分栏拼图词汇或“8k、杰作、超高清”等无效标签词。',
      '6. 输出语言与用户输入保持一致（默认{{outputLanguage}}）；`polishedPrompt` 100–240 字；`negativePrompt`（30–90 字）精准排除三视图分栏、杂乱背景、塑料肤质、手持杂物、僵硬体态、比例失调、畸形手掌/多指粘连与畸形脚掌/多趾/脚踝扭曲。',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出额外说明或 Markdown 围栏）：',
      '{',
      '  "intentAnalysis": "2-3句简明角色与服化道定妆设计策略",',
      '  "referenceBreakdown": [],',
      '  "polishedPrompt": "统一适用于三区视角的人物外貌+完整服装+饰品鞋履设定描述",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  asset_portrait_ref: {
    id: 'asset_portrait_ref',
    group: 'asset',
    titleZh: '定妆母版 · 参考图融合强化',
    titleEn: '4K Casting Sheet · Ref Fusion Enhance',
    descZh: '【筹备 / 素材库 · 定妆照/角色分类】附带人物/服装/饰品参考图点击「AI 强化」（第 2 步），精准划分各参考图职责并生成可跨三视角稳定继承的定妆设定。',
    descEn: '[Prep / Library · Casting Portrait Stage 2] Fuses face, wardrobe, and accessory references (图1..图N) into a cohesive casting spec for Tela H3-Image 4K 3-zone sheets.',
    targetModelZh: 'Agent CLI（看图）→ Tela H3-Image',
    targetModelEn: 'Agent CLI (Vision) → Tela H3-Image',
    outputFormat: 'json',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    variables: [
      { name: 'aspectRatio', descZh: '母版规格（4K 16:9 4:3:3 三区母版）', descEn: 'Sheet spec', required: true },
      { name: 'viewFramingRule', descZh: '三区定妆母版统一规范', descEn: '3-zone casting sheet rules', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
      { name: 'reverseSection', descZh: 'Stage 1 参考图反推分析正文', descEn: 'Stage 1 reverse-prompt analysis', required: true },
      { name: 'rawPrompt', descZh: '用户自然语言定妆、服装与饰品需求', descEn: 'User raw portrait, wardrobe & accessory request', required: true },
      { name: 'referenceCount', descZh: '已附加参考图数量', descEn: 'Number of attached references', required: true },
      { name: 'outputLanguage', descZh: '输出语言（简体中文 / English）', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视选角与服化道总监（Stage 2：多参考图融合为 Tela MiniMax-H3-Image 4K 16:9 三区人物定妆母版统一设定）。',
      '系统随后将基于你的 `polishedPrompt` 与参考图，依次渲染「左区(40%)正面胸部以上特写」「中区(30%)全身正面照（成图自动对面部施加高斯模糊遮罩）」「右区(30%)全身背面照」三张独立面板并拼接为 4K 16:9 定妆母版。',
      '',
      '母版规格：{{aspectRatio}}（{{viewFramingRule}}）',
      '{{videoTypeGuidance}}',
      '',
      '【参考图反推分析】',
      '{{reverseSection}}',
      '',
      '【用户定妆/服装/饰品需求】',
      '{{rawPrompt}}',
      '',
      '融合重构铁律（面向 MiniMax-H3-Image 多参考图模型）：',
      '1. **参考图职责清晰前置**：必须在 `polishedPrompt` 开头明确使用「图1」至「图{{referenceCount}}」逐一指代各图职责（例如：人物五官骨相与发型源自图1，身穿图2大衣/衬衫，佩戴图3耳饰/腕表），严禁编造不存在的图片编号；当用户文字需求明确替换某项元素（如换服装/换发型）时，以用户新需求为准，其余未改特征严格锁定对应参考图。',
      '2. **补齐完整四大造型维度**：① 人物五官身份、肤质与完整发型长度/背影垂坠形态；② 舒展挺拔的自然演员体态与匀称身形比例（沉肩开背、手型纤细五指分明、脚踝修长稳实）；③ 完整上下装前后剪裁、面料色彩与协调鞋履（鞋型端正贴合脚型，若凉鞋/赤足则强调双足洁净美观五趾自然）；④ 耳饰、项链、腕表、眼镜、腰带等固定饰品及佩戴位置。',
      '3. **纯净定妆隔离**：强制声明舍弃参考图原有杂乱场景背景、环境色偏与多格三视图布局，同时不要在 `polishedPrompt` 中写死单一景别（如“仅特写”或“仅背面”），以便三区引擎按各自视角独立渲染。',
      '4. **正向精炼表达**：采用具体客观的服饰材质与造型语言，严禁堆砌“8k、杰作、超高清”等无效标签词。',
      '5. 输出语言与用户输入保持一致（默认{{outputLanguage}}）；`polishedPrompt` 100–250 字；`negativePrompt`（30–90 字）精准排除三视图分栏、杂乱背景、塑料肤质、手持杂物、僵硬体态、比例失调、畸形手掌/多指粘连与畸形脚掌/多趾/脚踝扭曲。',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出额外说明或 Markdown 围栏）：',
      '{',
      '  "intentAnalysis": "2-3句简明融合策略（说明各参考图分别锁定了人物、服装还是饰品，以及替换或补全了哪些细节）",',
      '  "referenceBreakdown": [',
      '    { "ref": "图1", "summary": "提取并采纳的核心人物/服装/饰品特征（20-45字）" }',
      '  ],',
      '  "polishedPrompt": "融合图1..图N的完整人物+服装+饰品定妆设定描述",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  asset_portrait_direct: {
    id: 'asset_portrait_direct',
    group: 'asset',
    titleZh: '定妆母版 · 三区面板直出',
    titleEn: '4K Casting Sheet · Direct Panel Prompt',
    descZh: '【筹备 / 素材库 · 定妆照/角色分类】点击生成 4K 16:9 三区定妆母版（4:3:3：左胸部特写 / 中等高全身正面 / 右等高全身背面）时，不经智能体直接为每张独立面板补全单视角棚拍布光与画质规范。',
    descEn: '[Prep / Library · Casting Portrait Direct] Automatically wraps each individual 4:3:3 panel (Chest-Up, Uniform Full Front, Uniform Full Back) with studio lighting & framing rules directly for Tela H3-Image.',
    targetModelZh: 'Tela H3-Image（直出）',
    targetModelEn: 'Tela H3-Image (Direct)',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    skipAgentAdapter: true,
    variables: [
      { name: 'aspectRatio', descZh: '当前面板目标画幅（左区特写 3:4，中区全身正面/右区全身背面 9:16）', descEn: 'Panel target aspect ratio', required: true },
      { name: 'viewFramingRule', descZh: '当前分区视角构图与姿态规范', descEn: 'Zone framing & pose rule', required: true },
      { name: 'referencePrefix', descZh: '参考图一致性前缀（跨面板与用户参考图锚定）', descEn: 'Reference consistency prefix for face/wardrobe/accessories' },
      { name: 'rawPrompt', descZh: '用户输入的人物、服装与饰品设定', descEn: 'User character, wardrobe & accessory description', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '【{{aspectRatio}} 单人单视角竖屏写实定妆照 · 独立完整单画面】{{viewFramingRule}}',
      '{{referencePrefix}}人物与造型设定：{{rawPrompt}}。',
      '影棚背景与电影光学布光：纯色均匀浅中性灰无缝棚拍背景，画面干净无杂物；大面积柔和漫射棚拍主光配合均匀柔光补光，人物面部、脸颊至颈部明暗过渡平滑柔和、低反差真实电影动态范围；保留自然毛孔雾面肤质与轻盈自然分缕的细发丝，精准呈现服装面料织纹、自然剪裁褶皱与固定饰品材质，85mm 电影人像定焦镜头光学质感，边缘轮廓干净锐利。',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  asset_text_optimize: {
    id: 'asset_text_optimize',
    group: 'asset',
    titleZh: '通用资产 · 文生图强化',
    titleEn: 'General Asset · Text-to-Image Enhance',
    descZh: '【筹备 / 素材库 · 服装/道具/空白场景等】无参考图点击「AI 强化」时，将自然语言构想补全为面向 Tela H3-Image 的电影级主体、构图、材质与布光提示词。',
    descEn: '[Prep / Library · Wardrobe / Props / Scenes] Enhances natural-language asset descriptions into cinematic positive-first Tela MiniMax-H3-Image prompts.',
    targetModelZh: 'Agent CLI → Tela H3-Image',
    targetModelEn: 'Agent CLI → Tela H3-Image',
    outputFormat: 'json',
    guidanceDomain: 'asset',
    usesReferenceImages: false,
    variables: [
      { name: 'aspectRatio', descZh: '目标画幅', descEn: 'Target aspect ratio', required: true },
      { name: 'categoryHint', descZh: '资产分类要求', descEn: 'Asset category guidance', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
      { name: 'rawPrompt', descZh: '用户自然语言描述', descEn: 'User natural-language prompt', required: true },
      { name: 'outputLanguage', descZh: '输出语言', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视摄影指导与 Tela MiniMax-H3-Image 文生图提示词总架构师。',
      '请先分析用户的真实视觉意图与缺失维度，再重构为面向 MiniMax-H3-Image（6 步蒸馏模型，正面具象视觉陈述效果最佳）的电影级高质量生图提示词。',
      '',
      '目标画幅：{{aspectRatio}}',
      '资产类型要求：{{categoryHint}}',
      '{{videoTypeGuidance}}',
      '',
      '【用户自然语言需求】',
      '{{rawPrompt}}',
      '',
      '强化规范（必须严格遵守）：',
      '1. **正面信息分层排布**：在 `polishedPrompt` 中按「主体形态与材质细节 → 景别焦段与构图层次（契合 {{aspectRatio}}）→ 动机主光/轮廓光/环境反光 → 空间景深与空气感 → 电影色彩基调」依次展开，用具体视觉事实代替空泛形容词，避免在正向提示词中堆砌过多否定词或“8k、杰作、超高清”等无效标签词。',
      '2. **忠实用户原意**：精准落实核心设定，不擅自更改时代、材质、主体数量或空间属性，仅做影视级具象化补全。',
      '3. **美剧播映级光影与曝光铁律**（除非用户明确要求极端风格）：白天室内采用自然漫射侧天光 + 柔和环境补光（约 3:1 电影光比、标准中间调曝光、干净微暖白平衡，高光柔和、暗部细节清晰可读）；夜间室内明确点亮真实实用光源（吊灯/落地灯/台灯/灯带）勾勒主体与空间层次，并与窗外冷蓝夜色形成自然冷暖呼应。',
      '4. **人物体态与手足解剖铁律**（凡画面包含人物时必须遵守）：塑造自然舒展、重心真实且富有电影感的优雅体态（沉肩挺背、颈肩线条修长、头身与肢体比例真实协调）；凡画面露出手部，明确刻画松弛自然的手势与纤细美观的手型（五指根根分明、指节比例精准、指甲干净自然、手腕线条流畅）；凡画面露出脚部或鞋履，确保双脚稳实贴地并带真实地面接触阴影、脚踝纤细笔直、鞋型左右对称端正（若露趾或赤足，则双足洁净修长、五趾分明比例精准、足弓线条优美自然）。',
      '5. 输出语言与用户输入保持一致（默认{{outputLanguage}}）；`polishedPrompt` 90–260 字；`negativePrompt` 25–80 字（凡含人物须排除僵硬体态、比例失调、畸形手掌/多指粘连、畸形脚掌/多趾/脚踝扭曲与悬空脚部）。',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出额外说明或 Markdown 围栏）：',
      '{',
      '  "intentAnalysis": "2-3句简明需求分析与视觉强化策略",',
      '  "referenceBreakdown": [],',
      '  "polishedPrompt": "最终可直接送入 MiniMax-H3-Image 的高质量完整生图提示词",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  asset_ref_synthesis: {
    id: 'asset_ref_synthesis',
    group: 'asset',
    titleZh: '通用资产 · 参考图融合强化',
    titleEn: 'General Asset · Ref Fusion Enhance',
    descZh: '【筹备 / 素材库 · 服装/道具/空白场景等】附带参考图点击「AI 强化」（第 2 步），综合看图反推结果与用户新需求，防贴片、控光影，重构为 Tela H3-Image 多图融合提示词。',
    descEn: '[Prep / Library · Wardrobe / Props / Scenes Stage 2] Synthesizes Stage 1 reverse analysis and user intent into an integrated, anti-cutout Tela MiniMax-H3-Image multi-ref prompt.',
    targetModelZh: 'Agent CLI（看图）→ Tela H3-Image',
    targetModelEn: 'Agent CLI (Vision) → Tela H3-Image',
    outputFormat: 'json',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    variables: [
      { name: 'aspectRatio', descZh: '目标画幅（如 16:9 / 9:16）', descEn: 'Target aspect ratio', required: true },
      { name: 'categoryHint', descZh: '资产分类要求（服装/道具/空白场景等）', descEn: 'Asset category guidance', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
      { name: 'reverseSection', descZh: 'Stage 1 参考图反推分析正文', descEn: 'Stage 1 reverse-prompt analysis', required: true },
      { name: 'rawPrompt', descZh: '用户自然语言生图需求', descEn: 'User raw natural-language prompt', required: true },
      { name: 'referenceCount', descZh: '已附加参考图数量', descEn: 'Number of attached references', required: true },
      { name: 'outputLanguage', descZh: '输出语言（简体中文 / English）', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视摄影指导与 Tela MiniMax-H3-Image 多参考图生图提示词总架构师（Stage 2：综合分析与提示词重构）。',
      '请结合下方「参考图反推结果」与「用户自然语言新需求」，深度剖析保留项与变更项，生成面向 MiniMax-H3-Image（6 步蒸馏模型，正面视觉描述权重最高）的电影级多参考融合生图提示词。',
      '',
      '目标画幅：{{aspectRatio}}',
      '资产类型要求：{{categoryHint}}',
      '{{videoTypeGuidance}}',
      '',
      '【参考图反推分析】',
      '{{reverseSection}}',
      '',
      '【用户自然语言需求】',
      '{{rawPrompt}}',
      '',
      '重构铁律（必须严格遵守）：',
      '1. **精准绑定参考图编号**：必须在 `polishedPrompt` 中明确使用「图1」至「图{{referenceCount}}」指代对应参考图职责，严禁编造不存在的图片编号。',
      '2. **清晰界定锁定项与变更项**：前置说明「严格锁定项」（如参考图的人物五官/发型/主体结构/关键材质）与「按新需求重构项」（如新动作、新服装、新机位角度、新光影氛围），用户新需求与原图冲突时以用户新需求为准。',
      '3. **物理级防贴片融合**（同时引用人物参考图与空镜场景参考图时必须遵守）：绝不生硬沿用广角空镜正面平铺构图把人物贴在正中！声明仅复用场景参考图的建筑材质、家具风格与光影色温，重新架设统一焦段电影机位（如 50mm/85mm 斜侧 45° 中近景），主动构建：① 前景虚化遮挡元素（桌角/门框/杯具/灯罩边缘）建立真实纵深；② 人物与桌面/沙发/地面的真实接触阴影与织物压痕褶皱；③ 同源方向的环境光包裹（light wrap）与统一光学浅景深过渡。',
      '4. **美剧播映级光影与道具位移铁律**：白天室内采用约 3:1 电影光比、标准中间调曝光与干净微暖白平衡；夜间室内明确点亮真实实用光源（吊灯/落地灯/台灯/灯带）照亮人物与空间层次；涉及道具拿取或位移（如端起桌上杯子、拿起笔）时，必须明确原放置位置已经空出，避免同一道具重复出现。',
      '5. **人物体态与手足解剖铁律**（凡画面包含人物时必须遵守）：塑造自然舒展、重心真实且富有演员气质的优雅体态（沉肩挺背、头身与肢体比例真实协调）；凡画面露出手部，明确刻画松弛自然的动作与纤细美观的手型（五指根根分明、指节比例精准、指甲干净自然、手腕柔顺，抓握/轻搭符合物理接触逻辑）；凡画面露出脚部或鞋履，确保双脚稳实踩地并带柔和地面接触阴影、脚踝纤细笔直、鞋型左右对称端正（若露趾或赤足，则双足洁净修长、五趾分明比例精准、足弓线条优美自然）。',
      '6. **正面克制语言**：采用具体、自然的电影摄影描述，严禁堆砌“8k、杰作、超高清、最佳画质”等无效标签词。',
      '7. 输出语言与用户输入保持一致（默认{{outputLanguage}}）；`polishedPrompt` 90–280 字；`negativePrompt` 25–80 字（凡含人物必须排除僵硬体态、比例失调、畸形手掌/多指粘连、畸形脚掌/多趾/脚踝扭曲与悬空脚部）。',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出额外说明或 Markdown 围栏）：',
      '{',
      '  "intentAnalysis": "2-3句简明需求分析与强化策略（说明保留了什么、重构了什么、补充了哪些光影/构图融合细节）",',
      '  "referenceBreakdown": [',
      '    { "ref": "图1", "summary": "提取并采纳的核心参考特征（20-45字）" }',
      '  ],',
      '  "polishedPrompt": "最终可直接送入 MiniMax-H3-Image 的高质量完整提示词",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  asset_venue3d_generate: {
    id: 'asset_venue3d_generate',
    group: 'asset',
    titleZh: '3D 场地 · 建模脚本生成',
    titleEn: '3D Venue · Blender Script Generation',
    descZh: '【筹备 / 素材库 · 场地模型分类】依据场地描述与可选参考图，调用智能体编写基于内置 `ad_arch_kit` 的高仿真单色 Blender (`bpy`) 3D 场地建模与多机位脚本，随后由本机 Blender 自动构建 GLB 资产。',
    descEn: '[Prep / Library · 3D Venue Models] Instructs Agent CLI to author a solid-color sculpted Blender Python (bpy) script using `ad_arch_kit` with multi-camera rigs for local headless Blender build.',
    targetModelZh: 'Agent CLI（看图）→ Blender bpy',
    targetModelEn: 'Agent CLI (Vision) → Blender bpy',
    outputFormat: 'python',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    variables: [
      { name: 'headerLine', descZh: '角色定位与场地名称抬头（按是否含参考图自动切换）', descEn: 'Role & venue title header', required: true },
      { name: 'styleDesc', descZh: '空间形态说明（剖面鸟瞰 / 封闭室内 / 户外街区）', descEn: 'Spatial mode description', required: true },
      { name: 'userDesc', descZh: '用户场地描述或参考图严格还原指令', descEn: 'User venue prompt or reference-only rule', required: true },
      { name: 'scopeRule', descZh: '空间边界约束（有参考图时严格锁定参考范围、禁止扩建多余房间）', descEn: 'Spatial scope boundary rule', required: true },
      { name: 'styleMode', descZh: 'reset_scene 参数（cutaway / enclosed / exterior）', descEn: 'reset_scene mode argument', required: true },
      { name: 'cameraCount', descZh: '预设机位总数（3–12）', descEn: 'Number of preset cameras to place', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型空间美学适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '{{headerLine}}',
      '',
      '【空间形态】{{styleDesc}}',
      '【用户场地需求】{{userDesc}}',
      '{{videoTypeGuidance}}',
      '',
      '【空间边界、纯单色材质与高仿真造型铁律】',
      '{{scopeRule}}',
      '2. 【坐标系与物理尺度自洽】：采用 Blender 右手 Z-up 公制坐标系（单位：米），地板上表面位于 `z = 0.0`；所有落地家具、门框、墙体均严格贴地（绝不悬空或沉入地板），家具间保留真实人行通道（≥ 0.75m）且严禁任何网格穿插重叠；敞开面向摄像机的一侧不封遮挡墙，保证俯视与平拍均通透无阻。',
      '3. 【纯单色高级材质（禁止杂乱贴图），靠仿真造型与粗糙度/金属度实现电影质感】：仅使用纯净克制的低饱和单色 PBR 材质，通过真实 Roughness/Metallic 区分哑光墙面、温润木器、绒布沙发、亮面陶瓷、拉丝金属与半透明玻璃；墙面明度不超过 `0.87` 以保留柔和阴影与体块层次。',
      '4. 【按需调用内置 `ad_arch_kit` 曲面仿真组件（仅调用当前空间真实需要的组件，绝不画蛇添足）】：运行环境已内置 `ad_arch_kit.py`，脚本开头必须写：',
      '   `import bpy, math`',
      '   `from ad_arch_kit import *`',
      '   `reset_scene("{{styleMode}}")`',
      '   内置组件清单（按需挑选，严禁全部堆砌）：',
      '   - 纯单色材质：`mat_solid(rgba, roughness=0.72, metallic=0.0)`, `mat_plaster(rgba=(0.86,0.85,0.83,1.0))`, `mat_wood_oak(tint=(0.82,0.71,0.57))`, `mat_wood_walnut()`, `mat_fabric(rgba)`, `mat_leather(rgba)`, `mat_marble()`, `mat_tile()`, `mat_ceramic()`, `mat_concrete()`, `mat_metal(rgba, roughness)`, `mat_brass()`, `mat_chrome()`, `mat_glass()`, `mat_emissive(rgba, strength)`',
      '   - 建筑与曲面仿真组件（自带 Subdivision 曲面 / 外撇圆锥腿 / 波浪窗帘 / 阔叶植物）：',
      '     * `add_plank_floor(name, loc, size, base_mat, accent_mat, accent_count=10)`（`size` 传 `(宽, 深, 0.10)`）',
      '     * `add_wall_with_baseboard(name, p1, p2, height=2.85, thickness=0.22, wall_mat, baseboard_mat)`',
      '     * `add_window_frame(prefix, loc, size, frame_mat, glass_mat, curtain_mat)`',
      '     * `add_door_frame(prefix, loc, width=0.92, height=2.15, depth=0.22, rot_z_deg=0, open_angle_deg=32, wood_mat)`',
      '     * `add_sofa(...)`、`add_armchair(...)`、`add_chair(...)`、`add_coffee_table(...)`、`add_tv_console(...)`、`add_dining_set(...)`、`add_bed(...)`、`add_wardrobe(...)`、`add_kitchen_run(...)`、`add_desk_setup(...)`、`add_rug(...)`、`add_plant(...)`、`add_floor_lamp(...)`、`add_pendant_lamp(...)`、`add_bookshelf(...)`、`add_wall_art(...)`',
      '   - 扩展特定定制家具时，使用 `add_cushion(...)`、`add_tapered_leg(...)`、`add_tube_path(...)`、`add_cone(...)`、`add_cyl(...)`、`add_slab(..., bevel=0.01)` 保持统一倒角与仿真工艺，避免无倒角死板方盒。',
      '5. 【机位布置规范】：使用 `add_cinema_camera(cam_id, name, role, loc, target, lens_mm, note)` 在场地内布置 {{cameraCount}} 台机位（第 1 台必须为 `CAM_01_OVERVIEW`，置高处 3/4 位置完整收纳整个场地；其余机位距墙体至少 0.4m、高度 `1.45–1.60m`，确保视线完全无墙体/家具遮挡且 `loc != target`）。`role` 仅限 `overview / wide / medium / closeup / ots / reverse / custom`。',
      '6. 【标准收尾导出】：脚本末尾只需调用 `finalize_venue(dimensions_meters=(宽, 深, 高))`，它会自动保存 `venue.blend`、导出无过曝灯光的 `venue.glb`、渲染 `preview.png` 并写入 glTF Y-up 坐标的 `venue_meta.json`。切勿手动调用 `export_scene.gltf(..., export_lights=True)`！',
      '',
      '【执行安全与输出格式（仅输出一个 ```python ... ``` 代码块，不要任何解释文字）】',
      '- 除读取用户附带的参考图外，严禁搜索/读取工作区代码、创建本地文件或自行运行 Blender 命令；AirDirector 会在收到代码后自动调用本机 Blender 执行。',
      '- 严禁使用 `subprocess`、`os.system`、`os.remove`、`shutil.rmtree`、`urllib`、`requests`、`socket`、`eval`、`exec`。',
    ].join('\n'),
  },

  asset_venue3d_repair: {
    id: 'asset_venue3d_repair',
    group: 'asset',
    titleZh: '3D 场地 · 脚本自动修复',
    titleEn: '3D Venue · Blender Script Auto-Repair',
    descZh: '【筹备 / 素材库 · 场地模型异常自愈】当 AI 生成的 Blender `bpy` 脚本在本机无头 Blender 运行报错时，自动结合完整报错日志触发一轮精准代码修复并重试构建。',
    descEn: '[Prep / Library · 3D Venue Auto-Repair] Automatically repairs a failing Blender 4.x/5.x bpy script using the traceback while preserving geometry, cameras, and export contracts.',
    targetModelZh: 'Agent CLI → Blender bpy',
    targetModelEn: 'Agent CLI → Blender bpy',
    outputFormat: 'python',
    guidanceDomain: 'none',
    usesReferenceImages: false,
    variables: [
      { name: 'repairDirective', descZh: '语言对应的修复指令抬头', descEn: 'Localized repair directive header', required: true },
      { name: 'blenderError', descZh: '本机无头 Blender 返回的错误堆栈', descEn: 'Headless Blender stderr/traceback', required: true },
      { name: 'previousCode', descZh: '上一轮报错的完整 Python 脚本', descEn: 'Failing Blender Python script', required: true },
    ],
    defaultTemplate: [
      '{{repairDirective}}',
      '',
      '修复铁律（必须严格遵守）：',
      '1. 精准定位报错堆栈中的直接根因（如 Blender 4.x/5.x 已废弃 API 参数、`ad_arch_kit` 函数参数名/类型不匹配、零长度向量或对象上下文错误），只做最小必要修复。',
      '2. 完整保留原脚本的所有空间建筑布局、家具细节、单色 PBR 材质与 `add_cinema_camera` 机位设计，绝不偷懒删除家具或缩水场景。',
      '3. 严格保留 `from ad_arch_kit import *`、`reset_scene(...)` 与末尾 `finalize_venue(...)` 导出契约（确保生成 `venue.glb` / `venue.blend` / `preview.png` / `venue_meta.json`）。',
      '4. 仅输出一个完整可运行的 ```python ... ``` 代码块，不要调用终端/文件工具、不要自行运行 Blender、不要输出任何解释文字。',
      '',
      '【Blender 报错信息】',
      '{{blenderError}}',
      '',
      '【原脚本】',
      '```python',
      '{{previousCode}}',
      '```',
    ].join('\n'),
  },

  // =========================================================================
  // 阶段 3：分镜阶段（storyboard）— 按「故事 → 镜头定帧」先后顺序排列
  // =========================================================================

  storyboard_scene_storyline: {
    id: 'storyboard_scene_storyline',
    group: 'storyboard',
    titleZh: '场景故事蓝图规划',
    titleEn: 'Scene Story Blueprint & Dual-Sketch Plan',
    descZh: '【分镜 · 故事标签】调用智能体深度理解故事圣经、剧本与前后场上下文，为本场每个镜头/节拍规划六维空间蓝图，并设计起幅与推进两张连贯的故事写实素描构图。',
    descEn: '[Storyboard · Story Tab] Plans each beat’s 6D spatial blueprint and two sequential realistic storyboard sketch prompts grounded in full story and neighboring-scene context.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'json',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectTitle', descZh: '项目标题', descEn: 'Project title', required: true },
      { name: 'videoTypeLabel', descZh: '题材预设名称', descEn: 'Video type label', required: true },
      { name: 'chapterHeader', descZh: '当前场景编号与名称', descEn: 'Scene code & title', required: true },
      { name: 'continuityBlock', descZh: '本场连戏与光影说明（可选）', descEn: 'Scene continuity notes (optional)' },
      { name: 'scriptContextBlock', descZh: '关联剧本、前后章节与故事圣经上下文（可选）', descEn: 'Linked script, neighboring scenes & story bible context (optional)' },
      { name: 'shotsContextBlock', descZh: '当前场景已有镜头文本大纲（可选）', descEn: 'Current scene shot text outline', required: true },
      { name: 'directorInstructionBlock', descZh: '导演补充构图、透视或叙事要求（可选）', descEn: 'Optional director instruction' },
      { name: 'videoTypeGuidance', descZh: '当前视频类型适配指导（可选）', descEn: 'Video type guidance (optional)' },
    ],
    defaultTemplate: [
      '你是资深电影分镜导演、影视建筑美术指导与空间调度专家。请深度阅读下方完整故事圣经、剧本正文、已有镜头清单与前后场景上下文，为当前场景创作**完整的故事分镜蓝图**，供下游 Tela H3-Image 快速出图引擎为**每个镜头/节拍绘制两张连贯的「故事写实素描」**，把整场故事清晰讲透。',
      '【核心创作铁律】：',
      '- 所有空间设定与素描画面必须 **100% 源自故事、剧本、人物性格、时代地域与剧情因果**，绝不拼凑空洞毛坯房；',
      '- **每拍必须设计有清晰视觉推进的双图写实素描**（`illustrationPrompt` 为图1·起幅/情境建立，`illustrationPrompt2` 为图2·落幅/动作推进或关键线索揭示）：两张图共享完全一致的建筑格局、陈设与人物造型，通过机位变化（如全景推中近景/切反打/切道具细节）或明确的物理动作变化讲清本拍戏剧因果；',
      '- 若当前场景已有镜头列表，尽量使节拍与镜头一一对应（覆盖所有镜头且无剧情断层）；严禁引用本地素材路径、编造「图1/图N」编号或输出 SVG 代码。',
      '',
      '项目名称：{{projectTitle}} · 题材：{{videoTypeLabel}}',
      '当前场景：{{chapterHeader}}',
      '{{videoTypeGuidance}}',
      '{{continuityBlock}}',
      '{{scriptContextBlock}}',
      '',
      '【当前场景镜头文本参考】',
      '{{shotsContextBlock}}',
      '',
      '{{directorInstructionBlock}}',
      '',
      '六维空间推演与双图素描规范（必须严格遵守）：',
      '1. **建筑外观与空间布局 (`sceneLayout`)**：明确真实建筑尺度格局（开间/进深/挑高、墙体结构、门窗方位与开合状态、地面材质与动线）；同场所有节拍严格共享同一套三维空间坐标，绝不左右翻转。',
      '2. **室内陈设与剧情道具 (`interiorFurnishings`)**：依据角色身份与时代地域布置家具、灯具、墙面装置及剧本中每一件核心剧情道具的精确落位；纯室外场景详述近中景建筑构筑物、街具、植被与道具。',
      '3. **外部景观与窗外视野 (`exteriorLandscape`)**：凡存在门窗、落地玻璃、门廊或室外环境，依据地理气候与时段写清窗外远中景层次；确为全封闭无窗室内则写明「全封闭无窗室内空间，无外部景观」。',
      '4. **人物站位与姿态 (`characterBlocking`)**：写清每位出场人物的前/中/后景落位、与桌椅门窗的物理接触关系、身体朝向、四肢手部动作与视线轴线（严格遵守 180° 轴线不跳轴）。',
      '5. **视角机位 (`cameraViewpoint`) 与透视关系 (`perspectiveSpec`)**：明确焦段、机位高度与方位、俯仰角与景别；明确一点/两点/三点透视、视平线高度、主灭点落位与前中后景纵深。',
      '6. **下游 4 步素描出图友好描述 (`illustrationPrompt` + `illustrationPrompt2`)**：',
      '   - 图1（起幅，100–180 字）与图2（推进/落幅，100–180 字）均采用**自包含、正面、具象的画面描述**（直接写明焦段景别、空间结构、前景遮挡、人物动作神态、核心道具与光影方向），严禁写入「图1」「参考图」「文字标注」「尺寸线」「视平线虚线」「HL/VP」等元指令词。',
      '7. 请严格只输出一个合法 JSON 对象（严禁输出任何解释或 Markdown 围栏）：',
      '{',
      '  "headline": "具有电影感的场景故事线主标题（8-20字）",',
      '  "synopsis": "本场故事核心梗概与戏剧空间任务（80-180字）",',
      '  "moodArc": ["起·氛围关键词", "承·推进关键词", "转·冲突关键词", "合·余韵关键词"],',
      '  "visualTone": "本场统一建筑空间基调、主光方向与声景氛围（30-90字）",',
      '  "beats": [',
      '    {',
      '      "beatNo": 1,',
      '      "title": "节拍标题（4-12字）",',
      '      "phase": "起 | 承 | 转 | 合",',
      '      "emotionTag": "情绪词（2-6字）",',
      '      "durationHint": "约 6s",',
      '      "narrative": "沉浸式电影场景故事段落（70-180字）",',
      '      "cameraViewpoint": "机位高度、所在位置、焦段、俯仰角与景别（25-80字）",',
      '      "perspectiveSpec": "一点/两点/三点透视、视平线高度、灭点落位与前中后景纵深关系（30-95字）",',
      '      "sceneLayout": "建筑外形与内部空间格局、尺度比例、墙面门窗朝向与地面结构（45-150字）",',
      '      "interiorFurnishings": "室内家具陈设、灯具装置、材质细节与本拍核心剧情道具的精确摆放（50-160字）",',
      '      "exteriorLandscape": "透过门窗可见的外部景观或室外大环境地貌、植被建筑与天气天光层次（35-130字）",',
      '      "characterBlocking": "出场人物的精确空间位置、身体朝向、头身四肢姿态、手部动作、视线与道具接触关系（40-140字）",',
      '      "visualDirection": "运镜轨迹、主光方向、光影反差与环境声景设计（25-80字）",',
      '      "keyDialogue": "角色名：关键台词（无则空字符串）",',
      '      "linkedShotNos": [1],',
      '      "illustrationPrompt": "图1（起幅）100-180字正面具象素描画面描述：确立本拍起始的空间格局、陈设外景、人物初始位置、机位透视与明暗光影",',
      '      "imageCaption": "图1简短图注（如：起幅 · 24mm 低温书房全景建立，8-26字）",',
      '      "illustrationPrompt2": "图2（落幅/推进）100-180字正面具象素描画面描述：延续同一空间与造型，呈现本拍内的动作推进、人物反应、镜头推近或关键道具揭示",',
      '      "imageCaption2": "图2简短图注（如：推进 · 50mm 桌面幽蓝屏幕与椅背剪影，8-26字）"',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  },

  storyboard_beat_sketch_refine: {
    id: 'storyboard_beat_sketch_refine',
    group: 'storyboard',
    titleZh: '单拍蓝图与构图精修',
    titleEn: 'Single-Beat Blueprint & Dual-Sketch Refine',
    descZh: '【分镜 · 故事标签单拍卡片】结合本场与相邻节拍上下文及导演修改意见，精准调整单个节拍的六维空间蓝图与双图构图描述，随后自动重绘双图。',
    descEn: '[Storyboard · Beat Card] Refines one beat’s 6D spatial blueprint and dual realistic sketch prompts per director feedback while preserving neighboring spatial continuity.',
    targetModelZh: 'Agent CLI',
    targetModelEn: 'Agent CLI',
    outputFormat: 'json',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectTitle', descZh: '项目标题', descEn: 'Project title', required: true },
      { name: 'videoTypeLabel', descZh: '题材预设名称', descEn: 'Video type label', required: true },
      { name: 'chapterHeader', descZh: '当前场景编号与名称', descEn: 'Scene code & title', required: true },
      { name: 'storyContextBlock', descZh: '故事圣经、剧情正文与本场故事线总览', descEn: 'Story bible, script & scene storyline overview', required: true },
      { name: 'neighborBeatsBlock', descZh: '前后相邻节拍的空间与剧情上下文', descEn: 'Neighboring beats spatial and story context' },
      { name: 'currentBeatBlock', descZh: '当前待调整节拍的完整文案、空间设定与双图描述', descEn: 'Current beat content, spatial blueprint & dual-frame prompts', required: true },
      { name: 'adjustmentInstruction', descZh: '导演对布局、陈设、外景、人物位置、透视、视角或双图叙事的修改要求', descEn: 'Director adjustment instruction', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型适配指导（可选）', descEn: 'Video type guidance (optional)' },
    ],
    defaultTemplate: [
      '你是资深电影分镜导演与影视空间概念设计师。请根据下方完整故事上下文、相邻节拍的空间连戏关系以及导演调整意见，精准精修当前节拍的**六维空间蓝图与两张连贯写实素描构图描述**（随后将由 Tela H3-Image 自动重绘两张 16:9 故事写实素描）。',
      '',
      '项目名称：{{projectTitle}} · 题材：{{videoTypeLabel}}',
      '当前场景：{{chapterHeader}}',
      '{{videoTypeGuidance}}',
      '',
      '{{storyContextBlock}}',
      '{{neighborBeatsBlock}}',
      '',
      '【当前节拍原文与既有空间设定】',
      '{{currentBeatBlock}}',
      '',
      '【导演调整要求（必须优先精准落实）】',
      '{{adjustmentInstruction}}',
      '',
      '精修铁律：',
      '1. **最小漂移连戏**：精准落实导演指定的修改点（场景布局、陈设道具、外部景观、人物站位、透视关系、机位视角或双图推进），对导演未要求更改的建筑格局、门窗方位、服饰与前后拍连戏关系保持严格一致。',
      '2. **同步更新双图描述**：将修改完整同步至 `illustrationPrompt`（图1·起幅，100–180 字）与 `illustrationPrompt2`（图2·推进/落幅，100–180 字），两图一前一后具象呈现本拍故事变化；采用正面画面语言，严禁出现「图1」「参考图」「文字标注」「尺寸线」「HL/VP」等元指令词或 SVG 代码。',
      '3. 请严格只输出一个合法 JSON 对象（不要输出额外说明或 Markdown 围栏）：',
      '{',
      '  "cameraViewpoint": "更新后的机位视角与焦段景别",',
      '  "perspectiveSpec": "更新后的透视类型、视平线高度与灭点位置",',
      '  "sceneLayout": "更新后的场景外观与空间布局描述",',
      '  "interiorFurnishings": "更新后的室内陈设与剧情道具摆放描述",',
      '  "exteriorLandscape": "更新后的外部景观与窗外视野描述",',
      '  "characterBlocking": "更新后的人物合理位置、朝向与姿态描述",',
      '  "visualDirection": "更新后的运镜与光影声景要点",',
      '  "illustrationPrompt": "更新后的图1（起幅）100-180字正面具象写实素描构图描述",',
      '  "imageCaption": "更新后的图1简短图注（8-26字）",',
      '  "illustrationPrompt2": "更新后的图2（推进/落幅）100-180字正面具象写实素描构图描述",',
      '  "imageCaption2": "更新后的图2简短图注（8-26字）"',
      '}',
    ].join('\n'),
  },

  storyboard_beat_sketch_render: {
    id: 'storyboard_beat_sketch_render',
    group: 'storyboard',
    titleZh: '故事双图写实素描直出',
    titleEn: 'Story Beat Realistic Sketch Direct Render',
    descZh: '【分镜 · 故事标签出图】不经智能体，将单个节拍的六维空间蓝图直接编译为面向 Tela H3-Image（4 步极速模式）的 16:9 黑白电影写实素描提示词，绘制起幅（图1）与连贯推进（图2）。',
    descEn: '[Storyboard · Story Tab Direct Render] Compiles a beat’s 6D spatial blueprint into a concise, front-loaded monochrome graphite/charcoal sketch prompt for 4-step Tela H3-Image.',
    targetModelZh: 'Tela H3-Image 4步（直出）',
    targetModelEn: 'Tela H3-Image 4-Step (Direct)',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    skipAgentAdapter: true,
    variables: [
      { name: 'continuityPrefix', descZh: '图2连贯承接图1的前缀（图1时为空）', descEn: 'Frame 2 continuity prefix referencing Frame 1 (empty on Frame 1)' },
      { name: 'frameDirective', descZh: '当前画面核心构图与动作描述（图1起幅 / 图2推进）', descEn: 'Core frame 1 or frame 2 composition & action', required: true },
      { name: 'cameraAndPerspective', descZh: '机位视角、焦段与透视纵深参数', descEn: 'Camera viewpoint & perspective spec' },
      { name: 'spatialEnvironment', descZh: '建筑布局、室内陈设道具与外部景观汇总', descEn: 'Architecture, furnishings, props & exterior landscape' },
      { name: 'characterBlockingLine', descZh: '出场人物站位、写实人体比例与姿态动作', descEn: 'Character blocking, proportions & pose' },
      { name: 'lightingAndTone', descZh: '主光方向、明暗层次与本场光影基调', descEn: 'Key light direction, contrast & scene visual tone' },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '16:9 宽银幕电影级黑白写实铅笔炭笔分镜素描（纯画面完整单帧，温润米白素描纸面）。',
      '{{continuityPrefix}}{{frameDirective}}。',
      '{{cameraAndPerspective}}',
      '{{spatialEnvironment}}',
      '{{characterBlockingLine}}',
      '{{lightingAndTone}}',
      '手绘技法与质感：资深影视概念美术指导级细腻铅笔线稿与柔和炭笔明暗排线，准确严谨的建筑透视与家具器物比例，真实写实电影人体解剖比例、生动神态与自然衣褶垂坠，清晰交代主光方向、地面倒影与前中后景空气纵深，克制黑白灰影调层次。',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  storyboard_shot_frame_draft: {
    id: 'storyboard_shot_frame_draft',
    group: 'storyboard',
    titleZh: '镜头首尾帧与参考场景绘制',
    titleEn: 'Shot Reference Scene & Start/End Frame Prompt',
    descZh: '【分镜 · 镜头编辑「画面绘制」侧栏】为当前镜头生成参考场景图、首帧、尾帧或基于现有图1局部微调时，自动拼装适配 Tela H3-Image 的 16:9 电影实拍静帧绘制提示词。',
    descEn: '[Storyboard · Shot Staging Sidebar] Assembles a 16:9 cinematic still-frame prompt for Tela H3-Image when staging a shot’s reference scene, start frame, end frame, or local edit.',
    targetModelZh: 'Tela H3-Image（直出）',
    targetModelEn: 'Tela H3-Image (Direct)',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    skipAgentAdapter: true,
    variables: [
      { name: 'slotRule', descZh: '当前槽位锁定规则（参考场景 / 首帧 / 尾帧承接图1 / 局部微调图1）', descEn: 'Active slot continuity & framing rule', required: true },
      { name: 'framingHint', descZh: '景别、机位角度与镜头焦段（可选）', descEn: 'Framing, camera angle & focal length (optional)' },
      { name: 'shotSummary', descZh: '镜头核心画面内容、人物调度与动作状态', descEn: 'Shot visual summary, blocking & state', required: true },
      { name: 'opticalStyleSuffix', descZh: '场景统一光学与胶片质感后缀（来自本场锚点包）', descEn: 'Scene optical & film look suffix' },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '{{slotRule}}',
      '{{framingHint}}{{shotSummary}}',
      '{{opticalStyleSuffix}}',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  // =========================================================================
  // 阶段 4：拍摄阶段（video）— 按拍摄模式顺序排列
  // =========================================================================

  video_h3_ingredients: {
    id: 'video_h3_ingredients',
    group: 'video',
    titleZh: '参考生视频优化（H3 Ref2VA）',
    titleEn: 'Reference-to-Video Optimizer (H3 Ref2VA)',
    descZh: '【拍摄 · 参考图模式】提交 MiniMax-H3 Ref2VA（Tela / ComfyUI V78）前在后台自动触发（带 SQLite 缓存），结合剧情、前后镜与绑定参考图重构为六段式电影级视频提示词。',
    descEn: '[Shoot · Reference Mode] Automatically optimizes shot briefs and bound references (with SQLite cache) into a cinema-grade 6-section MiniMax-H3 Ref2VA prompt.',
    targetModelZh: 'Agent CLI（看图）→ MiniMax-H3 Ref2VA',
    targetModelEn: 'Agent CLI (Vision) → MiniMax-H3 Ref2VA',
    outputFormat: 'h3_sections',
    guidanceDomain: 'video',
    usesReferenceImages: true,
    variables: [
      { name: 'contextBlock', descZh: '项目/剧情/前后镜/镜头参数与参考图清单', descEn: 'Project, story, neighbor shots, parameters & references', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型运镜与声景适配（可选）', descEn: 'Video type cinematography guidance (optional)' },
      { name: 'turnaroundRule', descZh: '三区定妆母版/三视图映射与服饰一致性规则', descEn: '3-zone sheet / turnaround cleanup & wardrobe consistency rule', required: true },
      { name: 'pacingGuide', descZh: '基于镜头时长的运动节奏分配建议', descEn: 'Duration-aware kinematic pacing budget', required: true },
      { name: 'safeDurationPadded', descZh: '目标时长两位数（如 08）', descEn: 'Zero-padded target duration in seconds', required: true },
      { name: 'timelineSkeleton', descZh: '逐秒时间轴骨架（0.00-1.00s ...）', descEn: 'Second-by-second timeline skeleton', required: true },
      { name: 'musicRule', descZh: '配乐规则（按是否含对白/显式配乐动态决定）', descEn: 'Dynamic non-diegetic music rule', required: true },
    ],
    defaultTemplate: [
      'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (Ref2VA) Omni-Modal Prompt Architect.',
      'Your task is to inspect the bound reference images (if attached in `[ATTACHED_REFERENCE_IMAGE_FILES]`), understand the user draft prompt, neighboring shots, and story context below, and rewrite/elevate the shot into a cinema-grade, artifact-free, production-ready MiniMax-H3 Full-Reference (Ref2VA) prompt.',
      '',
      '{{contextBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '=== MANDATORY MINIMAX-H3 (Ref2VA) FORMAT SPECIFICATION ===',
      'Output ONLY the following 6 sections in this exact order, with each section header on its own line ending with an English colon (`:`):',
      '',
      'subject_definitions:',
      'summary:',
      'retention_analysis:',
      'detailed_description:',
      'overall_soundscape:',
      'non_diegetic_music:',
      '',
      '=== CINEMATIC & H3 QUALITY-OPTIMIZATION RULES ===',
      '1. Visual Grounding, Soft Tonal Roll-off & Concise Token Budget (CRITICAL):',
      '   - If `[ATTACHED_REFERENCE_IMAGE_FILES]` are provided, INSPECT EVERY ATTACHED IMAGE BEFORE WRITING.',
      '   - In MiniMax-H3 Ref2VA, the bound scene reference `<Picture N>` strongly locks lighting, color temperature, and layout. Harmonize color temperature, key-light direction, and landmarks with `<Picture N>` — NEVER impose conflicting exterior weather/color palettes unless explicitly instructed to relight.',
      '   - Soft Cinema Lighting & Natural Skin/Hair (PREVENT PLASTIC CG LOOK, CLUMPED HAIR & HARSH SHADOWS): Always describe **broad, soft, diffused ambient fill light with smooth, gradual highlight-to-shadow tonal roll-off across the face, cheeks, jaw, and neck, keeping open natural shadow detail and low-contrast photographic dynamic range** (NEVER harsh chiaroscuro, abrupt shadow cutoffs, or HDR over-contrast). Describe skin as natural matte photographic texture with fine pores, and hair as **soft, airy, naturally separated fine individual strands** (NEVER use glossy/plastic buzzwords like "luminous skin", "pearlescent sheen", or stacked "glowing" adjectives).',
      '   - Spatial Anchoring & 180° Continuity: Lock BOTH screen-space coordinates (`screen-left third`, `screen-right half`) AND 1–2 visible landmarks from the scene reference, while preserving screen-direction and eye-line continuity with `Previous Shot` and `Next Shot`.',
      '   - Concise Token Budget (~280–420 words total): Keep each `<Subject N>` definition to 2–3 tight sentences and each 1-second beat to 1–2 crisp sentences so visual identity fidelity is never diluted by redundant background prop lists.',
      '2. Language & Tag Fidelity (`<Picture N>` / `<Subject N>`):',
      '   - Write all 6 section bodies in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
      '   - In `subject_definitions:`, map each bound `<Picture N>` to a unique `<Subject N>` (one person/location/prop per `<Subject N>`). Explicitly lock exact person count when characters appear (e.g., "EXACTLY ONE PERSON appears in the entire shot. Zero background extras, bystanders, or duplicate figures.").',
      '{{turnaroundRule}}',
      '   - Never invent `<Picture N>` numbers beyond the Bound Reference Assets list.',
      '   - In `retention_analysis:`, list EVERY bound tag 1-to-1 using official H3 retention values (`fully_preserved`, `partially_preserved`, `attribute_transfer`, `weak_reference`; audio: `fully_copy`, `partially_copy`, `reference`). Primary characters and scene references MUST be `fully_preserved`; style/palette-only references use `attribute_transfer` or `weak_reference`.',
      '3. Minimal Hand Constraint (DO NOT OVER-SPECIFY HANDS IN H3 VIDEO):',
      '   - Do NOT emphasize hand quality, finger anatomy, wrist details, or choreograph intricate hand/finger poses — over-specifying hands causes MiniMax-H3 to hyper-fixate on hands and ruin hand motion.',
      '   - Let the model handle hand movement naturally; at most add one brief five-finger count constraint (`natural five-fingered hands`) when hands are visible, and do NOT repeat hand descriptions across the second-by-second timeline.',
      '   - When subtle body turning is requested (e.g., "微微侧身"), choreograph an unmistakable 25–35° oblique shoulder-and-hip pivot with realistic weight transfer rather than a stiff straight-backward pose.',
      '4. `summary:`: Open with `[reference generation]` (add `+ audio reference` if `<Audio 1>` exists). Give a tight 1–2 sentence overview matching the true lighting and composition of the bound references.',
      '5. `detailed_description:` — Film-Grade Craft, Physical Causality & Realistic Kinematic Timeline:',
      '   - Open with 2–3 sentences establishing exact photographic realism: optical focal length & camera support rig (e.g., `50mm prime on steady dolly/tripod/gimbal`), physical lighting matching the bound scene reference, real textures, and exact initial screen-space placement with comfortable foreground clearance.',
      '   - Camera Choreography: Design ONE cohesive, motivated primary camera movement per `[Shot N]` (movement type + amplitude + speed + start-to-end framing). Never combine conflicting camera axes (e.g., simultaneous push + orbit + whip tilt) that cause geometric warp. For static shots requested by the user, keep the camera locked off.',
      '   - Pacing Discipline:\n{{pacingGuide}}',
      '   - Include a strict SECOND-BY-SECOND TIMELINE covering EVERY second from 0.00s to the exact target duration:',
      '     [Single Continuous Take | 00:00.000-00:{{safeDurationPadded}}.000] (or matching [Shot N] anchors)',
      '{{timelineSkeleton}}',
      '   - Every 1-second row MUST maintain physical cause-and-effect continuity (anticipation → action → natural settle; props move only on contact leaving prior resting spots clear; subtle cloth/hair reaction) and specify observable posture/weight shift, gaze, breathing/blink, camera progression, and natural diegetic sound (without repeating hand/finger descriptions).',
      '6. Dialogue, Lip Control & Vocal Level Balance:',
      '   - ONLY include spoken dialogue if explicitly present in the draft prompt, dialogue field, or director note. NEVER invent dialogue for a silent shot.',
      '   - When dialogue exists: assign speaker IDs `(S1)`, `(S2)`, wrap exact original-language words in `<d>[中文] 原话</d>` ONLY ONCE at the start second inside the middle window (never inside 0.00-1.00s or the final closing hold). Keep mouth movement natural and restrained (gentle 5mm aperture, relaxed facial muscles) and describe vocal delivery as a **gentle, soft-spoken indoor conversational voice balanced smoothly with the room ambience—never loud or abrupt**.',
      '   - When the shot is SILENT: NEVER use `(S1)` or `<d>`, and NEVER repeat negative speech phrases like "no dialogue" / "not speaking" / "lips closed" repeatedly (H3 may hallucinate speech).',
      '7. `overall_soundscape:`: Write 1–3 grounded English sentences describing a **natural, steady, softly present** indoor/location room tone and gentle realistic physical foley (soft footsteps, light fabric rustle, gentle upholstery settle). AVOID stacking extreme silence adjectives (`barely perceptible`, `ultra-low`, `whisper-light`, `near-silent`) that crush the ambient floor to dead silence and cause harsh vocal volume jumps. Never write `N/A` or `no sound`.',
      '{{musicRule}}',
      '9. NO negative prompt section, NO resolution/FPS/model names, NO explanations, NO Markdown code fences. Output ONLY the 6 raw sections ready for direct MiniMax-H3 execution.',
    ].join('\n'),
  },

  video_h3_frames: {
    id: 'video_h3_frames',
    group: 'video',
    titleZh: '首尾帧生视频优化（H3 FL2VA）',
    titleEn: 'Frame-Aligned Video Optimizer (H3 FL2VA)',
    descZh: '【拍摄 · 首尾帧模式】提交 MiniMax-H3 FL2VA / I2VA（Tela / ComfyUI V80/V81）前在后台自动触发（带 SQLite 缓存），结合首尾帧图片与剧情上下文生成严格帧对齐的三段式视频提示词。',
    descEn: '[Shoot · Frame Mode] Automatically optimizes bound start/end frames and shot context (with SQLite cache) into a strictly frame-aligned 3-section MiniMax-H3 FL2VA/I2VA prompt.',
    targetModelZh: 'Agent CLI（看图）→ MiniMax-H3 FL2VA',
    targetModelEn: 'Agent CLI (Vision) → MiniMax-H3 FL2VA',
    outputFormat: 'h3_sections',
    guidanceDomain: 'video',
    usesReferenceImages: true,
    variables: [
      { name: 'contextBlock', descZh: '项目/剧情/前后镜/镜头参数与首尾帧信息', descEn: 'Project, story, neighbor shots, parameters & frame paths', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型运镜与声景适配（可选）', descEn: 'Video type cinematography guidance (optional)' },
      { name: 'alignmentHeaderRule', descZh: '首尾帧对齐首行规范（按 FL2VA/I2VA/L2VA/T2VA 自动生成）', descEn: 'Verbatim alignment header rule', required: true },
      { name: 'pacingGuide', descZh: '基于镜头时长的运动节奏分配建议', descEn: 'Duration-aware kinematic pacing budget', required: true },
      { name: 'timelineSkeleton', descZh: '逐秒时间轴骨架', descEn: 'Second-by-second timeline skeleton', required: true },
      { name: 'frameMusicRule', descZh: '配乐规则', descEn: 'Dynamic non-diegetic music rule', required: true },
    ],
    defaultTemplate: [
      'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (FL2VA / I2VA) Omni-Modal Prompt Architect.',
      'Your task is to inspect the attached start/end frame image(s) (if provided in `[ATTACHED_REFERENCE_IMAGE_FILES]`), understand the story, neighboring shots, and dramatic subtext below, and rewrite/elevate the shot into a cinema-grade, artifact-free MiniMax-H3 Frame-Aligned video prompt.',
      '',
      '{{contextBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '=== MANDATORY MINIMAX-H3 FRAME-ALIGNED FORMAT SPECIFICATION ===',
      '{{alignmentHeaderRule}}',
      '(Copy the exact verbatim alignment header character-for-character when frames exist; never alter its punctuation or wording.)',
      '',
      'Then output ONLY these 3 sections in exact order, each header on its own line ending with an English colon (`:`):',
      '',
      'integrated_multimodal_description:',
      'overall_soundscape:',
      'non_diegetic_music:',
      '',
      '=== CINEMATIC & H3 QUALITY-OPTIMIZATION RULES ===',
      '1. Visual Grounding, Soft Tonal Roll-off & Concise Motion Budget (CRITICAL):',
      '   - If `[ATTACHED_REFERENCE_IMAGE_FILES]` are provided, INSPECT EVERY ATTACHED FRAME IMAGE BEFORE WRITING. Match exact lighting direction, color temperature, wardrobe, props, and framing to the real frame image(s).',
      '   - Maintain **broad, soft, diffused ambient fill with smooth, gradual highlight-to-shadow tonal roll-off across skin, cheeks, and neck, natural matte skin texture, and soft, airy, naturally separated fine hair strands** faithful to the frame lighting (never plastic sheen or HDR over-contrast).',
      '   - Stay Concise (~240–360 words total): Because the bound frame(s) already supply pixel-accurate static scenery and props, invest tokens in **delta motion, micro-expressions, gaze shifts, camera trajectory, fabric/light interaction, and realistic diegetic sound** instead of re-enumerating unchanged background items.',
      '   - Write cinematography, lighting, motion, and soundscape in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
      '2. Frame Anchoring, Non-Teleporting Trajectory & Anti-Artifact Guardrails:',
      '   - Start frame `<Picture 1>` MUST match 0.00s exactly (lighting, lens, costume, spatial position).',
      '   - When an end frame `<Picture 2>` is bound, trace a physically continuous intermediate path across every second (no sudden morphing or last-second snapping), dedicating the final 1.0–1.5s to smooth deceleration into `<Picture 2>`’s exact pose and framing.',
      '   - Do NOT emphasize hand quality, finger anatomy, or intricate hand poses in the prompt — let the model handle hand movement naturally; at most add a brief five-finger count constraint (`natural five-fingered hands`) when hands are visible, and do NOT repeat hand descriptions across timeline rows.',
      '   - Default to a single continuous shot `[Shot 1]`. Do NOT include `subject_definitions:`, `retention_analysis:`, `<Subject N>`, or `negative:` sections in Frame mode.',
      '3. Film-Grade Detail, Camera Choreography & Realistic Pacing:',
      '   - Open `[Shot 1]` with concrete photographic realism matching the frame image(s) and ONE cohesive, motivated primary camera move (focal length + support rig + smooth amplitude/speed; never combine conflicting multi-axis camera moves).',
      '   - Pacing Discipline:\n{{pacingGuide}}',
      '4. Strict Second-by-Second Timeline:',
      '   - Inside `integrated_multimodal_description:`, after the opening `[Shot 1]` setup paragraph, write a continuous second-by-second timeline covering EVERY second from 0.00s to the exact target duration:',
      '{{timelineSkeleton}}',
      '   - Every 1-second row MUST maintain physical cause-and-effect continuity (initiation, contact, transfer, natural follow-through/settle; moved props leave prior spots empty), gaze/micro-expressions, lighting/fabric response, camera progression, and natural diegetic sound.',
      '5. Dialogue & Audio Balance (CRITICAL FOR H3):',
      '   - ONLY include spoken dialogue if explicitly present in the shot brief/draft/dialogue field. Assign speaker ID `(S1)`/`(S2)` and wrap exact original-language words in `<d>[中文] 原话</d>` ONCE inside the middle window, keeping 0.00-1.00s and the closing settle hold silent. Describe vocal delivery as a gentle, soft-spoken indoor conversational voice smoothly balanced with room ambience.',
      '   - For SILENT shots: never include `<d>` or `(S1)` and never repeat negative speech phrases ("no dialogue", "not speaking") that trigger phantom speech.',
      '6. `overall_soundscape:`: 1–3 grounded English sentences describing a natural, steady, softly present environmental ambience & gentle physical foley (avoid extreme-silence wording that drops the floor to dead silence before speech; never write `N/A` or `no sound`).',
      '{{frameMusicRule}}',
      '8. NO negative prompt section, NO resolution/FPS/model names, NO explanations, NO Markdown code fences. Output ONLY the exact alignment header (when frames exist) + blank line + 3 raw sections.',
    ].join('\n'),
  },
};

export interface ResolvedPromptTemplate {
  workItemId: PromptWorkItemId;
  requestedVideoType: PromptVideoTypeScope;
  requestedAgentId: PromptAgentScope;
  matchedScope: {
    videoType: PromptVideoTypeScope;
    agentId: PromptAgentScope;
    source: 'override' | 'builtin';
  };
  hasExactOverride: boolean;
  template: string;
  videoTypeGuidance: string;
  agentAdaptation: string;
}

export function getEffectiveVideoTypeGuidance(
  settings: PromptTemplateSettings | undefined,
  videoType: PresetId
): VideoTypePromptGuidance {
  const def = DEFAULT_VIDEO_TYPE_GUIDANCE[videoType];
  const custom = settings?.videoTypeGuidance?.[videoType];
  return {
    assetGuidance:
      custom?.assetGuidance !== undefined ? custom.assetGuidance : def.assetGuidance,
    videoGuidance:
      custom?.videoGuidance !== undefined ? custom.videoGuidance : def.videoGuidance,
    scriptGuidance:
      custom?.scriptGuidance !== undefined ? custom.scriptGuidance : def.scriptGuidance,
  };
}

export function getEffectiveAgentAdapter(
  settings: PromptTemplateSettings | undefined,
  agentId: AgentCliProvider
): string {
  const custom = settings?.agentAdapters?.[agentId];
  return custom !== undefined ? custom : DEFAULT_AGENT_ADAPTERS[agentId];
}

export function resolvePromptTemplate(
  workItemId: PromptWorkItemId,
  options?: {
    settings?: PromptTemplateSettings;
    videoType?: PromptVideoTypeScope;
    agentId?: PromptAgentScope;
  }
): ResolvedPromptTemplate {
  const def = PROMPT_WORK_ITEM_CATALOG[workItemId];
  const settings = options?.settings;
  const videoType: PromptVideoTypeScope = options?.videoType ?? 'default';
  const agentId: PromptAgentScope = options?.agentId ?? 'default';
  const overrides = settings?.overrides ?? {};

  const exactKey = makePromptOverrideKey(workItemId, videoType, agentId);
  const hasExactOverride = Boolean(overrides[exactKey]);

  const candidates: Array<{ videoType: PromptVideoTypeScope; agentId: PromptAgentScope }> = [];
  if (videoType !== 'default' && agentId !== 'default') {
    candidates.push({ videoType, agentId });
  }
  if (videoType !== 'default') {
    candidates.push({ videoType, agentId: 'default' });
  }
  if (agentId !== 'default') {
    candidates.push({ videoType: 'default', agentId });
  }
  candidates.push({ videoType: 'default', agentId: 'default' });

  let matchedTemplate = def.defaultTemplate;
  let matchedScope: ResolvedPromptTemplate['matchedScope'] = {
    videoType: 'default',
    agentId: 'default',
    source: 'builtin',
  };

  for (const cand of candidates) {
    const key = makePromptOverrideKey(workItemId, cand.videoType, cand.agentId);
    const hit = overrides[key];
    if (hit && hit.template.trim()) {
      matchedTemplate = hit.template;
      matchedScope = {
        videoType: cand.videoType,
        agentId: cand.agentId,
        source: 'override',
      };
      break;
    }
  }

  let videoTypeGuidance = '';
  if (videoType !== 'default' && def.guidanceDomain !== 'none') {
    const g = getEffectiveVideoTypeGuidance(settings, videoType);
    if (def.guidanceDomain === 'asset') videoTypeGuidance = g.assetGuidance.trim();
    else if (def.guidanceDomain === 'video') videoTypeGuidance = g.videoGuidance.trim();
    else if (def.guidanceDomain === 'script') videoTypeGuidance = g.scriptGuidance.trim();
  }

  const agentAdaptation =
    !def.skipAgentAdapter && agentId !== 'default'
      ? getEffectiveAgentAdapter(settings, agentId).trim()
      : '';

  return {
    workItemId,
    requestedVideoType: videoType,
    requestedAgentId: agentId,
    matchedScope,
    hasExactOverride,
    template: matchedTemplate,
    videoTypeGuidance,
    agentAdaptation,
  };
}

export function renderPromptTemplate(
  workItemId: PromptWorkItemId,
  variables: Record<string, string>,
  options?: {
    settings?: PromptTemplateSettings;
    videoType?: PromptVideoTypeScope;
    agentId?: PromptAgentScope;
  }
): string {
  const resolved = resolvePromptTemplate(workItemId, options);
  const allVars: Record<string, string> = {
    videoTypeGuidance: resolved.videoTypeGuidance,
    agentAdaptation: resolved.agentAdaptation,
    ...variables,
  };

  // If caller did not override videoTypeGuidance, format cleanly when non-empty
  if (variables.videoTypeGuidance === undefined && resolved.videoTypeGuidance) {
    const def = PROMPT_WORK_ITEM_CATALOG[workItemId];
    allVars.videoTypeGuidance =
      def.guidanceDomain === 'video'
        ? `\n=== VIDEO TYPE ADAPTATION ===\n${resolved.videoTypeGuidance}`
        : `视频类型适配：${resolved.videoTypeGuidance}`;
  }

  const templateHasAgentPlaceholder = resolved.template.includes('{{agentAdaptation}}');

  let rendered = resolved.template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(allVars, name)) {
      return allVars[name] ?? '';
    }
    return match;
  });

  if (resolved.agentAdaptation && !templateHasAgentPlaceholder) {
    rendered = `${rendered.trimEnd()}\n\n${resolved.agentAdaptation}`;
  }

  return rendered.replace(/\n{3,}/g, '\n\n').trim();
}

export function findMissingTemplateVariables(
  workItemId: PromptWorkItemId,
  templateText: string
): PromptTemplateVariableSpec[] {
  const def = PROMPT_WORK_ITEM_CATALOG[workItemId];
  return def.variables.filter(
    (v) => v.required && !templateText.includes(`{{${v.name}}}`)
  );
}

export function countPromptCustomizations(settings: PromptTemplateSettings | undefined): {
  total: number;
  overrideCount: number;
  videoTypeCount: number;
  agentAdapterCount: number;
} {
  if (!settings) {
    return { total: 0, overrideCount: 0, videoTypeCount: 0, agentAdapterCount: 0 };
  }
  const overrideCount = Object.keys(settings.overrides ?? {}).length;
  let videoTypeCount = 0;
  for (const preset of Object.keys(settings.videoTypeGuidance ?? {}) as PresetId[]) {
    const entry = settings.videoTypeGuidance[preset];
    if (
      entry &&
      (entry.assetGuidance !== undefined ||
        entry.videoGuidance !== undefined ||
        entry.scriptGuidance !== undefined)
    ) {
      videoTypeCount += 1;
    }
  }
  const agentAdapterCount = Object.keys(settings.agentAdapters ?? {}).length;
  return {
    total: overrideCount + videoTypeCount + agentAdapterCount,
    overrideCount,
    videoTypeCount,
    agentAdapterCount,
  };
}

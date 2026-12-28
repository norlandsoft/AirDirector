import { z } from 'zod';
import { type AssetAspectRatio } from './assets.js';
import { PresetIdSchema, type PresetId } from './presets.js';
import { AgentCliProviderSchema, type AgentCliProvider } from './settings.js';

export const PromptWorkItemGroupSchema = z.enum(['asset', 'video', 'script']);
export type PromptWorkItemGroup = z.infer<typeof PromptWorkItemGroupSchema>;

export const PromptWorkItemIdSchema = z.enum([
  'asset_portrait_direct',
  'asset_portrait_text',
  'asset_portrait_ref',
  'asset_scene_sketch',
  'asset_character_clay',
  'asset_concept_derive',
  'asset_ref_reverse',
  'asset_ref_synthesis',
  'asset_text_optimize',
  'video_h3_ingredients',
  'video_h3_frames',
  'script_story_bible',
  'script_extract_visual_plan',
  'script_chapter_split',
  'script_smart_segment',
  'script_chapter_expand',
  'script_selection_expand',
  'script_screenplay_convert',
  'script_polish',
  'script_stress_test',
  'script_storyboard_convert',
  'storyboard_scene_storyline',
  'storyboard_beat_sketch_refine',
  'storyboard_beat_blender_clay',
]);
export type PromptWorkItemId = z.infer<typeof PromptWorkItemIdSchema>;

export const PROMPT_WORK_ITEM_IDS: readonly PromptWorkItemId[] = [
  'asset_portrait_direct',
  'asset_portrait_text',
  'asset_portrait_ref',
  'asset_scene_sketch',
  'asset_character_clay',
  'asset_concept_derive',
  'asset_ref_reverse',
  'asset_ref_synthesis',
  'asset_text_optimize',
  'video_h3_ingredients',
  'video_h3_frames',
  'script_story_bible',
  'script_extract_visual_plan',
  'script_chapter_split',
  'script_smart_segment',
  'script_chapter_expand',
  'script_selection_expand',
  'script_screenplay_convert',
  'script_polish',
  'script_stress_test',
  'script_storyboard_convert',
  'storyboard_scene_storyline',
  'storyboard_beat_sketch_refine',
  'storyboard_beat_blender_clay',
] as const;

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
 * Episodic drama (剧集) standard 4-view casting portrait pack validated on MiniMax-H3 (V78 Ref2VA):
 * 1. `half_front` (9:16): Master anchor & single-slot workhorse (80% medium/multi-character shots)
 * 2. `closeup` (3:4): High-density facial anchor (paired with `full_front` as the Golden Pair)
 * 3. `full_front` (9:16): Full head-to-toe proportions, skirt/pants & footwear anchor
 * 4. `side_45` (9:16): 45°–60° three-quarter side profile for head-turn / OTS / profile scenes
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

export type PromptOutputFormat = 'json' | 'h3_sections' | 'markdown' | 'plain';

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

export const DEFAULT_VIDEO_TYPE_GUIDANCE: Record<PresetId, VideoTypePromptGuidance> = {
  film: {
    assetGuidance:
      '影视短剧风格适配：强调自然真实的胶片/美剧质感、可跨镜头复用的角色五官与服饰细节、3:1 立体光比与克制写实的皮肤纹理，避免网红滤镜或过度磨皮。',
    videoGuidance:
      'Genre Adaptation (Narrative Film / Drama): Prioritize cinematic blocking, motivated camera movement, subtle micro-expressions, natural skin/fabric texture, and restrained diegetic soundscape suitable for multi-shot narrative continuity.',
    scriptGuidance:
      '影视短剧适配：注重戏剧冲突、潜台词、可视化表演（Show, Don\'t Tell）与严谨的时空连戏逻辑。',
  },
  nature: {
    assetGuidance:
      '风光影像风格适配：强调自然光真实色温、大景深空间透视、气象层次（云雾/水汽/晨昏光影）与原生材质质感，严禁人工棚拍感或过度饱和 HDR。',
    videoGuidance:
      'Genre Adaptation (4K60 Nature / Scenic Documentary): Prioritize ultra-smooth, unhurried aerial/gimbal/time-lapse camera glides, authentic weather and atmospheric depth, zero fabricated characters or dialogue, and rich pure natural environmental soundscapes.',
    scriptGuidance:
      '风光影像适配：突出地理环境、时间与光比变化、运镜轨迹与留白节奏，减少冗余旁白，聚焦高规格视觉奇观。',
  },
  podcast: {
    assetGuidance:
      '播客访谈风格适配：突出自然亲和的演播室/书房人像质感、真实话筒与桌面道具细节、柔和暖调实用灯光与干净不抢戏的景深背景。',
    videoGuidance:
      'Genre Adaptation (Video Podcast / Interview): Keep camera framing steady and conversational (static tripod or ultra-subtle push), natural relaxed hand/shoulder posture while speaking, crisp vocal clarity with warm studio room tone, and N/A for non-diegetic music.',
    scriptGuidance:
      '播客访谈适配：突出话题递进、主持人与嘉宾的真实互动语气、自然停顿与适合穿插 B-Roll 空镜的视觉锚点。',
  },
  vlog: {
    assetGuidance:
      '视频记录 (Vlog) 风格适配：强调真实生活化光影、随性自然的穿搭与日常街景/室内氛围、轻快通透的现代数码摄影色彩，避免过于刻板的棚拍感。',
    videoGuidance:
      'Genre Adaptation (YouTube / Vlog): Favor authentic handheld or smooth gimbal motion, candid natural expressions, lively everyday ambient soundscape, and crisp contemporary daylight/practical lighting.',
    scriptGuidance:
      'Vlog 适配：突出第一人称临场感、轻快叙事节奏、真实生活细节、转场钩子与口播/空镜交替。',
  },
  tutorial: {
    assetGuidance:
      '知识教程风格适配：强调主体清晰可读、干净整洁的桌面/演示背景、均匀明亮的自然布光与专业克制的视觉层次，避免杂乱干扰元素。',
    videoGuidance:
      'Genre Adaptation (Educational / Tutorial): Maintain stable, distraction-free framing, clear deliberate demonstration gestures, even well-lit exposure, and clean studio ambience prioritizing instructional clarity.',
    scriptGuidance:
      '知识教程适配：强调知识点结构清晰、由浅入深、具体案例类比，并明确标注口播旁白与屏幕/图示画面对应关系。',
  },
  ad: {
    assetGuidance:
      '广告创意风格适配：强化商业摄影级高光反射、精致产品/人物材质肌理、高辨识度主视觉构图与干净高级的色彩对比，兼顾 16:9 与 9:16 视觉焦点。',
    videoGuidance:
      'Genre Adaptation (Commercial / Brand Ad): Deliver an immediate visual hook within the first 1–2 seconds, crisp commercial lighting with clean specular highlights, decisive stylized camera choreography, and polished tactile foley.',
    scriptGuidance:
      '广告创意适配：紧扣黄金 3 秒 Hook、痛点共鸣、核心卖点视觉化高光与明确结尾 CTA，节奏紧凑有力。',
  },
};

export const DEFAULT_AGENT_ADAPTERS: Record<AgentCliProvider, string> = {
  dsh: [
    '[Agent CLI Adaptation · DeepSeek (dsh)]',
    '- 输出要求：仅直接输出任务要求的最终内容（JSON / H3 分段 / 正文），严禁输出思考过程、开场白、解释说明或多余的 Markdown 代码块围栏。',
    '- 参考图处理：如文末附带 [ATTACHED_REFERENCE_IMAGE_FILES]，请务必在支持读取文件/看图时先逐张查看真实画面细节；若当前环境无法直接读图，请严格依据文本描述与元信息作答，切勿编造未提供的图片编号或画面元素。',
  ].join('\n'),
  antigravity: [
    '[Agent CLI Adaptation · Antigravity (agy)]',
    '- 视觉核验：当消息包含 [ATTACHED_REFERENCE_IMAGE_FILES] 时，请务必先直接读取并检查每一张本地参考图片（核实真实光影色温、人物外貌服饰、场景地标与是否三视图），以图片真实内容为最高事实依据。',
    '- 纯净输出：在最终回复中仅输出任务要求的标准结果正文，不要附加工具执行过程说明、寒暄语或额外的 Markdown 围栏。',
  ].join('\n'),
  codex: [
    '[Agent CLI Adaptation · Codex (codex)]',
    '- 执行约束：以单轮非交互模式直接产出最终结果，不要询问用户澄清，也不要在输出前后添加解释性注释或代码块围栏。',
    '- 参考图处理：如附带 [ATTACHED_REFERENCE_IMAGE_FILES]，优先读取参考图片核实视觉细节，并严格遵循输出 Schema 与标签编号约束。',
  ].join('\n'),
};

export const PROMPT_WORK_ITEM_CATALOG: Record<PromptWorkItemId, PromptWorkItemDefinition> = {
  asset_portrait_direct: {
    id: 'asset_portrait_direct',
    group: 'asset',
    titleZh: '4K 三区定妆母版 · 面板直出补全',
    titleEn: '4K 3-Zone Casting Sheet · Panel Direct Completion',
    descZh: '一键生成 4K 16:9 三区定妆母版（4:3:3 分区：左 40% 正面胸部以上特写 / 中 30% 全身正面·面部高斯模糊遮罩 / 右 30% 全身背面，正背全身统一等高）时，为每个独立视角面板自动补全单视角纯灰背景、服装与饰品规范，最终自动对齐拼接为单张 3840×2160 4K 16:9 定妆卡。',
    descEn: 'Completes each individual high-res panel (4:3:3 layout: Left 40% Front Chest-Up Close-Up, Center 30% Uniform-Height Full-Body Front with Gaussian-blurred face mask, Right 30% Uniform-Height Full-Body Back) before aligning and stitching into a strict 3-zone 4K 16:9 casting sheet.',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    skipAgentAdapter: true,
    variables: [
      { name: 'aspectRatio', descZh: '当前面板目标画幅（左区特写 3:4，中区全身正面/右区全身背面 9:16）', descEn: 'Panel target aspect ratio', required: true },
      { name: 'viewFramingRule', descZh: '当前分区视角构图与姿态规范', descEn: 'Zone framing & pose rule', required: true },
      { name: 'referencePrefix', descZh: '参考图一致性前缀（人物脸部/服装/饰品参考）', descEn: 'Reference consistency prefix for face/wardrobe/accessories' },
      { name: 'rawPrompt', descZh: '用户输入的人物、服装与饰品设定', descEn: 'User character, wardrobe & accessory description', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '视角与构图强制锁定（{{aspectRatio}} 单人单视角竖屏写实定妆照，严禁在单张画面内生成三视图、多视角拼图或分栏边框）：{{viewFramingRule}}',
      '{{referencePrefix}}人物与造型设定：{{rawPrompt}}。',
      '背景与布光：纯色均匀浅中性灰无缝棚拍背景，无杂物与强烈阴影；大面积柔和漫射棚拍主光与均匀补光，面部、脸颊至颈部明暗过渡平滑柔和、低反差真实电影动态范围，保留自然毛孔雾面肤质与轻盈自然分缕的细发丝，清晰还原服装面料纹理、剪裁褶皱与固定饰品细节，85mm 电影人像镜头光学质感，无塑料光泽与过度磨皮。',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  asset_portrait_text: {
    id: 'asset_portrait_text',
    group: 'asset',
    titleZh: '4K 三区定妆母版 · 设定 AI 强化（文生图）',
    titleEn: '4K 3-Zone Casting Sheet · Character Brief AI Enhance (Text)',
    descZh: '无参考图时点击「AI 强化」，将简短角色想法扩写为统一的人物外貌、发型前后层次、完整上下装前后剪裁、鞋履与饰品（耳饰/腕表/项链/眼镜等）设定，供后续一键生成 4:3:3 4K 三区定妆母版使用。',
    descEn: 'Expands a brief character idea into a cohesive character, front/back hair, wardrobe, footwear, and accessories specification for 4:3:3 4K 3-zone casting sheet generation.',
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
      '你是资深影视选角与造型总监（负责为 4K 16:9 三区人物定妆母版编写统一的角色与服化道设定描述）。',
      '系统随后将根据你输出的 polishedPrompt 自动分别生成「左区(40%)正面胸部以上特写」「中区(30%)全身正面照（成图自动对面部施加高斯模糊遮罩）」「右区(30%)全身背面照」三个高清视角，统一正背面全身高度并按 4:3:3 严格分区拼接为单张 4K 16:9 定妆母版。',
      '因此，你输出的 polishedPrompt 必须是一段**不写死单一景别或单张构图、可在正面胸部特写/全身正面/全身背面三视角间高度一致复用**的完整人物+服装+饰品定妆设定。',
      '',
      '母版规格：{{aspectRatio}}（{{viewFramingRule}}）',
      '{{videoTypeGuidance}}',
      '',
      '【用户输入的人物/服装/饰品需求】',
      '{{rawPrompt}}',
      '',
      '强化要求（必须严格遵守）：',
      '1. 五官与发型妆容：清晰刻画年龄段、脸型骨相、眉眼特征与瞳色、鼻唇比例、自然雾面肤质、完整发型长度/分缝/卷度/发色（含背影垂坠长度，便于右区全身背面保持一致）与克制写实妆容。',
      '2. 完整服装与前后剪裁：明确写出上装（领型、袖长、面料纹理、颜色及背部收腰/廓形）、下装（裙型/裤型、腰线、长度、材质）以及协调鞋履（明确鞋型、材质与贴合脚型细节，供中区正面与右区背面全身照使用），确保跨视角完全一致。',
      '3. 体态气质与手足品质：自然融入舒展挺拔的影视演员体态描述（沉肩开背、修长颈肩线、匀称修长的身形比例），保持双手空手放松且手型纤细优雅、五指自然分明，腿部脚踝修长稳实（若为凉鞋或赤足设定则强调双足洁净修长、五趾自然美观）。',
      '4. 饰品与固定配饰：若用户指定了耳饰、项链、腕表、眼镜、胸针、腰带等饰品，必须精准保留材质、款式与佩戴位置（如左手腕细带金表、珍珠小耳坠）；若未指定则保持克制自然，严禁添加手持杂物（手机/文件/包）。',
      '5. 禁止写入“三视图”“分栏”“背景场景”“具体景别（如特写/远景/背面）”或“夸张动作”，保持纯人物与服化道设定，便于三区引擎按各自视角稳定渲染。',
      '6. 语言自然克制、画面感强，严禁堆砌“8k、杰作、超高清”等无效标签词。',
      '7. polishedPrompt 输出语言与用户输入保持一致（默认{{outputLanguage}}），字数 100–240 字；negativePrompt 必须精准排除三视图分栏、杂乱背景、塑料肤质、手持杂物、僵硬体态、比例失调、畸形手掌/多指粘连与畸形脚掌/多趾/脚踝扭曲（30–90 字）。',
      '',
      '请严格输出一个合法 JSON 对象（不要输出额外说明或 Markdown 代码块）：',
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
    titleZh: '4K 三区定妆母版 · 参考图融合 AI 强化（含服装/饰品）',
    titleEn: '4K 3-Zone Casting Sheet · Reference Fusion AI Enhance',
    descZh: '附带人物/服装/饰品参考图（图1..图N）点击「AI 强化」时调用，精准梳理各参考图的角色身份、服装款式与饰品锚点，供一键生成 4:3:3 4K 三区定妆母版跨三视角稳定继承。',
    descEn: 'Fuses face, wardrobe, and accessory references (图1..图N) into a cohesive specification for 4:3:3 4K 3-zone casting sheet generation.',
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
      '你是资深影视选角与服化道总监（Stage 2：多参考图融合为 4K 16:9 三区人物定妆母版统一设定）。',
      '系统随后将基于你的 polishedPrompt 与参考图，自动依次生成「左区(40%)正面胸部以上特写」「中区(30%)全身正面照（成图自动对面部施加高斯模糊遮罩）」「右区(30%)全身背面照」三个独立视角，统一正背面全身高度并按 4:3:3 严格分区拼接为单张 4K 16:9 定妆母版。',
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
      '融合重构铁律（必须严格遵守）：',
      '1. 必须在 polishedPrompt 中明确使用「图1」至「图{{referenceCount}}」指代对应参考图职责（例如：保持图1人物五官骨相与发型，身穿图2大衣/衬衫，佩戴图3耳饰/腕表/眼镜），严禁编造不存在的图片编号。',
      '2. 明确拆解四大维度并补齐缺失细节：① 人物身份与发型妆容（含头发长度与背面垂坠形态）；② 舒展挺拔的自然体态与匀称修长的身形比例（沉肩开背、手型纤细五指分明、脚踝修长稳实）；③ 完整上下装前后剪裁、面料色彩与协调鞋履（鞋型端正贴合脚型，若凉鞋/赤足则强调双足洁净美观五趾自然）；④ 耳饰、项链、腕表、眼镜、腰带等固定饰品及佩戴位置。',
      '3. 强制声明舍弃参考图原有杂乱场景背景、强环境色偏与多格三视图布局，但不要在 polishedPrompt 中写死单一景别（如“仅特写”或“仅背面”），以便后续三区视角引擎稳定生成正面胸部特写、全身正面与全身背面。',
      '4. 语言自然克制、画面感强，严禁堆砌“8k、杰作、超高清”等无效标签词。',
      '5. polishedPrompt 输出语言与用户输入保持一致（默认{{outputLanguage}}），字数 100–250 字；negativePrompt 必须精准排除三视图分栏、杂乱背景、塑料肤质、手持杂物、僵硬体态、比例失调、畸形手掌/多指粘连与畸形脚掌/多趾/脚踝扭曲（30–90 字）。',
      '',
      '请严格输出一个合法 JSON 对象（不要输出额外说明或 Markdown 代码块）：',
      '{',
      '  "intentAnalysis": "2-3句简明融合策略（说明各参考图分别锁定了人物、服装还是饰品，以及补全了哪些细节）",',
      '  "referenceBreakdown": [',
      '    { "ref": "图1", "summary": "提取并采纳的核心人物/服装/饰品特征（20-45字）" }',
      '  ],',
      '  "polishedPrompt": "融合图1..图N的完整人物+服装+饰品定妆设定描述",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  asset_scene_sketch: {
    id: 'asset_scene_sketch',
    group: 'asset',
    titleZh: '场景素描图 · 建筑线稿编译',
    titleEn: 'Scene Concept Sketch · Architectural Line-Art',
    descZh: '将从剧情提取的场景空间设定编译为纯黑白建筑手绘概念素描图（无人物、清晰透视与陈设结构），便于后续作为图生图参考生成写实空白场景。',
    descEn: 'Compiles a structured scene concept into a character-free monochrome architectural perspective sketch for downstream scene generation.',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: false,
    skipAgentAdapter: true,
    variables: [
      { name: 'aspectRatio', descZh: '目标画幅（默认 16:9）', descEn: 'Target aspect ratio', required: true },
      { name: 'sceneName', descZh: '场景名称', descEn: 'Scene name', required: true },
      { name: 'sketchPrompt', descZh: '场景空间、建筑风格、陈设布局与透视构图描述', descEn: 'Scene space, architecture, furniture & perspective description', required: true },
      { name: 'cameraComposition', descZh: '透视机位与构图线索（可选）', descEn: 'Perspective & composition hint (optional)' },
      { name: 'lightingHint', descZh: '明暗体块与主光方向参考（可选）', descEn: 'Shading & key light direction hint (optional)' },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '【影视美术概念设计 · 纯黑白建筑与空间透视素描图（{{aspectRatio}} · 绝对无人物空景）】',
      '场景主题：{{sceneName}}。',
      '空间结构与陈设布局：{{sketchPrompt}}。',
      '{{cameraComposition}}',
      '{{lightingHint}}',
      '绘制规范：专业影视美术指导级黑白铅笔与细针管笔概念素描（Architectural Concept Sketch / Monochrome Graphite & Fine Ink Line-Art），绘制于干净浅米白/纯白素描纸面；严格准确的建筑两点/一点透视线、清晰的空间纵深前中后景层次、精准的家具/门窗/器物几何比例，仅以干净的黑白灰明暗排线（Cross-Hatching）与柔和铅笔素描体块交代主光方向和空间体积感；画面完全无人、无任何文字标注、无尺寸线、无色彩填充、无杂乱边框，专为下游图生图转化写实电影空景提供精准构图锚点。',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  asset_character_clay: {
    id: 'asset_character_clay',
    group: 'asset',
    titleZh: '人物白模 · 中性灰黏土素模编译',
    titleEn: 'Character Clay Model · Neutral-Grey Sculpt Render',
    descZh: '将从剧情提取的人物骨相、体型、发型轮廓与服装廓形编译为中性灰/纯白黏土雕塑白模（Clay Render），去除色彩花纹干扰，便于后续作为参考图一键生成定妆照。',
    descEn: 'Compiles a character blueprint into a neutral-grey matte clay sculpture render (Clay Render) locking anatomy, hair, and wardrobe silhouette for downstream casting sheets.',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    skipAgentAdapter: true,
    variables: [
      { name: 'aspectRatio', descZh: '当前画面目标画幅（单张 9:16，或三视图各区 3:4 / 9:16）', descEn: 'Target aspect ratio', required: true },
      { name: 'viewFramingRule', descZh: '视角构图与姿态规范', descEn: 'View framing & pose rule', required: true },
      { name: 'referencePrefix', descZh: '多视角参考一致性前缀（单张时为空）', descEn: 'Reference consistency prefix (empty for single view)' },
      { name: 'characterName', descZh: '角色名称', descEn: 'Character name', required: true },
      { name: 'clayPrompt', descZh: '角色体型比例、骨相轮廓、发型大块面与服装廓形描述', descEn: 'Character proportions, facial structure, hair & garment silhouette', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '【影视角色概念雕塑 · 纯中性浅灰哑光黏土白模渲染（{{aspectRatio}} · Clay Render / Untextured 3D Sculpt Maquette）】',
      '视角与构图锁定（单人单视角，严禁单图内生成多格分栏或文字）：{{viewFramingRule}}',
      '{{referencePrefix}}角色名称：{{characterName}}。体态、骨相与服饰廓形设定：{{clayPrompt}}。',
      '材质与布光铁律：全身（皮肤、五官、头发体块、所有衣物褶皱、鞋履与配饰）统一覆盖**纯色无纹理的中性浅灰/象牙白哑光 ZBrush 黏土/石膏雕塑材质（Uniform Matte Neutral Light-Grey Clay / Sculpting Maquette）**，零肤色染色、零彩妆、零布料花纹色彩、零金属反光；置于纯色均匀浅灰无缝影棚背景，采用柔和均匀的 3D 影棚漫射白光与细腻环境光遮蔽（Ambient Occlusion），清晰立体呈现头身比例、面部骨相起伏、发型大块面层次、衣物版型轮廓与自然垂坠褶皱，专为下游定妆资产提供干净精准的造型结构锚点。',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  asset_concept_derive: {
    id: 'asset_concept_derive',
    group: 'asset',
    titleZh: '素描/白模转正式资产 · 派生提示词模板',
    titleEn: 'Concept-to-Final Asset Derivation Template',
    descZh: '从「场景素描图」一键生成正式「空白场景」，或从「人物白模」一键生成正式「定妆照」时，自动预填在生成侧栏中的图生图转化指令。',
    descEn: 'Pre-filled img2img derivation prompt when turning a scene sketch into a realistic blank scene or a character clay model into a full casting portrait.',
    outputFormat: 'plain',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    skipAgentAdapter: true,
    variables: [
      { name: 'targetTypeLabel', descZh: '目标资产类型说明（空白场景 / 人物定妆照）', descEn: 'Target asset type description', required: true },
      { name: 'sourceTitle', descZh: '上游素描或白模资产标题', descEn: 'Source sketch or clay model title', required: true },
      { name: 'deriveRule', descZh: '结构继承与写实转化规范', descEn: 'Structural lock & realistic rendering rule', required: true },
      { name: 'sourceSummary', descZh: '原始剧情/造型补充说明（可选）', descEn: 'Original story or styling notes (optional)' },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
    ],
    defaultTemplate: [
      '严格以图1（{{sourceTitle}}）作为绝对构图与造型结构锚点，将其转化为电影级写实「{{targetTypeLabel}}」：',
      '{{deriveRule}}',
      '{{sourceSummary}}',
      '{{videoTypeGuidance}}',
    ].join('\n'),
  },

  asset_ref_reverse: {
    id: 'asset_ref_reverse',
    group: 'asset',
    titleZh: '参考图视觉反推（Stage 1）',
    titleEn: 'Reference Image Reverse-Prompt (Stage 1)',
    descZh: '在资产/人物参考图生成优化的第一阶段，读取已附加的本地参考图并提取结构化视觉特征与反推描述。',
    descEn: 'Stage 1 of asset prompt optimization: inspects attached reference images and extracts structured visual reverse-prompts.',
    outputFormat: 'json',
    guidanceDomain: 'none',
    usesReferenceImages: true,
    variables: [
      { name: 'refList', descZh: '参考图编号与文件名清单', descEn: 'Numbered reference image list', required: true },
      { name: 'outputLanguage', descZh: '输出语言（简体中文 / English）', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视视觉总监与图像反推提示词专家（Stage 1：参考图视觉反推）。',
      '请先读取文末 [ATTACHED_REFERENCE_IMAGE_FILES] 中列出的本地参考图文件，对每一张参考图进行精确的视觉反推分析。',
      '',
      '参考图清单：',
      '{{refList}}',
      '',
      '请对每张图提取以下信息：',
      '1. 主体外观与关键特征（人物五官/年龄/发型/服饰材质配色，或场景建筑/道具结构）',
      '2. 景别、机位角度与空间构图',
      '3. 主光方向、色温、影调对比与整体色彩基调',
      '4. 一段精炼、可直接复用的画面反推提示词（reversePrompt）',
      '',
      '输出语言：{{outputLanguage}}。',
      '请严格输出一个合法 JSON 对象（不要输出任何额外解释或 Markdown 围栏），结构如下：',
      '{',
      '  "items": [',
      '    {',
      '      "ref": "图1",',
      '      "summary": "25-60字核心视觉特征摘要",',
      '      "reversePrompt": "60-150字精准画面反推描述"',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  },

  asset_ref_synthesis: {
    id: 'asset_ref_synthesis',
    group: 'asset',
    titleZh: '参考图生图提示词重构（Stage 2）',
    titleEn: 'Reference Image-to-Image Prompt Synthesis (Stage 2)',
    descZh: '用于人物参考图、定妆照、场景与道具参考生图（Qwen-Image 2.1）：综合参考图反推结果与用户需求，输出防贴片、控光影的高质量提示词。',
    descEn: 'Synthesizes reference reverse-prompts and user intent into a production-ready Qwen-Image 2.1 reference image prompt.',
    outputFormat: 'json',
    guidanceDomain: 'asset',
    usesReferenceImages: true,
    variables: [
      { name: 'aspectRatio', descZh: '目标画幅（如 16:9 / 9:16）', descEn: 'Target aspect ratio', required: true },
      { name: 'categoryHint', descZh: '资产分类要求（人物/定妆/服装/道具/场景等）', descEn: 'Asset category guidance', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型视觉风格适配（可选）', descEn: 'Video type visual guidance (optional)' },
      { name: 'reverseSection', descZh: 'Stage 1 参考图反推分析正文', descEn: 'Stage 1 reverse-prompt analysis', required: true },
      { name: 'rawPrompt', descZh: '用户自然语言生图需求', descEn: 'User raw natural-language prompt', required: true },
      { name: 'referenceCount', descZh: '已附加参考图数量', descEn: 'Number of attached references', required: true },
      { name: 'outputLanguage', descZh: '输出语言（简体中文 / English）', descEn: 'Target output language', required: true },
    ],
    defaultTemplate: [
      '你是资深影视摄影指导与 Qwen-Image 2.1 参考图生图提示词总架构师（Stage 2：综合分析与提示词重构）。',
      '请结合下方「参考图反推结果」与「用户的自然语言新需求」，深度分析用户意图，补全电影级视听细节，生成最终高质量生图提示词。',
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
      '重构铁律：',
      '1. 必须在 polishedPrompt 中明确使用「图1」至「图{{referenceCount}}」指代对应参考图，严禁编造不存在的图片编号。',
      '2. 明确区分「必须严格保留的一致性锚点」（如参考图的人物五官/发型/关键结构/主体材质）与「根据新需求重构的变化项」（如新动作、新服装、新场景、新光影、新景别与氛围）。',
      '3. 若用户需求表述较口语化或简略，主动补全合理的摄影机位、光线方向（主光/轮廓光/环境反光）、表面材质肌理与电影色彩层次，使成图稳定高质。',
      '4. 美剧播映级光影与曝光铁律（除非用户明确要求极端暗调或高调）：白天室内采用约 3:1 电影光比、标准中间调曝光与干净微暖白平衡（人物面部受光清晰立体、暗面细节可读、背景略暗约 1 档，避免过曝发白或死黑欠曝）；夜间室内必须布置真实点亮的实用光源（吊灯/落地灯/台灯/灯带）照亮人物与环境层次，暗部扎实但绝不漆黑一团；若涉及首尾帧道具位移（如端起桌上杯子、放下手中笔），必须明确说明原位置已空出，严禁同一道具在原位与手中同时重复出现。',
      '5. 严防人物与背景「生硬叠加 / 抠图贴片感」（当同时引用人物参考图与空镜场景参考图时必须遵守）：严禁直接沿用广角空镜的正面平铺构图把人物硬贴在前景正中！必须声明仅复用场景参考图的装修材质、家具风格与光影基调，并重新架设统一焦段的电影机位（如 50mm/85mm 斜侧 45° 中近景），主动加入：① 前景虚化遮挡元素（过肩/桌角/杯子/灯罩边缘）建立前后景纵深；② 人物手臂/身体在桌面或沙发靠垫上的真实接触阴影与压痕褶皱；③ 来自同一光源方向的发丝/肩部环境光包裹（light wrap）与统一的光学浅景深过渡。',
      '6. 人物体态与手足解剖铁律（凡画面包含人物时必须遵守）：塑造自然舒展、重心真实且富有演员气质的优雅体态（沉肩挺背、头身与肢体比例真实协调，避免僵硬摆拍、含胸驼背或肢体比例失调）；凡画面露出手部，明确刻画松弛自然的动作与纤细美观的手型（五指根根分明、指节比例精准、指甲干净自然、手腕柔顺，抓握/轻搭/垂落符合物理接触逻辑）；凡画面露出脚部或鞋履，确保双脚稳实踩地并带柔和地面接触阴影、脚踝纤细笔直、鞋型左右对称端正（若露趾或赤足，则双足洁净修长、五趾分明比例精准、足弓线条优美自然）。',
      '7. 语言自然克制、画面感强，严禁堆砌“8k、杰作、超高清、最佳画质”等无效标签词。',
      '8. polishedPrompt 输出语言与用户输入保持一致（默认{{outputLanguage}}），字数 90–280 字；同时给出针对本画面定制的 negativePrompt（25–80 字，凡含人物必须排除僵硬体态、比例失调、畸形手掌/多指粘连、畸形脚掌/多趾/脚踝扭曲与悬空脚部）。',
      '',
      '请严格输出一个合法 JSON 对象（不要输出额外说明或 Markdown 代码块）：',
      '{',
      '  "intentAnalysis": "2-3句简明需求分析与强化策略（说明保留了什么、重构了什么、补充了哪些光影/构图细节）",',
      '  "referenceBreakdown": [',
      '    { "ref": "图1", "summary": "提取并采纳的核心参考特征（20-45字）" }',
      '  ],',
      '  "polishedPrompt": "最终可直接用于生图的高质量完整提示词",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  asset_text_optimize: {
    id: 'asset_text_optimize',
    group: 'asset',
    titleZh: '文生图提示词强化',
    titleEn: 'Text-to-Image Prompt Enhancement',
    descZh: '无参考图时用于人物定妆照、场景空镜、道具资产的文生图（Qwen-Image 2.1）提示词强化。',
    descEn: 'Enhances natural-language descriptions into cinematic Qwen-Image 2.1 text-to-image prompts.',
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
      '你是资深影视摄影指导与 Qwen-Image 2.1 文生图提示词架构师。',
      '用户给出了自然语言描述，请你先分析其真实视觉意图与缺失的画面维度，再重构为具象、电影感强、可直接高质量出图的专业提示词。',
      '',
      '目标画幅：{{aspectRatio}}',
      '资产类型要求：{{categoryHint}}',
      '{{videoTypeGuidance}}',
      '',
      '【用户自然语言需求】',
      '{{rawPrompt}}',
      '',
      '强化要求：',
      '1. 深入补全主体形态/材质细节、景别与构图（适配目标画幅）、主光/轮廓光/环境光方向、空间景深与空气感、电影色板与情绪氛围。',
      '2. 忠实于用户原意，不擅自篡改核心设定，只做合理的影视级具象化强化。',
      '3. 美剧播映级光影与曝光铁律（除非用户明确要求极端风格）：白天室内采用自然漫射侧天光 + 柔和环境补光（约 3:1 电影光比、标准中间调曝光、干净微暖白平衡，绝不过曝发白或欠曝发黑）；夜间室内必须明确点亮真实实用光源（吊灯/落地灯/台灯等）照亮主体面部与室内层次，暗部扎实可读不死黑，并与窗外冷蓝夜色形成自然冷暖呼应。',
      '4. 人物体态与手足解剖铁律（凡画面包含人物时必须遵守）：塑造自然舒展、重心真实且富有电影感的优雅体态（沉肩挺背、颈肩线条修长、头身与肢体比例真实协调，避免僵硬站姿或含胸驼背）；凡画面露出手部，明确刻画松弛自然的手势与纤细美观的手型（五指根根分明、指节比例精准、指甲干净自然、手腕线条流畅）；凡画面露出脚部或鞋履，确保双脚稳实贴地并带真实地面接触阴影、脚踝纤细笔直、鞋型左右对称端正（若露趾或赤足，则双足洁净修长、五趾分明比例精准、足弓线条优美自然）。',
      '5. 语言自然克制、逻辑连贯，严禁堆砌“8k、杰作、超高清、最佳画质”等无效标签词。',
      '6. polishedPrompt 输出语言与用户输入保持一致（默认{{outputLanguage}}），字数 90–280 字；同时给出针对本画面定制的 negativePrompt（25–80 字，凡含人物必须排除僵硬体态、比例失调、畸形手掌/多指粘连、畸形脚掌/多趾/脚踝扭曲与悬空脚部）。',
      '',
      '请严格输出一个合法 JSON 对象（不要输出额外说明或 Markdown 代码块）：',
      '{',
      '  "intentAnalysis": "2-3句简明需求分析与视觉强化说明",',
      '  "referenceBreakdown": [],',
      '  "polishedPrompt": "最终高质量完整生图提示词",',
      '  "negativePrompt": "精准负向排除词"',
      '}',
    ].join('\n'),
  },

  video_h3_ingredients: {
    id: 'video_h3_ingredients',
    group: 'video',
    titleZh: '参考生视频提示词优化（H3 Ref2VA）',
    titleEn: 'Reference-to-Video Prompt Optimizer (H3 Ref2VA)',
    descZh: '将镜头简报与绑定的角色/场景/道具参考图重构为电影级 MiniMax-H3 六段式参考生视频提示词。',
    descEn: 'Transforms shot brief and bound references into a production-ready 6-section MiniMax-H3 Ref2VA prompt.',
    outputFormat: 'h3_sections',
    guidanceDomain: 'video',
    usesReferenceImages: true,
    variables: [
      { name: 'contextBlock', descZh: '项目/剧情/前后镜/镜头参数与参考图清单', descEn: 'Project, story, neighbor shots, parameters & references', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型运镜与声景适配（可选）', descEn: 'Video type cinematography guidance (optional)' },
      { name: 'turnaroundRule', descZh: '三视图自动清理/服饰一致性规则', descEn: 'Turnaround sheet cleanup & wardrobe consistency rule', required: true },
      { name: 'pacingGuide', descZh: '基于镜头时长的运动节奏分配建议', descEn: 'Duration-aware kinematic pacing budget', required: true },
      { name: 'safeDurationPadded', descZh: '目标时长两位数（如 08）', descEn: 'Zero-padded target duration in seconds', required: true },
      { name: 'timelineSkeleton', descZh: '逐秒时间轴骨架（0.00-1.00s ...）', descEn: 'Second-by-second timeline skeleton', required: true },
      { name: 'musicRule', descZh: '配乐规则（按是否含对白/显式配乐动态决定）', descEn: 'Dynamic non-diegetic music rule', required: true },
    ],
    defaultTemplate: [
      'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (Ref2VA) Omni-Modal Prompt Architect.',
      'Your task is to inspect the bound reference images (if attached in `[ATTACHED_REFERENCE_IMAGE_FILES]`), understand the user draft prompt and story context below, and rewrite/elevate the shot into a cinema-grade, artifact-free, production-ready MiniMax-H3 Full-Reference (Ref2VA) prompt.',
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
      '   - In MiniMax-H3 Ref2VA, the bound scene reference `<Picture N>` strongly locks lighting, color temperature, and layout. Harmonize color temperature and landmarks with `<Picture N>` — NEVER impose conflicting exterior weather/color palettes from unrelated scenes unless explicitly instructed to relight.',
      '   - Soft Cinema Lighting & Natural Skin/Hair (PREVENT PLASTIC CG LOOK, CLUMPED HAIR & HARSH SHADOWS): Always describe **broad, soft, diffused ambient fill light with smooth, gradual highlight-to-shadow tonal roll-off across the face, cheeks, jaw, and neck, keeping open natural shadow detail and low-contrast photographic dynamic range** (NEVER harsh chiaroscuro, abrupt shadow cutoffs, or HDR over-contrast). Describe skin as natural matte photographic texture with fine pores, and hair as **soft, airy, naturally separated fine individual strands** (NEVER use plastic/glossy buzzwords like "luminous skin", "pearlescent sheen", or stacked "glowing" adjectives).',
      '   - Spatial Anchoring: Whenever the user specifies left/right placement or furniture interaction (e.g., "坐在沙发左边", "指另一边", "站在沙发前"), lock BOTH screen-space coordinates (`screen-left third`, `screen-right half`) AND 1–2 key visible landmarks from the scene reference (e.g., "in front of the left blue pillow, leaving the right seat open").',
      '   - Stay Concise (~280–420 words total): Because `<Picture N>` already supplies background props visually, keep each `<Subject N>` definition focused to 2–3 tight sentences and each 1-second beat to 1–2 crisp sentences. Over-listing every tiny background object dilutes character facial/hair fidelity.',
      '2. Language & Tag Fidelity (`<Picture N>` / `<Subject N>`):',
      '   - Write all 6 section bodies in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
      '   - In `subject_definitions:`, map each bound `<Picture N>` to a unique `<Subject N>` (one person/location/prop per `<Subject N>`). Explicitly lock exact person count when characters appear (e.g., "EXACTLY ONE PERSON appears in the entire shot. Zero background extras, bystanders, or duplicate figures.").',
      '{{turnaroundRule}}',
      '   - Never invent `<Picture N>` numbers beyond the Bound Reference Assets list.',
      '   - In `retention_analysis:`, list one line per tag using official H3 retention values (`fully_preserved`, `partially_preserved`, `attribute_transfer`, `weak_reference`; audio: `fully_copy`, `partially_copy`, `reference`). Characters and primary scene references MUST be `fully_preserved`.',
      '3. Anti-Artifact Hand Proportion, Prop & Anatomy Guardrails (CRITICAL FOR 8-STEP H3):',
      '   - Unless a handheld prop is explicitly scripted, mention ONCE in `subject_definitions:` that her/his **slender, naturally proportioned hands are completely empty (no phone, remote, bag, or dark object)** — do NOT obsessively repeat hand/finger/watch descriptions in every single second, as over-attending to hands in medium shots causes oversized, heavy-looking hands.',
      '   - Keep seated posture upright and relaxed (never leaning forward with hands pushed toward the lens on top of the front knees, which magnifies hand size in perspective). Use one brief, gentle, open-palm inviting gesture at waist/chest distance, then let hands rest loosely and naturally back near the hips/mid-thigh without overlapping or stacking fingers.',
      '   - When the user specifies subtle body turning (e.g. "微微侧身"), choreograph an unmistakable 25–35° oblique shoulder-and-hip pivot with natural weight transfer rather than a stiff straight-backward sit.',
      '4. `summary:`: Open with `[reference generation]` (add `+ audio reference` if `<Audio 1>` exists). Give a tight 1–2 sentence overview matching the true lighting and composition of the bound references.',
      '5. `detailed_description:` — Film-Grade Craft + Realistic Kinematic Timeline:',
      '   - Open with 2–3 sentences establishing exact photographic realism: lens focal length & natural optical depth, physical lighting matching the bound scene reference, real textures, and exact initial screen-space placement with comfortable foreground clearance.',
      '   - Camera Choreography: Design ONE cohesive, motivated primary camera movement per `[Shot N]` (movement type + amplitude + speed + start-to-end framing). Never combine conflicting camera moves. For static shots requested by the user, keep camera locked off.',
      '   - Pacing Discipline:\n{{pacingGuide}}',
      '   - Include a strict SECOND-BY-SECOND TIMELINE covering EVERY second from 0.00s to the exact target duration:',
      '     [Single Continuous Take | 00:00.000-00:{{safeDurationPadded}}.000] (or matching [Shot N] anchors)',
      '{{timelineSkeleton}}',
      '   - Every 1-second row MUST specify concrete, observable physical details: posture/weight shift, clean empty-hand trajectory, gaze direction, breathing/blink, fabric/light interaction, camera progression, and natural diegetic sound.',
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
    titleZh: '首尾帧生视频提示词优化（H3 FL2VA / I2VA）',
    titleEn: 'Frame-Aligned Video Prompt Optimizer (H3 FL2VA / I2VA)',
    descZh: '根据首帧/尾帧图片与剧情上下文，生成严格帧对齐的 MiniMax-H3 三段式视频提示词。',
    descEn: 'Generates frame-aligned MiniMax-H3 FL2VA/I2VA/L2VA/T2VA prompts from bound start/end frames and shot context.',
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
      'Your task is to inspect the attached start/end frame image(s) (if provided in `[ATTACHED_REFERENCE_IMAGE_FILES]`), understand the story and dramatic subtext below, and rewrite/elevate the shot into a cinema-grade, artifact-free MiniMax-H3 Frame-Aligned video prompt.',
      '',
      '{{contextBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '=== MANDATORY MINIMAX-H3 FRAME-ALIGNED FORMAT SPECIFICATION ===',
      '{{alignmentHeaderRule}}',
      '',
      'Then output ONLY these 3 sections in exact order, each header on its own line ending with an English colon (`:`):',
      '',
      'integrated_multimodal_description:',
      'overall_soundscape:',
      'non_diegetic_music:',
      '',
      '=== CINEMATIC & H3 QUALITY-OPTIMIZATION RULES ===',
      '1. Visual Grounding, Soft Optical Tone & Language:',
      '   - If `[ATTACHED_REFERENCE_IMAGE_FILES]` are provided, INSPECT EVERY ATTACHED FRAME IMAGE BEFORE WRITING. Match exact lighting direction, color temperature, wardrobe, props, and framing to the real frame image(s).',
      '   - Soft Cinema Lighting & Natural Skin/Hair (PREVENT PLASTIC CG LOOK, OVERSHARPENING & CRISPY HAIR): Describe natural diffused photographic lighting with smooth highlight-to-shadow roll-off, authentic matte skin texture with subtle pores, and soft airy naturally separated individual hair strands — avoid harsh digital sharpness, HDR over-contrast, or glossy/waxy skin buzzwords.',
      '   - Write cinematography, lighting, motion, and soundscape in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
      '2. Frame Anchoring, Anti-Artifact Guardrails & Trajectory:',
      '   - Start frame `<Picture 1>` MUST match 0.00s exactly (lighting, lens, costume, spatial position).',
      '   - End frame (if bound) MUST be reached smoothly and organically without arriving prematurely; keep hands empty unless a prop is visible/scripted, and avoid intricate hand-over-hand overlaps that cause finger distortion.',
      '   - Default to a single continuous shot `[Shot 1]`. Do NOT include `subject_definitions:`, `retention_analysis:`, `<Subject N>`, or `negative:` sections in Frame mode.',
      '3. Film-Grade Detail, Camera Choreography & Realistic Pacing:',
      '   - Open `[Shot 1]` with concrete photographic realism matching the frame image(s) and ONE cohesive, motivated primary camera move.',
      '   - Pacing Discipline:\n{{pacingGuide}}',
      '4. Strict Second-by-Second Timeline:',
      '   - Inside `integrated_multimodal_description:`, after the opening `[Shot 1]` setup paragraph, write a continuous second-by-second timeline covering EVERY second from 0.00s to the exact target duration:',
      '{{timelineSkeleton}}',
      '   - Every 1-second row MUST describe observable physical action (initiation, contact, motion, settle), gaze/micro-expressions, lighting/atmosphere, camera progression, and natural diegetic sound.',
      '5. Dialogue & Audio Balance (CRITICAL FOR H3):',
      '   - ONLY include spoken dialogue if explicitly present in the shot brief/draft/dialogue field. Assign speaker ID `(S1)`/`(S2)` and wrap exact original-language words in `<d>[中文] 原话</d>` ONCE inside the middle window, keeping 0.00-1.00s and the closing settle hold silent. Describe vocal delivery as soft, natural indoor conversational volume smoothly balanced with room ambience.',
      '   - For SILENT shots: never include `<d>` or `(S1)` and never repeat negative speech words ("no dialogue", "not speaking") that trigger phantom speech.',
      '6. `overall_soundscape:`: 1–3 grounded English sentences of natural, steady, softly present environmental ambience & gentle physical foley (avoid extreme-silence wording that drops the floor to dead silence before speech; never write `N/A` or `no sound`).',
      '{{frameMusicRule}}',
      '8. NO negative prompt section, NO resolution/FPS/model names, NO explanations, NO Markdown code fences. Output ONLY the exact alignment header (when frames exist) + blank line + 3 raw sections.',
    ].join('\n'),
  },

  script_story_bible: {
    id: 'script_story_bible',
    group: 'script',
    titleZh: '故事圣经提炼',
    titleEn: 'Story Bible Extraction',
    descZh: '从导入的小说或素材文本节选中自动提炼核心梗概、视觉风格、主要角色与世界观设定。',
    descEn: 'Extracts logline, visual style notes, character roster, and world notes from source text.',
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
      '你是专业影视策划与剧本统筹。请阅读以下小说/文本节选，提炼出结构化的「故事圣经」。',
      '',
      '项目标题：{{projectTitle}}',
      '',
      '视频类型：{{videoTypeLabel}}',
      '{{videoTypeGuidance}}',
      '',
      '原文节选：',
      '{{excerptText}}',
      '',
      '---',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出任何解释文字），格式如下：',
      '{',
      '  "logline": "1-2句话概括核心冲突与主线",',
      '  "styleNotes": "推荐的视觉基调、色调光影与叙事氛围关键词",',
      '  "charactersNote": "主要角色清单（姓名、身份、性格、外形特征，每行一个）",',
      '  "worldNotes": "核心场景、时代背景或关键设定"',
      '}',
    ].join('\n'),
  },

  script_extract_visual_plan: {
    id: 'script_extract_visual_plan',
    group: 'script',
    titleZh: '剧情提取场景素描与人物白模清单',
    titleEn: 'Extract Scene Sketches & Character Clay Models from Story',
    descZh: '从剧情正文、剧本与全局设定中自动提取需要前期定型的核心场景（用于生成黑白建筑素描图）与主要人物（用于生成中性灰黏土白模），输出结构化 JSON 清单。',
    descEn: 'Extracts core locations (for architectural concept sketches) and key characters (for neutral-grey clay models) from story, screenplay, and story bible as structured JSON.',
    outputFormat: 'json',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectTitle', descZh: '项目标题', descEn: 'Project title', required: true },
      { name: 'videoTypeLabel', descZh: '题材预设名称', descEn: 'Video preset label', required: true },
      { name: 'bibleBlock', descZh: '全局故事圣经内容（可选）', descEn: 'Global story bible block (optional)' },
      { name: 'storyText', descZh: '所选章节的剧情或剧本正文', descEn: 'Selected chapters story/screenplay text', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型适配说明（可选）', descEn: 'Video type guidance (optional)' },
    ],
    defaultTemplate: [
      '你是资深影视美术指导与概念设计总监。请仔细阅读以下项目剧情/剧本资料，为前期视觉资产筹备提取「核心场景素描清单」与「主要人物白模清单」。',
      '这些清单将分别用于生成：① **黑白建筑/空间透视素描图**（作为后续生成写实空白场景的结构锚点）；② **中性灰哑光黏土人物白模**（作为后续生成角色定妆照的体态、骨相与服饰轮廓锚点）。',
      '',
      '项目名称：{{projectTitle}} · 题材：{{videoTypeLabel}}',
      '{{videoTypeGuidance}}',
      '{{bibleBlock}}',
      '',
      '【剧情与剧本正文】',
      '{{storyText}}',
      '',
      '提取与编写规范（必须严格遵守）：',
      '1. **去重合并**：同一地点在不同场次反复出现时合并为一个核心场景；同一人物只提取一条主白模设定（若无明确人物如纯风光片，characters 可为空数组）。',
      '2. **场景素描（scenes）规范**：',
      '   - 聚焦空间结构、建筑年代风格、门窗楼梯、核心家具陈设、前中后景透视关系与主光方向；',
      '   - `sketchPrompt` 必须写成适合黑白概念素描的具象空间描述（60–160 字），**严禁包含任何人物、对话、情绪剧情或具体色彩词**，仅刻画建筑空间、物件摆设与构图透视。',
      '   - 建议提取 1–8 个最核心、最具辨识度的主要场景。',
      '3. **人物白模（characters）规范**：',
      '   - 区分 `roleTier`：核心主角/高频出场人物填 `"lead"`（默认推荐生成 4K 三视图白模），配角/次要人物填 `"supporting"`（默认推荐生成单张全身白模）；',
      '   - 聚焦身高头身比、肩宽腰臀体型、脸型五官骨相起伏、发型轮廓发长体块、核心上下装与鞋履剪裁廓形（褶皱与版型）；',
      '   - `clayPrompt` 必须写成适合纯灰/白黏土雕塑白模的造型结构描述（60–160 字），**严禁写肤色、彩妆色、布料花色颜色、环境背景或手持杂物**，聚焦三维体块、体态与服饰版型。',
      '   - 建议提取 0–8 个核心出场人物。',
      '4. 请严格输出一个合法 JSON 对象，不要输出任何解释或 Markdown 围栏：',
      '{',
      '  "scenes": [',
      '    {',
      '      "key": "scene_01",',
      '      "name": "简练场景名（4-14字，如：老宅挑高木质书房）",',
      '      "sourceUnits": ["CH01"],',
      '      "spaceType": "室内 / 室外 / 半开放",',
      '      "eraStyle": "年代与建筑装饰风格",',
      '      "layoutElements": "核心建筑结构、门窗与家具陈设布局",',
      '      "cameraComposition": "广角/中焦一点或两点透视构图与视线引导",',
      '      "lightingHint": "主光来源与空间明暗体块分布",',
      '      "aspectRatio": "16:9",',
      '      "sketchPrompt": "可直接用于生成纯黑白建筑空间素描图的完整中文场景结构描述（无人物无色彩）"',
      '    }',
      '  ],',
      '  "characters": [',
      '    {',
      '      "key": "char_01",',
      '      "name": "角色姓名或称谓",',
      '      "roleTier": "lead",',
      '      "sourceUnits": ["CH01"],',
      '      "genderAge": "性别与年龄段",',
      '      "heightBuild": "身高体感、约7.2-7.5头身比、肩腰体型与体态气质",',
      '      "facialStructure": "脸型骨相、眉骨鼻梁下颌轮廓（不含妆色）",',
      '      "hairSilhouette": "发型大块面轮廓、发长与层次体块",',
      '      "outfitSilhouette": "核心上下装版型、领型袖长、衣褶廓形与鞋履款式（不含花纹色彩）",',
      '      "clayPrompt": "可直接用于生成中性灰哑光黏土人物白模的完整中文体型骨相与服饰廓形描述"',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  },

  script_chapter_split: {
    id: 'script_chapter_split',
    group: 'script',
    titleZh: '长文智能分章',
    titleEn: 'AI Chapter Splitting',
    descZh: '导入无明确章节标题的长篇文本时，按时间、场景或情节转折智能切分为章节列表。',
    descEn: 'Splits unstructured long-form text into chapters while preserving original prose.',
    outputFormat: 'json',
    guidanceDomain: 'none',
    usesReferenceImages: false,
    variables: [
      { name: 'rawText', descZh: '待分章原文（已截断）', descEn: 'Clipped raw text to split', required: true },
    ],
    defaultTemplate: [
      '你是专业文学编辑。以下是一篇没有明确章节标题的小说或长文，请根据时间推移、场景变化或情节转折，将其合理切分为若干章节，并保持原文内容完整不被改写。',
      '',
      '原文：',
      '{{rawText}}',
      '',
      '---',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出多余解释）：',
      '{',
      '  "chapters": [',
      '    { "title": "第一章 恰当的章节标题", "text": "该章节完整的原文段落..." }',
      '  ]',
      '}',
      '',
      '要求：切分 2–12 章为宜，严禁遗漏或改写原文。',
    ].join('\n'),
  },

  script_smart_segment: {
    id: 'script_smart_segment',
    group: 'script',
    titleZh: '智能分段与标题提炼',
    titleEn: 'Smart Paragraph Segmentation',
    descZh: '按自然段编号将整篇故事无损划分为结构清晰的叙事段落并提炼精炼标题。',
    descEn: 'Segments numbered paragraphs into cohesive narrative units with concise titles.',
    outputFormat: 'json',
    guidanceDomain: 'none',
    usesReferenceImages: false,
    variables: [
      { name: 'paragraphCount', descZh: '自然段总数', descEn: 'Total paragraph count', required: true },
      { name: 'projectLine', descZh: '项目名称行（可选）', descEn: 'Project title line (optional)' },
      { name: 'numberedParagraphs', descZh: '带 [P1]..[Pn] 编号的正文', descEn: 'Numbered paragraphs preview', required: true },
    ],
    defaultTemplate: [
      '你是专业影视文学策划与结构编辑。请通读以下按自然段编号（[P1] 至 [P{{paragraphCount}}]）的完整故事内容，根据时间推移、场景切换、情节起承转合将其智能划分为若干结构清晰的段落单元，并为每一段提炼一个精炼、准确、有画面感的标题。',
      '{{projectLine}}',
      '',
      '待分段正文（共 {{paragraphCount}} 个自然段）：',
      '{{numberedParagraphs}}',
      '',
      '---',
      '',
      '请严格只输出一个合法 JSON 对象（不要输出任何解释或正文复述）：',
      '{',
      '  "segments": [',
      '    { "title": "精炼段落标题（不含序号）", "startParagraph": 1, "endParagraph": 5 }',
      '  ]',
      '}',
      '',
      '要求：',
      '1. startParagraph 与 endParagraph 为 1 到 {{paragraphCount}} 的整数，必须首尾相接、完整覆盖 1..{{paragraphCount}}，不遗漏也不重叠；',
      '2. 标题简练有力（4–14字），不要包含「第1段」「第一章」「01」等序号前缀；',
      '3. 根据篇幅与叙事节奏合理划分为 2–15 段（若全文极短可为 1–2 段）。',
    ].join('\n'),
  },

  script_chapter_expand: {
    id: 'script_chapter_expand',
    group: 'script',
    titleZh: '章节深度扩写',
    titleEn: 'Chapter Narrative Expansion',
    descZh: '结合故事圣经与前后文摘要，对当前章节/段落进行细腻的视听化与心理扩写。',
    descEn: 'Expands the active chapter with sensory details, psychology, micro-actions, and dialogue.',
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
      '你是专业影视小说作家与故事扩写师。当前任务是对「{{unitHeader}}」进行深度扩写。',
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
      '5. 请直接输出扩写后的完整本章正文（纯 Markdown/文学段落），不要输出任何开场白、解释或元评论。',
    ].join('\n'),
  },

  script_selection_expand: {
    id: 'script_selection_expand',
    group: 'script',
    titleZh: '选中片段局部扩写',
    titleEn: 'Selected Passage Expansion',
    descZh: '针对导演在编辑器中框选的局部文字进行精细扩写，保持与上下文无缝衔接。',
    descEn: 'Expands only the user-selected passage seamlessly within the chapter context.',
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
      '你是专业影视小说作家。请仅针对「{{unitTitle}}」中导演选中的片段进行精细扩写，使之无缝衔接上下文。',
      '{{bibleBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '所属章节上下文参考：',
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
      '请只输出替换该选中片段的扩写正文，不要输出前后已有内容，不要输出多余说明。',
    ].join('\n'),
  },

  script_screenplay_convert: {
    id: 'script_screenplay_convert',
    group: 'script',
    titleZh: '小说/素材转专业剧本',
    titleEn: 'Story to Shooting Script Adaptation',
    descZh: '按当前视频类型规范（影视分场 / 播客台本 / 教学脚本 / Vlog / 广告节拍 / 风光镜头）将素材改编为可拍摄剧本。',
    descEn: 'Adapts prose/source material into a genre-specific shooting script.',
    outputFormat: 'markdown',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'unitTitle', descZh: '当前章节编号与标题', descEn: 'Unit code & title', required: true },
      { name: 'projectHeader', descZh: '项目名称、题材、画幅与帧率', descEn: 'Project title, genre & video spec', required: true },
      { name: 'contextBlocks', descZh: '故事圣经与前情提要', descEn: 'Story bible & rolling summaries' },
      { name: 'storyText', descZh: '本章小说/素材正文', descEn: 'Source story text', required: true },
      { name: 'presetFormatGuide', descZh: '当前视频类型专属剧本格式要求', descEn: 'Preset-specific script format instructions', required: true },
      { name: 'videoTypeGuidance', descZh: '视频类型叙事指导（可选）', descEn: 'Video type script guidance (optional)' },
      { name: 'customInstructionLine', descZh: '导演补充要求（可选）', descEn: 'Custom director note (optional)' },
    ],
    defaultTemplate: [
      '你是 AirDirector 专业影视编剧兼导演。请将「{{unitTitle}}」的小说/素材正文，改编为可直接用于分镜与拍摄的专业脚本。',
      '',
      '{{projectHeader}}',
      '{{contextBlocks}}',
      '',
      '本章小说/素材正文：',
      '{{storyText}}',
      '',
      '---',
      '',
      '{{presetFormatGuide}}',
      '{{videoTypeGuidance}}',
      '{{customInstructionLine}}',
      '',
      '请直接输出完整的脚本正文（Markdown 格式），不要输出寒暄或解释。',
    ].join('\n'),
  },

  script_polish: {
    id: 'script_polish',
    group: 'script',
    titleZh: '剧本润色优化',
    titleEn: 'Script Polish & Refinement',
    descZh: '增强现有剧本的画面感、压缩水词与冗余说明、打磨对白潜台词与场次节奏。',
    descEn: 'Polishes an existing script for visual clarity, tighter pacing, and richer subtext.',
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
      '你是资深影视编剧。请润色优化「{{unitTitle}}」的剧本正文：增强镜头画面感、压缩冗余说明与水词、打磨对白潜台词与场次节奏，保留原有场次结构。',
      '{{bibleBlock}}',
      '{{videoTypeGuidance}}',
      '',
      '当前剧本正文：',
      '{{scriptText}}',
      '{{customInstructionLine}}',
      '',
      '直接输出润色后的完整本章剧本，不要输出解释。',
    ].join('\n'),
  },

  script_stress_test: {
    id: 'script_stress_test',
    group: 'script',
    titleZh: '剧本体检（只检不改）',
    titleEn: 'Script Stress-Test (Read-Only Audit)',
    descZh: '进入分镜前对剧本执行 5 维度逻辑与可拍性诊断，只输出改进建议不擅自修改原稿。',
    descEn: 'Audits shootability, continuity, motivation, pacing, and fidelity without altering the script.',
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
      '你是 AirDirector 剧本监制。请对「{{unitTitle}}」执行【剧本体检（只检不改）】，仅输出诊断报告，严禁直接重写剧本：',
      '',
      '检查维度：1) 视觉可拍性（是否残留无法拍摄的抽象心理描写）；2) 场次连贯性与时空逻辑；3) 人物动机与台词自然度；4) 节奏与预估时长是否失衡；5) 与原著故事相比有无遗漏关键伏笔。',
      '{{videoTypeGuidance}}',
      '{{storyCompareBlock}}',
      '',
      '待体检剧本：',
      '{{scriptText}}',
      '',
      '请输出清晰、分条列出的中文诊断报告与可执行修改建议。',
    ].join('\n'),
  },

  script_storyboard_convert: {
    id: 'script_storyboard_convert',
    group: 'script',
    titleZh: '剧本拆解分镜 JSON',
    titleEn: 'Script-to-Storyboard JSON Breakdown',
    descZh: '将剧本自动拆解为结构化分镜场景与镜头列表（含景别、运镜、时长、拍摄模式与镜头提示词）。',
    descEn: 'Breaks a shooting script into structured chapters and shot cards conforming to StoryboardImportPayload.',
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
      '你是 AirDirector 专业分镜导演，请将以下剧本内容拆解为可直接拍摄的标准分镜 JSON。',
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
      '请严格只输出一个合法 JSON 对象（不要任何解释或多余文字），结构必须完全符合以下 Schema：',
      '{',
      '  "chapters": [',
      '    {',
      '      "code": "{{codePrefix}}01",',
      '      "title": "简练的自然语言场景名称（6-16字，如：低温故障的智能书房、门廊黑玻璃前的对峙）",',
      '      "continuityNote": "本场光线、色调、连戏说明",',
      '      "shots": [',
      '        {',
      '          "shotNo": 1,',
      '          "title": "镜头简短标题",',
      '          "framing": "WS | MS | CU | ECU | OTS",',
      '          "cameraMove": "固定 | 缓慢推进 | 摇镜 | 跟拍",',
      '          "durationSec": 5,',
      '          "dialogue": "可选对白",',
      '          "characterNames": ["角色名"],',
      '          "locationName": "场景名称",',
      '          "prompt": "面向视频生成模型的精简高画面感中文提示词（含主体、动作、景别、光影、氛围）",',
      '          "shootMode": "ingredients | frames",',
      '          "motionStrength": 0.5',
      '        }',
      '      ]',
      '    }',
      '  ]',
      '}',
      '',
      '要求：code 仅包含字母数字下划线或短横线；chapters[].title 必须使用简练的自然语言概括该场核心地点或事件（6–16字），严禁出现「· 日 · 内」「· 夜 · 外」「INT.」「EXT.」等传统剧本场次头标记；每场至少 2 个镜头；shotNo 从 1 递增；durationSec 为 3-10 的整数；shootMode 按镜头需求二选一：以角色/场景/道具参考图驱动的镜头填 "ingredients"，需要明确起止画面过渡或连戏锚点的镜头填 "frames"。',
    ].join('\n'),
  },

  storyboard_scene_storyline: {
    id: 'storyboard_scene_storyline',
    group: 'script',
    titleZh: '分镜场景 · 图文故事与素描线条手稿生成',
    titleEn: 'Storyboard Scene · Illustrated Storyline & Line-Art Sketch Generator',
    descZh: '在分镜页面「故事」标签中，调用 Agent CLI 根据剧情与前后文上下文直接绘制 16:9 建筑/分镜素描线条手稿（聚焦合理场景外观布局、人物站位、透视关系与视角；不依赖高清实图或镜头参考图，可进一步派生 Blender 白模与 4K 参考图）。',
    descEn: 'Invokes Agent CLI to generate a context-aware scene storyline with 16:9 architectural/storyboard line-art sketches emphasizing scene geometry, spatial layout, character blocking, perspective, and camera viewpoint — ready for Blender clay and 4K reference derivation.',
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
      '你是资深电影分镜画师、影视建筑概念美术指导与导演空间调度专家。请根据下方完整故事内容与前后文上下文，一次性生成当前场景的**图文故事线与专业 16:9 素描线条分镜手稿**。',
      '【核心定位与工序铁律】：',
      '- 图文故事中的画面**不需要高清真实照片**，完全由你以**专业素描线条图（`sketchSvg`）**直接绘制，作为后续进一步生成 **Blender 白模** 与 **4K 参考图** 的空间结构蓝本；',
      '- 严禁引用或依赖任何镜头参考图、图1/图N编号或已有素材路径；一切外观形态、空间格局、陈设道具、人物站位与机位透视必须**100% 源自故事剧情与前后文上下文的合理推演**。',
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
      '绘制与空间推演铁律（必须严格遵守）：',
      '1. **严格基于故事与上下文的空间连续性（重中之重）**：',
      '   - 仔细研读故事圣经、前后场景上下文、时代背景、地理气候、室内外建筑结构与事件因果，推演出**合乎剧情逻辑的场景外观与平面布局**（例如：房间开间/进深/挑高、门窗朝向与开合状态、楼梯/走廊/街道动线、核心家具与剧情道具的精确位置，相邻节拍保持同一空间坐标体系不自相矛盾）。',
      '   - 推演出**合乎戏剧关系与人体尺度的合理人物位置（Blocking）**：明确每个出场人物的前/中/后景落位、站姿/坐姿/行进方向、与门窗桌椅的真实比例、人物间距与视线交汇方向（180° 轴线不跳轴）。',
      '   - 推演出**合乎情绪与空间叙事的合理透视关系与视角**：明确一点透视/两点透视/微俯仰三点透视、视平线（HL）在画面中的高度比例、主灭点（VP1/VP2）坐标、镜头焦段（如 24mm 广角建立空间、35mm 中景调度、50mm/85mm 过肩/近景对话）与机位高低。',
      '2. **叙事节拍编排**：将本场剧情按时间顺序提炼为 **3–8 个核心故事节拍（beats）**，按「起 → 承 → 转 → 合」推进；若已有镜头文本则合理标注 `linkedShotNos`。每个节拍先写出结构化的 `sceneLayout`、`characterBlocking`、`perspectiveSpec`、`cameraViewpoint`，再严格按照这四项空间参数绘制 `sketchSvg`。',
      '3. **专业素描线条图 (`sketchSvg`) 绘制规范（16:9 · `viewBox="0 0 640 360"`）**：',
      '   - **素描纸面风格（严禁深色霓虹色块或粗糙涂鸦）**：统一使用干净素描纸底色（`<rect width="640" height="360" fill="#f8f6f0"/>`），全部采用黑白灰石墨铅笔与细针管笔线条（主轮廓 `#1e293b` 线宽 `2.0–2.4`，中景结构与家具 `#334155` 线宽 `1.3–1.6`，远景与细部 `#64748b` 线宽 `0.8–1.0`，透视辅助线/视平线 `#64748b` 或 `#2563eb` 虚线 `stroke-dasharray="4 4" stroke-opacity="0.28"`）。',
      '   - **精准透视几何与建筑造型**：必须真实画出汇聚向灭点（VP）的墙角线、地坪/天花板/街道透视线、门窗框厚度、家具三维体块（顶面+两个可见侧面体现体积与透视缩短），配合轻盈的单色排线阴影（`<line>`/`<path>` `stroke-opacity="0.22–0.35"` 或极浅灰 `#e2e8f0`/`#cbd5e1` 块面）交代主光方向与空间前后层次。',
      '   - **精准比例与结构化人物素描**：人物严禁画成圆点火柴人或抽象色块！须用干净的分镜线稿勾勒**头-颈-肩-胸腔-骨盆-四肢**人体比例结构与朝向，确保人物头部/眼睛高度严格遵循视平线（HL）透视法则（同身高站立人物的眼线位于同一视平线上；近大远小），并准确呈现与桌椅/门框/道具的空间接触关系。',
      '   - **简洁制图标识**：可在边角用极小号等宽字标注视平线 `HL`、灭点 `VP`、焦段视角（如 `35mm · 2-PT`）及人物简称，清晰服务于后续转为 **Blender 白模** 与 **4K 参考图**。',
      '   - **安全与长度约束**：仅使用标准静态 SVG 几何标签（`<svg> <defs> <pattern> <clipPath> <linearGradient> <stop> <g> <rect> <path> <circle> <ellipse> <line> <polyline> <polygon> <text> <tspan>`），严禁包含 `<script>`、事件属性、`<image>` 或外部链接；单个 SVG 精细控制在 2400–8500 字符之间，确保线条结构丰富准确。',
      '4. **下游派生底座描述 (`illustrationPrompt`)**：为每个节拍输出 80–160 字精准的空间+人物+光影+材质描述（用于后续基于本手稿生成 Blender 白模和 4K 参考图；**严禁出现「图1」「参考图」等跨图引用词**）。',
      '5. 请严格输出一个合法 JSON 对象（严禁输出任何解释或 Markdown 围栏）：',
      '{',
      '  "headline": "具有电影感的场景故事线主标题（8-20字）",',
      '  "synopsis": "本场故事核心梗概与戏剧空间任务（80-180字）",',
      '  "moodArc": ["起·氛围关键词", "承·推进关键词", "转·冲突关键词", "合·余韵关键词"],',
      '  "visualTone": "本场统一建筑空间基调、光影方向与声景氛围（30-90字）",',
      '  "beats": [',
      '    {',
      '      "beatNo": 1,',
      '      "title": "节拍标题（4-12字）",',
      '      "phase": "起 | 承 | 转 | 合",',
      '      "emotionTag": "情绪词（2-6字）",',
      '      "durationHint": "约 10s",',
      '      "narrative": "沉浸式电影场景故事段落（70-180字）",',
      '      "sceneLayout": "基于剧情推演的场景外观造型、建筑格局、门窗通道、核心陈设及前中后景平面布局（40-140字）",',
      '      "characterBlocking": "出场人物的合理空间位置、朝向、姿态动作、视线方向及与家具/环境道具的尺度对应（35-120字）",',
      '      "perspectiveSpec": "一点/两点/三点透视类型、视平线高度（如画面下1/3处）、主灭点位置与景深层次（25-90字）",',
      '      "cameraViewpoint": "机位高度、焦段、景别与视角（如 28mm 视平广角建立、50mm 过肩低机位微仰）（20-70字）",',
      '      "visualDirection": "运镜轨迹、主光方向与环境声景设计（25-80字）",',
      '      "keyDialogue": "角色名：关键台词（无则空字符串）",',
      '      "linkedShotNos": [1, 2],',
      '      "illustrationPrompt": "基于本节拍剧情、建筑材质、人物造型与光影的完整下游参考描述（不含图1/参考图）",',
      '      "imageCaption": "手稿图注（如：28mm 两点透视 · 书房入口建立，8-28字）",',
      '      "sketchSvg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 640 360\\">...</svg>"',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
  },

  storyboard_beat_sketch_refine: {
    id: 'storyboard_beat_sketch_refine',
    group: 'script',
    titleZh: '分镜故事手稿 · 单拍素描构图与透视精修',
    titleEn: 'Storyboard Beat · Single-Beat Line-Art Sketch Refinement',
    descZh: '针对图文故事中单个节拍，结合完整剧情、前后节拍上下文与导演调整指令，重新推演合理场景外形、空间布局、人物站位、透视关系与视角，并由 Agent CLI 重绘 16:9 素描线条手稿 SVG。',
    descEn: 'Refines a single storyline beat’s scene geometry, layout, character blocking, perspective, and camera viewpoint via Agent CLI and redraws its 16:9 line-art sketch SVG.',
    outputFormat: 'json',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectTitle', descZh: '项目标题', descEn: 'Project title', required: true },
      { name: 'videoTypeLabel', descZh: '题材预设名称', descEn: 'Video type label', required: true },
      { name: 'chapterHeader', descZh: '当前场景编号与名称', descEn: 'Scene code & title', required: true },
      { name: 'storyContextBlock', descZh: '故事圣经、剧情正文与本场故事线总览', descEn: 'Story bible, script & scene storyline overview', required: true },
      { name: 'neighborBeatsBlock', descZh: '前后相邻节拍的空间与剧情上下文', descEn: 'Neighboring beats spatial and story context' },
      { name: 'currentBeatBlock', descZh: '当前待调整节拍的完整文案与空间透视设定', descEn: 'Current beat content and spatial blueprint', required: true },
      { name: 'adjustmentInstruction', descZh: '导演对布局、人物位置、透视或视角的修改要求', descEn: 'Director adjustment instruction for layout, blocking, perspective, or viewpoint', required: true },
      { name: 'videoTypeGuidance', descZh: '当前视频类型适配指导（可选）', descEn: 'Video type guidance (optional)' },
    ],
    defaultTemplate: [
      '你是资深电影分镜画师与影视空间概念设计师。请根据下方完整故事上下文、相邻节拍的连戏空间关系以及导演的调整指令，重新推演并重绘当前节拍的**专业 16:9 素描线条手稿（`sketchSvg`）**。',
      '【核心原则】：重点在于基于剧情与上下文修正**合理的场景外观与空间布局、人物合理站位与尺度、准确的透视关系（视平线与灭点）以及契合叙事的视角/机位**，采用干净的纸面素描线条图实现（不需要高清写实色彩）。',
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
      '【导演调整要求（必须优先落实）】',
      '{{adjustmentInstruction}}',
      '',
      '重绘要求：',
      '1. 确保修改后的场景外观、门窗家具位置、人物落位及视线轴线与前后节拍保持空间逻辑自洽。',
      '2. `sketchSvg` 严格使用 `viewBox="0 0 640 360"`，浅米白素描纸底色 `#f8f6f0`，多级黑白灰石墨线条（前景 `#1e293b` 2.0–2.4px / 中景 `#334155` 1.3–1.6px / 远景 `#64748b` 0.8–1.0px / 透视辅助虚线 `stroke-opacity="0.28"`），清晰表现建筑透视体块、轻盈排线明暗与结构比例准确的人物分镜线稿，长度 2400–8500 字符，严禁包含 `<script>`、事件属性、`<image>` 或外部链接。',
      '3. 请严格只输出一个合法 JSON 对象（不要输出额外说明或 Markdown 围栏）：',
      '{',
      '  "sceneLayout": "更新后的场景外观与空间布局描述",',
      '  "characterBlocking": "更新后的人物合理位置、朝向与姿态描述",',
      '  "perspectiveSpec": "更新后的透视类型、视平线高度与灭点位置",',
      '  "cameraViewpoint": "更新后的机位视角与焦段景别",',
      '  "visualDirection": "更新后的运镜与光影声景要点",',
      '  "illustrationPrompt": "与新手稿布局/视角完全一致的下游派生描述（不含图1/参考图）",',
      '  "imageCaption": "更新后的手稿图注（8-28字）",',
      '  "sketchSvg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 640 360\\">...</svg>"',
      '}',
    ].join('\n'),
  },

  storyboard_beat_blender_clay: {
    id: 'storyboard_beat_blender_clay',
    group: 'script',
    titleZh: '分镜故事手稿 · 生成 Blender 3D 白模脚本',
    titleEn: 'Storyboard Beat · Blender 3D Clay Blocking Script Generator',
    descZh: '根据故事上下文、当前节拍的空间布局/人物站位/透视视角与素描线条手稿，通过 Agent CLI 生成可直接运行的 Blender Python (bpy) 3D 白模场景与机位搭建脚本。',
    descEn: 'Generates a runnable Blender Python (bpy) 3D white-box clay scene, character mannequins, lighting, and calibrated camera script matching the beat’s story context and line-art sketch.',
    outputFormat: 'plain',
    guidanceDomain: 'script',
    usesReferenceImages: false,
    variables: [
      { name: 'projectTitle', descZh: '项目标题', descEn: 'Project title', required: true },
      { name: 'chapterHeader', descZh: '当前场景编号与名称', descEn: 'Scene code & title', required: true },
      { name: 'storyContextBlock', descZh: '故事与上下文摘要', descEn: 'Story and scene context summary', required: true },
      { name: 'beatBlueprintBlock', descZh: '当前节拍文案、场景布局、人物站位、透视与视角参数', descEn: 'Beat narrative, scene layout, character blocking, perspective & camera viewpoint', required: true },
      { name: 'sketchSvgExcerpt', descZh: '当前节拍的素描线条手稿 SVG 结构参考', descEn: 'Beat sketch SVG reference', required: true },
    ],
    defaultTemplate: [
      '你是资深影视 Previz 技术美术与 Blender Python (`bpy`) 3D 场景白模搭建专家。',
      '请根据下方故事上下文、本节拍的场景外观布局、人物站位、透视关系、机位视角以及素描线条手稿，编写一份**完整、零外部资产依赖、可直接在 Blender 3.6+/4.x 中运行（支持 GUI 打开及 `--background` 后台渲染）的 Python 白模搭建脚本**。',
      '',
      '项目名称：{{projectTitle}} · 当前场景：{{chapterHeader}}',
      '{{storyContextBlock}}',
      '',
      '【本节拍空间、人物、透视与视角蓝本】',
      '{{beatBlueprintBlock}}',
      '',
      '【对应 16:9 素描线条手稿 SVG 参考】',
      '{{sketchSvgExcerpt}}',
      '',
      'Blender 白模脚本编写规范（必须严格遵守）：',
      '1. **纯 `bpy` + `mathutils` + 标准库（`sys`/`math`）**：严禁导入 `os`/`subprocess`/`shutil`/`urllib`/`socket`/`requests` 或执行任何系统命令与网络请求；所有几何体均使用 Blender 内置基础图元与网格构建。',
      '2. **真实公制尺度与故事合理外形**：以米（m）为单位精确搭建建筑外框/地面/墙体/门洞窗框/屋顶/楼梯/核心家具与关键剧情道具（例如门高 ~2.1m、桌高 ~0.75m、成人身高 ~1.70m），严格对齐本节拍 `sceneLayout` 与手稿构图。',
      '3. **结构化白模人偶（Character Blocking Mannequins）**：为每个出场人物创建独立 Collection（如 `Char_<Name>`），用头/颈/躯干/骨盆/四肢比例块面准确摆放到 `characterBlocking` 对应的三维坐标、站/坐姿态与面朝角度。',
      '4. **统一中性灰哑光黏土白模材质（Clay Material）**：创建统一的 `Clay_Matte_Grey`（Principled BSDF，Base Color `(0.76, 0.76, 0.76, 1.0)`，Roughness `0.82`，Specular `0.15`）赋予所有建筑、家具与人物模型；另可为窗户/主光源区域设轻微区分白模材质以体现透光口。',
      '5. **精准机位、焦段与透视对齐**：创建主摄像机 `Story_Camera`，设置为 36mm 全画幅传感器、16:9 分辨率（`1920x1080`）、与 `cameraViewpoint` 和 `perspectiveSpec` 匹配的镜头焦段（如 24/28/35/50/85mm），并设置 `TRACK_TO` 约束或精确欧拉角瞄准剧情视觉焦点，确保透视与手稿高度一致。',
      '6. **白模布光与渲染配置**：使用 `BLENDER_EEVEE_NEXT`（若不可用则回退 `BLENDER_EEVEE` 或 `CYCLES`），开启柔和环境光遮蔽（AO）与符合剧情方向的柔和主面积光 + 补光，呈现干净立体的 3D 白模体积感。',
      '7. **命令行导出支持（必须内置）**：解析 `sys.argv` 中 `--` 之后的 `--blend-out <path>` 与 `--render-out <path>` 参数：',
      '   - 若提供了 `--blend-out`，调用 `bpy.ops.wm.save_as_mainfile(filepath=blend_out)`；',
      '   - 若提供了 `--render-out`，设置 `scene.render.filepath = render_out`、`image_settings.file_format = "PNG"` 并调用 `bpy.ops.render.render(write_still=True)`。',
      '8. **纯净输出**：请直接输出完整可运行的 Python 源码（不要输出解释文字；尽量不要加多余说明）。',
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

import { z } from 'zod';
import type { PresetId } from './presets.js';
import type { ScreenplayVoiceoverPolicy } from './script.js';

export const SCREENPLAY_FORMAT_VERSION = '1.0' as const;

export const ScreenplaySettingSchema = z.enum(['内', '外', '内外']);
export type ScreenplaySetting = z.infer<typeof ScreenplaySettingSchema>;

export const ScreenplayTimeOfDaySchema = z.enum(['日', '夜', '晨', '昏', '连续', '不限']);
export type ScreenplayTimeOfDay = z.infer<typeof ScreenplayTimeOfDaySchema>;

export const ScreenplayBlockTypeSchema = z.enum([
  'visual',
  'action',
  'dialogue',
  'sfx',
  'music',
  'subtitle',
  'broll',
  'transition',
]);
export type ScreenplayBlockType = z.infer<typeof ScreenplayBlockTypeSchema>;

export const SCREENPLAY_BLOCK_LABELS: Record<ScreenplayBlockType, string> = {
  visual: '画面',
  action: '动作',
  dialogue: '对白',
  sfx: '音效',
  music: '音乐',
  subtitle: '字幕',
  broll: '空镜',
  transition: '转场',
};

export const ScreenplayBlockSchema = z.object({
  type: ScreenplayBlockTypeSchema,
  text: z.string(),
  character: z.string().optional(),
  extension: z.string().optional(),
  parenthetical: z.string().optional(),
});
export type ScreenplayBlock = z.infer<typeof ScreenplayBlockSchema>;

export const ScreenplaySceneSchema = z.object({
  code: z.string().min(1).max(32),
  title: z.string().min(1).max(200),
  setting: z.union([ScreenplaySettingSchema, z.literal('')]).default(''),
  venue: z.string().default(''),
  location: z.string().default(''),
  timeOfDay: z.union([ScreenplayTimeOfDaySchema, z.literal('')]).default(''),
  weatherLight: z.string().default(''),
  characters: z.array(z.string()).default([]),
  props: z.array(z.string()).default([]),
  ambience: z.string().default(''),
  keyPoint: z.string().default(''),
  sellingPoint: z.string().default(''),
  durationSec: z.number().int().positive().nullable().default(null),
  blocks: z.array(ScreenplayBlockSchema).default([]),
});
export type ScreenplayScene = z.infer<typeof ScreenplaySceneSchema>;

export const ScreenplayDocumentSchema = z.object({
  format: z.literal('adsp-v1').default('adsp-v1'),
  scenes: z.array(ScreenplaySceneSchema).default([]),
});
export type ScreenplayDocument = z.infer<typeof ScreenplayDocumentSchema>;

export interface ScreenplayIssue {
  sceneCode: string;
  severity: 'error' | 'warning';
  field: string;
  message: string;
}

export interface ScreenplayParseResult {
  document: ScreenplayDocument;
  issues: ScreenplayIssue[];
  isStrictValid: boolean;
}

export function getScreenplayCodePrefix(preset: PresetId): string {
  switch (preset) {
    case 'film':
      return 'SC';
    case 'podcast':
    case 'vlog':
      return 'SEG';
    case 'tutorial':
      return 'SEC';
    case 'ad':
      return 'BEAT';
    case 'nature':
      return 'REEL';
  }
}

function stripOuterMarkdownFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:markdown|md|text|txt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  return match ? match[1]!.trim() : trimmed;
}

function normalizeSetting(raw: string): ScreenplaySetting | '' {
  const val = raw.trim().toUpperCase();
  if (!val) return '';
  if (/^(内外景?|INT\.?\s*\/\s*EXT\.?|I\/E\.?)$/.test(val)) return '内外';
  if (/^(内景?|INT\.?)$/.test(val)) return '内';
  if (/^(外景?|EXT\.?)$/.test(val)) return '外';
  return '';
}

function normalizeTimeOfDay(raw: string): ScreenplayTimeOfDay | '' {
  const val = raw.trim().toUpperCase();
  if (!val) return '';
  if (/^(日|白天|日景|上午|中午|下午|DAY)$/.test(val)) return '日';
  if (/^(夜|夜晚|夜景|深夜|午夜|NIGHT)$/.test(val)) return '夜';
  if (/^(晨|清晨|黎明|拂晓|日出|DAWN|MORNING)$/.test(val)) return '晨';
  if (/^(昏|黄昏|傍晚|日落|暮色|DUSK|SUNSET|EVENING)$/.test(val)) return '昏';
  if (/^(连续|紧接|同前|CONTINUOUS)$/.test(val)) return '连续';
  if (/^(不限|无|ANY|N\/A)$/.test(val)) return '不限';
  return '';
}

function splitListField(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed || /^(无|暂无|空景|无人物|无道具|none|n\/a|-|—)$/i.test(trimmed)) {
    return [];
  }
  return Array.from(
    new Set(
      trimmed
        .split(/[、,，/／;；]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0 && !/^(无|none|n\/a)$/i.test(item))
    )
  );
}

function parseDurationSec(raw: string): number | null {
  const match = raw.trim().match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Math.round(Number(match[1]));
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseDialogueBody(rawBody: string, defaultCharacter?: string, defaultExtension?: string): ScreenplayBlock {
  const trimmed = rawBody.trim();
  const speakerMatch = trimmed.match(
    /^([^：:\n（(\[【]{1,20}?)(?:\s*[\[【]([^\]】]{1,16})[\]】])?(?:\s*[（(]([^）)]{1,40})[）)])?\s*[：:]\s*([\s\S]*)$/
  );
  if (speakerMatch) {
    let character = speakerMatch[1]!.trim();
    let extension = speakerMatch[2]?.trim() || undefined;
    let parenthetical = speakerMatch[3]?.trim() || undefined;
    const text = speakerMatch[4]!.trim();

    if (!extension && parenthetical && /^(V\.O\.|O\.S\.|画外音|画外同期|电话音?|旁白|内心独白)$/i.test(parenthetical)) {
      extension = normalizeDialogueExtension(parenthetical);
      parenthetical = undefined;
    } else if (extension) {
      extension = normalizeDialogueExtension(extension);
    }

    if (!character && defaultCharacter) {
      character = defaultCharacter;
    }

    return {
      type: 'dialogue',
      ...(character ? { character } : {}),
      ...(extension ? { extension } : {}),
      ...(parenthetical ? { parenthetical } : {}),
      text,
    };
  }

  return {
    type: 'dialogue',
    ...(defaultCharacter ? { character: defaultCharacter } : {}),
    ...(defaultExtension ? { extension: defaultExtension } : {}),
    text: trimmed,
  };
}

function normalizeDialogueExtension(raw: string): string {
  const val = raw.trim();
  if (/^(v\.?o\.?|画外音|旁白)$/i.test(val)) return 'V.O.';
  if (/^(o\.?s\.?|画外同期)$/i.test(val)) return 'O.S.';
  if (/^电话音?$/i.test(val)) return '电话';
  return val;
}

function mapTagToBlockType(rawTag: string): {
  type: ScreenplayBlockType;
  defaultCharacter?: string;
  defaultExtension?: string;
} | null {
  const tag = rawTag.trim().toLowerCase();
  if (/^(画面|实拍画面|画面与运镜|视觉|visual)$/.test(tag)) {
    return { type: 'visual' };
  }
  if (/^(动作|调度|action)$/.test(tag)) {
    return { type: 'action' };
  }
  if (/^(对白|台词|对话|dialogue)$/.test(tag)) {
    return { type: 'dialogue' };
  }
  if (/^(旁白|口播旁白|口播|旁白\/出镜口播|文案\/旁白|极简解说|解说|voiceover|vo)$/.test(tag)) {
    return { type: 'dialogue', defaultCharacter: '旁白', defaultExtension: 'V.O.' };
  }
  if (/^(音效|拟音|声音|sfx)$/.test(tag)) {
    return { type: 'sfx' };
  }
  if (/^(音乐|配乐|bgm|情绪\/bgm\s*提示)$/.test(tag)) {
    return { type: 'music' };
  }
  if (/^(字幕|花字|字幕\/卖点|subtitle)$/.test(tag)) {
    return { type: 'subtitle' };
  }
  if (/^(空镜|b-?roll.*|录屏\/图示画面.*|图示画面|screen\s*cue|broll)$/.test(tag)) {
    return { type: 'broll' };
  }
  if (/^(转场|transition)$/.test(tag)) {
    return { type: 'transition' };
  }
  return null;
}

function parseSceneHeading(
  line: string,
  seq: number,
  defaultPrefix: string
): {
  code: string;
  title: string;
  inferredSetting: ScreenplaySetting | '';
  inferredTimeOfDay: ScreenplayTimeOfDay | '';
} | null {
  const match = line.match(
    /^#{1,3}\s*(?:【)?((?:SC|SEG|SEC|BEAT|REEL|CH)\d+|第[一二三四五六七八九十\d]+[场幕段节])(?:】)?[\s:：\-—]*(.*)$/i
  );
  if (!match) return null;

  const rawCode = match[1]!.trim();
  const code = /^[a-zA-Z]+\d+$/.test(rawCode)
    ? rawCode.toUpperCase()
    : `${defaultPrefix}${String(seq).padStart(2, '0')}`;

  let rawTitle = (match[2] ?? '').trim();
  let inferredSetting: ScreenplaySetting | '' = '';
  let inferredTimeOfDay: ScreenplayTimeOfDay | '' = '';

  // Gracefully strip legacy "· 日 · 内" / "· 夜 · 外" suffixes from old headings
  if (rawTitle.includes('·')) {
    const parts = rawTitle
      .split('·')
      .map((p) => p.trim())
      .filter(Boolean);
    const kept: string[] = [];
    for (const part of parts) {
      const s = normalizeSetting(part);
      const t = normalizeTimeOfDay(part);
      if (s && !inferredSetting) {
        inferredSetting = s;
      } else if (t && !inferredTimeOfDay) {
        inferredTimeOfDay = t;
      } else {
        kept.push(part);
      }
    }
    rawTitle = kept.join(' · ').trim();
  }

  return {
    code,
    title: rawTitle || `场景 ${seq}`,
    inferredSetting,
    inferredTimeOfDay,
  };
}

function createEmptyScene(code: string, title: string): ScreenplayScene {
  return {
    code,
    title,
    setting: '',
    venue: '',
    location: '',
    timeOfDay: '',
    weatherLight: '',
    characters: [],
    props: [],
    ambience: '',
    keyPoint: '',
    sellingPoint: '',
    durationSec: null,
    blocks: [],
  };
}

export function parseScreenplay(
  rawText: string,
  options?: { preset?: PresetId; defaultCodePrefix?: string }
): ScreenplayParseResult {
  const preset = options?.preset ?? 'film';
  const defaultPrefix = options?.defaultCodePrefix ?? getScreenplayCodePrefix(preset);
  const cleaned = stripOuterMarkdownFence(rawText);

  if (!cleaned) {
    return {
      document: { format: 'adsp-v1', scenes: [] },
      issues: [
        {
          sceneCode: '-',
          severity: 'error',
          field: 'scenes',
          message: '剧本正文为空，未解析到任何场景。',
        },
      ],
      isStrictValid: false,
    };
  }

  const lines = cleaned.split(/\r?\n/);
  const scenes: ScreenplayScene[] = [];
  let current: ScreenplayScene | null = null;
  let seq = 1;
  let pendingDialogueSpeaker: { character: string; extension?: string; parenthetical?: string } | null = null;

  const ensureScene = (): ScreenplayScene => {
    if (!current) {
      current = createEmptyScene(`${defaultPrefix}${String(seq).padStart(2, '0')}`, `场景 ${seq}`);
      seq += 1;
    }
    return current;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      pendingDialogueSpeaker = null;
      continue;
    }

    // 1. Scene heading
    const heading = parseSceneHeading(line, seq, defaultPrefix);
    if (heading) {
      if (current) scenes.push(current);
      current = createEmptyScene(heading.code, heading.title);
      if (heading.inferredSetting) current.setting = heading.inferredSetting;
      if (heading.inferredTimeOfDay) current.timeOfDay = heading.inferredTimeOfDay;
      seq += 1;
      pendingDialogueSpeaker = null;
      continue;
    }

    // Ignore pure horizontal rules between scenes
    if (/^[-*_]{3,}$/.test(line)) {
      pendingDialogueSpeaker = null;
      continue;
    }

    // 2. Scene metadata lines (only before blocks start or when prefixed with - / *)
    const metaMatch = line.match(
      /^(?:[-*•]\s*)?(?:\*\*)?(内外景|场地|主场地|地点|位置|具体位置|子位置|时段|时间|光影天气|光影|天气光影|光比\/天气|人物|登场人物|角色|说话人|道具|关键道具|环境音|环境底噪|核心要点|核心知识点|议题|卖点目标|节拍目标|预估时长|时长)(?:\*\*)?\s*[：:]\s*(.*)$/
    );
    if (metaMatch && (!current || current.blocks.length === 0 || /^[-*•]/.test(line))) {
      const scene = ensureScene();
      const key = metaMatch[1]!;
      const val = metaMatch[2]!.trim();
      pendingDialogueSpeaker = null;

      if (key === '内外景') {
        const normalized = normalizeSetting(val);
        if (normalized) scene.setting = normalized;
      } else if (key === '场地' || key === '主场地' || key === '地点') {
        scene.venue = val;
      } else if (key === '位置' || key === '具体位置' || key === '子位置') {
        scene.location = val;
      } else if (key === '时段' || key === '时间') {
        const normalized = normalizeTimeOfDay(val);
        if (normalized) scene.timeOfDay = normalized;
      } else if (key === '光影天气' || key === '光影' || key === '天气光影' || key === '光比/天气') {
        scene.weatherLight = val;
      } else if (key === '人物' || key === '登场人物' || key === '角色' || key === '说话人') {
        scene.characters = splitListField(val);
      } else if (key === '道具' || key === '关键道具') {
        scene.props = splitListField(val);
      } else if (key === '环境音' || key === '环境底噪') {
        scene.ambience = /^(无|none|n\/a|-|—)$/i.test(val) ? '' : val;
      } else if (key === '核心要点' || key === '核心知识点' || key === '议题') {
        scene.keyPoint = val;
      } else if (key === '卖点目标' || key === '节拍目标') {
        scene.sellingPoint = val;
      } else if (key === '预估时长' || key === '时长') {
        scene.durationSec = parseDurationSec(val);
      }
      continue;
    }

    // 3. Tagged beat block: [画面] ..., 【动作】..., [对白] ...
    const tagMatch = line.match(/^[\[【]([^\]】]{1,24})[\]】]\s*(.*)$/);
    if (tagMatch) {
      const mapped = mapTagToBlockType(tagMatch[1]!);
      if (mapped) {
        const scene = ensureScene();
        const body = tagMatch[2]!.trim();
        pendingDialogueSpeaker = null;
        if (mapped.type === 'dialogue') {
          scene.blocks.push(parseDialogueBody(body, mapped.defaultCharacter, mapped.defaultExtension));
        } else if (body) {
          scene.blocks.push({ type: mapped.type, text: body });
        }
        continue;
      }
    }

    // 4. Multi-line legacy dialogue continuation: "角色名：（情绪）\n台词"
    if (pendingDialogueSpeaker && current) {
      current.blocks.push({
        type: 'dialogue',
        character: pendingDialogueSpeaker.character,
        ...(pendingDialogueSpeaker.extension ? { extension: pendingDialogueSpeaker.extension } : {}),
        ...(pendingDialogueSpeaker.parenthetical
          ? { parenthetical: pendingDialogueSpeaker.parenthetical }
          : {}),
        text: line,
      });
      pendingDialogueSpeaker = null;
      continue;
    }

    // 5. Legacy bare dialogue line: "林夏（压低声音）：你来了。" or "林夏：（压低声音）"
    const bareDialogueMatch = line.match(
      /^([^：:\n（(\[【#\-*]{1,14}?)(?:\s*[\[【]([^\]】]{1,16})[\]】])?(?:\s*[（(]([^）)]{1,36})[）)])?\s*[：:]\s*(.*)$/
    );
    if (bareDialogueMatch) {
      const scene = ensureScene();
      const speaker = bareDialogueMatch[1]!.trim();
      const ext = bareDialogueMatch[2]?.trim() ? normalizeDialogueExtension(bareDialogueMatch[2]!) : undefined;
      const paren = bareDialogueMatch[3]?.trim() || undefined;
      const rest = bareDialogueMatch[4]!.trim();

      if (!rest) {
        pendingDialogueSpeaker = {
          character: speaker,
          ...(ext ? { extension: ext } : {}),
          ...(paren ? { parenthetical: paren } : {}),
        };
      } else {
        const onlyParen = rest.match(/^[（(]([^）)]{1,36})[）)]$/);
        if (onlyParen && !paren) {
          pendingDialogueSpeaker = {
            character: speaker,
            ...(ext ? { extension: ext } : {}),
            parenthetical: onlyParen[1]!.trim(),
          };
        } else {
          scene.blocks.push({
            type: 'dialogue',
            character: speaker,
            ...(ext ? { extension: ext } : {}),
            ...(paren ? { parenthetical: paren } : {}),
            text: rest,
          });
        }
      }
      continue;
    }

    // 6. Fallback plain narrative line -> visual block
    const scene = ensureScene();
    scene.blocks.push({
      type: 'visual',
      text: line,
    });
  }

  if (current) scenes.push(current);

  // Deduplicate scene codes
  const usedCodes = new Set<string>();
  for (let i = 0; i < scenes.length; i += 1) {
    const sc = scenes[i]!;
    if (usedCodes.has(sc.code)) {
      let nextSeq = i + 1;
      while (usedCodes.has(`${defaultPrefix}${String(nextSeq).padStart(2, '0')}`)) {
        nextSeq += 1;
      }
      sc.code = `${defaultPrefix}${String(nextSeq).padStart(2, '0')}`;
    }
    usedCodes.add(sc.code);
  }

  // Validate scenes against ADSP v1.0 rules
  const issues: ScreenplayIssue[] = [];
  const requireSettingAndTime = preset === 'film' || preset === 'vlog' || preset === 'nature' || preset === 'ad';

  if (scenes.length === 0) {
    issues.push({
      sceneCode: '-',
      severity: 'error',
      field: 'scenes',
      message: '未解析到任何场景，请使用「## SC01 场景标题」格式划分场景。',
    });
  }

  for (const scene of scenes) {
    if (requireSettingAndTime && !scene.setting) {
      issues.push({
        sceneCode: scene.code,
        severity: 'warning',
        field: 'setting',
        message: `${scene.code} 缺少「内外景」（内 / 外 / 内外）。`,
      });
    }
    if (!scene.venue.trim()) {
      issues.push({
        sceneCode: scene.code,
        severity: 'warning',
        field: 'venue',
        message: `${scene.code} 缺少「场地」。`,
      });
    }
    if (!scene.location.trim()) {
      issues.push({
        sceneCode: scene.code,
        severity: 'warning',
        field: 'location',
        message: `${scene.code} 缺少「位置」。`,
      });
    }
    if (requireSettingAndTime && !scene.timeOfDay) {
      issues.push({
        sceneCode: scene.code,
        severity: 'warning',
        field: 'timeOfDay',
        message: `${scene.code} 缺少「时段」（日 / 夜 / 晨 / 昏 / 连续）。`,
      });
    }
    if (!scene.weatherLight.trim()) {
      issues.push({
        sceneCode: scene.code,
        severity: 'warning',
        field: 'weatherLight',
        message: `${scene.code} 缺少「光影天气」。`,
      });
    }
    if (scene.blocks.length === 0) {
      issues.push({
        sceneCode: scene.code,
        severity: 'error',
        field: 'blocks',
        message: `${scene.code} 没有任何剧情节拍块（如 [画面] / [动作] / [对白] / [音效]）。`,
      });
    }
  }

  const document = ScreenplayDocumentSchema.parse({
    format: 'adsp-v1',
    scenes,
  });

  return {
    document,
    issues,
    isStrictValid: scenes.length > 0 && issues.every((i) => i.severity !== 'error'),
  };
}

export function formatScreenplayBlock(block: ScreenplayBlock): string {
  const label = SCREENPLAY_BLOCK_LABELS[block.type];
  if (block.type === 'dialogue') {
    const speaker = block.character?.trim() || '旁白';
    const ext = block.extension?.trim() ? `[${block.extension.trim()}]` : '';
    const paren = block.parenthetical?.trim() ? `（${block.parenthetical.trim()}）` : '';
    return `[${label}] ${speaker}${ext}${paren}：${block.text.trim()}`;
  }
  return `[${label}] ${block.text.trim()}`;
}

export function formatScreenplay(
  doc: ScreenplayDocument,
  options?: { preset?: PresetId }
): string {
  const preset = options?.preset ?? 'film';
  const showSettingAndTime = preset === 'film' || preset === 'vlog' || preset === 'nature' || preset === 'ad';

  return doc.scenes
    .map((scene) => {
      const metaLines: string[] = [];
      if (scene.setting || showSettingAndTime) {
        metaLines.push(`- 内外景：${scene.setting || '内'}`);
      }
      metaLines.push(`- 场地：${scene.venue.trim() || scene.title}`);
      metaLines.push(`- 位置：${scene.location.trim() || '主活动区'}`);
      if (scene.timeOfDay || showSettingAndTime) {
        metaLines.push(`- 时段：${scene.timeOfDay || '日'}`);
      }
      if (scene.weatherLight.trim()) {
        metaLines.push(`- 光影天气：${scene.weatherLight.trim()}`);
      }
      metaLines.push(`- 人物：${scene.characters.length > 0 ? scene.characters.join('、') : '无'}`);
      if (scene.props.length > 0) {
        metaLines.push(`- 道具：${scene.props.join('、')}`);
      }
      if (scene.ambience.trim()) {
        metaLines.push(`- 环境音：${scene.ambience.trim()}`);
      }
      if (scene.keyPoint.trim()) {
        metaLines.push(`- 核心要点：${scene.keyPoint.trim()}`);
      }
      if (scene.sellingPoint.trim()) {
        metaLines.push(`- 卖点目标：${scene.sellingPoint.trim()}`);
      }
      if (scene.durationSec !== null && scene.durationSec > 0) {
        metaLines.push(`- 预估时长：${scene.durationSec}s`);
      }

      const blockLines = scene.blocks
        .filter((b) => b.text.trim().length > 0)
        .map((b) => formatScreenplayBlock(b));

      return [
        `## ${scene.code} ${scene.title.trim()}`,
        ...metaLines,
        '',
        ...blockLines,
      ].join('\n');
    })
    .join('\n\n');
}

export function normalizeScreenplayText(
  rawText: string,
  options?: { preset?: PresetId }
): { text: string; parsed: ScreenplayParseResult } {
  const parsed = parseScreenplay(rawText, options);
  if (parsed.document.scenes.length === 0) {
    return { text: rawText.trim(), parsed };
  }
  return {
    text: formatScreenplay(parsed.document, options),
    parsed,
  };
}

export function buildScreenplayFormatSpecGuide(
  preset: PresetId,
  options?: { voiceoverPolicy?: ScreenplayVoiceoverPolicy }
): string {
  const prefix = getScreenplayCodePrefix(preset);
  const voiceoverPolicy = options?.voiceoverPolicy ?? 'visual_first';

  const commonHeader = [
    `请严格遵循 AirDirector 平台剧本规范（ADSP v1.0）输出，禁止写入景别（WS/MS/CU）与机位/运镜指令（景别与机位留给后续分镜与拍摄规划阶段生成）：`,
    `1. 场景/段落标题：按时空或叙事切换拆分，每场以 \`## ${prefix}01 简短场景标题\` 开头（标题 6–16 字，严禁包含「· 日 · 内」「INT.」「EXT.」等标记）。`,
    `2. 场景头元数据（紧跟标题下方，每行以 \`- 字段：值\` 书写）：`,
  ];

  const commonBlocks = [
    `3. 正文节拍流（元数据下方空一行，按时间顺序逐行使用标准方括号标签）：`,
    `   - \`[画面]\`：镜头可见的环境构图、主体状态与光影质感（严禁抽象心理描写）。`,
    `   - \`[动作]\`：人物走位、肢体动作、微表情、道具/产品交互。`,
    `   - \`[对白]\`：格式严格为 \`[对白] 角色名[可选:V.O./O.S./电话]（可选情绪/语气）：台词正文\`。`,
    `   - \`[音效]\`：触发式拟音、动作音或提示音。`,
    `   - \`[音乐]\`（可选）：BGM 情绪与进出点。`,
    `   - \`[字幕]\`（可选）：屏幕花字、知识点标题、卖点/CTA 文案。`,
    `   - \`[空镜]\`（可选）：B-Roll 插入画面或录屏/图示演示画面。`,
    `   - \`[转场]\`（可选）：硬切 / 淡出 / 叠化 / 声音先入。`,
  ];

  const presetSpecific: Record<PresetId, string[]> = {
    film: [
      `   - 必填：\`- 内外景：内 / 外 / 内外\`、\`- 场地：宏观地点（与全局设定同名）\`、\`- 位置：场地内具体区域\`、\`- 时段：日 / 夜 / 晨 / 昏 / 连续\`、\`- 光影天气：光照色温与天气氛围\`、\`- 人物：登场角色列表（空景填无）\``,
      `   - 可选：\`- 道具：关键道具列表\`、\`- 环境音：贯穿本场的背景底噪\``,
      ...commonBlocks,
      voiceoverPolicy === 'visual_first'
        ? `4. 【心理外化铁律（Show, Don't Tell）】：严禁照搬心理独白！必须把内心挣扎与情绪转化为可视化的 \`[画面]\`、\`[动作]\` 与潜台词 \`[对白]\`，尽量不使用画外音。`
        : `4. 【心理外化 + 适度画外音】：优先用 \`[画面]\` 与 \`[动作]\` 外化情绪；仅在最具冲击力的关键内心独白处，使用 \`[对白] 角色名[V.O.]（情绪）：台词\`。`,
    ],
    podcast: [
      `   - 必填：\`- 场地：演播/录音空间\`、\`- 位置：机位覆盖区域（如双人对坐桌前）\`、\`- 光影天气：棚内布光与色调\`、\`- 人物：主持人、嘉宾列表\``,
      `   - 可选：\`- 内外景：内\`、\`- 时段：不限\`、\`- 道具：麦克风/参考资料\`、\`- 环境音：...\`、\`- 核心要点：本段讨论议题\``,
      ...commonBlocks,
      `4. 播客要点：用 \`[对白]\` 清晰区隔说话人与停顿节奏；在适合插播素材的位置用 \`[空镜]\` 标注 B-Roll 画面提示，关键金句可用 \`[字幕]\` 标注。`,
    ],
    tutorial: [
      `   - 必填：\`- 场地：教学/演示空间\`、\`- 位置：讲解桌/白板/录屏区\`、\`- 光影天气：清晰明亮布光风格\`、\`- 人物：讲师（无出镜填无）\``,
      `   - 推荐：\`- 核心要点：本节核心知识点\`、\`- 道具：演示器材/教具\`、\`- 环境音：...\``,
      ...commonBlocks,
      `4. 教程要点：用 \`[对白] 讲师（语气）：...\` 或 \`[对白] 旁白[V.O.]：...\` 写清讲解口播，用 \`[空镜]\` 写清录屏/图示演示内容，用 \`[字幕]\` 标注关键步骤与术语。`,
    ],
    vlog: [
      `   - 必填：\`- 内外景：内 / 外 / 内外\`、\`- 场地：打卡地点/城市区域\`、\`- 位置：具体空间/点位\`、\`- 时段：日 / 夜 / 晨 / 昏 / 连续\`、\`- 光影天气：实拍自然光与天气\`、\`- 人物：出镜人物\``,
      `   - 可选：\`- 道具：随身物品/美食等\`、\`- 环境音：街头/自然环境声\``,
      ...commonBlocks,
      `4. Vlog 要点：交替呈现 \`[画面]\`、\`[动作]\`、\`[对白]\`（出镜口播或 \`旁白[V.O.]\`）、\`[空镜]\` 与 \`[音乐]\`，保持真实生活感与节奏轻快。`,
    ],
    ad: [
      `   - 必填：\`- 内外景：内 / 外 / 内外\`、\`- 场地：拍摄场景\`、\`- 位置：产品/人物所在区域\`、\`- 时段：日 / 夜 / 晨 / 昏 / 不限\`、\`- 光影天气：商业质感布光与色调\`、\`- 人物：出镜角色（纯产品填无）\``,
      `   - 推荐：\`- 卖点目标：Hook / 痛点 / 产品高光 / CTA\`、\`- 预估时长：如 3s\`、\`- 道具：核心产品与辅助道具\``,
      ...commonBlocks,
      `4. 广告要点：按节拍组织（BEAT01 黄金 3 秒 Hook → 痛点冲突 → 产品高光 → 结尾 CTA），善用 \`[字幕]\` 强化卖点与行动号召。`,
    ],
    nature: [
      `   - 必填：\`- 内外景：外\`、\`- 场地：自然地貌/风景区\`、\`- 位置：具体观景点/流域/山脊\`、\`- 时段：晨 / 日 / 昏 / 夜\`、\`- 光影天气：光比、云雾、季节与天气质感\`、\`- 人物：无（有人物则列出）\``,
      `   - 推荐：\`- 环境音：风声/水流/鸟鸣等自然声场\`、\`- 预估时长：如 6s\``,
      ...commonBlocks,
      `4. 风光要点：聚焦 \`[画面]\` 的自然光影与动态细节（云层流动、水波、光影推进），配合 \`[环境音]\`、\`[音效]\` 与极简 \`[对白] 旁白[V.O.]：...\`（可选）。`,
    ],
  };

  return [...commonHeader, ...presetSpecific[preset]].join('\n');
}

import { describe, expect, it } from 'vitest';
import {
  buildScreenplayFormatSpecGuide,
  formatScreenplay,
  getScreenplayCodePrefix,
  normalizeScreenplayText,
  parseScreenplay,
} from '@airdirector/shared';

describe('ADSP v1.0 screenplay parser, formatter, and validator', () => {
  it('parses and round-trips a standard multi-scene film screenplay', () => {
    const sample = [
      '## SC01 停电后的书房对峙',
      '- 内外景：内',
      '- 场地：林夏公寓',
      '- 位置：书房靠窗长桌前',
      '- 时段：夜',
      '- 光影天气：暴雨夜，室内断电，仅窗外冷蓝霓虹斜照桌面',
      '- 人物：林夏、沈舟',
      '- 道具：湿透的牛皮纸袋、故障温控屏',
      '- 环境音：暴雨密集拍打玻璃，远处偶有闷雷',
      '',
      '[画面] 窗外霓虹冷光穿过雨痕打在书桌上，温控屏红点微弱闪烁。',
      '[动作] 林夏站在书桌左侧，指节发白地按住牛皮纸袋。',
      '[音效] 门锁发出干涩的咔哒轻响。',
      '[对白] 沈舟（压低声音，微喘）：你把那份备份藏去哪了？',
      '[对白] 林夏[V.O.]（平静冷淡）：他终究还是来了。',
      '[转场] 硬切',
      '',
      '## SC02 雨夜街角追逐',
      '- 内外景：外',
      '- 场地：老城区雨夜街角',
      '- 位置：便利店屋檐下',
      '- 时段：夜',
      '- 光影天气：暴雨倾盆，路灯暖黄与霓虹青蓝交错',
      '- 人物：沈舟',
      '- 环境音：雨声与远处车轮压水声',
      '',
      '[画面] 积水的石板路倒映着晃动的霓虹招牌。',
      '[动作] 沈舟冲出楼道，在便利店屋檐下停步四望。',
      '[音乐] 低沉弦乐渐入，节奏紧绷。',
    ].join('\n');

    const result = parseScreenplay(sample, { preset: 'film' });
    expect(result.isStrictValid).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.document.scenes).toHaveLength(2);

    const sc1 = result.document.scenes[0]!;
    expect(sc1.code).toBe('SC01');
    expect(sc1.title).toBe('停电后的书房对峙');
    expect(sc1.setting).toBe('内');
    expect(sc1.venue).toBe('林夏公寓');
    expect(sc1.location).toBe('书房靠窗长桌前');
    expect(sc1.timeOfDay).toBe('夜');
    expect(sc1.characters).toEqual(['林夏', '沈舟']);
    expect(sc1.props).toEqual(['湿透的牛皮纸袋', '故障温控屏']);
    expect(sc1.ambience).toContain('暴雨');
    expect(sc1.blocks).toHaveLength(6);
    expect(sc1.blocks[3]).toEqual({
      type: 'dialogue',
      character: '沈舟',
      parenthetical: '压低声音，微喘',
      text: '你把那份备份藏去哪了？',
    });
    expect(sc1.blocks[4]).toEqual({
      type: 'dialogue',
      character: '林夏',
      extension: 'V.O.',
      parenthetical: '平静冷淡',
      text: '他终究还是来了。',
    });

    const formatted = formatScreenplay(result.document, { preset: 'film' });
    const reparsed = parseScreenplay(formatted, { preset: 'film' });
    expect(reparsed.isStrictValid).toBe(true);
    expect(reparsed.document).toEqual(result.document);
  });

  it('supports all 6 video presets including tutorial, ad, podcast, vlog, and nature fields', () => {
    expect(getScreenplayCodePrefix('film')).toBe('SC');
    expect(getScreenplayCodePrefix('podcast')).toBe('SEG');
    expect(getScreenplayCodePrefix('vlog')).toBe('SEG');
    expect(getScreenplayCodePrefix('tutorial')).toBe('SEC');
    expect(getScreenplayCodePrefix('ad')).toBe('BEAT');
    expect(getScreenplayCodePrefix('nature')).toBe('REEL');

    const adScript = [
      '## BEAT01 黄金三秒痛点引入',
      '- 内外景：内',
      '- 场地：极简咖啡吧台',
      '- 位置：手冲台面正前方',
      '- 时段：晨',
      '- 光影天气：柔和晨光斜射，浅木色暖调',
      '- 人物：无',
      '- 道具：冷萃咖啡瓶、冰杯',
      '- 卖点目标：Hook 抓住困倦上班族痛点',
      '- 预估时长：3s',
      '',
      '[画面] 冰块落入透明玻璃杯，深琥珀色咖啡液倾泻溅起细密水花。',
      '[音效] 清脆冰块碰撞声与倾倒液流声。',
      '[字幕] 3秒唤醒全天状态',
      '[对白] 旁白[V.O.]（轻快）：早起还在等外卖咖啡？',
    ].join('\n');

    const adParsed = parseScreenplay(adScript, { preset: 'ad' });
    expect(adParsed.isStrictValid).toBe(true);
    expect(adParsed.issues).toHaveLength(0);
    const beat = adParsed.document.scenes[0]!;
    expect(beat.code).toBe('BEAT01');
    expect(beat.characters).toEqual([]);
    expect(beat.sellingPoint).toContain('Hook');
    expect(beat.durationSec).toBe(3);
    expect(beat.blocks.map((b) => b.type)).toEqual(['visual', 'sfx', 'subtitle', 'dialogue']);

    const tutorialScript = [
      '## SEC01 主光高度与45度夹角',
      '- 场地：教学摄影棚',
      '- 位置：主讲桌与布光演示区',
      '- 光影天气：中性色温柔光，主体清晰',
      '- 人物：讲师',
      '- 核心要点：45度侧逆主光塑造人脸立体感',
      '',
      '[对白] 讲师（清晰稳重）：先把主光放在人物斜前方 45 度位置。',
      '[空镜] 俯视布光示意图高亮 45 度主光箭头与阴影落点。',
      '[字幕] 主光角度 = 45° 侧前方',
    ].join('\n');

    const tutParsed = parseScreenplay(tutorialScript, { preset: 'tutorial' });
    expect(tutParsed.isStrictValid).toBe(true);
    expect(tutParsed.issues).toHaveLength(0);
    expect(tutParsed.document.scenes[0]?.keyPoint).toContain('45度');
    expect(tutParsed.document.scenes[0]?.blocks[1]?.type).toBe('broll');
  });

  it('gracefully parses and normalizes legacy screenplay syntax and fenced output', () => {
    const legacy = [
      '```markdown',
      '## SC01 雨夜街角 · 夜 · 外',
      '[画面] 细雨落在湿润石板路上。',
      '林夏：（低声）',
      '你终于来了。',
      '```',
    ].join('\n');

    const { text, parsed } = normalizeScreenplayText(legacy, { preset: 'film' });
    expect(parsed.document.scenes).toHaveLength(1);
    const sc = parsed.document.scenes[0]!;
    expect(sc.title).toBe('雨夜街角');
    expect(sc.setting).toBe('外');
    expect(sc.timeOfDay).toBe('夜');
    expect(sc.blocks).toHaveLength(2);
    expect(sc.blocks[1]).toEqual({
      type: 'dialogue',
      character: '林夏',
      parenthetical: '低声',
      text: '你终于来了。',
    });
    expect(text).toContain('## SC01 雨夜街角');
    expect(text).toContain('[对白] 林夏（低声）：你终于来了。');
  });

  it('reports validation warnings for missing metadata and error for empty script', () => {
    const empty = parseScreenplay('   ', { preset: 'film' });
    expect(empty.isStrictValid).toBe(false);
    expect(empty.issues.some((i) => i.severity === 'error')).toBe(true);

    const incomplete = parseScreenplay('## SC01 无元数据场\n\n[画面] 一间空房间。', { preset: 'film' });
    expect(incomplete.isStrictValid).toBe(true);
    expect(incomplete.issues.some((i) => i.field === 'venue' && i.severity === 'warning')).toBe(true);
    expect(incomplete.issues.some((i) => i.field === 'location' && i.severity === 'warning')).toBe(true);
    expect(incomplete.issues.some((i) => i.field === 'weatherLight' && i.severity === 'warning')).toBe(true);
  });

  it('generates preset-specific format guides without shot-size/camera instructions', () => {
    for (const preset of ['film', 'podcast', 'tutorial', 'vlog', 'ad', 'nature'] as const) {
      const guide = buildScreenplayFormatSpecGuide(preset);
      expect(guide).toContain('ADSP v1.0');
      expect(guide).toContain('禁止写入景别');
      expect(guide).toContain('场地');
      expect(guide).toContain('位置');
    }
  });
});

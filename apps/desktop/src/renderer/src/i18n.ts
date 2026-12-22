export type AppLanguage = 'zh' | 'en';

export interface UiMessages {
  nav: {
    storyboard: string;
    shotStudio: string;
    assetPool: string;
    assembly: string;
  };
  topbar: {
    noProject: string;
    selectProject: string;
    newProject: string;
    today: string;
    buildProxy: string;
    archive: string;
    export: string;
    settings: string;
  };
  settings: {
    title: string;
    searchPlaceholder: string;
    groups: {
      preferences: string;
      system: string;
    };
    sections: {
      display: string;
      general: string;
      workstations: string;
      engines: string;
      storage: string;
      shortcuts: string;
      about: string;
    };
    display: {
      heading: string;
      subtitle: string;
      generalCard: string;
      languageLabel: string;
      languageDesc: string;
      appearanceLabel: string;
      themeLight: string;
      themeDark: string;
      themeSystem: string;
      typographyCard: string;
      fontFamilyLabel: string;
      fontFamilyDesc: string;
      fontCustomPlaceholder: string;
      fontSizeLabel: string;
      fontSizeDesc: string;
      previewLabel: string;
      previewText: string;
      resetDefaults: string;
    };
    comingSoonTitle: string;
    comingSoonDesc: string;
    done: string;
  };
  workbench: {
    chapterTree: string;
    emptyChapters: string;
    powerBins: string;
    asrStrip: string;
    asrHint: string;
    heroTitle: string;
    heroSubtitle: string;
    newProjectBtn: string;
    generate: string;
    promptPlaceholder: string;
  };
}

export const UI_MESSAGES: Record<AppLanguage, UiMessages> = {
  zh: {
    nav: {
      storyboard: '分镜画布',
      shotStudio: '镜头精修',
      assetPool: '公共素材库',
      assembly: '合成与归档',
    },
    topbar: {
      noProject: '未打开项目',
      selectProject: '切换项目...',
      newProject: '新建独立项目',
      today: '今日',
      buildProxy: '构建 720p 代理',
      archive: '归档',
      export: '导出 (FFmpeg)',
      settings: '应用设置',
    },
    settings: {
      title: '设置',
      searchPlaceholder: '搜索设置...',
      groups: {
        preferences: '偏好设置',
        system: '系统与引擎',
      },
      sections: {
        display: '显示与外观',
        general: '通用设置',
        workstations: '工作站',
        engines: '引擎与模型',
        storage: '存储与路径',
        shortcuts: '快捷键',
        about: '关于 AirDirector',
      },
      display: {
        heading: '显示与外观',
        subtitle: '自定义界面语言、明暗主题以及全局显示字体。',
        generalCard: '常规',
        languageLabel: '界面语言',
        languageDesc: '切换应用界面显示语言（中文 / English）',
        appearanceLabel: '外观主题',
        themeLight: '浅色',
        themeDark: '深色',
        themeSystem: '跟随系统',
        typographyCard: '字体排版',
        fontFamilyLabel: '显示字体',
        fontFamilyDesc: '选择预设字体或输入本机已安装的字体名称',
        fontCustomPlaceholder: '输入字体名称，如 PingFang SC',
        fontSizeLabel: '字体大小',
        fontSizeDesc: '调整应用全局界面文字字号',
        previewLabel: '实时预览',
        previewText: 'AirDirector 导演工作台 · 00:01:24:12 · 20–40 分钟长视频与 4K60 风光创作',
        resetDefaults: '恢复默认显示',
      },
      comingSoonTitle: '预留设置分区',
      comingSoonDesc: '后续版本将在此持续补充对应配置项。',
      done: '完成',
    },
    workbench: {
      chapterTree: '章节目录',
      emptyChapters: '尚未打开项目，请创建或选择一个独立项目空间',
      powerBins: '公共素材快捷区',
      asrStrip: '人声与 ASR 脚本驱动条',
      asrHint: '导入主音轨后将自动执行本地 ASR 切分章节并高亮 B-Roll Gap 空镜缺口',
      heroTitle: 'AirDirector 独立项目工作台',
      heroSubtitle:
        '每个项目拥有独立的 5 目录骨架、project.json 与 project.db（SQLite WAL + 纯相对路径），彻底隔离工作与资源。',
      newProjectBtn: '新建独立项目',
      generate: '生成',
      promptPlaceholder: '输入一句镜头描述，提交前自动执行：成本预估 → Recipe Hash 去重 → 预算检查...',
    },
  },
  en: {
    nav: {
      storyboard: 'Storyboard',
      shotStudio: 'Shot Studio',
      assetPool: 'Asset Pool',
      assembly: 'Sequence & Export',
    },
    topbar: {
      noProject: 'No Project Open',
      selectProject: 'Switch Project...',
      newProject: 'New Isolated Project',
      today: 'Today',
      buildProxy: 'Build 720p Proxy',
      archive: 'Archive',
      export: 'Export (FFmpeg)',
      settings: 'Settings',
    },
    settings: {
      title: 'Settings',
      searchPlaceholder: 'Search settings...',
      groups: {
        preferences: 'PREFERENCES',
        system: 'SYSTEM & ENGINES',
      },
      sections: {
        display: 'Display & Appearance',
        general: 'General',
        workstations: 'Workstations',
        engines: 'Engines & Models',
        storage: 'Storage & Paths',
        shortcuts: 'Keyboard Shortcuts',
        about: 'About AirDirector',
      },
      display: {
        heading: 'Display & Appearance',
        subtitle: 'Configure interface language, theme appearance, and display typography.',
        generalCard: 'General',
        languageLabel: 'Language',
        languageDesc: 'Switch UI language between Chinese and English',
        appearanceLabel: 'Appearance',
        themeLight: 'Light',
        themeDark: 'Dark',
        themeSystem: 'System',
        typographyCard: 'Typography',
        fontFamilyLabel: 'Font Family',
        fontFamilyDesc: 'Choose a preset font or enter any installed system font name',
        fontCustomPlaceholder: 'Enter font name, e.g. SF Pro Text',
        fontSizeLabel: 'Font Size',
        fontSizeDesc: 'Adjust the global interface text size',
        previewLabel: 'Live Preview',
        previewText: 'AirDirector Director Workbench · 00:01:24:12 · 1080p30 & 4K60 Workflows',
        resetDefaults: 'Reset Display Defaults',
      },
      comingSoonTitle: 'Upcoming Section',
      comingSoonDesc: 'Additional configuration options will be added here in upcoming milestones.',
      done: 'Done',
    },
    workbench: {
      chapterTree: 'CHAPTER TREE',
      emptyChapters: 'No project open. Create or select an isolated project workspace.',
      powerBins: 'POWER BINS (SHARED)',
      asrStrip: 'VOICEOVER & ASR SCRIPT STRIP',
      asrHint: 'Import a master audio track to run local ASR segmentation and highlight B-Roll gaps.',
      heroTitle: 'AirDirector Isolated Project Workbench',
      heroSubtitle:
        'Each project keeps its own 5-directory skeleton, project.json, and project.db (SQLite WAL + relative paths).',
      newProjectBtn: 'New Project',
      generate: 'Generate',
      promptPlaceholder: 'Describe a shot — cost check, Recipe Hash dedup, and budget guard run before submit...',
    },
  },
};

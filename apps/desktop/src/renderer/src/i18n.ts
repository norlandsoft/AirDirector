export type AppLanguage = 'zh' | 'en';

export interface UiMessages {
  nav: {
    script: string;
    projectAssets: string;
    storyboard: string;
    shoot: string;
    edit: string;
    deliver: string;
    assetPool: string;
  };
  topbar: {
    noProject: string;
    selectProject: string;
    newProject: string;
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
      prompts: string;
      modelStorage: string;
      storage: string;
      shortcuts: string;
      about: string;
    };
    agents: {
      subtitle: string;
    };
    prompts: {
      subtitle: string;
    };
    modelStorage: {
      subtitle: string;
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
    storage: {
      subtitle: string;
      workspaceCard: string;
      badgeDefault: string;
      badgeCustom: string;
      workspacePathLabel: string;
      workspacePathDesc: string;
      chooseDir: string;
      openInFinder: string;
      migrateSettingsLabel: string;
      defaultPathHint: string;
      resetDefault: string;
      applyPath: string;
      saving: string;
      loading: string;
      electronOnly: string;
      emptyPathError: string;
      appliedSuccess: string;
      appliedMigrated: string;
      appliedReloaded: string;
      resetSuccess: string;
      layoutCard: string;
      openDir: string;
      subdirs: {
        config: { title: string; desc: string };
        library: { title: string; desc: string };
        projects: { title: string; desc: string };
        cache: { title: string; desc: string };
        logs: { title: string; desc: string };
      };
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
      script: '创作',
      projectAssets: '资产库',
      storyboard: '分镜',
      shoot: '拍摄',
      edit: '剪辑',
      deliver: '交付',
      assetPool: '素材库',
    },
    topbar: {
      noProject: '未打开项目',
      selectProject: '切换项目...',
      newProject: '新建独立项目',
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
        engines: '智能体设置',
        prompts: '提示词管理',
        modelStorage: '模型存储',
        storage: '存储与路径',
        shortcuts: '快捷键',
        about: '关于 AirDirector',
      },
      agents: {
        subtitle: '配置 DeepSeek、Antigravity 与 Codex 智能体，并直接调用执行智能任务。',
      },
      prompts: {
        subtitle:
          '按「创作 → 筹备 → 分镜 → 拍摄」流程统一查看与微调各工作项提示词，并按视频类型与智能体 CLI 分别适配。',
      },
      modelStorage: {
        subtitle: '通过远程工作站 Agent 查看服务器端模型目录结构、磁盘余量与权重文件。',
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
        fontFamilyDesc: '选择应用全局界面显示字体',
        fontCustomPlaceholder: '输入字体名称，如 PingFang SC',
        fontSizeLabel: '字体大小',
        fontSizeDesc: '等比例调整全局界面文字字号',
        previewLabel: '实时预览',
        previewText: 'AirDirector 导演工作台 · 00:01:24',
        resetDefaults: '恢复默认显示',
      },
      storage: {
        subtitle: '指定平台工作目录，集中管理设置库、公共资料库、默认项目区、缓存与运行日志。',
        workspaceCard: '平台工作目录',
        badgeDefault: '默认工作目录',
        badgeCustom: '自定义工作目录',
        workspacePathLabel: '工作目录路径',
        workspacePathDesc: '缺省为应用根目录下的 workspace 子目录，切换后将自动初始化标准子目录结构。',
        chooseDir: '选择目录',
        openInFinder: '打开目录',
        migrateSettingsLabel: '若目标目录尚无设置库，自动安全迁移当前设置库 (settings.db)',
        defaultPathHint: '默认路径：',
        resetDefault: '恢复默认目录',
        applyPath: '应用路径',
        saving: '应用中...',
        loading: '正在读取平台工作目录配置...',
        electronOnly: '当前处于浏览器预览模式，请在 Electron 桌面端修改工作目录。',
        emptyPathError: '请输入或选择有效的工作目录路径。',
        appliedSuccess: '平台工作目录已切换并完成子目录校验。',
        appliedMigrated: '平台工作目录已切换，当前设置库已安全迁移至新目录。',
        appliedReloaded: '平台工作目录已切换，并已载入目标目录中已有的设置库。',
        resetSuccess: '已恢复至默认平台工作目录。',
        layoutCard: '标准子目录规划',
        openDir: '打开',
        subdirs: {
          config: {
            title: '平台设置与配置库',
            desc: '存放全局设置数据库 settings.db、外观偏好、算力工作站与项目位置索引。',
          },
          library: {
            title: '全局公共资料库 (Power Bins)',
            desc: '存放全局资产索引 library.db 及 8 大素材分类目录，供所有项目零复制逻辑引用。',
          },
          projects: {
            title: '缺省独立项目区',
            desc: '新建独立项目的默认存储目录，每个项目保持独立骨架与 project.db。',
          },
          cache: {
            title: '平台临时缓存',
            desc: '存放缩略图缓存、远程资产下载暂存及可随时重建的中间文件。',
          },
          logs: {
            title: '运行与诊断日志',
            desc: '存放平台结构化运行日志与外部引擎（ComfyUI / FFmpeg）诊断输出。',
          },
        },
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
      promptPlaceholder: '输入一句镜头描述，提交前自动执行 Recipe Hash 去重...',
    },
  },
  en: {
    nav: {
      script: 'Create',
      projectAssets: 'Assets',
      storyboard: 'Storyboard',
      shoot: 'Shoot',
      edit: 'Edit',
      deliver: 'Deliver',
      assetPool: 'Library',
    },
    topbar: {
      noProject: 'No Project Open',
      selectProject: 'Switch Project...',
      newProject: 'New Isolated Project',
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
        engines: 'AI Agents',
        prompts: 'Prompt Management',
        modelStorage: 'Model Storage',
        storage: 'Storage & Paths',
        shortcuts: 'Keyboard Shortcuts',
        about: 'About AirDirector',
      },
      agents: {
        subtitle: 'Configure DeepSeek, Antigravity, and Codex agents and run intelligent tasks.',
      },
      prompts: {
        subtitle:
          'Inspect and fine-tune prompts in workflow order (Create → Prep → Storyboard → Shoot) by video type and Agent CLI.',
      },
      modelStorage: {
        subtitle: 'Inspect remote workstation model folders, disk usage, and weight files via Agent.',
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
        fontFamilyDesc: 'Choose the global interface display font',
        fontCustomPlaceholder: 'Enter font name, e.g. SF Pro Text',
        fontSizeLabel: 'Font Size',
        fontSizeDesc: 'Proportionally scale global interface text size',
        previewLabel: 'Live Preview',
        previewText: 'AirDirector Workbench · 00:01:24',
        resetDefaults: 'Reset Display Defaults',
      },
      storage: {
        subtitle:
          'Configure the platform workspace directory storing settings DB, global asset library, default projects, cache, and logs.',
        workspaceCard: 'PLATFORM WORKSPACE',
        badgeDefault: 'Default Workspace',
        badgeCustom: 'Custom Workspace',
        workspacePathLabel: 'Workspace Directory',
        workspacePathDesc:
          'Defaults to the workspace/ subdirectory under the application root. Standardized subdirectories are initialized automatically.',
        chooseDir: 'Choose Folder',
        openInFinder: 'Open Folder',
        migrateSettingsLabel:
          'Automatically migrate current settings.db if the target workspace has none',
        defaultPathHint: 'Default:',
        resetDefault: 'Reset to Default',
        applyPath: 'Apply Path',
        saving: 'Applying...',
        loading: 'Loading platform workspace configuration...',
        electronOnly: 'Directory changes require the Electron desktop app.',
        emptyPathError: 'Please enter or select a valid workspace directory path.',
        appliedSuccess: 'Platform workspace updated and subdirectories verified.',
        appliedMigrated: 'Platform workspace updated and settings.db safely migrated.',
        appliedReloaded: 'Platform workspace updated and existing settings.db loaded.',
        resetSuccess: 'Restored default platform workspace directory.',
        layoutCard: 'STANDARD SUBDIRECTORY LAYOUT',
        openDir: 'Open',
        subdirs: {
          config: {
            title: 'Platform Settings & Config',
            desc: 'Stores settings.db, display preferences, remote workstations, and project location registry.',
          },
          library: {
            title: 'Global Asset Library (Power Bins)',
            desc: 'Stores library.db and 8 asset category folders for zero-copy logical references across projects.',
          },
          projects: {
            title: 'Default Projects Folder',
            desc: 'Default parent folder for newly created isolated project workspaces.',
          },
          cache: {
            title: 'Platform Cache',
            desc: 'Stores thumbnails, remote download staging, and regenerable temporary files.',
          },
          logs: {
            title: 'Application & Engine Logs',
            desc: 'Stores structured runtime logs and external engine diagnostics.',
          },
        },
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
      promptPlaceholder: 'Describe a shot — Recipe Hash dedup runs before submit...',
    },
  },
};

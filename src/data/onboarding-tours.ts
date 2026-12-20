/**
 * Onboarding Spotlight Tour definitions for VoxFigura workspaces.
 *
 * Strictly uses official VoxFigura Core model names and zero UI Emoji.
 * Edition-specific exploration tour lives in `@vocalcut/edition` so the public
 * bundle remains cleanly isolated.
 */

import { editionTourDefinition, exploreLabel } from '@vocalcut/edition';
import { currentLocale, ensureNamespace, t } from '@/i18n';

export type TourPageId =
  | 'home'
  | 'explore'
  | 'main'
  | 'ipa'
  | 'm27'
  | 'mixer'
  | 'continuum'
  | 'dialect'
  | 'card'
  | 'arranger'
  | 'stage';

export type TourPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface TourStepAction {
  id: string;
  label: string;
  icon?: string;
}

export interface TourStep {
  id: string;
  selector?: string | readonly string[];
  extraSelectors?: readonly string[];
  allowPageInteraction?: boolean;
  onEnterActionId?: string;
  onLeaveActionId?: string;
  title: string;
  body: string;
  tip?: string;
  placement?: TourPlacement;
  padding?: number;
  widget?: 'appearance-picker';
  nextLabel?: string;
  action?: TourStepAction;
}

export interface TourDefinition {
  pageId: TourPageId;
  title: string;
  shortDesc: string;
  icon: string;
  navId: string;
  steps: readonly TourStep[];
}

export const BASE_TOUR_DEFINITIONS: Record<Exclude<TourPageId, 'explore'>, TourDefinition> = {
  home: {
    pageId: 'home',
    title: '首页工作台概览',
    shortDesc: '换肤配色、默认合成设置、9 个工具入口与引擎状态',
    icon: 'home',
    navId: 'home',
    steps: [
      {
        id: 'home-style-picker',
        title: '先挑一套顺眼的界面风格',
        body: '在下方点选设计风格、明暗主题、配色与底纹即可实时预览，选好后继续。',
        placement: 'center',
        widget: 'appearance-picker',
        nextLabel: '选好了，继续导览',
      },
      {
        id: 'home-synth-speaker',
        selector: '[data-tour="home-synth-speaker"]',
        title: '全局设置 1 · 默认说话人音色',
        body: '决定全站新合成语音的默认音色。可以直接用内置默认音色，也可以上传 2–15 秒干声录音作为参考音色。',
        placement: 'bottom',
        padding: 10,
      },
      {
        id: 'home-synth-render',
        selector: '[data-tour="home-synth-render"]',
        title: '全局设置 2 · 神经或物理合成',
        body: '切换全局默认的音频合成方式。神经合成（Tract2Vox-Lite）听感自然且快，VTL 2.4 物理合成适合严谨声学演示。',
        placement: 'bottom',
        padding: 10,
      },
      {
        id: 'home-catalog',
        selector: '[data-tour="home-catalog"]',
        title: '9 个工具入口与最近使用',
        body: '按发音重建、调控实验、编曲剪辑分组列出全部 9 个工作台，下方还会记录最近用过的模块，随时可跨区切换。',
        placement: 'top',
        padding: 10,
      },
      {
        id: 'home-engine',
        selector: '[data-tour="home-engine"]',
        title: '引擎连接状态与帮助入口',
        body: '实时显示本地引擎连接状态，点进去可管理模型。旁侧可调外观与看致谢，底部和右上帮助菜单随时可看说明或重播指引。',
        placement: 'bottom',
        padding: 10,
      },
    ],
  },

  main: {
    pageId: 'main',
    title: '语音合成与多轨标注',
    shortDesc: '文字与音标合成、实时声道拖动、四联声学图与多轨精修',
    icon: 'waveform',
    navId: 'main',
    steps: [
      {
        id: 'main-topbar',
        selector: '[data-tour="main-topbar"]',
        title: '顶栏：切声源、换音色与流转导出',
        body: '顶栏右侧可在神经合成与 VTL 物理合成间切换、挑选说话人音色，也能点「发送音频」直达他页或导出音频与标注。',
        placement: 'bottom',
        padding: 8,
      },
      {
        id: 'main-files',
        selector: ['#rm-corpus-drawer', '[data-tour="main-file-tools"]', '[data-tour="main-files"]'],
        extraSelectors: ['[data-tour="main-timeline"]'],
        allowPageInteraction: true,
        onEnterActionId: 'main-open-corpus-drawer',
        onLeaveActionId: 'main-close-corpus-drawer',
        title: '语料目录：拖入内置示例到时间轴',
        body: '左侧「语料目录」已默认内置示例工程 [ljɯb. ɢʷɯʔ. daŋ. sŋ̊ʰraʔ].vcproj。按住它直接拖到下方时间轴松手即可上轨，也可点下方按钮一键载入。',
        tip: '引导卡片已避开左侧抽屉与下方时间轴，可直接拖拽体验。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'main-load-builtin-corpus',
          label: '一键载入内置示例语料',
          icon: 'folder-open',
        },
      },
      {
        id: 'main-corpus-play',
        selector: '[data-tour="main-play-btn"]',
        extraSelectors: ['[data-tour="main-timeline"]'],
        allowPageInteraction: true,
        onEnterActionId: 'main-close-corpus-drawer',
        title: '点击播放：合成试听已上轨语料',
        body: '语料上轨后，点击左下角「播放」即可神经合成试听，并联动观看上方声道口型与四联声学图；若尚未拖入，点下方按钮可一键载入并试听。',
        tip: '也支持拖动时间轴边界、双击音素修改或按 Space 从当前位置随时暂停/续播。',
        placement: 'top',
        padding: 8,
        action: {
          id: 'main-play-corpus-demo',
          label: '合成并试听示例语料',
          icon: 'play',
        },
      },
      {
        id: 'main-g2p-demo',
        selector: '[data-tour="main-g2p-bar"]',
        title: '底栏输入与混排一键试听',
        body: '底栏支持中英日韩粤、古汉语/方言与 [IPA] 混排，也能用 {F } 假声、{W } 耳语。输入后点「编译入轨」再播放，马上试听。',
        tip: '点下方按钮自动填入示例并试听；词典设置与语速也在这一栏。',
        placement: 'top',
        padding: 8,
        action: {
          id: 'main-compile-voqs-demo',
          label: '填入示例并编译合成试听',
          icon: 'play',
        },
      },
      {
        id: 'main-ipa-quick',
        selector: '[data-tour="main-ipa-quick"]',
        title: '左侧快捷音素替换板',
        body: '选中时间轴里的音素，单击这里就能替换口型，附加符自动叠加。按住 Ctrl 单击只复制符号，右上可直达完整音标表。',
        tip: '拖动右侧竖线可调栏宽，双击恢复默认。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'main-tract',
        selector: '[data-tour="main-tract"]',
        title: '2D / 3D 声道拖动与「持续发声」',
        body: '中栏可切 2D 与 3D 声道，直接拖舌体、舌尖、双唇或软腭调口型。点底栏「持续发声」还能边拖舌位边听实时声音变化。',
        tip: '按 Esc 随时停止持续发声，点「复位」还原当前音素的标准构型。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'main-inspector',
        selector: '[data-tour="main-inspector"]',
        title: '按需展开 19 维构型精调侧栏',
        body: '想精确调数值时，点右上角「精调参数」滑出 19 项声道滑杆，拖动时声道与声学图实时联动，松手自动记入撤销记录。',
        placement: 'bottom',
        padding: 8,
        action: {
          id: 'main-toggle-tract-params',
          label: '展开 / 收起 19 维精调参数',
          icon: 'sliders',
        },
      },
      {
        id: 'main-trio',
        selector: '[data-tour="main-trio"]',
        title: '右侧四联声学分析图',
        body: '同步展示截面积、共振峰频谱、口腔横截面唇形与 F1–F2 元音图。点图可扫描任意截面，也能直接拖动正面唇形手柄。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'main-timeline',
        selector: '[data-tour="main-timeline"]',
        title: '多轨时间轴与精修工具',
        body: '下方联动显示音节、音素、构型、基频、发声态、声门下压与宽带语谱图轨，各轨可折叠或拖拽排序。拖边界改时长、双击改字改音标，框选后可试听、去静音或剪切。',
        tip: '按 Space 从当前位置暂停/续播（有选区时在选区内播放），Ctrl+滚轮缩放时间轴，Ctrl+Z 撤销。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'main-guide-btn',
        selector: ['[data-tour="main-guide-btn"]', '[data-tour="main-topbar"]'],
        title: '随时查阅详版使用说明',
        body: '想查混排语法细节、快捷操作或完整物理案例，点右上角「使用说明」就能打开本页手册，也可随时重播这份指引。',
        placement: 'bottom',
        padding: 6,
      },
    ],
  },

  ipa: {
    pageId: 'ipa',
    title: '国际音标表 Plus',
    shortDesc: '三套国际音标查听、实录语谱、动态元音图与声道微调',
    icon: 'ipa',
    navId: 'ipa',
    steps: [
      {
        id: 'ipa-system-tabs',
        selector: '[data-tour="ipa-topbar"]',
        title: '切换三套音标体系与搜索筛选',
        body: '顶栏左侧可切标准 IPA、临床扩展 extIPA 与 VoQS 音质符号。右侧搜索框支持按符号或中英文名筛选，还能调矩阵字号。',
        tip: '按 Ctrl+F 聚焦搜索框，点「参考录音库」集中浏览全部实录。',
        placement: 'bottom',
        padding: 8,
      },
      {
        id: 'ipa-pose-set',
        selector: '[data-tour="ipa-pose-set"]',
        title: '构型方案与只读基线保护',
        body: '出厂默认构型受只读保护，避免改乱标准基线。点「新建一套构型」可建个人副本，直接微调保存也会自动派生新方案。',
        placement: 'bottom',
        padding: 6,
      },
      {
        id: 'ipa-matrix',
        selector: '[data-tour="ipa-matrix"]',
        title: '辅音矩阵：单击试听，双击复制',
        body: '辅音表按发音部位和方式排布，阴影格代表生理上无法发出的音。悬停看释义，单击载入右侧详情，双击或 Ctrl+C 复制。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'ipa-vowels',
        selector: ['[data-tour="ipa-vowels"]', '[data-tour="ipa-matrix"]'],
        title: '元音图与声纹适配声学对照',
        body: '下滚左栏可并排看元音舌位图与动态声学元音图，支持切「声纹适配」按参考音色校准共振峰，播音时菱形点随轨迹滑移。',
        tip: '点下方按钮切到圆唇元音 [y]，对比与 [i] 的圆唇声学变化。',
        placement: 'top',
        padding: 8,
        action: {
          id: 'ipa-tour-select-y',
          label: '切到圆唇元音 [y] 看对比',
          icon: 'ipa',
        },
      },
      {
        id: 'ipa-timeline',
        selector: ['[data-tour="ipa-timeline"]', '[data-tour="ipa-matrix"]'],
        title: '波形、语谱图与多音源直点即播',
        body: '左栏底部展示实录波形与语谱图。直接点原录音或修订音按钮即可切换并开播，在图上拖动可逐帧联动右侧声道。',
        tip: '按 Space 或 P 播停；对比真实响度差时可切回「原始电平」。',
        placement: 'top',
        padding: 8,
        action: {
          id: 'ipa-tour-play-current',
          label: '试听当前音标并看声道动画',
          icon: 'play',
        },
      },
      {
        id: 'ipa-tract-viewport',
        selector: ['[data-tour="ipa-tract-viewport"]', '[data-tour="ipa-detail"]'],
        title: '拖动 2D / 3D 声道并写入时间轴',
        body: '右侧可切 2D 与 3D 声道直接拖改舌位、双唇与软腭，还能微调目标帧。改好后在下方试听保存，或一键写入时间轴音素。',
        tip: '选中独立附加符号时，下方按钮会自动变为无损叠加到当前音素。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'ipa-downloads',
        selector: ['[data-tour="ipa-downloads"]', '[data-tour="ipa-matrix"]'],
        title: 'VoQS 声门曲线与科研资料打包',
        body: '切到 VoQS 可看实录的十维声门曲线与声带示意，并写入时间轴。底部下载条支持导出当前音标或全库音频与轨迹压缩包。',
        tip: '点右上角「使用说明」随时查完整手册，或点下方预览 VoQS 视图。',
        placement: 'top',
        padding: 8,
        action: {
          id: 'ipa-tour-preview-voqs',
          label: '预览 VoQS 气声声门曲线',
          icon: 'sliders',
        },
      },
    ],
  },

  m27: {
    pageId: 'm27',
    title: '声道动态重建',
    shortDesc: '录音反演声道动画、换音色重合成、实时 3D 人头与流转',
    icon: 'reconstruct',
    navId: 'm27',
    steps: [
      {
        id: 'm27-input',
        selector: '[data-tour="m27-input"]',
        title: '导入或录制音频，在弹窗里编辑',
        body: '把录音拖到这里，或点「麦克风录音」现场采集。载入后可降噪、导入 TextGrid，或点「编辑录音」裁剪波形并准备原文。',
        tip: '手头没素材时，点下方按钮直接载入真人案例试用。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'm27-load-demo',
          label: '载入案例音频试用',
          icon: 'waveform',
        },
      },
      {
        id: 'm27-align',
        selector: '[data-tour="m27-input"]',
        title: '在「编辑录音」弹窗里转文字并对齐',
        body: '点左栏「编辑录音」可在弹窗里自动转文字并对齐音素，外导 TextGrid 也会自动保护。想先看效果，点下方直接试看案例对齐。',
        tip: '不做原文对齐也能直接反演声道轨迹。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'm27-align-demo',
          label: '试看案例原文对齐效果',
          icon: 'timeline',
        },
      },
      {
        id: 'm27-run',
        selector: '[data-tour="m27-run"]',
        title: '选好音色与模型，开始声道重建',
        body: '上方可沿用原音色或换参考音色，这里选神经或物理合成后点「开始声道重建」。之后只换音色或模型，点「轨迹重合成」不用重算。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'm27-run-demo',
          label: '立即开始声道重建',
          icon: 'reconstruct',
        },
      },
      {
        id: 'm27-transport',
        selector: '[data-tour="m27-transport"]',
        title: '三路对听、慢放与同步剪切',
        body: '可在原音、神经和物理重合成间切换对听且不丢播放位置，支持慢放和短窗精听。右侧还能把口型赋给音标，或框选同步剪切。',
        tip: '按 Space 或 P 原地暂停/续播（有选区时在选区内播停），Ctrl+X 剪切选区，Ctrl+Z 撤销。',
        placement: 'bottom',
        padding: 8,
        action: {
          id: 'm27-play-neural',
          label: '切到神经重合成并试听',
          icon: 'play',
        },
      },
      {
        id: 'm27-center',
        selector: '[data-tour="m27-center"]',
        title: '语谱图、音素边界与声道声门曲线',
        body: '中栏将语谱图、对齐边界和声道声门曲线逐帧对齐。滚轮缩放、拖竖线调边界、双击改字改音标，拖曲线可逐帧看右侧口型。',
        tip: '按左右方向键可 1 ms 微调播放头，标题栏可按需只看声道或声门轨。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'm27-right',
        selector: '[data-tour="m27-right"]',
        title: '右侧声道剖面与声带动画',
        body: '上方随播放头实时演示舌头、双唇和软腭动作，下方同步呈现声带开合与振动，可切换频闪慢看或实频观察。拖分隔条可调高度。',
        placement: 'left',
        padding: 8,
        action: {
          id: 'm27-toggle-labels',
          label: '开启器官标注预览',
          icon: 'eye',
        },
      },
      {
        id: 'm27-realtime',
        selector: '[data-tour="m27-realtime"]',
        title: '麦克风实时重建与 3D 透视人头',
        body: '勾好实时选项、选定音色和发声态后点「开始实时合成」，就能边说边看实时声道曲线，也能开摄像头体验 3D 透视人头驱动。',
        tip: '开实时合成音频建议戴耳机防回声；想留存分析请勾「保留实时录音」。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'm27-handoff',
        selector: '[data-tour="m27-handoff"]',
        title: '用「发送音频」一键送往其他工作区',
        body: '点击底部「发送音频」下拉菜单，可把音频、声道轨迹和对齐标注送去语音合成页面精修、调音台改发声态、编曲改唱、剪辑或连续统。',
        tip: '切去别页时这里的数据会自动保留；顶部「使用说明」随时可查手册。',
        placement: 'right',
        padding: 8,
      },
    ],
  },

  mixer: {
    pageId: 'mixer',
    title: '发声调音台',
    shortDesc: '单人发声态随时间调制、双人器官互换与三路对比听感',
    icon: 'sliders',
    navId: 'mixer',
    steps: [
      {
        id: 'mixer-mode',
        selector: '[data-tour="mixer-mode"]',
        title: '选单人调发声态或双人换器官',
        body: '顶部可切换「发声态调制」和「双人器官混合」，下面选择神经合成或 VTL 物理合成。两种模式的编辑结果各自独立保存。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'mixer-input',
        selector: ['[data-tour="mixer-input"]', '[data-tour="mixer-dual-input"]'],
        title: '导入或录制干声，支持一键降噪',
        body: '拖入录音或直接麦克风采集，系统会自动反演声道与声门轨迹。载入后能一键降噪、裁剪对齐，没素材点下方直接载入示例。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'mixer-load-demo',
          label: '载入案例音频试用',
          icon: 'waveform',
        },
      },
      {
        id: 'mixer-presets',
        selector: ['[data-tour="mixer-presets"]', '[data-tour="mixer-dual-groups"]'],
        title: '挑发声态预设或双人器官轨',
        body: '单人模式可直接套用气声、紧声、嘎裂、假声、耳语等预设，也能点高级调节细调声门或复刻当前音质；双人模式勾选要迁移的器官。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'mixer-plot',
        selector: '[data-tour="mixer-plot"]',
        title: '画一条随时间变化的调制曲线',
        body: '上方工具条可切波形或语谱底图、套用渐强渐弱模板，下方画布单击加点、拖点改强度，双击或右键删点，让嗓音自然过渡。',
        tip: '有原文对齐时会自动吸附音素边界，按住 Alt 可临时取消吸附。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'mixer-acoustic',
        selector: '[data-tour="mixer-acoustic"]',
        title: '保护清辅音与基频联动微调',
        body: '软门控能保护清辅音不发浑，平滑滑杆防切换爆音。勾选「F0 联动」会让假声自动抬高、嘎裂自然压低，需要时还能手调半音。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'mixer-compare',
        selector: '[data-tour="mixer-compare"]',
        title: '生成成品并三路对比试听',
        body: '点上方「生成时变调制音频」产出成品后，可在这里对比原声、重建基线和调音成品。展开底部折叠条还能查看声学指标对比表。',
        tip: '按 Space 从当前位置暂停/续播，按 B 键可在当前播放位置无缝切轨对比。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'mixer-handoff',
        selector: '[data-tour="mixer-handoff"]',
        title: '下载成品或送往其他工作区',
        body: '满意后可下载 WAV 成品，或一键把调好的声音连同对齐标注送去声道重建、语音合成页面、编曲、剪辑和连续统继续制作。',
        tip: '随时可点右上角「使用说明」查看界面图解与详细操作说明。',
        placement: 'top',
        padding: 8,
      },
    ],
  },

  continuum: {
    pageId: 'continuum',
    title: '声道连续统',
    shortDesc: '设置两端语音与变化维度，批量生成渐变网格与刺激包',
    icon: 'grid',
    navId: 'continuum',
    steps: [
      {
        id: 'continuum-endpoints',
        selector: '[data-tour="continuum-endpoints"]',
        title: '选好端点 A 和端点 B',
        body: '两端点都支持选预设、自由音素、录音或导入音频，也能随时降噪、弹窗裁剪和一键互换 A 与 B。推荐用单音节，过渡最干净。',
        tip: '点下方按钮可一键载入「算 ↔ swan」真人录音马上体验。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'continuum-load-suan-swan',
          label: '一键载入 算 ↔ swan 真人录音',
          icon: 'sparkles',
        },
      },
      {
        id: 'continuum-axes',
        selector: '[data-tour="continuum-axes"]',
        title: '设定单轴渐变或二维矩阵',
        body: '单轴默认按步数从 A 渐变到 B；勾选「启用第二维度」后，还能把音高、发声态、时长、气压或单个构音部位组合成二维矩阵。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'continuum-locks',
        selector: '[data-tour="continuum-locks"]',
        title: '锁定单个器官与对齐时长',
        body: '做控制变量实验时，可以锁定双唇、舌背、舌尖、软腭或下颌保持端点 A 不变，也能勾「端点等时长对齐」排除时长差异干扰。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'continuum-synth',
        selector: '[data-tour="continuum-synth"]',
        title: '切换神经或物理合成与参考音色',
        body: '这里可在神经合成（Tract2Vox-Lite）与 VTL 物理合成间切换。神经模式下可固定参考音色，让整组渐变刺激像同一个人发音。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'continuum-grid',
        selector: '[data-tour="continuum-grid"]',
        title: '声道轮廓矩阵：单击选格、双击试听',
        body: '每格实时画出对应的声道口型与共振峰。单击只选中查看分析，双击或点播放键试听，滚轮可同步缩放所有格子的声道视野。',
        tip: '方向键切格，按 Space 或 Enter 试听当前选中格。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'continuum-inspector',
        selector: ['[data-tour="continuum-inspector"]', '[data-tour="continuum-grid"]'],
        title: '叠影分析与「对比听 A·中·B」',
        body: '下方并排展示当前格声道叠影、F1–F2 元音轨迹和变化最大的构音参数。点「对比听 A·中·B」可连播对比两端点与当前格听感。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'continuum-actions',
        selector: ['[data-tour="continuum-actions"]', '[data-tour="continuum-grid"]'],
        title: '批量合成、发送音频与导出刺激包',
        body: '工具栏可试听整条序列、一键合成全部并导出含音频与表格的刺激包 ZIP；选中单格还能通过「发送音频」下拉送往其他工作区。',
        tip: '点左上角「使用说明」随时查阅手册或重播本指引。',
        placement: 'bottom',
        padding: 8,
      },
    ],
  },

  dialect: {
    pageId: 'dialect',
    title: '发音词典管理',
    shortDesc: '四栏依次管理词典库、查字试听、改音与变调规则、调型画布及《汉字音典》扩展',
    icon: 'dialect',
    navId: 'dialect',
    steps: [
      {
        id: 'dialect-library',
        selector: '[data-tour="dialect-library"]',
        onEnterActionId: 'dialect-tour-show-default',
        title: '第 1 栏：词典总库、搜索与自建入口',
        body: '顶栏可新建个人/方言词典、上古规则或导表，搜索框支持搜词典名与【…】标签。下方含个人、自建方言、9 套内置多语、21 套古汉语与 5 套内置方言，点图钉可置顶常用。',
        tip: '本页四栏按从左到右联动：选词典 → 查词条 → 编辑音标/变调 → 设调用标签与调型。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'dialect-list',
        selector: '[data-tour="dialect-list"]',
        onEnterActionId: 'dialect-tour-show-entry',
        title: '第 2 栏：查字检索与单音 / 语流即点即听',
        body: '按字词、备注或 IPA 实时筛词。每行都能直接点「单音」「语流」试听，点右侧图标送往语音合成精调，单击词条即在右侧打开编辑。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'dialect-editor',
        selector: '[data-tour="dialect-editor"]',
        onEnterActionId: 'dialect-tour-show-entry',
        title: '第 3 栏：改写多音节音标与全本批量替换',
        body: '已为你打开示范词条：点音节胶囊可连改多音节后一次保存，选「当前词典的所有同音节」可保留原声调全本批改。改内置词条会自动写入个人词典。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'dialect-tools',
        selector: ['[data-tour="dialect-call-aliases"]', '[data-tour="dialect-tools"]'],
        onEnterActionId: 'dialect-tour-show-tools',
        title: '第 4 栏：试听语速与【…】调用标签',
        body: '顶部可设为在用、置顶、复制或导出；下方调 0.5×–1.5× 试听语速，在「输入栏调用方式」添加【…】标签后，合成与编曲页可直接点名调用。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'dialect-sandhi-tab',
        selector: ['[data-tour="dialect-editor"]', '[data-tour="dialect-editor-tabs"]'],
        extraSelectors: ['[data-tour="dialect-example-entry"]'],
        onEnterActionId: 'dialect-tour-open-yue-sandhi',
        title: '自建方言示范 1：连读变调规则与沙盒试算',
        body: '左栏「自建方言」常驻「广州粤语」示范，已自动打开「连读变调规则」：可展开写法规范、看每条实时「脚本可执行」校验并点「代入沙盒」试算，点「复制后编辑」即可原地解锁改写。',
        tip: '编辑态可在写法规范里一键插入三类规则模板；入声无闻除阻在右侧「调型」页勾选，不写在此处。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'dialect-tone-board',
        selector: ['[data-tour="dialect-studio-panel"]', '[data-tour="dialect-tone-board"]', '[data-tour="dialect-tool-tabs"]', '[data-tour="dialect-tools"]'],
        onEnterActionId: 'dialect-tour-open-yue-tone',
        title: '自建方言示范 2：双画布画调型与田野采录',
        body: '选中自建或示范方言后，第 4 栏自动展开「调型 | 采录 | 指引」：上画布拖赵氏五度，下画布细修 Hz 曲线并支持入声截断，切「采录」可录音拟合调域。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'dialect-mcpdict',
        selector: ['[data-tour="dialect-mcpdict-entry"]', '[data-tour="dialect-library"]'],
        onEnterActionId: 'dialect-tour-show-mcpdict',
        title: '扩展词库：接入《汉字音典》（3,500+ 方言与古音）',
        body: '点左栏顶部「汉字音典 (MCPDict)」可扩展全量词库：支持官方仓库按点下载并固定（网页/桌面通用），桌面版还可拖入自备 APK 本地只读挂载全库查字。',
        tip: '随时点右上「使用说明」查看完整词典手册，或在右上「帮助」里重播本指引。',
        placement: 'right',
        padding: 6,
        action: {
          id: 'dialect-open-mcpdict',
          label: '打开《汉字音典》词库看看',
          icon: 'dialect',
        },
      },
    ],
  },

  arranger: {
    pageId: 'arranger',
    title: '声乐编曲',
    shortDesc: '多轨简谱与卷帘编曲、批量填词、手绘基频与声道出片',
    icon: 'piano',
    navId: 'arranger',
    steps: [
      {
        id: 'arranger-toolbar',
        selector: '[data-tour="arranger-toolbar"]',
        title: '顶栏：合奏试听、换引擎与选音色',
        body: '左侧可分别试听合奏、人声或伴奏；中部切换神经合成或物理合成、口型来源与参考音色。从声道重建送来的人声还能保留原咬字改唱。',
        tip: '按 Space 从当前位置暂停/续播（有选区时在选区内播停），按 Shift+Space 试听当前选中的单字。',
        placement: 'bottom',
        padding: 8,
      },
      {
        id: 'arranger-tracks',
        selector: '[data-tour="arranger-tracks"]',
        title: '多轨管理、导入乐谱与内置示例',
        body: '这里可导入 MIDI、VSQX 和 SVP 工程，新建人声或乐器轨，也能单轨静音、独奏、调音量或勾选「同屏叠显」对照他轨音符。',
        tip: '点下方按钮立刻载入《琵琶行》多轨示范工程，体验人声、洞箫与琵琶轮指合奏。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'arranger-load-demo',
          label: '一键载入《琵琶行》示范体验',
          icon: 'sparkles',
        },
      },
      {
        id: 'arranger-lyrics',
        selector: ['[data-tour="arranger-score-box"]', '[data-tour="arranger-lyrics"]'],
        title: '第一步：输入歌词并点击「解析歌词」',
        body: '自己写歌时，先在左侧输入中英日歌词或 [IPA] 并点「解析歌词」自动注音；也可在下方简谱框双向改谱，或给已有音符点「批量填词」。',
        tip: '空白人声轨也支持直接画音符（自动填入默认字 a）；点书本按钮可切换词典与方言包。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'arranger-lyric-draw',
        selector: ['[data-tour="arranger-lyric-assist"]', '[data-tour="arranger-roll-tools"]', '[data-tour="arranger-roll"]'],
        title: '第二步：点击「逐字画旋律」落笔编曲',
        body: '点击「解析歌词」后，卷帘上方会出现配词助手条。点击「逐字画旋律」，即可在琴键右侧按歌词顺序逐字拖画音高与时长。',
        tip: '也能在配词助手里改点左侧琴键定音，或在左侧简谱框用《》配音按 Ctrl+Enter 同步。',
        placement: 'bottom',
        padding: 8,
        action: {
          id: 'arranger-try-lyric-draw',
          label: '填入示范歌词并开启「逐字画旋律」',
          icon: 'music',
        },
      },
      {
        id: 'arranger-roll-tools',
        selector: '[data-tour="arranger-roll-tools"]',
        title: '卷帘工具、辅音抢拍与入声韵尾',
        body: '左侧切选择、画音符、手绘或擦除 F0 与选段；中部切五种简谱记谱法、主音、BPM 和拍号；右侧设网格吸附、「辅音抢拍」分级规则与「入声韵尾」无损规则。',
        tip: '画音符时可勾「纵向换音」跨网格拉音高，五种记谱法即时互转。',
        placement: 'bottom',
        padding: 8,
      },
      {
        id: 'arranger-roll',
        selector: '[data-tour="arranger-roll"]',
        title: '钢琴卷帘精修与顶部字界条发声态',
        body: '上下拖音块改音高、拖边缘改时值、双击空白添音。单击音块可调表情或琵琶/古筝单音轮指，点字界条还能给单字改发声态。',
        tip: '选中音符后按上下方向键升降半音，双击音符改字、双击音素改 IPA。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'arranger-footer',
        selector: '[data-tour="arranger-footer"]',
        title: '底栏：基频曲线、滑音 λ 与视野缩放',
        body: '左下可开关合成基频曲线预览；右下用「滑音 λ」控制音符间滑音是干脆还是柔缓，旁侧滑杆和 Ctrl/Alt+滚轮可缩放卷帘。',
        tip: '滑音 λ 越小过渡越柔和，双击滑杆标签可恢复默认。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'arranger-send',
        selector: '[data-tour="arranger-send"]',
        title: '「发送音频」送剪辑与多格式导出',
        body: '编好后点「发送音频」下拉菜单，选「发送到剪辑（当前轨）」或「发送全轨到剪辑」即可带声道字幕出片，点「导出」存乐谱与音频。',
        tip: '点右侧「使用说明」可随时查看记谱法对照表和完整手册。',
        placement: 'bottom',
        padding: 8,
      },
    ],
  },

  stage: {
    pageId: 'stage',
    title: '多轨剪辑与电影级成片',
    shortDesc: '多轨音视频剪辑、声道头模动画、卡点运镜与成片导出',
    icon: 'stage',
    navId: 'stage',
    steps: [
      {
        id: 'stage-media',
        selector: '[data-tour="stage-media"]',
        title: '媒体库导入、本地目录与一键降噪',
        body: '拖入音视频、图片或工程文件入库，点左上「本地目录」可展开文件夹批量导入。选中音视频支持一键降噪，也能直接插入播放头。',
        tip: '点下方按钮可先载入内置案例录音试用。',
        placement: 'right',
        padding: 8,
        action: {
          id: 'stage-load-demo',
          label: '载入案例音频入库',
          icon: 'music',
        },
      },
      {
        id: 'stage-monitor',
        selector: '[data-tour="stage-monitor"]',
        title: '16:9 监视器直接拖拽排版',
        body: '中央画布实时合成背景、声道动画、角色与双行字幕。直接拖动画面改位置、拉四角等比缩放，开启右上「安全框」可防字幕被裁切。',
        tip: '按左右方向键逐帧步进，按 Shift 加方向键一次步进 5 帧。',
        placement: 'bottom',
        padding: 8,
      },
      {
        id: 'stage-cinema',
        selector: '[data-tour="stage-inspector"]',
        title: 'V0 背景：背景与运镜、质感与收尾',
        body: '选中 V0 背景轨后，右侧分「背景与运镜」和「质感与收尾」两个页签，可配程序背景、透视网格、运镜、颗粒暗角和片尾落幕。',
        tip: '点下方按钮立即切到极光背景与慢推运镜看效果。',
        placement: 'left',
        padding: 8,
        action: {
          id: 'stage-preview-cinema',
          label: '预览极光背景与慢推运镜',
          icon: 'sparkles',
        },
      },
      {
        id: 'stage-keyframes',
        selector: '[data-tour="stage-inspector"]',
        title: 'V1 声道：头模切换、关键帧与转场',
        body: '选 V1 声道轨，右侧「变换与关键帧」可做自动插帧和缓动，「外观与转场」可切 2D/3D、「矢状面声道 / 完整头模」、画风和 9 种转场。',
        tip: '点下方按钮切到 V1 图层直接看这些设置。',
        placement: 'left',
        padding: 8,
        action: {
          id: 'stage-focus-v1',
          label: '切到 V1 查看头模与转场',
          icon: 'sliders',
        },
      },
      {
        id: 'stage-subtitles',
        selector: '[data-tour="stage-inspector"]',
        title: 'V3 字幕配色与人声片段精修',
        body: '选 V3 字幕可在「字幕与配色」与「变换与转场」里就地改字改音标、开卡拉 OK 随读；选人声轨还能局部调音素和做声音迁移。',
        tip: '点下方按钮切到 V3 查看字幕与配色设置。',
        placement: 'left',
        padding: 8,
        action: {
          id: 'stage-focus-v3',
          label: '切到 V3 查看字幕样式',
          icon: 'book',
        },
      },
      {
        id: 'stage-timeline',
        selector: '[data-tour="stage-timeline"]',
        title: '多轨时间线与同源联动剪辑',
        body: '下方分画面轨和声音轨。开「同源联动」拖剪人声会一起带动声道和字幕，带标注片段支持按文字切分，右键片段可快速复制或删除。',
        tip: '按 B 切分片段，Ctrl+C/V/D 复制生成副本，Delete 删除。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'stage-beat-sync',
        selector: ['[data-tour="stage-beat-sync"]', '[data-tour="stage-timeline"]'],
        title: '节拍识别、磁吸卡点与缩放',
        body: '点「识别节拍」自动标出强弱拍点并启用节拍吸附，还能联动背景节拍特效。右侧滑块或 Ctrl+滚轮缩放时间轴，Shift+滚轮横移。',
        tip: '按 N 键开关磁吸（M 静音，S 独奏，\\ 适应全宽）。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'stage-export',
        selector: '[data-tour="stage-export"]',
        title: '统一切声源与导出成片',
        body: '顶栏可统一切换全部合成人声的神经或物理引擎。点「导出」可一次输出 1080p 视频、总混音音频、SRT/ASS 字幕和工程文件。',
        tip: '导出忠实保留各轨静音与独奏状态；右上「使用说明」可查快捷键。',
        placement: 'bottom',
        padding: 8,
      },
    ],
  },

  card: {
    pageId: 'card',
    title: '发音卡排版与导出工坊',
    shortDesc: '拼装多面板声学卡片，自由分栏调色并导出图片视频',
    icon: 'image',
    navId: 'card',
    steps: [
      {
        id: 'card-gallery',
        selector: '[data-tour="card-gallery"]',
        title: '左栏挑模块，绿色徽章即真实数据',
        body: '这里汇集 16 个跨工作台面板和 5 套推荐组合。绿色徽章表示已接入当前实验数据，单击即可增删模块，也能直接拖进中间画布。',
        tip: '顶栏支持撤销重做，也可一键载入当前页面的推荐模块。',
        placement: 'right',
        padding: 8,
      },
      {
        id: 'card-canvas-drag',
        selector: '[data-tour="card-canvas"]',
        title: '画布拖拽排布与直接拖边线分栏',
        body: '按住卡片拖到另一格中央可互换，拖到边缘会自动生成嵌套分栏；拖动格间边线就能调宽高占比，双击边线恢复均分。',
        tip: '声道格内滚轮可缩放视野，画布上方还能一键重排或切换微移声道。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'card-timeline',
        selector: '[data-tour="card-timeline"]',
        title: '底部选帧定格与动图视频预览',
        body: '导 PNG 时在这里拖动滑杆定格任意瞬间；切到 MP4 或 GIF 后会自动展开动态源选择、裁剪起止与实机样片预览。',
        tip: '按 Space 可直接播停声画预览。',
        placement: 'top',
        padding: 8,
      },
      {
        id: 'card-layout-section',
        selector: '[data-tour="card-inspector-panel"]',
        title: '画幅比例、规整行数与常用方案',
        body: '右侧「画幅与排版」可切换 1:1、16:9 等比例或自定义尺寸，快速设 1–5 行规整网格与每行列数，也能保存常用方案一键复用。',
        tip: '嵌套分栏直接回画布拖边线调占比，点「均分」可回到规整网格。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'card-inspector-style',
        selector: ['[data-tour="card-style-section"]', '[data-tour="card-inspector-panel"]'],
        title: '样式与标题：独立换色不影响主站',
        body: '切到「样式与标题」可挑 6 套色板、8 种卡片风格与学术字体。勾选标题栏会自动带出当前词条，还能叠加作者署名。',
        placement: 'left',
        padding: 8,
        action: {
          id: 'card-demo-toggle-header',
          label: '试一下：开关顶部标题栏',
          icon: 'eye',
        },
      },
      {
        id: 'card-inspector-module',
        selector: ['[data-tour="card-module-section"]', '[data-tour="card-inspector-panel"]'],
        title: '模块细节：只显示已选卡片的开关',
        body: '切到「模块细节」可逐个精调已上画布的面板，比如切换声道 2D/3D、勾选时间轴轨道、调整连续统排布或元音图参考点。',
        placement: 'left',
        padding: 8,
      },
      {
        id: 'card-export-footer',
        selector: '[data-tour="card-export-footer"]',
        title: '导出 PNG / MP4 / GIF 或直接复制',
        body: '底部可导出静态 PNG、带声轨的 MP4 或无声 GIF。PNG 支持一键复制图片直接粘贴，预览完样片也能直接保存免重复编码。',
        tip: '点顶栏「使用说明」随时看详版手册或重播本指引。',
        placement: 'left',
        padding: 8,
      },
    ],
  },
};

function kebabToCamel(raw: string): string {
  return raw.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function tourProse(key: string, fallback: string): string {
  if (currentLocale.value !== 'zh-CN') {
    void ensureNamespace('prose');
  }
  return t(key, undefined, fallback);
}

function stepKeyPrefix(pageId: TourPageId, stepId: string): string {
  if (stepId === 'continuum-endpoints') return 'specimen.tour.continuum.endpoints';
  const stripped = stepId.startsWith(`${pageId}-`) ? stepId.slice(pageId.length + 1) : stepId;
  return `tour.${pageId}.${kebabToCamel(stripped)}`;
}

function localizeTourDefinition(raw: TourDefinition): TourDefinition {
  if (raw.pageId === 'explore') return raw;
  const pageId = raw.pageId;
  const localizedSteps: readonly TourStep[] = raw.steps.map((step) => {
    const prefix = stepKeyPrefix(pageId, step.id);
    const localizedAction: TourStepAction | undefined = step.action
      ? {
          id: step.action.id,
          icon: step.action.icon,
          get label() {
            return tourProse(`${prefix}.action`, step.action!.label);
          },
        }
      : undefined;
    const baseStep: TourStep = {
      id: step.id,
      selector: step.selector,
      extraSelectors: step.extraSelectors,
      allowPageInteraction: step.allowPageInteraction,
      onEnterActionId: step.onEnterActionId,
      onLeaveActionId: step.onLeaveActionId,
      placement: step.placement,
      padding: step.padding,
      widget: step.widget,
      action: localizedAction,
      get title() {
        return tourProse(`${prefix}.title`, step.title);
      },
      get body() {
        return tourProse(`${prefix}.body`, step.body);
      },
    };
    if (step.tip !== undefined) {
      Object.defineProperty(baseStep, 'tip', {
        enumerable: true,
        get: () => tourProse(`${prefix}.tip`, step.tip!),
      });
    }
    if (step.nextLabel !== undefined) {
      Object.defineProperty(baseStep, 'nextLabel', {
        enumerable: true,
        get: () => tourProse(`${prefix}.next`, step.nextLabel!),
      });
    }
    return baseStep;
  });

  return {
    pageId: raw.pageId,
    icon: raw.icon,
    navId: raw.navId,
    get title() {
      return tourProse(`tour.${pageId}.title`, raw.title);
    },
    get shortDesc() {
      return tourProse(`tour.${pageId}.shortDesc`, raw.shortDesc);
    },
    steps: localizedSteps,
  };
}

const LOCALIZED_BASE_TOURS = Object.fromEntries(
  Object.entries(BASE_TOUR_DEFINITIONS).map(([k, v]) => [k, localizeTourDefinition(v)]),
) as Record<Exclude<TourPageId, 'explore'>, TourDefinition>;

export const TOUR_DEFINITIONS: Partial<Record<TourPageId, TourDefinition>> = {
  ...LOCALIZED_BASE_TOURS,
  ...(editionTourDefinition ? { explore: editionTourDefinition } : {}),
};

export const TOUR_ORDER_PUBLIC: readonly TourPageId[] = [
  'home',
  'main',
  'ipa',
  'm27',
  'mixer',
  'continuum',
  'dialect',
  'card',
  'arranger',
  'stage',
];

export const TOUR_ORDER_HACKATHON: readonly TourPageId[] = [
  'home',
  'explore',
  'main',
  'ipa',
  'm27',
  'mixer',
  'continuum',
  'dialect',
  'card',
  'arranger',
  'stage',
];

export function getTourDefinition(pageId: TourPageId): TourDefinition | null {
  if (currentLocale.value !== 'zh-CN') {
    void ensureNamespace('prose');
  }
  return TOUR_DEFINITIONS[pageId] ?? null;
}

export function getLocalizedTour(pageId: TourPageId): TourDefinition | null {
  return getTourDefinition(pageId);
}

export function getAvailableTourList(hasExplore = Boolean(exploreLabel)): TourDefinition[] {
  if (currentLocale.value !== 'zh-CN') {
    void ensureNamespace('prose');
  }
  const order = hasExplore ? TOUR_ORDER_HACKATHON : TOUR_ORDER_PUBLIC;
  return order.map((id) => TOUR_DEFINITIONS[id]).filter((d): d is TourDefinition => Boolean(d));
}

import type { GuideModuleDoc } from '@/data/guide-types';

export const EXPLORE_GUIDE_MODULE: GuideModuleDoc = {
  id: 'explore',
  sectionAnchor: 'mod-explore',
  navTitle: '知乎探索实验室',
  title: '知乎探索实验室',
  tagline: '逛知乎点音标听声道，看「算 / swan」双语叠影并问刘看山',
  icon: 'compass',
  categoryLabel: '社区探索',
  summary:
    '左边逛知乎里的发音、方言与声乐问答，点正文里的 [IPA] 或划词就能驱动中间的声道对比舞台；内置「算 / swan」双语叠影专题，声学图可按需展开在声道画布正下方，右边还能随手问刘看山或一键定制知乎发音卡。',
  blueprintKey: 'explore',
  blueprintCaption:
    '点下面缩略界面的 8 处区域，一眼看懂左中右三栏如何联动：左栏搜帖点音标，中栏看声道叠影与声学图，右栏做发音卡和问刘看山。',
  hotspots: [
    {
      id: 'zhihu-bar',
      label: '个人偏好与知乎连接配置',
      area: '左栏顶部',
      what: '点「个人偏好」设置常看或想屏蔽的答主与关键词；点「连接配置」填入自己的知乎开放平台 Access Secret，即可校验额度、阅读本人授权正文并启用知乎直答（凭据仅留存当前页面会话）。',
      example: '想过滤掉无关词条时打开「个人偏好」添几个屏蔽词；需要看授权长文时再填入 Access Secret。',
    },
    {
      id: 'search',
      label: '知乎搜索、随机抽题与换一换',
      area: '左栏上部',
      what: '输入发音词、方言话题或粘贴知乎链接按回车搜索；没想法时点「随机」抽一个语音学主题，点「换一换」重新打乱结果顺序。',
      example: '输入「尖团音」或「气声」按回车，挑一篇回答点开就能直接试听文中的音标。',
      shortcut: 'Enter',
    },
    {
      id: 'reader',
      label: '内置严式示例、阅读与划词即播',
      area: '左栏主体',
      what: '未登录时默认展示内置严式 IPA 示例文章（含明确示例标识），带框 [IPA] 已自动识别（左键听音 A，右键或点「选音 B 对比」做双声道对照）；文末保留了尚未自动识别的裸音标（如 tɕʰy̯ɛn³⁵），用鼠标从左到右按住拖选松手即可立刻变成按钮并自动播放，普通汉字划选仍保留正常复制。',
      example: '在内置示例文章中，左键点 `[s̪wɑ̟n⁵¹]` 设为音 A，右键点 `[swɒn]` 设为音 B 对比唇舌位置，再从左到右拖选 `tɕʰy̯ɛn³⁵` 体验划词即播。',
    },
    {
      id: 'stage-top',
      label: '中栏顶栏（主题、算法、声学图与带入）',
      area: '中栏顶部',
      what: '默认内置「算 / swan」跨语言对比专题，可在神经重建（Vox2Tract-Lite）与物理重建（VTL 2.4）间切换；点「声学图」按需展开曲线，切换单音与左右/上下/重叠对比，也能点「带入工作台」送去科研页深调。',
      example: '想看「算」和「swan」的细微口型差，在顶栏切「重叠对比」，再把「声学图」选为 H(f) 共振谱。',
    },
    {
      id: 'stage-main',
      label: '中央声道对比画布',
      area: '中栏主体',
      what: '同屏看两个音的唇舌差别，支持左右、上下和半透明重叠（彩色实线叠虚线，差异大的器官自动高亮）；在对比知乎文内可拖拽音标时，可以直接拖动舌头与嘴唇控制点实时听声音变化。',
      example: '看「算 / swan」叠影时，盯住嘴唇和舌背的虚实线分离，一眼看清英语圆唇后缩与普通话的差别。',
    },
    {
      id: 'acoustic',
      label: '声道画布正下方的声学图',
      area: '中栏下部（默认隐藏）',
      what: '默认收起让声道画面更大；在中栏顶栏点「声学图」选择 H(f) 共振谱、A(x) 面积函数或 F1–F2 元音图后，图谱会展开在中栏声道画布正下方，双音模式自动叠画两条对比曲线。',
      example: '对比两个元音时打开「F1–F2 元音图」，拖动过渡滑杆能看着共振峰点一路滑过去。',
    },
    {
      id: 'island',
      label: '底部悬浮试听与进度岛',
      area: '中栏底部',
      what: '集中放着播停、交替试听、0.5× 慢放和单听音 A / 音 B 按钮。在默认「算 / swan」专题下底岛显示「归一化发音进度」滑杆；对比知乎文章里的两个音标时，会切出「0% → 100% 构音过渡」滑杆。',
      example: '听「算 / swan」时切「0.5× 慢放」并拖动「归一化发音进度」，逐帧观察从辅音滑向元音的唇形变化。',
    },
    {
      id: 'card-kanshan',
      label: '实时发音卡入口与刘看山伴读',
      area: '右侧栏',
      what: '上方是可折叠的发音卡实时缩略图，点「定制并导出发音卡」进完整排版工坊；下方是 6 态动态立绘的刘看山，可配置自备 API 或知乎直答随时提问，回答里的 [IPA] 和知乎链接点一下就能联动左中两栏。',
      example: '遇到不懂的语音学名词直接问刘看山，它回复里的 `[θ]` 点一下就能在中栏听声音看舌位。',
    },
  ],
  goals: [
    {
      id: 'explore-suan-swan',
      goal: '一眼看懂普通话「算」和英语「swan」差在哪',
      badge: '开箱即玩',
      example: '算 [swan⁵¹] vs swan [swɒn] 双语叠影 + 0.5× 慢放',
      steps: [
        {
          action: '进入知乎探索页后，中央舞台默认已载入内置「算 / swan」专题；在中栏顶栏切到「重叠对比」，两条声道轮廓立刻叠在同一参考头模上。',
          buttons: ['主题：算 / swan', '重叠对比'],
        },
        {
          action: '在底部悬浮岛点「交替试听」或开启「0.5× 慢放」，再慢慢拖动「归一化发音进度」滑杆，逐帧看清唇形和舌背的不同。',
          buttons: ['交替试听', '0.5× 慢放', '归一化发音进度'],
        },
        {
          action: '想对照声音频谱，点中栏顶栏「声学图」选「H(f) 共振谱」或「F1–F2 元音图」，图谱会在声道画布正下方展开。',
          buttons: ['声学图', 'H(f) 共振谱'],
        },
      ],
      tryAction: {
        label: '打开知乎探索实验室',
        kind: 'open-module',
        navId: 'explore',
      },
    },
    {
      id: 'explore-zhihu-compare',
      goal: '体验内置严式 IPA 示例与划词即播，或拉上知乎音标对比',
      badge: '边读边听',
      example: '左键设音 A · 右键设音 B · 拖选裸音标即变按钮播放',
      steps: [
        {
          action: '未登录时会默认展示内置严式音标示例文章，文中方框音标已自动高亮可点；也可输入关键词或点「随机」检索公开语音学讨论。',
          buttons: ['随机', '换一换'],
        },
        {
          action: '左键点已识别的 [IPA] 设为音 A，右键设为音 B；遇到文中特意留出的裸音标（如 tɕʰy̯ɛn³⁵），用鼠标从左到右拖选松手，无需按键立刻变成按钮并播放音频。',
          buttons: ['选音 B 对比', '标音试听', 'AI 提取文中发音'],
        },
        {
          action: '切到双音对比后，底部悬浮岛会自动切出「0% → 100% 构音过渡」滑杆，慢慢拖动就能看舌头和嘴唇从音 A 一步步变到音 B；首次冷启动下载模型时全局会自动弹出准备进度提示。',
          buttons: ['双音对比', '0% → 100% 构音过渡'],
        },
      ],
      tryAction: {
        label: '去左栏搜一篇回答试试',
        kind: 'open-module',
        navId: 'explore',
      },
    },
    {
      id: 'explore-kanshan-card',
      goal: '不懂就问刘看山，顺手做出知乎发音卡分享',
      badge: '伴读出图',
      example: '划词「问刘看山」+ 右栏「定制并导出发音卡」',
      steps: [
        {
          action: '看帖遇到生僻术语，直接划选那句话点「问刘看山」，或在右栏下方输入框发问（首次使用点「配置 API」填入模型 Key 或知乎直答）。',
          buttons: ['问刘看山', '配置 API'],
        },
        {
          action: '刘看山回答中带的 [IPA] 点一下就能驱动中栏声道试听，附带的知乎链接点一下就在左栏打开阅读。',
          buttons: ['联动试听'],
        },
        {
          action: '调到满意的对比画面后，展开右栏上方预览点「定制并导出发音卡」，即可导出高清 PNG、GIF 或带声 MP4。',
          buttons: ['定制并导出发音卡'],
        },
      ],
      tryAction: {
        label: '打开全量发音卡工坊',
        kind: 'open-card',
      },
    },
  ],
  audioSamples: [
    {
      id: 'explore-suan-swan-samples',
      title: '零等待体验：普通话「算」vs 英语「swan」实录与声道叠影',
      subtitle: '不用连引擎，直接点播放听两段真人发音，右侧把两条声道实时叠在一起，拖下方进度条还能慢看唇舌差别。',
      allowSlowRate: true,
      allowAlternate: true,
      clips: [
        {
          id: 'explore-suan',
          label: '普通话「算」[swan⁵¹]',
          src: 'prewarm/suan_mandarin.mp3',
          note: '实线为普通话「算」，虚线叠影对照英语「swan」，元音段开口更前更亮。',
          tractJson: 'prewarm/suan_mandarin.json',
          compareTractJson: 'prewarm/swan_english.json',
          compareLabel: 'swan [swɒn]',
        },
        {
          id: 'explore-swan',
          label: '英语「swan」[swɒn]',
          src: 'prewarm/swan_english.mp3',
          note: '实线切为英语「swan」，虚线叠影普通话「算」，圆唇更持久且舌背更靠后。',
          tractJson: 'prewarm/swan_english.json',
          compareTractJson: 'prewarm/suan_mandarin.json',
          compareLabel: '算 [swan⁵¹]',
        },
      ],
    },
  ],
  demoSpec: {
    id: 'demo-explore-compare',
    kind: 'explore-compare',
    title: '现场演示：对比 /i/ 和 /y/ 只差一个圆唇动作有多大区别',
    subtitle: '读取内置参考库里真人发的 /i/ 与 /y/，并排画出双声道剖面和共振谱，边听真人与重建音、边看收圆嘴唇怎样改变音色明暗。',
    requiresEngine: 'required',
    tip: '对比左右两条声道会发现舌位几乎没怎么动，但嘴唇一收圆，/y/ 在共振谱里的高频峰整体往左移动了一大截，听感立刻柔和偏暗。',
    buttonLabel: '现场对比 /i/ 与 /y/ 双声道',
  },
  quickTables: [
    {
      caption: '知乎探索页关键交互位置速查',
      tag: 'Explore Map',
      headers: ['我想找的功能', '在哪里点', '说明'],
      rows: [
        ['内置专题切换', '中栏顶栏「主题」', '支持切换「算 / swan」跨语言实录专题（可切神经/物理重建）与「常态 vs 气声/嘎裂」发声态对比专题'],
        ['声学图曲线', '中栏顶栏「声学图」', '默认隐藏；选中 H(f) / A(x) / F1–F2 后展开在中栏声道画布正下方'],
        ['底岛滑杆模式', '中栏底部悬浮岛', '内置实录专题显示「归一化发音进度」；对比知乎文章两音标时切为「0% → 100% 构音过渡」'],
        ['快速设音 B', '左栏正文内音标', '左键点音标设为音 A，右键点音标或点「选音 B 对比」设为音 B'],
      ],
    },
  ],
  tips: [
    {
      title: '声学图默认隐藏，打开后会出现在中栏声道正下方',
      detail: '为了给声道叠影留足大视野，声学图默认关闭；在中栏顶栏点「声学图」选任意一种图谱，它会紧贴声道画布正下方展开，不在右栏。',
    },
    {
      title: '底岛滑杆什么时候是「发音进度」、什么时候是「构音过渡」？',
      detail: '在内置「算 / swan」实录专题下，底岛是「归一化发音进度」，用于逐帧回看真人口型（此时不能直接拖声道控制点）；只有从知乎文章里选中两个音标对比时，底岛才会切出「0% → 100% 构音过渡」并支持自由拖拽声道。',
    },
    {
      title: '划词不会影响正常复制文本',
      detail: '在左栏回答里划选普通汉字时照样能按 Ctrl+C 复制，选区小条只是顺手提供「标音试听」和「问刘看山」；划选标准国际音标松手即可直接转为可点按钮试听。',
    },
    {
      title: '凭据安全与刘看山素材边界',
      detail: '在「连接配置」填入的知乎 Access Secret 仅留在当前页面内存会话，不持久化或外传第三方；刘看山伴读立绘仅限知乎黑客松 S3 参赛展示使用。',
    },
  ],
  shortcuts: [
    ['在左栏检索关键词或知乎链接', 'Enter'],
    ['把正文中的音标设为音 B 对比', '右键音标按钮'],
    ['关闭偏好设置、连接配置或弹窗', 'Esc'],
  ],
  jumpAction: {
    label: '查看 IPA、声调与发声写法速查',
    overlay: 'guide',
    guideSection: 'guideIpaVoqs',
  },
};

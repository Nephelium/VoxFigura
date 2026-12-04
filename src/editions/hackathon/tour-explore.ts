import type { TourDefinition } from '@/data/onboarding-tours';

export const EXPLORE_TOUR_DEFINITION: TourDefinition = {
  pageId: 'explore',
  title: '知乎探索',
  shortDesc: '选风格、刷知乎划词听音、看算/swan声道与刘看山伴读',
  icon: 'compass',
  navId: 'explore',
  steps: [
    {
      id: 'explore-style-picker',
      title: '先挑一套顺眼的界面风格',
      body: '首次打开会按当前时间自动切换日间或夜间模式。在下方点选设计风格、配色与底纹即可实时预览，选好后继续。',
      placement: 'center',
      widget: 'appearance-picker',
      nextLabel: '选好了，继续导览',
    },
    {
      id: 'explore-cases',
      selector: '[data-tour="explore-cases"]',
      title: '左栏：内置严式 IPA 示例、划词即播与知乎检索',
      body: '未登录时默认打开内置严式 IPA 示例。带方括号的音标可直接点播（左键听 A，右键设为 B）；裸音标用鼠标拖选松手即可变按钮并自动播放。',
      tip: '首次打开网页若模型仍在后台下载准备，点击后会实时提示下载进度，完成后自动出声；点右上角「连接配置」可接入知乎凭据。',
      placement: 'right',
      padding: 10,
    },
    {
      id: 'explore-stage',
      selector: '[data-tour="explore-stage"]',
      title: '中栏：算 / swan 专题与声道对比',
      body: '顶栏可切「算 / swan」等专题与单双音对比，看神经和物理声道差异。想细看共振峰或元音图，点「声学图」按需展开在下方。',
      tip: '拖动底部进度或过渡条能实时看声道形变，点「带入工作台」可继续精调。',
      placement: 'bottom',
      padding: 10,
    },
    {
      id: 'explore-right',
      selector: '[data-tour="explore-right"]',
      title: '右栏：发音卡预览与刘看山伴读',
      body: '上方发音卡预览可一键折叠腾出空间；下方刘看山能结合当前声道和知乎内容答疑，回复里的音标和链接一点就能直接联动。',
      placement: 'left',
      padding: 10,
    },
    {
      id: 'explore-topbar',
      selector: '[data-tour="topbar-tools"]',
      title: '顶栏：保存配色、发音卡与重播指引',
      body: '顶栏右侧集合了明暗切换、外观搭配保存、全屏、设置、发音卡工坊和 AI 助手。随时可从帮助菜单看说明或重播本页指引。',
      placement: 'bottom',
      padding: 8,
    },
  ],
};

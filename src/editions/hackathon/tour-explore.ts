import type { TourDefinition } from '@/data/onboarding-tours';

export const EXPLORE_TOUR_DEFINITION: TourDefinition = {
  pageId: 'explore',
  title: '知乎探索',
  shortDesc: '风格定制、知乎检索与 AI 提取发音、三态声道对比、声学图谱与刘看山伴读',
  icon: 'compass',
  navId: 'explore',
  steps: [
    {
      id: 'explore-style-picker',
      title: '先挑一套喜欢的界面风格',
      body: '首次进入已根据当前本机时间自动适配日间浅色或夜间深色。点选下方设计风格、主题色板与底纹可实时预览整站效果，满意后继续。',
      placement: 'center',
      widget: 'appearance-picker',
      nextLabel: '选好了，继续导览',
    },
    {
      id: 'explore-cases',
      selector: '[data-tour="explore-cases"]',
      title: '知乎检索、随机主题与划词标音',
      body: '左栏支持关键词/链接搜索与「随机」，每次检索自动柔和打散排序（可点「换一换」刷新）。划选标准国际音标松手即转为按钮试听，划选普通文本或非标准记号保留复制并可手动标音；左键点击正文音标试听音 A，右键音标或点「选音 B 对比」即可快速同屏对照。',
      tip: '连接配置支持一键校验个人 Access Secret 并展示接口剩余额度，凭据仅留存当前会话。',
      placement: 'right',
      padding: 10,
    },
    {
      id: 'explore-stage',
      selector: '[data-tour="explore-stage"]',
      title: '内置专题、三态对比过渡与实时声学图',
      body: '中央顶栏可切换「主题」（含算/swan 神经与物理双重建对照、0.5× 慢放与暂停续播）、「声学图」（H(f) / A(x) / F1–F2，拖动过渡条同步显示形变与曲线移动）、「单音 / 双音对比」，并可点「带入工作台」继续精调。',
      tip: '在重叠对比模式下可随时切换彩色实线音 A / 音 B、开关「头部外廓」，并拖动底部过渡条实时看形变。',
      placement: 'bottom',
      padding: 10,
    },
    {
      id: 'explore-right',
      selector: '[data-tour="explore-right"]',
      title: '可折叠发音卡工坊与刘看山伴读',
      body: '右栏上方发音卡缩略图支持一键折叠释放对话空间；下方刘看山（可在「配置 API」选择 OpenAI / DeepSeek / 知乎直答 / 自定义）可读取当前声道和知乎摘要，回复中的 [IPA] 和知乎链接一点即可反向驱动声道或在左栏打开阅读。',
      placement: 'left',
      padding: 10,
    },
    {
      id: 'explore-topbar',
      selector: '[data-tour="topbar-tools"]',
      title: '外观搭配保存、发音卡、AI 助手与重播指引',
      body: '顶栏右侧汇集撤销重做、明暗切换、外观快捷面板（支持保存日间与夜间多套个人搭配）、全屏、设置、帮助菜单（随时重播指引或打开系统说明）、发音卡工坊与 AI 助手。',
      placement: 'bottom',
      padding: 8,
    },
  ],
};

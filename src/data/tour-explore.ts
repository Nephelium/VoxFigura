import type { TourDefinition } from '@/data/onboarding-tours';

export const EXPLORE_TOUR_DEFINITION: TourDefinition = {
  pageId: 'explore',
  title: '发音探索',
  shortDesc: '多格式文献阅读、划词转按钮与右侧常驻声道手绘基频',
  icon: 'compass',
  navId: 'explore',
  steps: [
    {
      id: 'explore-search',
      selector: '[data-tour="explore-search"]',
      allowPageInteraction: true,
      title: '维基词典检索与标准词条高亮',
      body: '默认搜英文维基词典，标准词条高亮置顶；词典 /IPA/ 多为宽式记音（如英语 /r/ 对应严式 [ɹ]），点按后可在右栏微调。',
      action: { id: 'explore-demo-search-help', label: '搜索示例 help' },
      placement: 'bottom',
      padding: 8,
    },
    {
      id: 'explore-reader',
      selector: '[data-tour="explore-reader"]',
      title: '点击维基或文献音标试听',
      body: '阅读区带框 [IPA] 与 /IPA/ 自动转为试听按钮；鼠标拖选裸音标（如 tɕʰy̯ɛn³⁵）也可立即转按钮并同步发声。',
      tip: '在 Excel / CSV 表格中，点击列头的「音标列」开关可一键把整列裸音标批量转为按钮。',
      placement: 'bottom',
      padding: 10,
    },
    {
      id: 'explore-import',
      selector: '[data-tour="explore-import"]',
      title: '导入 PDF、Word、Excel 或粘贴文章',
      body: '支持拖入或选择 PDF、Word、Excel、Markdown 与 TXT，也支持随时按 Ctrl+V 粘贴网页选段。',
      placement: 'bottom',
      padding: 8,
    },
    {
      id: 'explore-audition',
      selector: '[data-tour="explore-audition"]',
      title: '右侧声道栏试听与手绘 F0',
      body: '右栏同步播放 2D/3D 声道动画；可修改为严式音标、拖拽音素时长并手绘 F0 曲线，再一键送入语音合成工作台。',
      placement: 'left',
      padding: 8,
    },
    {
      id: 'explore-mode-switch',
      selector: '[data-tour="explore-mode-switch"]',
      title: '双音对比台与收起右栏',
      body: '顶部可切到「双音对比台」同框对照唇舌构型，或点击「收起声道栏」让超宽表格与文献占满全屏。',
      placement: 'left',
      padding: 8,
    },
  ],
};

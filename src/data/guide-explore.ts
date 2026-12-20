import { currentLocale, ensureNamespace, t } from '@/i18n';
import type { GuideModuleDoc } from '@/data/guide-types';

function gp(key: string, fallback: string): string {
  const loc = currentLocale.value;
  if (loc === 'zh-CN') return fallback;
  void ensureNamespace('prose', loc);
  return t(key, undefined, fallback);
}

function bindF(obj: object, prop: string, key: string): void {
  const rec = obj as Record<string, unknown>;
  const fb = rec[prop];
  if (typeof fb !== 'string') return;
  Object.defineProperty(obj, prop, {
    enumerable: true,
    configurable: true,
    get: () => gp(key, fb),
  });
}

export const EXPLORE_GUIDE_MODULE: GuideModuleDoc = {
  id: 'explore',
  sectionAnchor: 'mod-explore',
  navTitle: '发音探索',
  title: '发音探索',
  tagline: '导入 PDF、Word、Excel、网页或检索维基词典，左栏阅读点按音标，右栏同步声道动画与手绘基频',
  icon: 'compass',
  categoryLabel: '探索与阅读',
  summary:
    '工作台默认采用左右 1:1 对半分栏，左侧专注文档阅读，右侧常驻声道与韵律面板（支持拖拽比例或一键收起），纯前端解析 PDF（分栏重排、页码跳转与仅看含音标页）、Word（.docx）、Excel/CSV 多工作表与 Markdown/TXT；点击文内任何 [IPA] 或划选裸音标转成按钮，即可在右侧实时观看声道动画、拖拽音素时长并手绘 F0 曲线，再一键发送到语音合成工作台。需要对照唇舌差异时，可随时切换顶部「双音对比台」。',
  blueprintKey: 'explore',
  blueprintCaption:
    '点下面结构示意的 6 处区域，了解「分栏阅读」「划词转按钮」「右侧手绘基频」与「双音对比台」怎样衔接。',
  hotspots: [
    {
      id: 'search-import',
      label: '维基词典检索与多格式文档导入',
      area: '顶部工具栏',
      what: '默认选用「维基词典 (英文)」，并按精确匹配度把带「标准词条」徽章的词目高亮排在首位（也可切换中文维基词典、本地词典与示例、维基百科或粘贴公开 https:// 网页链接）；也可点击「导入 PDF / Word / Excel / MD」或直接将文件拖入阅读区，纯客户端本地解析。',
      example: '在「维基词典 (英文)」输入 help 按回车，点击高亮置顶的「标准词条」help 卡片，再点正文里的 /hɛlp/ 即可立即试听并查看声道动画。',
      shortcut: 'Enter',
    },
    {
      id: 'reader-body',
      label: '全宽阅读与列头「音标列」开关',
      area: '主阅读区',
      what: '带方括号 [IPA] 与斜线 /IPA/ 会自动转为可点击按钮；在 Excel / CSV 表格中还会自动识别音标列并显示列头「音标列」按钮，点击即可整列批量把裸音标转成可试听按钮。',
      example: '在内置第 5 篇表格示例中，点击「严式音标」列头的「音标列」开关即可试听所有裸音标词条。',
    },
    {
      id: 'selection-mark',
      label: '鼠标划选裸音标转按钮',
      area: '正文交互悬浮栏',
      what: '在文中用鼠标拖选未加方括号的裸音标（例如 tɕʰy̯ɛn³⁵），悬浮栏支持微调文本后点击「转为音标按钮并试听」，立即持久化为按钮并在右侧声道栏同步试听；按 Ctrl+Z 可撤销最近一次标注。',
      example: '拖选正文末尾的 tɕʰy̯ɛn³⁵，点「转为音标按钮并试听」直接听声道合成效果。',
      shortcut: 'Ctrl+Z',
    },
    {
      id: 'audition-modal',
      label: '右侧常驻声道面板（可折叠 / 2D-3D 可切换）',
      area: '右侧声道栏',
      what: '页面采用左右 1:1 对半分栏；点击任何音标都会在右栏即时渲染，默认使用零 WebGL 开销的 2D 矢状面动画，必要时可切换 3D 模型或点击顶部按钮收起右栏查看超宽表格。',
      example: '点开 [tʂʰwən˥ tɕjɑŋ˥]，观看卷舌送气与合口介音连续协同的动态声道剖面。',
    },
    {
      id: 'prosody-editor',
      label: '音素时长拖拽与基频 F0 曲线手绘',
      area: '右侧韵律时间轴',
      what: '在右栏时间轴直接拖拽音素边界或输入毫秒数调节时长（严格遵守塞音闭塞 ≥ 10 ms、释放 ≥ 1 ms 物理下限），在 F0 轨直接手绘重写基频曲线并实时重新合成试听。',
      example: '选中阻塞音 [tʂʰ] 拉长闭塞或送气段，或在下方 F0 轨手绘升调曲线，再点「发送到语音合成」完整带入工作台。',
    },
    {
      id: 'compare-stage',
      label: '双音对比台',
      area: '右栏视图切换',
      what: '右栏切换到「双音对比台」（左侧文章保持同屏显示），支持左键点击文章音标直接依次填入音 A / 音 B，或右键指定 A / B，并在右栏并排、上下或重叠对比唇舌构型与连续过渡。',
      example: '在「双音对比台」状态下依次左键点击文章里的 [swan⁵¹] 和 [swɒn]，或右键分别「设为对比音 A / B」同框重叠对比。',
    },
  ],
  goals: [
    {
      id: 'explore-goal-wiktionary',
      goal: '在英文维基词典检索单词并点按 /IPA/ 试听（宽式转严式精调）',
      badge: '最常用',
      example: '维基词典 (英文) -> 搜索 help -> 点标准词条 -> 试听 /hɛlp/',
      steps: [
        { action: '保持来源为默认的「维基词典 (英文)」，在搜索框输入 help 后按回车或点击「检索 / 打开」。' },
        { action: '点击高亮置顶的「标准词条」help 卡片打开词条正文，直接点击 /hɛlp/ 即可在右侧「声道与韵律」面板发声试听。' },
        { action: '注意词典 /.../ 为宽式音位记音（如英语常写作 /r/ 而严式应为 [ɹ]），可在右栏顶部输入框直接改写为严式音标再试听或送入语音合成。' },
      ],
      tryAction: { label: '进入发音探索', kind: 'open-module', navId: 'explore' },
    },
    {
      id: 'explore-goal-import',
      goal: '导入本地 PDF / Word / Excel 文献并提取音标试听',
      badge: '文献研读',
      example: '支持直接拖入研究论文 PDF、Word 讲义与方言调查表',
      steps: [
        { action: '点击「导入 PDF / Word / Excel / MD」或直接拖入文件，也可以按 Ctrl+V 粘贴网页正文。' },
        { action: '表格中可点击列头「音标列」开关一键把整列裸音标批量转为可点按钮。' },
      ],
      tryAction: { label: '进入发音探索', kind: 'open-module', navId: 'explore' },
    },
    {
      id: 'explore-goal-prosody',
      goal: '划选裸音标试听并在右栏微调时长与手绘基频后送入语音合成',
      example: 'tɕʰy̯ɛn³⁵',
      steps: [
        { action: '用鼠标拖选未加方括号的裸音标，在悬浮栏点击「转为音标按钮并试听」。' },
        { action: '在右侧面板拖拽音素边界并直接在 F0 轨手绘基频曲线，点击「发送到语音合成」。' },
      ],
      tryAction: { label: '进入发音探索', kind: 'open-module', navId: 'explore' },
    },
  ],
  tips: [
    {
      title: '维基词典宽式记音 /.../ 与严式 [...] 差异提示',
      detail: '维基词典中的 /IPA/ 多为宽式音位记音，与语音学严式记音可能存在差异（例如英语词条常写作 /r/ 而严式应为齿龈近音 [ɹ]）。点击词典音标试听后，可在右侧「声道与韵律」面板直接修改为严式音标再试听或送入语音合成工作台精调。',
    },
    {
      title: '纯客户端安全解析',
      detail: 'PDF、Word 与 Excel 解析全部在浏览器或桌面端本地完成，不向任何外部服务器上传您的私有稿件与田野语料。',
    },
    {
      title: '扫描版 PDF 说明',
      detail: '若导入仅含图片的扫描版 PDF，系统会明确提示缺少文字层，建议先用外部 OCR 工具识别文字后按 Ctrl+V 粘贴到此处。',
    },
  ],
  shortcuts: [
    ['从当前位置播放或暂停试听合成语音', 'Space / P'],
    ['横向缩放右侧音素与基频时间轴（20%–500%）', 'Ctrl + 滚轮 / + / -'],
    ['纵向缩放 F0 量程 / 双击复位自适应', 'Alt + 滚轮 / 双击 F0 轨'],
    ['切换选中音素 / 将播放窗口定位至当前音素', '← / → / Home'],
    ['撤销 / 重做音素时长或手绘 F0 修改（与划词标注共用快捷键）', 'Ctrl+Z / Ctrl+Shift+Z'],
    ['粘贴网页正文或文本创建阅读标签页', 'Ctrl+V'],
    ['检索关键词或打开公开链接', 'Enter'],
    ['停止试听播放、关闭悬浮选择栏或右键菜单', 'Esc'],
  ],
};

function initExploreGuideLocalization(): void {
  const m = EXPLORE_GUIDE_MODULE;
  bindF(m, 'navTitle', 'gd.exp.navTitle');
  bindF(m, 'title', 'gd.exp.navTitle');
  bindF(m, 'tagline', 'gd.exp.tagline');
  bindF(m, 'categoryLabel', 'gd.exp.cat');
  bindF(m, 'summary', 'gd.exp.summary');
  bindF(m, 'blueprintCaption', 'gd.exp.bpCap');
  m.hotspots.forEach((h, i) => {
    bindF(h, 'label', `gd.exp.h${i}.lbl`);
    bindF(h, 'area', `gd.exp.h${i}.area`);
    bindF(h, 'what', `gd.exp.h${i}.what`);
    bindF(h, 'example', `gd.exp.h${i}.ex`);
  });
  m.goals.forEach((g, i) => {
    bindF(g, 'goal', `gd.exp.g${i}.goal`);
    if (g.badge) bindF(g, 'badge', `gd.exp.g${i}.badge`);
    if (g.example && i < 2) bindF(g, 'example', `gd.exp.g${i}.ex`);
    g.steps.forEach((s, j) => bindF(s, 'action', `gd.exp.g${i}.s${j}`));
    if (g.tryAction) bindF(g.tryAction, 'label', 'gd.exp.try');
  });
  m.tips.forEach((tip, i) => {
    bindF(tip, 'title', `gd.exp.t${i}.t`);
    bindF(tip, 'detail', `gd.exp.t${i}.d`);
  });
  const origSc = [...m.shortcuts];
  const scKeyMap: Record<number, string> = { 1: 'gd.exp.s1k', 2: 'gd.exp.s2k' };
  Object.defineProperty(m, 'shortcuts', {
    enumerable: true,
    configurable: true,
    get: () =>
      origSc.map(([desc, k], i) => [
        gp(`gd.exp.s${i}d`, desc),
        scKeyMap[i] ? gp(scKeyMap[i], k) : k,
      ] as [string, string]),
  });
}

initExploreGuideLocalization();

export function getLocalizedExploreGuideModule(): GuideModuleDoc {
  return EXPLORE_GUIDE_MODULE;
}

import type { ExploreDocument } from './explore-content';
import { sanitizeExploreHtml } from './explore-content';

export const CURATED_NARROW_IPA_DEMO_ID = 'curated:narrow-ipa-demo';
export const CURATED_WORLD_LANGUAGES_DEMO_ID = 'curated:world-languages-narrow';
export const CURATED_TOUR_VOQS_IPA = 'ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}';
export const CURATED_TOUR_FRENCH_IPA = 'ʒə vudʁɛ yn baɡɛt';

interface CuratedSeed {
  id: string;
  title: string;
  subtitle: string;
  format?: ExploreDocument['format'];
  paragraphs: string[];
  table?: {
    headers: string[];
    rows: string[][];
    ipaColumnIndices: number[];
  };
}

const CURATED_SEEDS: readonly CuratedSeed[] = [
  {
    id: CURATED_NARROW_IPA_DEMO_ID,
    title: '内置示例：严式国际音标听辨「算 / swan」、送气与圆唇对比、划词转按钮',
    subtitle: 'VoxFigura 示例导读 · 点击任意带框音标即可在右侧声道与韵律面板实时试听微调',
    paragraphs: [
      '本文展示 VoxFigura 通用「发音探索」阅读能力，完全本地运行，无需账号即可直接点选与划词试听。文中带方括号或斜线的音标已自动识别为按钮：左键点按立即在右侧面板播放声道动画并微调音素时长与手绘基频，右键可快速加入双音对比台。',
      '一、普通话「算」与英式英语 swan 的核元音差异：普通话「算」严式记作 [swan⁵¹]，圆唇介音 [w] 之后过渡到偏前低不圆唇元音 [a]，读全降调 51；英式英语（RP）swan 实现为后低圆唇元音 [swɒn]，舌后缩且持续圆唇，第二共振峰（F2）显著降低。点击「春江花月夜」[tʂʰwən˥ tɕjɑŋ˥ xwa˥ ɥɛ˥˩ jɛ˥˩] 可听辨阴平与去声连续语流中的协同发音。',
      '二、送气、圆唇、边擦音与发声态切换：对比普通话舌尖前清送气塞擦音「擦」[tsʰa̠⁵⁵] 与龈腭清送气塞擦音「七」[tɕʰi⁵⁵]；对比舌位相近、仅圆唇特征对立的前高元音 [i] 与 [y]；对比部分粤语方言中的清齿龈边擦音「三」[ɬaːm⁵⁵] 与广州话清齿龈擦音「三」[saːm⁵⁵]；也可试听带 VoQS 标记的发声态切换例句 [ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}]。',
      '三、动手体验「划词转为音标按钮并试听」：下面这组普通话记音特意未加方括号，尚未被自动标出。请用鼠标拖选右侧裸音标 tɕʰy̯ɛn³⁵ 后松手，悬浮工具栏会提供一键「转为音标按钮并试听」（也可继续划选 tʂʰwən⁵⁵ 试听「春」）。',
    ],
  },
  {
    id: 'curated:voqs-phonation',
    title: '常态浊声、假声、气声、嘎裂声与喉位升降：VoQS 发声态标记实例',
    subtitle: 'VoxFigura 发声态导读',
    paragraphs: [
      'VoQS（Voice Quality Symbols）使用花括号作用域标注连续语流中的发声态（phonation）与喉部高度变化。点按任意整句按钮，右侧「声道与韵律」面板会同步展示每音素的时长与基频轮廓，并支持一键送入语音合成工作台继续精调。',
      '一、单元音发声态对比：对比常态浊声（modal voice）元音 [a]、气声（breathy voice）元音 [a̤]（声门后部软骨间裂隙未完全闭合，伴随非周期湍流噪声）与嘎裂声（creaky voice）元音 [a̰]（声带闭合相延长、低基频且常带周期不规则成分）。',
      '二、英语连续语流发声态切换：点击 [ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}]，听辨常态浊声、假声（falsetto）与无周期耳语（whisper）的连续衔接；也可对比声门开闭连续统 [ˈmoʊdəl ˈvɔɪs, {V̤ ˈbɹʷɛθi ˈvɔɪs V̤}, {C ˈkɹʷiːki ˈvɔɪs C}]。',
      '三、喉位升降与汉语发声态组合：喉部抬升与下降会改变声道有效长度，点击对比 [{L̝ ˈɹʷeɪzd ˈlæɹʷɪŋks L̝}, {L̞ ˈloʊə˞d ˈlæɹʷɪŋks L̞}]；汉语声调短句同样支持紧声、中度气声与嘎裂声切换 [{V͈ ma⁵⁵ V͈}.{2V̤ ma⁵⁵ 2V̤}.{C ma⁵⁵ C}]。',
    ],
  },
  {
    id: 'curated:chinese-dialects-narrow',
    title: '汉语方言严式记音对比：粤语长短元音、吴语三套塞音与闽南语连调',
    subtitle: 'VoxFigura 方言专栏',
    paragraphs: [
      '汉语各方言在声母清浊、长短元音、塞音韵尾与连读变调上保留了丰富的发音生理对比：',
      '一、粤语（广州话）长短元音与无声除阻入声：对比「三」[saːm⁵⁵] 与「心」[sɐm⁵⁵]，以及多音节入声短语「食饭」[sɪk̚² faːn²²]、「一个人」[jɐt̚⁵ kɔː³³ jɐn²¹]，听辨无声除阻塞尾 [-k̚]、[-t̚] 的短促收束。',
      '二、吴语（上海太湖片代表）清不送气、清送气与全浊三套塞音对立：分别点按阴平「东」[toŋ⁵³]、阴平「通」[tʰoŋ⁵³] 与阳舒「同」[do̤ŋ²³]（单字句首常呈清音浊流），再对比清浊擦音「四」[sɹ̩³⁴] 与「字」[zɹ̩̤²³]。',
      '三、闽南语（台湾通行腔代表）鼻化元音、喉塞入声与连读变调：对比口元音「悲」[pi⁴⁴] 与鼻化元音「边」[pĩ⁴⁴]，听辨「食饭」[tɕiaʔ³² pŋ̍³³] 中的喉塞尾 [ʔ] 与成音节鼻音 [ŋ̍]；双音节「时间」连读变调写法 [si²⁴-³³ kan⁴⁴] 会自动按连调后调值合成 [si³³ kan⁴⁴]。',
      '四、无空格连续标调串与儿化韵：点击 [kʰaɪ˥ɕin˥tɕjəʊ˥˩xaʊ˨˩˦]（「开心就好」）感受五度调符自动切分，或对比「花」[xwa⁵⁵] 与儿化韵「花儿」[xwaɻ⁵⁵]。',
    ],
  },
  {
    id: CURATED_WORLD_LANGUAGES_DEMO_ID,
    title: '多语严式国际音标与公式排版：法语鼻元音、德语擦音、俄语腭化与日语促音',
    subtitle: 'VoxFigura 跨语种语音笔记 · 演示按需 KaTeX 声学公式渲染',
    paragraphs: [
      '语音学文献常同时出现国际音标与声学公式，例如一端闭合、一端开口的均匀声道管共振频率满足 $f_n = \\frac{(2n-1)c}{4L}$，第二共振峰频率差常对应舌位前后移动。以下示例可点击试听：',
      '一、法语（浊小舌擦音、前圆唇元音与鼻元音）：对比 [bɔ̃.ʒuʁ] 与短句 [ʒə vudʁɛ yn baɡɛt]，以及高元音序列 [i y u] 与前中元音圆唇对立 [e ø ɛ œ]。',
      '二、德语硬腭擦音与软腭擦音：对比 [ʔɪç]（「ich」）与 [ʔax]（「ach」），再试听 [ˈɡuːtn̩ ˈmɔʁɡn̩]（「Guten Morgen」）。',
      '三、俄语非腭化与腭化对立：左键试听 [mat]，右键加入对比 [matʲ]，感受舌面中部向硬腭抬升的协同变化；常用词 [spɐˈsʲibə]（「спасибо」）。',
      '四、日语单辅音与长塞音促音对立、高元音清化：对比 [kite]（「来て」）与促音 [kit̚te]（「切手」），试听问候语 [o̞ hä jo̞ o̞ ɡo̞ zä i mä sɯ̥̈ᵝ]。',
      '五、英语标准语料短句：《北风与太阳》开篇 [ðə ˈnɔ˞θ ˈwɪnd ənd ðə ˈsʌn] 与美式齿龈闪音 [ˈbʌɾə˞]。',
    ],
  },
  {
    id: 'curated:historical-dialect-table',
    title: '田野调查与历史音韵表格示例：一键「音标列」批量转按钮',
    subtitle: '演示 Excel / CSV 方言调查表中的裸音标列自动识别与上古构拟星号保护',
    format: 'table',
    paragraphs: [
      '田野调查表（Excel / CSV）或古音对照表往往整列都是未加方括号的裸音标。VoxFigura 会自动识别表头为「严式音标 / 拟音 / 读音 / IPA」的列并点亮列头的「音标列」开关；点击对应列头的「音标列」开关，即可随时切换整列裸音标与可试听按钮，同时正确保护如 *kˤron 等历史构拟星号不被当成斜体语法。',
    ],
    table: {
      headers: ['词目', '语种/时代', '严式音标（裸音标列）', '上古/对照备注'],
      rows: [
        ['春', '普通话', 'tʂʰwən⁵⁵', '清送气卷舌塞擦音 tʂʰ 接合口韵 -wən'],
        ['算', '普通话', 'swan⁵¹', '介音 w 后接前低元音 a'],
        ['swan', '英式英语', 'swɒn', '圆唇后低元音 ɒ，低 F2'],
        ['一个人', '广州话', 'jɐt̚⁵ kɔː³³ jɐn²¹', '上阴入无声除阻塞尾 -t̚'],
        ['关（關）', '上古汉语（PBOC）', 'kˤron', '咽化见母配二等介音 -r-，常带星号记作 *kˤron'],
        ['同', '吴语（上海）', 'do̤ŋ²³', '全浊阳舒，句首常呈清音浊流'],
        ['Paris', '法语', 'paʁi', '元音间浊小舌擦音 ʁ'],
      ],
      ipaColumnIndices: [2],
    },
  },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildCuratedExploreDocuments(): ExploreDocument[] {
  return CURATED_SEEDS.map((seed, index) => {
    const rawHtml = seed.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
    const html = typeof document !== 'undefined' ? sanitizeExploreHtml(rawHtml, { annotate: true }) : rawHtml;
    const sheets = seed.table
      ? [
          {
            name: '田野与古音对照示例',
            headers: [...seed.table.headers],
            rows: seed.table.rows.map((r) => [...r]),
            ipaColumnIndices: [...seed.table.ipaColumnIndices],
            totalRows: seed.table.rows.length,
          },
        ]
      : undefined;
    return {
      id: seed.id,
      title: seed.title,
      subtitle: seed.subtitle,
      source: 'showcase',
      sourceLabel: `内置示例 ${index + 1}/${CURATED_SEEDS.length}`,
      format: seed.format ?? 'article',
      html,
      plainText: seed.paragraphs.join('\n\n'),
      sheets,
      customMarks: [],
      createdAt: index + 1,
    };
  });
}

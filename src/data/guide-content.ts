/**
 * Unified Documentation Source for VoxFigura (`GuideView.vue`, `ModuleGuideModal.vue`,
 * and shared `SHORTCUT_GROUPS` for `SettingsView.vue`).
 *
 * Combines core speech-science modules, creative production modules, optional edition-specific
 * exploration module (`@vocalcut/edition`), quick-start goal cards, plain-language VoQS cards,
 * shared syntax/model/export appendices, and categorized global shortcuts.
 */

import { editionGuideModule } from '@vocalcut/edition';
import { currentLocale, ensureNamespace, t } from '@/i18n';
import type { GuideModuleId } from '@/stores/workbench';
import type {
  GuideAppendixSection,
  GuideModuleDoc,
  GuideOverviewGoalCard,
} from './guide-types';
import { PHONETICS_GUIDE_MODULES } from './guide-modules-phonetics';
import { CREATIVE_GUIDE_MODULES } from './guide-modules-creative';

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

export type {
  GuideAdvancedSection,
  GuideAppendixExample,
  GuideAppendixSection,
  GuideAudioSampleGroup,
  GuideBlueprintKey,
  GuideDemoKind,
  GuideDemoSpec,
  GuideGoalScenario,
  GuideGoalStep,
  GuideModuleDoc,
  GuideOverviewGoalCard,
  GuideQuickAudioClip,
  GuideSyntaxTable,
  GuideTipItem,
  GuideTryAction,
  GuideUiHotspot,
} from './guide-types';

export interface VoqsPlainItem {
  sym: string;
  name: string;
  group: string;
  feeling: string;
  example: string;
}

export const VOQS_14_LIST: readonly VoqsPlainItem[] = [
  {
    sym: 'V͈',
    name: '紧声（Pressed）',
    group: '声门松紧',
    feeling: '嗓子收紧偏亮，像屏着气用力说话',
    example: '{V͈ 用力清亮 V͈}',
  },
  {
    sym: 'V',
    name: '常态浊声（Modal）',
    group: '声门松紧',
    feeling: '自然放松的日常说话声音，不加括号就是它',
    example: '{V 自然说话 V}',
  },
  {
    sym: 'V̤',
    name: '气声（Breathy）',
    group: '声门松紧',
    feeling: '轻柔漏气，像轻声叹气说话',
    example: '{V̤ 轻声说话 V̤}',
  },
  {
    sym: 'Ṿ',
    name: '耳语声（Whispery Voice）',
    group: '声门松紧',
    feeling: '带着一点嗓音底子的悄悄话',
    example: '{Ṿ 悄悄说话 Ṿ}',
  },
  {
    sym: 'W',
    name: '耳语（Whisper）',
    group: '声门松紧',
    feeling: '纯气流湍流噪声，声带完全不振动',
    example: '{W 说悄悄话 W}',
  },
  {
    sym: 'V̰',
    name: '嘎裂声（Creaky Voice）',
    group: '低沉颗粒',
    feeling: '尾音带气泡音，像刚睡醒时低沉沙哑',
    example: '{V̰ 低沉气泡 V̰}',
  },
  {
    sym: 'C',
    name: '嘎裂（Creak）',
    group: '低沉颗粒',
    feeling: '一粒一粒极低沉的咔哒声，颗粒感很强',
    example: '{C 极低颗粒 C}',
  },
  {
    sym: 'V̰̣',
    name: '耳语嘎裂声（Whispery Creaky Voice）',
    group: '低沉颗粒',
    feeling: '又漏气又带沙哑颗粒，像疲惫时的耳语',
    example: '{V̰̣ 沙哑耳语 V̰̣}',
  },
  {
    sym: 'F',
    name: '假声（Falsetto）',
    group: '假声与复合',
    feeling: '轻盈飘高的嗓音，像戏曲或流行高音假声',
    example: '{F 轻盈假声 F}',
  },
  {
    sym: 'F̣',
    name: '耳语假声（Whispery Falsetto）',
    group: '假声与复合',
    feeling: '带着明显气音的飘渺假声',
    example: '{F̣ 飘渺假声 F̣}',
  },
  {
    sym: 'F̰',
    name: '嘎裂假声（Creaky Falsetto）',
    group: '假声与复合',
    feeling: '高音假声里混着轻微沙哑和颗粒感',
    example: '{F̰ 沙哑假声 F̰}',
  },
  {
    sym: 'F̰̣',
    name: '耳语嘎裂假声（Whispery Creaky Falsetto）',
    group: '假声与复合',
    feeling: '轻飘、漏气又带沙哑的三重复合质感',
    example: '{F̰̣ 轻哑假声 F̰̣}',
  },
  {
    sym: 'L̝',
    name: '喉位偏高声（Raised Larynx）',
    group: '喉位高低',
    feeling: '喉结上提，声音偏尖亮，像压高喉位并收紧发声',
    example: '{L̝ 尖亮高喉 L̝}',
  },
  {
    sym: 'L̞',
    name: '喉位偏低声（Lowered Larynx）',
    group: '喉位高低',
    feeling: '喉结下沉，声音浑厚偏暗、像打哈欠压嗓',
    example: '{L̞ 浑厚低喉 L̞}',
  },
];

export interface ShortcutGroup {
  title: string;
  category: string;
  rows: ReadonlyArray<[string, string]>;
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: '全局工作区',
    category: '全局',
    rows: [
      ['撤销上一步操作', 'Ctrl + Z'],
      ['重做操作', 'Ctrl + Shift + Z / Ctrl + Y'],
      ['开关 AI 助手抽屉', 'Alt + /'],
      ['打开设置中心', 'Alt + ,'],
      ['关闭当前浮层或弹窗', 'Esc'],
      ['打开风格实验室浮窗', 'Alt + Shift + S'],
      ['桌面窗口切换全屏', 'F11'],
    ],
  },
  {
    title: '语音合成与标注',
    category: '语音合成',
    rows: [
      ['从当前位置播放或暂停（有选区时在选区内播停）', 'P / Space'],
      ['以光标为中心横向缩放时间轴 / 步进缩放', 'Ctrl + 滚轮 · = / -'],
      ['缩放 F0 基频轨纵轴', 'Alt + 滚轮'],
      ['定位播放头至选中块 / 删除选中音素或选区', 'Home · Delete / Backspace'],
      ['复制、剪切、粘贴、原地复制与全选音素', 'Ctrl + C / X / V / D / A'],
      ['替换选中音素 / 仅复制音标符号', '单击 · Ctrl + 单击'],
      ['选中或双击编辑音节、音标与静音段', '单击选中 · 双击 / F2 编辑'],
      ['框选局部试听或同步剪切范围', '鼠标拖拽选区'],
    ],
  },
  {
    title: '发音探索',
    category: '发音探索',
    rows: [
      ['从当前位置播放或暂停试听朗读', 'P / Space'],
      ['在正文中设定对比音 A / 对比音 B', '左键点音标 · 右键设 B'],
      ['关闭当前抽屉或浮层', 'Esc'],
    ],
  },
  {
    title: '国际音标表 Plus',
    category: '国际音标',
    rows: [
      ['聚焦国际音标检索框', 'Ctrl + F'],
      ['播放或暂停选中音标实录', 'P / Space'],
      ['复制当前选中音标字符', 'Ctrl + C · 双击符号'],
      ['波形区逐帧微移 / 跳到起终点', '← / → · Home / End'],
      ['声道构型视口撤销 / 重做', 'Ctrl + Z / Ctrl + Y'],
    ],
  },
  {
    title: '声道动态重建与发声调音台',
    category: '重建与调音',
    rows: [
      ['从当前位置播放或暂停（有选区时在选区内播停）', 'P / Space'],
      ['发声调音台无缝轮切原声 / 基线 / 调音成品', 'B'],
      ['发声调音台曲线节点微调 / 删点', '↑↓←→ · Del / 右键'],
      ['声道动态重建剪切选中音频 / 撤销剪切', 'Ctrl + X / Ctrl + Z'],
      ['声道动态重建微调对齐边界 1 ms / 10 ms', '← / → · Shift + ← / →'],
    ],
  },
  {
    title: '声道连续统',
    category: '连续统',
    rows: [
      ['切换当前选中的连续统格', '← / → / ↑ / ↓'],
      ['播放或暂停当前格声音', 'P / Space · 双击格'],
      ['缩放与平移声道轮廓画布', '滚轮缩放 · 左键拖拽'],
    ],
  },
  {
    title: '发音词典管理',
    category: '发音词典',
    rows: [
      ['在双画布上拖三点改五度或手绘 Hz 曲线', '鼠标拖拽'],
      ['点击横向音节胶囊连改多音节', '单击胶囊'],
      ['单音节输入框拆分成多音节', '空格 / .'],
      ['关闭当前词条编辑或确认提示', 'Esc'],
    ],
  },
  {
    title: '声乐编曲与简谱',
    category: '声乐编曲',
    rows: [
      ['从当前位置播放或暂停合奏与当前轨（有选区时在选区内播停）', 'Space'],
      ['只听当前选中的单字音节', 'Shift + Space'],
      ['把简谱框改动立刻同步到卷帘', 'Ctrl + Enter'],
      ['在空白网格快速加音 / 双击音块改词', '双击空白 · 双击音块'],
      ['选中音符升 / 降半音', '↑ / ↓'],
      ['调整音符长短 / 无吸附自由微调位置', '拖左右缘 · Alt + 拖动'],
      ['给待定音歌词定音或试听音高', '点击左侧琴键'],
      ['横向平移 / 横向缩放 / 纵向缩放钢琴卷帘', 'Shift + 滚轮 · Ctrl + 滚轮 · Alt + 滚轮'],
      ['确认轨名或补音 / 取消选区或关闭浮窗', 'Enter · Esc'],
      ['删除选中音符或选段 / 重命名轨道', 'Delete · F2'],
    ],
  },
  {
    title: '多轨剪辑与导出',
    category: '多轨剪辑',
    rows: [
      ['从当前位置播放或暂停剪辑时间轴', 'Space'],
      ['快退 5 帧 / 停止 / 开始播放', 'J / K / L'],
      ['方向键微移 1 帧 / 快移 5 帧', '← / → · Shift + ← / →'],
      ['跳到时间轴起点 / 终点', 'Home / End'],
      ['开关时间轴磁吸吸附 / 拖动时临时绕过吸附', 'N · Alt + 拖动'],
      ['在播放头位置切分选中片段', 'B'],
      ['当前音轨静音 / 独奏', 'M · S'],
      ['时间轴放大 / 缩小 / 横向平移 / 看全宽度', 'Ctrl + 滚轮 · = / - · Shift + 滚轮 · \\'],
      ['复制 / 粘贴 / 向后生成副本', 'Ctrl + C / V / D'],
      ['删除当前选中的片段或素材', 'Delete / Backspace'],
      ['弹出片段快捷菜单 / 约束水平垂直拖拽 / 取消选区', '右键片段 · Shift + 拖动 · Esc'],
    ],
  },
  {
    title: '发音卡排版工坊',
    category: '发音卡',
    rows: [
      ['撤销 / 重做工坊内排版与样式改动', 'Ctrl + Z · Ctrl + Shift + Z / Ctrl + Y'],
      ['播放或暂停发音卡声画预览', 'Space'],
      ['悬停声道格无级缩放视野', '鼠标滚轮'],
      ['复位声道偏移 / 一键均分全卡分栏', '双击声道格 · 双击分栏间隙'],
      ['整卡拖块换位或贴边嵌套分栏', '按住模块拖动'],
      ['关闭发音卡工坊', 'Esc'],
    ],
  },
];

export const ALL_GUIDE_MODULES: readonly GuideModuleDoc[] = [
  ...PHONETICS_GUIDE_MODULES,
  ...CREATIVE_GUIDE_MODULES,
  ...(editionGuideModule ? [editionGuideModule] : []),
];

const MODULE_MAP = new Map<GuideModuleId, GuideModuleDoc>(
  ALL_GUIDE_MODULES.map((mod) => [mod.id, mod]),
);

export function getGuideModuleById(id: GuideModuleId | null | undefined): GuideModuleDoc | undefined {
  if (!id) return undefined;
  return MODULE_MAP.get(id);
}

const OVERVIEW_GOAL_META: Partial<
  Record<
    GuideModuleId,
    {
      goal: string;
      example: string;
      openCardStudio?: boolean;
    }
  >
> = {
  main: {
    goal: '输入中英日文本或音标，让 AI 边读边展示唇舌动作',
    example: '今天天气真好 [ˈnɔ.məl] {F 假声 F}',
  },
  ipa: {
    goal: '查国际音标怎么发音、听真人对比，还能微调专属口型',
    example: '搜 [y] [ɹ] [ɕ]，听真人实录与声道对照',
  },
  m27: {
    goal: '导入真人录音或现场录一段，反演估计舌体与唇部构音轨迹',
    example: '拖入录音 → 自动转字对齐 → 看 3D 透视口型',
  },
  mixer: {
    goal: '给同一段人声调出气声、嘎裂或假声，还能混拼两位说话人',
    example: '画气声曲线，或把 A 的声道配 B 的语调',
  },
  continuum: {
    goal: '把两个音切成多步渐进样本，一键导出感知实验包',
    example: '普通话「算」→ 英语「swan」10 步连续过渡',
  },
  dialect: {
    goal: '管齐个人多音字、21 套古汉语与 5 套内置方言、《汉字音典》仓库/APK 接入及自建调型变调',
    example: '在汉字音典选点下载或挂载 APK 一键固定，也可写【nulll】/【成都话】/手绘粤语九声',
  },
  card: {
    goal: '把声道剖面、语谱图和音频排成高清发音卡发图或动图',
    example: '自由拼版导出 PNG、GIF 或带声 MP4',
    openCardStudio: true,
  },
  arranger: {
    goal: '贴歌词写简谱，或导入 MIDI/VSQX/SVP 让 AI 带着情感开唱',
    example: '《琵琶行》多轨 JE 谱 + 辅音抢拍与入声韵尾规则 + 琵琶单音轮指',
  },
  stage: {
    goal: '给声道动画配乐、加 3D 完整头模、双行字幕与鼓点卡点出片',
    example: '10 套影棚调色 + 节拍卡点 + 1080p MP4',
  },
};

export const GUIDE_OVERVIEW_GOALS: readonly GuideOverviewGoalCard[] = ALL_GUIDE_MODULES.map((mod) => {
  const preset = OVERVIEW_GOAL_META[mod.id];
  const item: GuideOverviewGoalCard = {
    moduleId: mod.id,
    goal: preset?.goal ?? mod.goals?.[0]?.goal ?? mod.tagline ?? mod.title,
    moduleLabel: mod.navTitle,
    icon: mod.icon,
    example: preset?.example ?? mod.goals?.[0]?.example ?? mod.tagline ?? mod.navTitle,
    anchor: mod.sectionAnchor,
    ...(preset?.openCardStudio ? { openCardStudio: true } : {}),
  };
  Object.defineProperty(item, 'moduleLabel', {
    enumerable: true,
    configurable: true,
    get: () => mod.navTitle,
  });
  if (preset) {
    bindF(item, 'goal', `gd.ov.${mod.id}.goal`);
    bindF(item, 'example', `gd.ov.${mod.id}.ex`);
  } else {
    Object.defineProperty(item, 'goal', {
      enumerable: true,
      configurable: true,
      get: () => mod.goals?.[0]?.goal ?? mod.tagline ?? mod.title,
    });
    Object.defineProperty(item, 'example', {
      enumerable: true,
      configurable: true,
      get: () => mod.goals?.[0]?.example ?? mod.tagline ?? mod.navTitle,
    });
  }
  return item;
});

export const GUIDE_SHARED_APPENDICES: readonly GuideAppendixSection[] = [
  {
    id: 'guideIpaVoqs',
    icon: 'book',
    nav: 'IPA、声调与发声写法',
    title: 'IPA 音标、声调与发声态写法速查',
    lead: '在语音合成栏、词典和发声标注里，只要记住「方括号写音标、数字或折线标声调、花括号套发声效果」三条规律，就能玩转中英日混排与各种嗓音质感。',
    showVoqsCards: true,
    cards: [
      {
        head: 'IPA 超音段与 extIPA 停顿符号',
        tag: '停顿语法',
        body: '在 [IPA] 里，音节间隔 .（如 [ɹi.ækt]、[ˈnɔ.məl]）与空格是 0 ms 音节界，连读弧 ‿ 会强制 0 ms 连读并压制词间停顿；需要显式静音停顿时使用 extIPA 符号与 IPA 组块符：(.) 停顿 80 ms 短停顿，| 或 (..) 或逗号停顿 180 ms，‖ 或 (...) 或括号外句号停顿 350 ms，还可用 (0.5s)、(250ms)、(1.3 sec) 指定定时停顿（上限 5 s）。连续标调串也会自动按 0 ms 切开音节。',
      },
      {
        head: '声调怎么写系统都能认',
        tag: '声调写法',
        body: '右上角数字（ma⁵⁵ / ma²¹⁴）、五度折线调号（ma˥˥ / ma˨˩˦）和方言左干变调符挑顺手的写就行；日语还能用降核符 あ＼め、数字型 桜(0) 或高低串 こころ(LHL) 手动定核。',
      },
      {
        head: '花括号套出发声质感与强弱',
        tag: 'VoQS 发声',
        body: '用成对花括号加首尾标签包住想改嗓音的词，例如 {V̤ 轻声说话 V̤}。标签前加 1、2、3 调强弱（省略默认 2 度），还能把喉位高低和发声套在一起写，出括号自动回到常态声音。',
      },
      {
        head: '在发声括号里夹带中英日原词',
        tag: '原词保护',
        body: '在花括号里写英语单词时，须用英文双引号包住（如 {W "whisper" W}），以免被拆成单个音标字母；中文汉字和日语假名直接写或加双引号皆可，如 {F 轻声唱 F} 或 {F "你好" F}。',
      },
    ],
    examples: [
      {
        title: '中英日混排一句读完',
        code: '今天天气真好。What a bright day! 今日はいい天気ですね。',
        explain: '不用手动切语言，系统按段落自动查对应词典并配好自然语调。',
        tryText: '今天天气真好。What a bright day! 今日はいい天気ですね。',
      },
      {
        title: '普通话四声加 extIPA 短停顿',
        code: '[ma˥˥ (.) ma˧˥ (.) ma˨˩˦ (.) ma˥˩]',
        explain: '用五度调号标出四声，extIPA 短停顿 (.) 会在音节间留出 80 ms 轻顿而不重设句调。',
        tryText: '[ma˥˥ (.) ma˧˥ (.) ma˨˩˦ (.) ma˥˩]',
      },
      {
        title: '常态浊声、假声与耳语同句切换',
        code: '[ˈnɔ.məl ˈvɔɪs ‖ {F fɔlˈsɛtoʊ F} ‖ {W ˈwɪspəɹi W}]',
        explain: '音节间隔 . 为 0 ms 协同过渡，大组块符 ‖ 停顿 350 ms 切分语调界，一句听出三种嗓音。',
        tryText: '[ˈnɔ.məl ˈvɔɪs ‖ {F fɔlˈsɛtoʊ F} ‖ {W ˈwɪspəɹi W}]',
      },
      {
        title: '中英混排加气声与高喉假声嵌套',
        code: '平时这样说，{2V̤ 轻轻叹口气说 2V̤}，再试试{L̝ 3F "bright high voice" 3F L̝}。',
        explain: '数字 1/2/3 控制明显程度，L̝ 喉位与 F 假声可以层层嵌套；中文可直接写，英文原词须用双引号包住。',
        tryText: '平时这样说，{2V̤ 轻轻叹口气说 2V̤}，再试试{L̝ 3F "bright high voice" 3F L̝}。',
      },
      {
        title: '用中文方括号切整段语种或方言古音',
        code: '【英语】[ˈnɔ.məl ˈvɔɪs] 【日语】[sa.ku.ɾa]',
        explain: '【中文】【英语】【日语】【粤语】【nulll】【成都话】及已固定音典标签本身不发音，专门用来切换后续词典与声调规则。',
        tryText: '【英语】[ˈnɔ.məl ˈvɔɪs] 【日语】[sa.ku.ɾa]',
      },
      {
        title: '日语手动指定高低核',
        code: 'あ＼め と 桜(0) と こころ(LHL)。',
        explain: '用降核符 ＼、数字型 (0) 或逐拍 (LHL) 覆盖词典默认读法，依然保持自然语流。',
        tryText: 'あ＼め と 桜(0) と こころ(LHL)。',
      },
    ],
  },
  {
    id: 'guideModelPlug',
    icon: 'cpu',
    nav: '本地模型与换模指南',
    title: '本地模型管理、按需省内存与自定义换模',
    lead: 'VoxFigura 的声道重建、神经合成、自然韵律和降噪都在你自己的电脑本地运行，不用把录音传到云端；平时可以在设置里按需开关，也能换上别人分享的新权重。',
    cards: [
      {
        head: '按需开关模型，电脑内存小也能流畅跑',
        tag: '省内存',
        body: '打开「设置 → 声学引擎与模型」，每张本地模型卡片都能单独点「装载」或「卸载」。只做纯物理声管实验时可以卸掉暂不用的神经模型，释放内存后系统会自动退回基础规则或物理模式，不会报错崩溃。',
      },
      {
        head: '导入别人分享的 .onnx 权重换模或扩方言',
        tag: '自由换模',
        body: '点击任意模型卡片上的「换模」，就能挑选本地的 .onnx 文件替换试听；也可以点顶部「从文件夹装载」一次载入整套权重。如果你有自己训练的方言或小语种对齐模型，还能挂到外置对齐槽位扩展。',
      },
      {
        head: '一键恢复默认，离线转文字按需下载',
        tag: '安心试用',
        body: '换模试玩完想回原样，点卡片上的「恢复内置」立刻还原。做声道动态重建时如果想离线自动转文字，可以在界面按需一键下载本地 SenseVoice-Small 模型到用户缓存，不占安装包体积，不用时随时可清理。',
      },
    ],
    actionButtons: [
      {
        label: '打开声学引擎与模型设置',
        icon: 'sliders',
        primary: true,
        overlay: 'settings',
        settingsTab: 'engine',
      },
      {
        label: '查看模型训练与技术报告',
        icon: 'book',
        overlay: 'model-report',
      },
    ],
  },
  {
    id: 'guideRedlines',
    icon: 'shield',
    nav: '导出、小贴士与快捷键',
    title: '导出格式地图、避坑小贴士与全站快捷键速查',
    lead: '想知道做好的音频、标注、卡片和视频去哪导，或者有哪些容易忽略的小细节，在这里一眼查清；下方还能按模块筛选全部快捷键。',
    showShortcutFilter: true,
    cards: [
      {
        head: '参数填过头会明确提醒，不会偷偷帮你改掉',
        tag: '真实可信',
        body: '不管是超范围的声门下压、太短的塞音时长，还是切到 VTL 物理声管时超出范围的音高，系统都会直接告诉你允许范围，绝不会悄悄截断凑合过关。',
      },
      {
        head: '做响度对比实验时，记得切「原始电平」',
        tag: '听感提醒',
        body: '默认开启的自动增益方便日常试听，但会把耳语和气声拉响；如果你要认真对比不同声门下压或发声态的真实响度差，请在「设置 → 声学引擎与模型」里切到「原始电平」。',
      },
      {
        head: '局部试听一两个字，和整句定稿会有细微差别',
        tag: '连读习惯',
        body: '框选单字试听时口型从静止起步，跟连着前一个字自然滑过来略有不同；正式导出音视频或科研数据前，建议整句听完一遍再出片。',
      },
      {
        head: '编曲或剪辑导出少了声部，先看轨头 M 和 S',
        tag: '导出自检',
        body: '试听、送轨和导出都会严格遵循各轨当前的静音（M）和独奏（S）状态；导出成片前扫一眼轨头亮灯，最省返工时间。',
      },
    ],
    tables: [
      {
        caption: '我想导出什么，去哪里点？',
        tag: 'Export Map',
        headers: ['我想导出什么', '去哪里点', '支持格式'],
        rows: [
          ['合成人声、语调与 Praat 标注', '语音合成 → 顶栏「导出」', 'WAV / MP3 · .TextGrid · .PitchTier · 声道参数 CSV · .vcproj'],
          ['国际音标参考音频与整库数据包', '国际音标表 Plus → 单条或全库导出', 'WAV · .TextGrid · 声道轨迹 JSON · ZIP 打包'],
          ['真人重建对齐标注与口型', '声道动态重建 → 赋给国际音标… / 发送至语音合成导出', '写入个人音标方案 · 直传语音合成后导出 .TextGrid'],
          ['调音后的发声成品与声学指标', '发声调音台 → 右栏底部导出区', '无损 WAV · 12 项发声声学表 CSV · 同步 .TextGrid'],
          ['语音感知实验渐进刺激包', '声道连续统 → 导出按钮', '全套刺激 ZIP（WAV + 声学表 CSV）· 拼接 WAV · 声道动画 WebM'],
          ['个人发音词典与方言变调包', '发音词典管理 → 导出词典', '方言 / 个人词典 JSON（含自定义构型）· 支持 CSV/TSV/XLSX/Rime/CLDF 导入与本机挂载 MCPDict'],
          ['高清发音图卡或带声动图', '任意页右上「发音卡」→ 导出', '高清 PNG · 复制到剪贴板 · GIF 动图 · MP4 带声卡片'],
          ['多轨乐谱、歌声工程与分轨干声', '声乐编曲 → 顶栏「导出」', '多轨 .mid · .vsqx · .svp · 合奏/分轨 WAV/MP3 · .TextGrid'],
          ['1080p 成片、总混音与双行字幕', '多轨剪辑 → 顶栏「导出」', '1080p MP4 / WebM · WAV/FLAC/MP3/M4A 混音 · SRT / ASS 字幕'],
        ],
      },
    ],
  },
];

function initGuideContentLocalization(): void {
  // 1. VOQS_14_LIST
  const voqsGroupKey = (i: number): string => {
    if (i <= 4) return 'gd.voqs.0.grp';
    if (i <= 7) return 'gd.voqs.5.grp';
    if (i <= 11) return 'gd.voqs.8.grp';
    return 'gd.voqs.12.grp';
  };
  VOQS_14_LIST.forEach((v, i) => {
    bindF(v, 'name', `gd.voqs.${i}.name`);
    bindF(v, 'group', voqsGroupKey(i));
    bindF(v, 'feeling', `gd.voqs.${i}.feel`);
    bindF(v, 'example', `gd.voqs.${i}.ex`);
  });

  // 2. SHORTCUT_GROUPS
  const scKeyOverrides: Record<string, string> = {
    '1.1': 'gd.sc.g1.r1k',
    '1.2': 'gd.sc.g1.r2k',
    '1.5': 'gd.sc.g1.r5k',
    '1.6': 'gd.sc.g1.r6k',
    '1.7': 'gd.sc.g1.r7k',
    '2.1': 'gd.sc.g2.r1k',
    '3.2': 'gd.sc.g3.r2k',
    '4.2': 'gd.sc.g4.r2k',
    '5.1': 'gd.sc.g5.r1k',
    '5.2': 'gd.sc.g5.r2k',
    '6.0': 'gd.sc.g6.r0k',
    '6.1': 'gd.sc.g6.r1k',
    '6.2': 'gd.sc.g6.r2k',
    '7.3': 'gd.sc.g7.r3k',
    '7.5': 'gd.sc.g7.r5k',
    '7.6': 'gd.sc.g7.r6k',
    '7.7': 'gd.sc.g7.r7k',
    '8.4': 'gd.sc.g8.r4k',
    '8.7': 'gd.sc.g8.r7k',
    '8.10': 'gd.sc.g8.r10k',
    '9.2': 'gd.sc.g9.r2k',
    '9.3': 'gd.sc.g9.r3k',
    '9.4': 'gd.sc.g9.r4k',
  };
  SHORTCUT_GROUPS.forEach((grp, gi) => {
    bindF(grp, 'title', `gd.sc.g${gi}.title`);
    bindF(grp, 'category', `gd.sc.g${gi}.cat`);
    const origRows = [...grp.rows];
    Object.defineProperty(grp, 'rows', {
      enumerable: true,
      configurable: true,
      get: () =>
        origRows.map(([act, keys], ri) => {
          const kk = scKeyOverrides[`${gi}.${ri}`];
          return [gp(`gd.sc.g${gi}.r${ri}a`, act), kk ? gp(kk, keys) : keys] as [string, string];
        }),
    });
  });

  // 3. GUIDE_SHARED_APPENDICES
  const app0 = GUIDE_SHARED_APPENDICES[0];
  const app1 = GUIDE_SHARED_APPENDICES[1];
  const app2 = GUIDE_SHARED_APPENDICES[2];
  [app0, app1, app2].forEach((sec, si) => {
    bindF(sec, 'nav', `gd.app.${si}.nav`);
    bindF(sec, 'title', `gd.app.${si}.title`);
    bindF(sec, 'lead', `gd.app.${si}.lead`);
    sec.cards?.forEach((c, ci) => {
      bindF(c, 'head', `gd.app.${si}.c${ci}h`);
      if (c.tag) bindF(c, 'tag', `gd.app.${si}.c${ci}t`);
      bindF(c, 'body', `gd.app.${si}.c${ci}b`);
    });
  });
  app0.examples?.forEach((ex, ei) => {
    bindF(ex, 'title', `gd.app.0.e${ei}t`);
    bindF(ex, 'explain', ei === 4 ? 'example.gd.app.0.e4e' : `gd.app.0.e${ei}e`);
    if (ei === 0 || ei === 3 || ei === 4 || ei === 5) {
      bindF(ex, 'code', `example.gd.app.0.e${ei}c`);
      if (ex.tryText) bindF(ex, 'tryText', `example.gd.app.0.e${ei}c`);
    }
  });
  app1.actionButtons?.forEach((btn, bi) => {
    bindF(btn, 'label', `gd.app.1.b${bi}`);
  });
  const tbl = app2.tables?.[0];
  if (tbl) {
    bindF(tbl, 'caption', 'gd.app.2.t0cap');
    const origH = [...tbl.headers];
    Object.defineProperty(tbl, 'headers', {
      enumerable: true,
      configurable: true,
      get: () => origH.map((h, hi) => gp(`gd.app.2.t0h${hi}`, h)),
    });
    const origR = tbl.rows.map((r) => [...r]);
    Object.defineProperty(tbl, 'rows', {
      enumerable: true,
      configurable: true,
      get: () =>
        origR.map((row, ri) => row.map((cell, ci) => gp(`gd.app.2.r${ri}c${ci}`, cell))),
    });
  }
}

initGuideContentLocalization();

export function getLocalizedGuideModules(): readonly GuideModuleDoc[] {
  return ALL_GUIDE_MODULES;
}

export function getLocalizedGuideModuleById(id: GuideModuleId | null | undefined): GuideModuleDoc | undefined {
  return getGuideModuleById(id);
}

export function getLocalizedShortcutGroups(): readonly ShortcutGroup[] {
  return SHORTCUT_GROUPS;
}

export function getLocalizedVoqsList(): readonly VoqsPlainItem[] {
  return VOQS_14_LIST;
}

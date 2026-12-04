import type { ZhihuHit } from './zhihu-content';

export const CURATED_NARROW_IPA_DEMO_ID = 'curated:narrow-ipa-demo';

export const CURATED_ZHIHU_SHOWCASE: ZhihuHit[] = [
  {
    id: CURATED_NARROW_IPA_DEMO_ID,
    title: '内置示例：用严式国际音标听懂「算 / swan」、送气圆唇与粤语边擦音',
    author: 'VoxFigura 示例导读',
    voteupCount: null,
    type: 'article',
    origin: 'link',
    url: 'https://www.zhihu.com/search?type=content&q=%E5%9B%BD%E9%99%85%E9%9F%B3%E6%A0%87',
    summary: [
      '【未登录默认示例】当前尚未登录知乎，本文为 VoxFigura 内置的严式国际音标阅读示例，供直接体验点选与划词听音。文中带方括号的严式记音已被自动识别为可点击按钮：左键点按设为音 A 立即试听，右键点按可设为对比音 B。',
      '一、普通话「算」与英语 swan 的核元音差异：普通话「算」在严式记音中可写作 [s̪wɑ̟n⁵¹] 或 [swan⁵¹]，唇化介音 [w] 过渡后迅速展开至较前低元音，高降调 51 干脆收束；英语 swan 多实现为圆唇后低的 [swɒn]（美式偏 [swɑːn]），第二共振峰显著压低。点按 [s̪wɑ̟n⁵¹] 与 [swɒn] 即可对照舌位与唇形。',
      '二、送气、圆唇、边擦音与无偏倚严式标音：对比普通话舌尖前清送气「擦」[tsʰa̠⁵⁵] 与舌面清送气「七」[tɕʰi⁵⁵]；对比舌位几乎相同、只差圆唇的 [i] 与 [y]；感受广府与四邑粤语部分口音里的清齿龈边擦音「三」[ɬaːm⁵⁵] 与普通话 [saːm⁵⁵] 的舌侧气流差异；也能对照严格齿龈近音 [ɹ] 与普通话舌尖元音 [sɹ̩⁵⁵]。',
      '三、动手体验「划词变按钮并立即播放」：下面这组普通话「全」的严式记音特意没有加方括号，因此尚未被自动识别。请用鼠标从左到右按住拖动，划选右侧的裸音标 tɕʰy̯ɛn³⁵ 后松开鼠标，不用再按任何键，它会立刻转为按钮并自动播放音频（也可继续划选 tʂʰwən⁵⁵ 试听「春」）。',
    ].join('\n\n'),
  },
  {
    id: 'curated:swan',
    title: '造成汉语「算」和英语「swan」听感差异的是什么？这种细微区别怎么用 IPA 表示？',
    author: 'VoxFigura 精选导读',
    voteupCount: null,
    type: 'answer',
    origin: 'link',
    url: 'https://www.zhihu.com/question/664643748/answer/3598793264',
    summary:
      '核心差异在核元音舌位与全程圆唇度：汉语「算」[swan⁵¹] 介音 [w] 过渡后迅速展开至央低不圆唇 [a]，高降调 [⁵¹] 干脆利落；英语 swan [swɒn] 则保持较大唇突与舌后缩，核元音落于后低圆唇 [ɒ]，整体第二共振峰显著压低。点按音标对比：音 A [swan⁵¹] 与 音 B [swɒn]。',
  },
  {
    id: 'curated:voqs-phonation',
    title: '假声、气声与嘎裂声在声带物理机制与共振频谱上如何区分？',
    author: 'VoxFigura 精选导读',
    voteupCount: null,
    type: 'answer',
    origin: 'link',
    url: 'https://www.zhihu.com/question/355684712',
    summary:
      '与常态模态元音 [a] 相比：假声通过环甲肌拉伸声带变薄并抬高基频，高次谐波陡降；气声 [a̤] 因后软骨裂隙闭合不全留下持续宽带湍流噪声；嘎裂声 [a̰] 呈规律双脉冲高挤压振动，基频骤降同时保留密集谐波。点击 [a]、[a̤]、[a̰] 与标准句 [ˈnɔ˞məl ˈvɔɪs] 可对比发声态与声道特征。',
  },
];

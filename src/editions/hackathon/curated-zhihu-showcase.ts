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
      '【未登录默认示例】当前尚未登录知乎，本文为 VoxFigura 内置的严式国际音标阅读示例，供直接体验点选与划词听音。文中带方括号的严式记音与 VoQS 发声态语句均已自动识别为可点击按钮：左键点按设为音 A 立即试听，右键点按可设为对比音 B。',
      '一、普通话「算」与英语 swan 的核元音差异：普通话「算」在严式记音中可写作 [swan⁵¹]，介音 [w] 过渡后迅速展开至较前低元音，高降调 51 干脆收束；英语 swan 多实现为圆唇后低的 [swɒn]，第二共振峰显著压低。点击连续短句 [tʂʰwən˥˥ tɕjɑŋ˥˥ xwa˥˥ ɥɛ˥˩ jɛ˥˩] 可感受普通话四声连续协同。',
      '二、送气、圆唇、边擦音与 VoQS 发声态连读：对比普通话舌尖前清送气「擦」[tsʰa̠⁵⁵] 与舌面清送气「七」[tɕʰi⁵⁵]；对比舌位接近、只差圆唇度的 [i] 与 [y]；感受广府与四邑粤语部分口音里的清齿龈边擦音「三」[ɬaːm⁵⁵] 与普通话 [saːm⁵⁵] 的舌侧气流差异；也可直接试听带 VoQS 语法的发声态转换句 [ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtʰoʊ F}. {W ˈwɪspʰəɹʷi W}]，或对照严格齿龈近音 [ɹ] 与普通话舌尖元音 [sɹ̩⁵⁵]。',
      '三、动手体验「划词变按钮并立即播放」：下面这组普通话「全」的严式记音特意没有加方括号，因此尚未被自动识别。请用鼠标从左到右按住拖动，划选右侧的裸音标 tɕʰy̯ɛn³⁵ 后松开鼠标，不用再按任何键，它会立刻转为按钮并自动播放音频（也可继续划选 tʂʰwən⁵⁵ 试听「春」）。',
    ].join('\n\n'),
  },
  {
    id: 'curated:voqs-phonation',
    title: '假声、气声、嘎裂声与喉位升降怎么在一段话里切换？VoQS 发声态语法实战示例',
    author: 'VoxFigura 精选导读',
    voteupCount: null,
    type: 'answer',
    origin: 'link',
    url: 'https://www.zhihu.com/question/355684712',
    summary: [
      'VoQS（Voice Quality Symbols）用花括号作用域标记连续语音中的发声态与喉头高度变化。点按下方任意整句按钮，VoxFigura 会切分各段作用域、预测自然韵律时长并在音轨中平滑插值声门参数：',
      '一、基础单元音发声态对比：左键点按常态模态元音 [a]、右键对比强气声元音 [a̤]（后软骨裂隙漏气产生高频宽带气流噪声）或嘎裂元音 [a̰]（高挤压双脉冲振动，F0 骤降且高次谐波饱满）。',
      '二、标准英语多发声态切换长句：点击[ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtʰoʊ F}. {W ˈwɪspʰəɹʷi W}]，感受前半句常态说话、中段突然拉高进入假声、末尾转为无周期耳语声的连续衔接；还可对比强度渐变的 [ˈmɔʊdəl ˈvɔɪs, {V̤ ˈbɹʷɛθi ˈvɔɪs V̤}, {C ˈkɹʷiːki ˈvɔɪs C}]。',
      '三、喉位升降与汉语挤压/气声短句：喉部上提与下降会系统移动整组共振峰频率，可点击对比 [{L̝ ˈɹʷeɪzd ˈlæɹʷɪŋks L̝}, {L̞ ˈloʊə˞d ˈlæɹʷɪŋks L̞}]；汉语连读短句同样支持 VoQS，例如挤压高张、轻度气声与尾音嘎裂的组合 [{V͈ ma⁵⁵ V͈}.{2V̤ ma⁵⁵ 2V̤}.{C ma⁵⁵ C}]。',
    ].join('\n\n'),
  },
  {
    id: 'curated:chinese-dialects-narrow',
    title: '汉语方言严式记音对比：粤语长短元音与入声、吴语清浊对立、闽南语鼻化变调',
    author: 'VoxFigura 方言专栏',
    voteupCount: null,
    type: 'article',
    origin: 'link',
    url: 'https://www.zhihu.com/search?type=content&q=%E6%B1%89%E8%AF%AD%E6%96%B9%E8%A8%80%20%E5%9B%BD%E9%99%85%E9%9F%B3%E6%A0%87',
    summary: [
      '汉语各方言在声母清浊、长短元音、塞音韵尾与连读变调上保留了极其丰富的发音生理对比，全部可直接点击试听：',
      '一、粤语（广府话）长短元音与唯闭入声：对比「三」[saːm⁵⁵] 与「心」[sam⁵⁵]，同一韵尾 [-m] 前长低央后元音 [aː] 与短促微央元音 [ɐ/a] 构成音位对立；尝试多音节入声短语「食饭」[sɪk̚⁵ faːn²²] 与「一个人」[jɐt̚⁵ ko³³ jɐn²¹]，体会唯闭塞尾 [-k̚]、[-t̚] 不爆破的短促收尾与台山四邑式清边擦音 [ɬaːm⁵⁵]。',
      '二、吴语（太湖片代表）清不送气、清送气与浊音气声三分：分别点按 [pa⁵³]（「巴」）、[pʰa⁵³]（「怕」）与 [ba̤²³]（「爬」）；普通话「怕/爬」靠送气对立，而典型吴语词首浊塞音/浊擦音常伴随声门微张的气声浊流（也可右键对比 [zəŋ²³ miŋ²³]「人民」中的浊擦音连读）。',
      '三、闽南语鼻化元音、喉塞入声与连读变调：对比口元音 [pi⁵⁵] 与纯鼻化元音 [pĩ⁵⁵] 的软腭下垂（VP 耦合共振峰阻尼）；听辨成音节韵母 [tɕiaʔ̚³² pŋ̍³³]（「食饭」）中的喉塞收尾 [ʔ̚] 与鼻音成音节 [ŋ̍]；双音节连读变调写法 [si²¹³-³³ kan⁵⁵] 会自动按连调后调值 [33 55] 合成[si³³ kan⁵⁵]。',
      '四、普通话连续标调串与儿化卷舌：点击无空格连串 [kʰaɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩]（「开心就好」）感受连续五度调符自动切分音节，或试听儿化短语 [xwaɻ⁵⁵ y̯ɛ⁵¹ jɛ⁵¹]。',
    ].join('\n\n'),
  },
  {
    id: 'curated:world-languages-narrow',
    title: '多语严式国际音标体验：法语小舌音与鼻化、德语硬软腭擦音、俄语腭化与日语促音清化',
    author: 'VoxFigura 跨语种语音笔记',
    voteupCount: null,
    type: 'article',
    origin: 'link',
    url: 'https://www.zhihu.com/search?type=content&q=%E8%AF%AD%E9%9F%B3%E5%AD%A6%20%E4%B8%A5%E5%BC%8F%E8%AE%B0%E9%9F%B3',
    summary: [
      '本文收录法语、德语、俄语、日语与英语中的经典严式发音难点，点击任意音标可观察对应的 3D/2D 声道构型并实时合成为语音：',
      '一、法语（浊小舌擦音、前圆唇与四组鼻元音）：对比问候语 [bɔ̃.ʒuʁ]（「Bonjour」）与日常短句 [ʒə vudʁɛ yn baɡɛt]（「Je voudrais une baguette」），注意软腭下垂鼻化 [ɔ̃] 与小舌后壁摩擦 [ʁ]；也可单独对比纯正前圆唇序列 [i y u] 与紧接展唇 [ɛ ø œ]。',
      '二、德语（硬腭擦音 ich-Laut 与软腭擦音 ach-Laut）：对比前元音后的清硬腭擦音 [ʔɪç]（「ich」）与后元音后的清软腭/小舌擦音 [ʔax]（「ach」），再试听成音节鼻音早安问候 [ˈɡuːtn̩ ˈmɔʁɡn̩]（「Guten Morgen」）。',
      '三、俄语（硬辅音 vs 舌面中腭化软辅音）：左键点按 [mat]（硬齿龈鼻音与齿音），右键设为对比音 B [matʲ]（音节末舌面剧烈抬升腭化），或尝试连读短词 [spɐˈsʲibə]（「спасибо」谢谢）。',
      '四、日语（塞音长短促音对比与句末高元音清化）：对比 [kite]（「来て」）与含超长闭塞持阻的促音 [kit̚te]（「切手」）；试听问候短句 [o̞ hä jo̞ o̞ ɡo̞ zä i mä sɯ̥̈ᵝ]，体验词尾清擦音后 [ɯ̥̈ᵝ] 清化不振动的收尾效果。',
      '五、英语（齿间擦音、美式齿龈闪音与短句）：对比清浊齿间擦音 [θɪŋk] 与 [ðɪs]、闪音 [ˈbʌɾə˞]，以及伊索《北风与太阳》开篇短句 [ðə ˈnɔ˞θ ˈwɪnd ənd ðə ˈsʌn]。',
    ].join('\n\n'),
  },
  {
    id: 'curated:coarticulation-prosody',
    title: '协同发音、连读弧与韵律边界：在网页端写出自然连贯的严式音标短句',
    author: 'VoxFigura 语法手记',
    voteupCount: null,
    type: 'article',
    origin: 'link',
    url: 'https://www.zhihu.com/search?type=content&q=%E5%8D%8F%E5%90%8C%E5%8F%91%E9%9F%B3%20IPA',
    summary: [
      '在 VoxFigura 中，所有探索文章内点选的音标都与语音合成工作台共享同一套解析与神经韵律模型，善用分界符能显著提升短句自然度：',
      '一、0 ms 无停顿音节衔接与连读：词内紧贴句点如 [pʰa.tʰa]、空格切分如 [pʰa tʰa] 与连读弧 [lɪŋk‿ʌp] 均保持 0 ms 连续协同过渡；需要轻顿分隔时可用斜杠 [pʰa / tʰa]（约 80 ms）拉开节奏。',
      '二、次要与主要韵律停顿：逗号或单竖线（约 180 ms）适合切分短语，例如 [si²¹³-³³ kan⁵⁵ | tɕʰwən⁵⁵ tɕjaŋ⁵⁵]；双竖线与句末边界（约 350 ms）适合整句停顿，例如 [tɕʰwən⁵⁵ tɕjaŋ⁵⁵, xwa⁵⁵ y̯ɛ⁵¹ jɛ⁵¹ ‖]。',
      '三、结合程度数字 1/2/3 与多维 VoQS 标签：在一段短句里混排二度气声，点按 [ˈhɛloʊ, {2V̤ ˈswiːt ˈvɔɪs 2V̤}] 即可实听。',
    ].join('\n\n'),
  },
];

import { computed, ref } from 'vue';
import { APP_VERSION } from '@/data/app-branding';
import { compareSemver, type UpdateChannelInfo } from '@/data/app-update';
import { currentLocale, ensureNamespace, t } from '@/i18n';

function releaseProse(key: string, fallback: string): string {
  if (currentLocale.value !== 'zh-CN') {
    void ensureNamespace('prose');
  }
  return t(key, undefined, fallback);
}

export interface BundledReleaseNotes {
  readonly version: string;
  readonly releasedAt: string;
  readonly title: string;
  readonly markdown: string;
}

export const WEB_RELEASE_NOTES_SEEN_STORAGE_KEY = 'vc.webReleaseNotes.seenVersion.v1';

const V1_1_0_RELEASE_NOTES_MARKDOWN = `**\`1.1.0\`干了三件蓄谋已久的大事**：把底层九模套件正式升级到**VoxFigura Core 2.2**，把**韩语、20套历时古汉语拟音，以及通过《汉字音典》按点搜索导入或本地挂载各地汉语方言与古音**（汉字音典数据由用户本机直连原仓库按需拉取或自行下载整包，VoxFigura自身零内置不托管噢）一整套搬进了词典系统，并全新推出了人人可用的**发音探索**多格式文献阅读与试听模块。大家可以直接在里面内置的维基词典里搜索词条并点击将音标合成为语音（p.s.维基词典里的一些音标比如/ɹ/也依然是宽式记音，合成的时候确实会有一些不一致，大家注意分辨）。

然后，顺便把以前听着或者用着别扭的几处bug也趁机一块修掉了嘻嘻。

---

## 首先，底层核心升级到了VoxFigura Core 2.2。

这次升级覆盖了**桌面版、Windows免安装便携版和纯静态网页端**，三端挂载的是同一套9槽位纯ONNX权重（自研7项核心模型合计**77.67 M参数、149.20 MiB**，加上第三方开源前置\`DPDFNet\`和\`SwiftF0\`共计**80.28 M参数、159.34 MiB**，这两项前置依然非自研，完整许可见仓库的\`THIRD_PARTY.md\`）。

在7项自研模型里，我们给5项核心模型做了单向无环的级联微调。至于\`Vox2Spk-Lite\` v3.1和\`Tract2Area-Proxy\` v2，实测下来它们在跨发声态解耦和声道截面积代理（6区平均R² = 0.99805）上已经很稳了，韶子这里就直接冻结沿用，没必要为了刷版本号硬改。

### 那具体好在哪儿了？我们直接看几个最直观的改动。

第一个改动在**声道反演（\`Vox2Tract-Lite\`）**。之前反演模型吃的是上游对齐模型传下来的信号，一旦对齐漂了一点，声道部位就会跟着偏。Core 2.2直接切断了这条误差回传链路，顺手把网络里的归一化层换成了\`MaskedGroupNorm\`来消除填充漂移，3秒音频的纯CPU单次前向耗时还从34.07 ms降到了**27.32 ms**。

最明显的收益在辅音调音部位上。在213条真人IPA实录的闭环测试里，以前最容易翻车的**软腭音部位准确率从Core 1.0的0.3000提到了0.8333**（把软腭音误判成双唇音的比例从0.6333压到了0.1333），**小舌音也从0.4286提到了0.8571**，软腭、小舌与龈后综合部位准确率从0.5167涨到了**0.7833**。拿完全没参与训练的外部生理数据集盲测，USC-TIMIT EMA辅音9-DOF舌位相关性达到**0.6081**、下颌开口JA达到**0.5112**，UCLA EGG 7语种周期倍增ROC-AUC也升到了**0.7711**（常态嗓音误报依然维持在0.0）。

第二个改动在**24 kHz神经声码器（\`Tract2Vox-Lite\` V5-Hybrid-TD-FIR）**。上一代清塞音在持阻闭塞段偶尔会从0–492 Hz漏出一点低频噪声，放进语谱图里看就像清音偷偷带了条浊音杠。这次我们在训练期加了10 ms统一尺度的清塞抑噪，再把新版反演、教师轨迹和旧版轨迹按比例混在一起微调。

结果非常解气。VCV清不送气塞音\`[apa / ata / aka]\`的**对齐后验从Core 1.0的\`0.560 / 0.026 / 0.875\`一口气提到了\`0.955 / 0.875 / 0.942\`**（对，前代\`[ata]\`那个\`0.026\`确实有点惨不忍睹hhh），闭塞期浊声泄漏压到了\`-32.1\`至\`-32.5 dB\`。5曲真声闭环重合成的PESQ升到**1.819**，停顿信噪比升到**26.36 dB**（比Core 1.0高了2.26 dB），3秒纯CPU端到端耗时**109.97 ms**（RTF 0.0367）。之前\`1.0.1\`做的\`600–3200 Hz\`宽域高音带限合成和\`< 80 Hz\`极低嘎裂音色保持也都原样留着。

第三个改动在**协同构音规划（\`IPA2Tract-Lite\`）**。写古汉语和方言的朋友大概碰到过，以前拼**中古汉语疑母\`/ŋ-/\`**（比如\`[ŋa]\`）的时候，词首软腭老是闭不严实，听着发虚。Core 2.2专门给词首软腭鼻音加了单侧闭塞截面积约束，现在\`[ŋa]\`**词首舌背最小截面积从0.3686 cm²压实到了0.0294 cm²**，同时腭咽口中位维持在0.3620 cm²开启，浊软腭塞音\`[aɡa / oɡo / uɡu]\`的对齐后验也稳在了**0.940 / 0.983 / 0.968**（Core 1.0时\`[oɡo]\`和\`[uɡu]\`分别只有0.201和0.025）。（之前是受到日语的影响，很多ga行内容记音的时候都记为/g/，但是实际读的时候好多都读成了/ŋ/，所以污染了相关的语料qwq）

第四个改动是**严式对齐（\`Vox2Align-Lite v2\`）和多语韵律（\`Text2Prosody-Lite\`）**。对齐模型这次喂进了2754条三向喉部对立合成锚点（清不送气、清送气、浊塞音在非目标声道维上严格零偏移），训练时外挂了上下文音位变体路由器（推理导出时直接剥离，不增加一丁点耗时），还把韩语训练标签里混杂的78459帧强音附加符\`U+0348\`彻底清零。实测引导对齐准确率达到**82.07%**，无文本自动标音**81.91%**，TIMIT人工金标MAE降到**7.99 ms**，中文音素MAE降到**8.76 ms**，-36 dB噪底误报从0.03958降了一个数量级到**0.00365**。界面里还多了一个**纯音素（不限语种）**对齐模式，以后拿方言田野录音或者古音实录做对齐，不用再硬选普通话凑合了。韵律模型那边重构了142666训练集/15495验证集的零泄漏双盲缓存，日语HTS音素匹配率跑到了**100.0%**，韩语重音短语（AP）的基频相关性从0.5291提到了**0.5643**（即便不给词界标注，盲态也能到0.5491）。

---

## 接下来，我们看看新增的韩语、古汉语和汉语方言。

以前想在工作台里拼几句古音或者方言，基本只能自己查好音标一条条往里贴。1.1.0把整套多语与历时词典底座都补齐了，内置部分做成轻量化离线分片按需加载，各地汉语方言与更多古音则直接打通了《汉字音典》。

先说**韩语**。仓库新增了\`ko-mfa-v2\`词典分片和完整的韩语G2P，直接转出和Core 2.2训练流形一致的首尔韩语43音素严式IPA，接上\`Text2Prosody-Lite\`的韩语神经韵律就能直接合成。

再说**20套历时古汉语拟音（\`mc-qieyun-v1\`）**，时间线从上古一路贯通到民国老国音。

- **上古与东汉（7套）**：Nulll PBOC（基于文献的上古汉语）、沙加尔等2019核心词（281个基础词根，BS体系）、许思莱最小上古音OCM（约3000核心词源字）、许思莱东汉后汉音LHan，外加依据CC0《广韵》与Apache-2.0《说文》段注推导的王力、李方桂、郑张尚芳上古拟音。
- **中古《切韵/广韵》（7套）**：unt 2026 Diachronica切韵拟音、msoeg V8、Polyhedron古韵实用拟音、郑张尚芳、潘悟云、王力、高本汉。
- **唐宋元至近代（6套）**：盛唐平水韵、中唐韵图、北宋声音唱和图、元代蒙古字韵、元代中原音韵，以及民国初年的老国音。

（p.s.这里必须叠个学术甲。上面那三套王力、李方桂、郑张尚芳上古方案是由公开《广韵》与《说文》数据按规则洁净推导出来的，**不能等同于原著逐字考订表**，软件里也专门标了提示。像许思莱这种核心词源字表，没收录的字会老老实实标缺，绝不私自拿别的拟音体系帮你蒙混拼凑。）

如果你手头有自己偏爱的上古构拟参数，词典管理页还多了一个**上古规则**生成器。里面预置了王力1985、李方桂1971和通用六元音教学三套起点模板，你可以自己改42个声母、传统30韵部、二三等及合口介音、清鼻流音和声调模式，动态推导出约**2.1万字**的个人上古词典，想改哪几个字的读音还能再单独覆盖。

### 方言与更多古音：我们直接打通了《汉字音典》和外部词表导入。

这里韶子先说一句原则。出于版权与开源协议合规考虑，**VoxFigura零内置、不托管也不中转[《汉字音典》（osfans/MCPDict）](https://github.com/osfans/MCPDict)以及白一平–沙加尔（BS2014）等受版权约束的原表**。

不过汉语方言点实在太多，靠少数内置词表远远覆盖不全，而《汉字音典》官方仓库本身已经把全国各地**3000多个方言点和历时古音方案**（覆盖官话、吴语、粤语、闽语、湘语、赣语、客语、晋语等各大方言区，也包含郑张上古、白一平–沙加尔上古、广韵、中唐、中原音韵等古音表）整理成了统一格式的单表与索引。所以这次我们把**官方仓库在线按点搜索导入**和**本地整包挂载**两条路都打通了，网页端和桌面端都能直接用：

- **在线按点搜索下载导入（网页端与桌面端通用，最省事）**：在词典管理页的《汉字音典》入口里，直接由你的浏览器或本机直连[《汉字音典》官方仓库](https://github.com/osfans/MCPDict)索引（优先走jsDelivr CDN，失败自动回退GitHub raw），搜索想要的方言点或古音方案（比如广州、苏州、武汉、长沙、福州、太原、潮州、温州、南京、西安等，页面里也放了常用方言快选按钮），按点拉取对应的几十KB单表即可，选谁下谁，不用为了用一两个方言去下两百多MB的整包APK。拉下来以后会在前端实时探针校验IPA、清洗并写入本机**IndexedDB**离线复用，纯网页版也能直接解锁全国3000多个方言与古音点，设为全局方言词典或者用调用标签就能直接拼整句合成。
- **本地整包只读挂载（桌面端与本地引擎版互补）**：如果你需要完全离线使用，或者想在全库3000多个点里做单字横向对比，依然可以自己前往[《汉字音典》官方发布页](https://github.com/osfans/MCPDict/releases/latest)下载最新版\`MCPDict.APK\`或\`mcpdict.db\`在本机只读挂载（还保留了扫描本机下载目录的快捷入口），符合IPA条件的同样能一键清洗并固定到本机**IndexedDB**词典库。
- **自备单表纯前端转换**：手里有现成的单方言或古音TSV/XLSX词表也能直接导入（古汉语支持自动识别、BS2014、郑张ASCII、Starostin记法转换，方言BYOD支持蜀拼、武汉汉腔、邵东湘语、台湾大埔客语、兴化平话字和音典单表规则转换）。所有拉取与转换都在你自己的设备上跑，切记受版权保护的词表只作个人学习研究，一定不要对外二次分发。

顺带提几个词典日常体验上的小调整。普通话默认标音切成了更通用的**UntPhesoca宽式**，词典列表支持**常用置顶**和**单音节/语流双模式试听**，大体积个人词典和音典固定库统一迁进了**IndexedDB**，终于不用担心存两本方言词典就把\`localStorage\`撑爆了。

---

## 然后，我们把「发音探索」独立成了一个通用文献阅读器。

平时读语音学论文、翻方言调查报告或者查维基词典，看到一串密密麻麻的国际音标，很多时候只能在脑子里空想它到底怎么念，或者一个个复制粘贴到合成器里。1.1.0推出了通用的**发音探索**工作区，覆盖多格式文献阅读与实时试听。

现在你可以直接把本地的**PDF**（内置\`pdf.js\`文本提取，专门做了IPA附加符号粘合，单次最多提200页）、**Word（\`.docx\`）**、**Excel（\`.xlsx\`，能自动识别里面的IPA列并分页浏览）**、**CSV/TSV**、**Markdown**、**HTML**或纯文本拖进左侧阅读区，也可以直接在顶栏检索中英文维基词典、中英文维基百科，或者读取公开HTTPS网页。

文档进来以后，正文里的\`[IPA]\`会自动变成可点击的发音按钮（没识别到的词组，鼠标一划就能手动标成按钮，标错了随时撤销）。右侧常驻**声道动画和实时韵律微调面板**，点一下就能听发音、看舌位，不满意还能当场手绘F0曲线、拖长或缩短单个音素的时长、整体移调，或者顺手把两个容易听混的音钉进**A/B双音对比台**反复对听。

---

## 实时声道变声吃上了原生33维参数模型，顺带补了两项物理声学底座。

声道重建页里的实时麦克风反演与变声，以前跑的还是老一代27维16 kHz管线。1.1.0把它整体迁到了**新一代33维声道与声门实时反演+24 kHz \`Tract2Vox-Lite V5\`滑动窗合成**，桌面引擎和浏览器端同步支持，而且直接接通了33维声门发声态实时调制（包含自定义预设的热重载）。

底层声学分析和物理声道这块，我们还补上了**零重训的Fitch-Giedd双斜率VTLN**（分开缩放咽腔与口腔比例，比单一均匀缩放更贴合真实的男女及跨年龄声道解剖差异）和基于MRI规律的**3-DOF非均匀声道解剖**变形能力，同步校准了一批严式IPA构型。

---

## 最后，是一些用起来会顺手不少的工作流修补。

- **声乐编曲台**：现在可以直接给音轨切换古汉语拟音、多地方言、韩语或个人词典并即时刷新音标。碰到词典没收录的生僻字，新增了**缺字汇总与同音字查补**，缺了哪些字、在第几处一目了然，直接查一个同音字就能一键补齐，再也不用因为歌里混进两三个冷门字卡住整轨编译。
- **发声调音台与发音卡**：发声调音台加上了音频接力源选择，你可以自选把原始录音、声道重建合成、调音成品，或者双人混合里的任意一轨送到其他工作区继续折腾。发音卡进一步完善了浏览器端零后端MP4/GIF编码和上下文音源自动匹配。
- **交互与桌面壳稳定性**：修掉了在录音准备弹窗里拖动波形选区、鼠标一不小心滑到遮罩上松手就把整个弹窗关掉的经典误触。Windows Tauri 2单文件桌面壳给后端子进程绑上了**Job Object（\`KILL_ON_JOB_CLOSE\`）**，哪怕桌面窗口异常退出，系统也会连带着把后台的Node和Python进程一起收干净，不会再留僵尸进程占端口。
- **清理与官网同步**：顺手清掉了一大波历史死代码和冗余静态资源，项目官网也同步加上了基于内置调校工程的《诗经·隰有苌楚》上古拟音朗读演示。

---

## 照例，把目前的局限和还没做好的地方也摊开来说。

做科研工具总不能只报喜不报忧（这也算是韶子写技术报告的老习惯了）。在Core 2.2的62项三代独立盲测指标里，**60项达标，有2项没有跨过预设门槛**，这里如实记一笔：

1. **9条真人EGG VoQS闭环重合成的绝对谱距离**实测为\`16.77 dB\`，比预设容差多出\`0.26 dB\`。查下来主因是这一版整体输出响度比原录音高了\`+0.88 dB\`，把电平对齐之后看频谱包络误差其实是\`11.82 dB\`，反而略好于Core 1.0的\`11.85 dB\`。
2. **留出15名JVS日语说话人词中\`/ɡ/\`的鼻浊音化（bidakuon）检出率**为\`0.5419\`，低于预设的\`0.60\`。不过这一版实现了零\`[ɣ / ɰ]\`误判，某种程度上也更如实反映了现代东京日语里词中\`/ɡ/\`和\`[ŋ]\`并存的真实分布。

另外有几条物理与评估边界也和之前保持透明：整套声道与声门合成管线依然只覆盖**肺部呼气气流**（搭嘴音、内爆音等非肺部音段只是符号层面兼容，不具备对应腔室气流模拟）；少数非咝弱清擦音（\`[θ / x / h]\`）的帧级对齐后验仍然偏低；\`600–3200 Hz\`高音区与\`< 80 Hz\`极低嘎裂区属于基于探测包络的工程物理外推；此外全仓目前的验证均为客观声学与生理指标，还没有组织外部大规模人类主观MOS盲听众测。

---

好啦，1.1.0的主要改动就这些。项目官网在[https://www.phonetictoolbox.com/voxfigura/](https://www.phonetictoolbox.com/voxfigura/)，想零安装先试水可以直接进在线工作台[https://www.phonetictoolbox.com/voxfigura/app/](https://www.phonetictoolbox.com/voxfigura/app/)，源码与完整技术报告继续放在GitHub（[https://github.com/Nephelium/VoxFigura](https://github.com/Nephelium/VoxFigura)）。

如果大家在试听古音、方言、韩语或者拿论文PDF丢进发音探索时撞上了什么奇怪的音标翻车案例，欢迎直接提Issue或者来交流群（QQ群\`698116028\`）甩给韶子，我们一条一条接着修2333。`;

const V1_1_1_RELEASE_NOTES_MARKDOWN = `**\`1.1.1\`聚焦工作流体验与声学展示打磨**：升级了剪辑台的朗读声形海报与解剖级声道剖面，重做了发音词典管理页的自建方言示例、连读变调规则编辑器与操作指引，同步完善了《汉字音典》清洗规则与内置词典分片，并在官网上线了「古今全音《离骚》」与浏览器自定义多方言合成实验台。

---

## 一、剪辑台自动区分朗读与歌唱模式，升级解剖级声道剖面

- **语音合成直达声形海报**：从语音合成页点击「发送到剪辑」时，剪辑台会自动识别朗读片段并切换至声形海报布局，同屏展示中部上方五度声调/基频卷轴、特大汉字与音素毫秒分段卡片、底部朗读进度条与右侧竖排标题；带编曲歌谱的片段仍自动沿用钢琴卷帘歌唱布局。
- **完整矢状面声道解剖渲染**：剪辑台监控预览与本地1080p MP4/WebM导出统一接入完整的鼻腔、软腭小舌、上下门齿与舌体渐变剖面渲染，并在左下角同步标注腭咽开闭状态，预览与成片保持画面一致。

---

## 二、发音词典管理与连读变调规则编辑器全面重整

- **自建方言示例置顶常驻**：将「自建方言」提至左栏「个人词典」正下方，常驻「广州粤语(yue-GZ)·测试示例」（带调型示例角标），即使从《汉字音典》固定了广州或香港单字音表也不会再将该调型示例折叠隐藏；右侧「调型｜采录｜指引」双画布移至文献引用上方并修复了网格重叠。
- **连读变调规则写法规范与实时校验**：新增可展开的三类规则写法规范表（\`lexical\`词项特例、\`word_pattern\`整词广用式、\`pair\`邻接双字）与一键插模板按钮；每条规则实时调用与内核同源的解析器回显「脚本可执行」语义或红框语法报错，并附「代入沙盒」一键验证按钮；只读示例顶部改为吸顶提示栏，点击「复制后编辑」原地解锁不跳页。
- **真实可执行粤语示范与四栏联动指引**：将广州粤语示例的变调规则更新为真实可命中的\`53+55→55+55\`与单字小称\`袋/盒/妹→35\`（附「胶袋」词条），并重排7步从左到右自动联动的操作指引与使用手册。

---

## 三、词典清洗、物理声道与古今多方言体验补强

- **《汉字音典》清洗器升级**：前后端同步升级清洗规则，改进古汉语与现代方言多音字排序、卷舌音与颤音区分以及入声与声调附加符规范化，同时恢复内置「十八方言对比·北大汉语方言词汇」词典分片及许可引用。
- **浏览器物理声道修复**：修复浏览器VTL物理声道缺模块报错与组合声调附加符退化为央元音的问题。
- **官网专题上线**：在官网新增[古今全音《离骚》声形展演与自定义多方言合成实验台](https://www.phonetictoolbox.com/voxfigura/lisao/)，支持822套古今汉语音系展演与纯浏览器多核自定义文本批量合成（亦支持本地离线挂载《汉字音典》解锁全量方言）。`;

const V1_1_2_RELEASE_NOTES_MARKDOWN = `**\`1.1.2\`聚焦编曲清音抢拍精度、网页端浏览器直出 MP4 与开源统一交付**：重构了声乐编曲台的辅音抢拍规则（仅音节首连续清音字头提前，介音与浊辅音严格落拍），为纯网页版剪辑台接入零后端 WebCodecs MP4 导出，优化朗读声形海报的 IPA 断句排版，并全仓收拢为单一开源版、统一术语「无闻除阻」。

---

## 一、声乐编曲台：辅音抢拍改为「仅连续清音字头提前」与排布修复

- **清音前缀精准抢拍，介音与浊辅音严格踩拍**：调度内核与编曲时序重构为四段排布（拍前清音前缀 + 拍内浊字头/介音 + 韵核 + 韵尾），仅音节开头的连续无声段（清塞音、清擦音、清塞擦音及清化辅音等）排在拍点前；普通话介音（\`w / j / ɥ\` 及北京标准 \`i / u / y\`）、英语复辅音中的浊响音（如 \`play\` 的 \`l\`、\`spring\` 的 \`ɹ\`）以及所有浊辅音（\`b / d / ɡ / v / z / ʐ / ɦ\`、鼻音、边音、近音）均从拍点自然起音。
- **同步改善歌唱基频与交互精度**：把介音迁回拍点后，自然消除此前介音落在 qTA 滑音起点前导致带旧音高、休止后提前发声以及手绘 F0 钉点覆盖不到的问题；拖动复合字头音素边界（如 \`船 [tʂʰ | w | a | n]\`）与交互式导览 A/B 演示高亮同步适配。
- **IPA 清浊分类补齐与编曲边界修复**：修复 \`phoneTraits\` 对搭嘴音（\`ʘ / ǀ / ǃ / ǂ / ǁ\`）、浊会厌塞擦音（\`ʡʕ\`）、\`ɥ\` 与闪音（\`ɾ / ɽ / ⱱ / ɺ\`）及卷舌内爆音（\`ᶑ\`）的分类缺漏；消除行转音符 \`1\` 采样重叠、补齐批量填词重叠防护并过滤语音接力静音段 \`sil\`。

---

## 二、纯网页舞台剪辑支持零后端 MP4 导出，朗读海报排版升级

- **浏览器直出 WebCodecs H.264 / AAC MP4**：抽离共享零后端 MP4 编码器，纯静态网页版的舞台剪辑台与发音卡工坊均可在支持 WebCodecs 的浏览器中直接导出带音轨的 MP4 成片，同时保留浏览器原生 WebM 与 WAV 导出及编码能力自动探测。
- **朗读声形海报智能断句与括号合并**：底栏连续带括号的 \`[IPA]\` 词块自动合并为单一括号并保留自然词距（消除相邻 \`][\`），长句依据宽度、标点与自然停顿智能折行，兼容中英混排、裸 IPA 与古诗词文本。

---

## 三、单一开源版统一与术语规范

- **统一开源交付与「发音探索」**：移除历史参赛专属分支，桌面端、国内官网镜像与 GitHub Pages 全部交付单一开源标准版与通用多格式文献「发音探索」工作区（国内官网继续保留免配置限流托管 AI 助手）。
- **术语与移动端同步**：全仓界面、音标表、内置导览、脚本与官网统一规范使用「无闻除阻」；同步更新官网与文档中的 Android 离线客户端链接至 \`v1.1.4\`。`;

const V1_1_3_RELEASE_NOTES_MARKDOWN = `**\`1.1.3\`聚焦声乐编曲长曲人声前后音色一致性与全链路三语本地化上线**：面向桌面引擎与纯网页端同步落地**全曲声学摘要锚点、多窗/流式统一增益标尺、连续 26 Hz 高通滤波与未标记喉位防漂移守卫**，在保持单一播放按钮和即时流式起播的同时显著压低长曲前后音色与响度漂移；并正式发布覆盖工作台、官网、致谢文献页与 GitHub 文档的**简体中文 / English / 日本語全链路三语支持**。

---

## 一、声乐编曲台：长曲人声前后音色与响度一致性升级（桌面与网页同源）

- **全曲声学摘要锚点与静音死区裁切**：长曲分段与流式推理中，不同片段的静音占比、音高与气压动态差异会经神经网络归一化层放大为前后音色和响度漂移。\`1.1.3\` 在超过 10 秒或多窗神经编曲人声上自动提取全曲 6 档 F0 与气压分位，构造 6 组标准元音（\`a / i / u / e / o / ə\`，喉位中性 \`LH = 0\`）加静音的 175 帧紧凑锚点，在桌面引擎与纯网页 Worker 的 \`IPA2Tract-Lite\` 及 \`Tract2Vox-Lite\` 分块前裁除纯静音死区（保留 200 ms 安全边）、统一前置锚点并在推理后整段裁除，同时计入推理缓存键。单句合成、国际音标表、发声调音台与发音探索均不启用锚点，继续保持 Core 2.2 冻结基线零改动。
- **统一多窗与流式增益标尺（单按钮无需切换）**：编曲各窗口统一按原始电平（\`original\`）合成与缓存，仅在整段拼接完成后对副本执行一次全局峰值归一化，并合并混音器中缓存窗与实时流式窗增益，消除主歌静段与副歌强段之间按窗独立归一造成的响度跳变与软限幅失真；保持原有的单一播放按钮，兼顾首窗快播与整曲一致性。
- **连续 26 Hz 高通滤波与未标记喉位防漂移**：在桌面 Python 流式声码器与纯网页流式组装器同步补齐跨重叠区连续状态的 26 Hz 二阶高通滤波，消除流式与非流式低频响应差异与接缝咔哒声；启用全曲锚点时，对未显式指定喉位、非 VoQS 且非参考修补帧增加 \`[-0.14, +0.14] cm\` 喉位漂移守卫，避免跨块偏移误触 \`±0.15 cm\` VTLN 共振峰偏移死区，同时完整保留显式喉位与 VoQS 控制。

---

## 二、全链路简体中文 / English / 日本語三语支持与致谢文献页

- **全端三语本地化与语言连续性**：覆盖主工作台全部 9 大模块、启动页、2D/3D 声道视口、官网（新增 \`/en/\` 与 \`/ja/\` 静态多语入口与 SEO 元信息）、古今全音《离骚》多方言实验台、Windows 便携包说明及三份根 README 文档，并统一经 \`localStorage\` 与 \`?lang=zh|en|ja\` 保持跨页语言同步。
- **独立「致谢与引用」页与移动端链接同步**：官网上线全新独立 \`/credits/\` 致谢与文献溯源页（支持三语切换，完整汇总全部学术参考文献、开源模型、开源框架、词典语料与字体许可），并同步更新官网与文档中的 Android 离线客户端链接至 \`v1.1.5\`。`;

const V1_1_4_RELEASE_NOTES_MARKDOWN = `**\`1.1.4\` 带来解剖视觉声道无抖动重定向、多声部声形海报合唱舞台、内置多轨编曲工程示范、词典跨版本持久备份，以及语音合成页音素批处理「替换韵母」升级**。

---

## 一、解剖视觉声道重定向与无抖动动力学平滑（桌面与网页同源）

- **声学流形与视觉轨迹解耦**：在严格保持 Core 2.2 M33 神经声码器声学轨迹零改动的前提下，于 200 Hz 运动学网格对 2D/3D 视觉声道轨迹实施解剖目标重定向、器官异步无超调临界阻尼平滑及塞音/塞擦音弹道闭合动力学建模，在桌面 Python、浏览器 Pyodide 与《离骚》实验台同源运行，显著提升舌体、唇齿与软腭动画的解剖贴合度与顺滑度。

---

## 二、多声部「声形海报」合唱舞台与内置多轨编曲示例

- **多声部声形海报合唱模式**：剪辑舞台「声形海报」（Figura）新增多声部同头叠加声道渲染、左下声部图例 HUD、绝对音高多声部卷帘、合声/复调自适应歌词聚光灯与全曲声部织体总览，监控预览与 MP4/WebM 导出逐像素一致；编曲发送多轨人声至剪辑台新增实时分轨合成进度窗。
- **新增两套内置多轨编曲工程示范**：编曲台「载入示例」新增「多轨编曲工程示范」分组，内置《关山酒 · 国风多轨编曲》（10 轨 · 4 人声 + 6 民乐钢琴 · 中古 Polyhedron · 84 BPM）与《壁上观 · 盛唐古音多轨编曲》（6 轨 · 3 人声 + 3 分区切换器乐 · 盛唐古音 · 68 BPM），一键载入即可试听与二次编辑，支持完整撤销；官网首页同步上线《壁上观》多声部舞台交互示范。

---

## 三、个人词典跨版本持久备份与自动恢复

- **脱离浏览器源隔离的磁盘镜像备份**：桌面便携版与本地引擎模式每次保存个人词典本、固定《汉字音典》分表、词典偏好或自建方言库时，均自动通过受同源保护的本地接口原子备份至 \`%LOCALAPPDATA%\\VoxFigura\\UserData\\lexicon\\\`（附 \`.bak\` 容灾备份，独立于版本缓存清理与浏览器端口）。后续版本更新、重装或更换端口启动时自动无损恢复并保守合并，彻底避免词典丢失；纯网页端启动时同步申请浏览器持久存储。

---

## 四、语音合成页音素批处理优化与交互细节打磨

- **新增「替换韵母」与面板重构**：语音合成页「音素批处理」拆分为「声母 / 韵母 / 整音节」三标签页，新增「替换韵母」（支持默认连同韵头一并替换，或勾选保留韵头/介音仅替换韵腹与韵尾，保留原声母时长与声调轮廓）及「韵母统一 [a]」预设；改为固定顶栏、滚动中部与吸底操作栏布局，解决紧凑屏幕下预览与底部应用按钮被裁切及遮挡全局顶栏的问题。
- **入口收敛与术语统一**：移除编曲页重复的音素批处理入口，仅在检测到旧工程残留实验修改时按需展示「恢复实验前原音标」按钮；全界面与文档中的「发送到标注页」统一规范为「发送到语音合成页面」，并清理致谢与参考文献目录中的署名混写。`;

const V1_1_5_RELEASE_NOTES_MARKDOWN = `**\`1.1.5\` 集中回应社区反馈，全面打磨声乐编曲台钢琴卷帘交互、轨道音量与刷新持久化，完善高分屏手动缩放调节，并加固视觉声道重定向、多声部合唱舞台与词典跨版本备份健壮性**。

---

## 一、声乐编曲台：钢琴卷帘交互、网格对齐与刷新防丢全面升级

- **直接画音符与批量横向移动**：人声轨在无未解析新歌词且无待绑词时，允许直接落笔或双击画音符并自动补入默认歌词 \`a\`（按当前语种在 G2P 层映射对应开口元音）；选中多个音符支持左右拖动批量平移（带轴向防误触并同步平移区间手绘 F0 曲线）、实时警示高亮重叠音符，并在选区工具条新增按音头优先截短的「消除重叠」快捷按钮。
- **真实比例琴键、暗色条纹与窄音符浮标**：钢琴白键改为贴合真实键盘比例的阶梯外观与点击热区；修复深色模式下背景条纹极性反转（同步修复 3 处存量公共组件 \`<style scoped>\` 暗色/皮肤样式失效）；音符过窄时歌词自动切换至音符上/下方的防遮挡浮层并做同行避让。
- **可见网格统一吸附、拍线层级与宽 BPM 范围**：非自由模式下落笔与拖动吸附与当前可见网格线完全一致，三连音网格在低缩放下整齐收敛回整拍；提高最缩小网格抽稀阈值并区分小节线、拍线与细分线层级；全仓 UI、工程校验、Schema、简谱解析与舞台节拍同步统一扩充至 \`20–300 BPM\`；修复小写 \`ba\`（含 \`ba's\`/\`bas\`）因词典缩写排序误拆为两音节的问题。
- **刷新自动恢复草稿**：编曲草稿接入本地自动持久化（含配额驱逐重试与卸载前同步落盘），按 \`Ctrl-R\` 刷新后自动恢复当前编辑内容。

---

## 二、轨道音量修复、监听总音量与高分屏手动缩放

- **当前轨音量全链路生效与监听总音量**：修复单人声试听、单音节试听、单轨导出/发送及选区乐器试听忽略「当前轨音量」的问题，统一单轨与多轨导出/发送的自动增益口径；新增可实时拖动并持久化的「监听总音量」（\`0%–200%\`），并在自动增益模式下将用户音量后置至限幅器之后、软削波上限之前，避免推高音量引发压限失真或硬削波。
- **布局页补齐手动缩放滑杆**：在「设置 → 布局与分栏 → 显示器自适应缩放」直接提供手动缩放滑杆与恢复自动按钮，外观页与布局页统一调整为 \`60%–130%\`（步长 \`1%\`），解决 1920×1200 高 PPI 笔记本下默认字号偏小且下限受限的问题。

---

## 三、视觉声道重定向、合唱舞台与词典备份健壮性加固

- **视觉声道重定向与参考锁帧保护**：优化重叠微调钟形叠加的顺序裁剪与保护掩码，确保锁定参考帧与 VoQS 喉位叠加不被二次覆盖，异常时记录告警并安全回退。
- **合唱舞台、渲染任务与词典备份**：多声部声形海报合唱优先读取 \`activeV1Clip\` 歌词；编曲人声渲染任务引入消费者引用计数取消机制，防止停止试听误杀并发导出；个人词典磁盘备份补齐辅助偏好时间戳、墓碑同步合并与 \`.bak\` 损坏回退校验。`;

export const BUNDLED_RELEASE_NOTES: Readonly<Record<string, BundledReleaseNotes>> = {
  '1.1.5': {
    version: '1.1.5',
    releasedAt: '2026-12-19',
    get title() {
      return releaseProse('release.v1_1_5.title', 'VoxFigura v1.1.5 更新说明');
    },
    get markdown() {
      return releaseProse('release.v1_1_5.markdown', V1_1_5_RELEASE_NOTES_MARKDOWN);
    },
  },
  '1.1.4': {
    version: '1.1.4',
    releasedAt: '2026-12-18',
    get title() {
      return releaseProse('release.v1_1_4.title', 'VoxFigura v1.1.4 更新说明');
    },
    get markdown() {
      return releaseProse('release.v1_1_4.markdown', V1_1_4_RELEASE_NOTES_MARKDOWN);
    },
  },
  '1.1.3': {
    version: '1.1.3',
    releasedAt: '2026-12-18',
    get title() {
      return releaseProse('release.v1_1_3.title', 'VoxFigura v1.1.3更新说明');
    },
    get markdown() {
      return releaseProse('release.v1_1_3.markdown', V1_1_3_RELEASE_NOTES_MARKDOWN);
    },
  },
  '1.1.2': {
    version: '1.1.2',
    releasedAt: '2026-12-16',
    get title() {
      return releaseProse('release.v1_1_2.title', 'VoxFigura v1.1.2更新说明');
    },
    get markdown() {
      return releaseProse('release.v1_1_2.markdown', V1_1_2_RELEASE_NOTES_MARKDOWN);
    },
  },
  '1.1.1': {
    version: '1.1.1',
    releasedAt: '2026-12-15',
    get title() {
      return releaseProse('release.v1_1_1.title', 'VoxFigura v1.1.1更新说明');
    },
    get markdown() {
      return releaseProse('release.v1_1_1.markdown', V1_1_1_RELEASE_NOTES_MARKDOWN);
    },
  },
  '1.1.0': {
    version: '1.1.0',
    releasedAt: '2026-12-14',
    get title() {
      return releaseProse('release.v1_1_0.title', 'VoxFigura v1.1.0更新说明');
    },
    get markdown() {
      return releaseProse('release.v1_1_0.markdown', V1_1_0_RELEASE_NOTES_MARKDOWN);
    },
  },
};

export function getBundledReleaseNotes(version: string = APP_VERSION): BundledReleaseNotes | null {
  const normalized = String(version ?? '').trim().replace(/^v/i, '');
  if (currentLocale.value !== 'zh-CN') {
    void ensureNamespace('prose');
  }
  return BUNDLED_RELEASE_NOTES[normalized] ?? null;
}

export function getLocalizedReleaseNotes(version: string = APP_VERSION): BundledReleaseNotes | null {
  return getBundledReleaseNotes(version);
}

export function formatChannelNotesMarkdown(channel: UpdateChannelInfo | null | undefined): string {
  if (!channel) return '';
  const md = channel.notes_markdown;
  if (typeof md === 'string' && md.trim()) return md.trim();
  const list = channel.notes;
  if (!Array.isArray(list)) return '';
  const cleaned = list.filter((x) => typeof x === 'string' && x.trim());
  if (!cleaned.length) return '';
  return cleaned
    .map((line) => (/^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/.test(line) ? line : `- ${line}`))
    .join('\n');
}

export function resolveUpdateModalNotesMarkdown(options: {
  hasUpdate: boolean;
  latestRelease: UpdateChannelInfo | null | undefined;
  currentVersion?: string;
}): string {
  if (options.hasUpdate && options.latestRelease) {
    return formatChannelNotesMarkdown(options.latestRelease);
  }
  const currentVersion = options.currentVersion ?? APP_VERSION;
  const sameVersionRemote =
    options.latestRelease?.version && compareSemver(options.latestRelease.version, currentVersion) === 0
      ? options.latestRelease
      : null;
  if (sameVersionRemote?.notes_markdown && sameVersionRemote.notes_markdown.trim()) {
    return sameVersionRemote.notes_markdown.trim();
  }
  const bundled = getBundledReleaseNotes(currentVersion);
  if (bundled?.markdown.trim()) {
    return bundled.markdown.trim();
  }
  if (sameVersionRemote) {
    return formatChannelNotesMarkdown(sameVersionRemote);
  }
  return '';
}

export const webReleaseNotesModalOpen = ref(false);
export const currentBundledReleaseNotes = computed<BundledReleaseNotes | null>(() =>
  getBundledReleaseNotes(APP_VERSION),
);

function readSeenVersionFromStorage(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(WEB_RELEASE_NOTES_SEEN_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function hasSeenWebReleaseNotes(version: string = APP_VERSION): boolean {
  const seen = readSeenVersionFromStorage();
  if (!seen) return false;
  if (seen === version) return true;
  return compareSemver(seen, version) >= 0;
}

export function markWebReleaseNotesSeen(version: string = APP_VERSION): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(WEB_RELEASE_NOTES_SEEN_STORAGE_KEY, version);
    return window.localStorage.getItem(WEB_RELEASE_NOTES_SEEN_STORAGE_KEY) === version;
  } catch {
    return false;
  }
}

export function maybeAutoOpenWebReleaseNotes(options: {
  isStaticWeb?: boolean;
  version?: string;
} = {}): boolean {
  const isStatic = options.isStaticWeb ?? (typeof __APP_STATIC_WEB__ !== 'undefined' && __APP_STATIC_WEB__);
  if (!isStatic) return false;
  const version = options.version ?? APP_VERSION;
  const notes = getBundledReleaseNotes(version);
  if (!notes || webReleaseNotesModalOpen.value) return false;
  if (hasSeenWebReleaseNotes(version)) return false;
  if (!markWebReleaseNotesSeen(version)) return false;
  webReleaseNotesModalOpen.value = true;
  return true;
}

export function openWebReleaseNotesModal(): void {
  if (!currentBundledReleaseNotes.value) return;
  if (currentLocale.value !== 'zh-CN') {
    void ensureNamespace('prose');
  }
  webReleaseNotesModalOpen.value = true;
}

export function closeWebReleaseNotesModal(): void {
  webReleaseNotesModalOpen.value = false;
}

export function resetWebReleaseNotesStateForTests(): void {
  webReleaseNotesModalOpen.value = false;
}

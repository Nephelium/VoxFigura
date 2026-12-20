import { currentLocale, ensureNamespace, t } from '@/i18n';
import type { GuideModuleDoc } from './guide-types';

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

/**
 * Creative production module manuals for the Vocal Arranger (`arranger`)
 * and Nonlinear Stage (`stage`) workspaces.
 */
export const CREATIVE_GUIDE_MODULES: readonly GuideModuleDoc[] = [
  {
    id: 'arranger',
    sectionAnchor: 'mod-arranger',
    navTitle: '声乐编曲与简谱',
    title: '声乐编曲与简谱',
    tagline: '填歌词、写简谱、调颤音与气声，让虚拟人声自然开唱',
    icon: 'piano',
    categoryLabel: '声乐创作',
    summary:
      '输入歌词和简谱，或导入 MIDI、VSQX、SVP 乐谱，在钢琴卷帘里让 AI 按真实唇舌声道开唱。支持 5 种简谱实时互转，可精细配置辅音抢拍、无损入声韵尾、单字颤音气声与滑音，做好一键送到剪辑台配声道动画。',
    blueprintKey: 'arranger',
    blueprintCaption:
      '点下面缩略界面的任意区域，立刻看清每个按钮怎么用。左侧管轨道、歌词和简谱，右侧钢琴卷帘画音符、调发声与音高。',
    hotspots: [
      {
        id: 'top-play',
        label: '顶栏试听与声源切换',
        area: '顶部左中栏',
        what: '一键切换合奏试听、人声试听与乐器试听，旁侧可切换神经合成或物理声管，并挑选你喜欢的参考音色。',
        example: '载入内置《琵琶行》后，先点「人声试听」听清每个字的咬字，再点「合奏试听」听人声与洞箫、琵琶轮指同步合奏是否贴合。',
        shortcut: 'Space',
      },
      {
        id: 'tracks',
        label: '多轨管理、语言切换与换气声',
        area: '左侧上部',
        what: '顶上可点「导入乐谱」载入 MIDI / VSQX / SVP 或从「载入示例」试听范例，点击「新人声轨」「新乐器轨」加声部；每条人声轨支持配置「语言一 / 语言二」（覆盖多语、21 套古汉语拟音、5 套内置方言、已固定汉字音典分表及自建古音规则）、切换「换气声」并调静音 M、独奏 S、锁定与音量。',
        example: '古诗翻唱时把人声轨「语言一」切为切韵或广韵拟音、「语言二」设为普通话回退，同时开启「换气声」保留句间呼吸。',
        shortcut: 'F2',
      },
      {
        id: 'lyrics-score',
        label: '歌词解析、缺字补音与简谱',
        area: '左侧中下部',
        what: '输入歌词点「解析歌词」自动注音，卷帘上方会出现配词助手，点「逐字画旋律」即可在右侧按字顺序拖画音符；遇到方言或古音缺字时点击上方提示条打开「缺字补音助手」选同音字或手填 IPA，也可在简谱框用《...》包起音高点「应用简谱」。',
        example: '输入「春风吹又生」点「解析歌词」；若某字在方言词典缺读音，点缺字提示栏弹出「缺字补音助手」选同音替代或填 IPA 立即补齐。',
        shortcut: 'Ctrl + Enter',
      },
      {
        id: 'roll-tools',
        label: '卷帘工具、辅音抢拍与入声韵尾',
        area: '右侧顶部栏',
        what: '切换选择、画音符、手绘 F0、擦除 F0 和选段工具，随时切 5 种简谱、主音、BPM（20–300）与拍号；右侧可打开「辅音抢拍」分级面板（默认仅清音提前，可按需切关闭 / 清音+浊塞 / 全辅音或按清浊塞音、塞擦音、擦音、响音与介音细类勾选）与「入声韵尾」无损规则面板（辅音前省略、元音前轻除阻连读含影母喉塞消解与句末规则，不改原 IPA）。',
        example: '快歌或含浊塞音字头听起来拖拍时，点开「辅音抢拍」选「清音 + 浊塞/浊塞擦」；唱粤语或古汉语入声字时点「入声韵尾」切「歌唱顺口」，咬字顺滑又不改动词典。',
      },
      {
        id: 'piano-keys',
        label: '左侧黑白琴键与定音',
        area: '卷帘最左缘',
        what: '支持切音名、简谱或频率显示；点任意琴键即时听音高，配合上方「配词助手」还能点琴键给待定音歌词逐字定音。',
        example: '拿不准某个高音该写 `[3]` 还是 `[2]` 时，顺手点两下左侧琴键试听音高再落笔。',
      },
      {
        id: 'top-strips',
        label: '顶部字界条与单字发声',
        area: '卷帘上方条',
        what: '逐字显示歌词与对应音标，点击任意字块可单独调这个字的发声态（气声、假声、嘎裂、耳语）与喉位高低；左右拖动音素边界可顺畅双向微调含塞音、塞擦音与入声塞尾在内的全部音素时长（最低守住物理闭塞与除阻下限并实时预览相邻宽度）。',
        example: '想把副歌高音唱得轻柔飘逸，点一下顶部那个字，切到「假声」或「气声」并调混合度。',
      },
      {
        id: 'notes',
        label: '音符画布与单音表情浮窗',
        area: '右侧主画布',
        what: '双击空白添音（空白人声轨也可直接画音符并自动补入默认字 a），拖音块左右边改长短、框选多音符可横向平移或一键「消除重叠」，上下拖改音高；单击音块弹出微调卡片，人声可调力度、单字颤音和单字渐弱，琵琶与古筝单音可切换「单弹 / 轮指」，双击音块可直接改词。',
        example: '尾音唱得太直白，单击人声音块拉高「单字颤音」与「单字渐弱」；琵琶或古筝长音单击音块切到「轮指」，短音保持清脆单弹。',
        shortcut: 'Delete',
      },
      {
        id: 'footer-export',
        label: '滑音 λ、视野缩放与发送导出',
        area: '卷帘底栏 + 顶栏右侧',
        what: '卷帘底栏放着 F0 曲线切换、「滑音 λ」（控换音快慢）、横缩（30–1200%）和纵缩（14–42 px）；顶栏右侧可用「送至」选择目标人声轨，点「发送音频」支持单轨或「发送全轨到剪辑」，点「导出」保存多格式成品。',
        example: '抒情古风把底栏「滑音 λ」调小让转音更柔滑；整曲满意后点顶栏「发送音频 → 发送全轨到剪辑」。',
        shortcut: 'Ctrl + 滚轮',
      },
    ],
    goals: [
      {
        id: 'arranger-changhenge',
        goal: '3 分钟让 AI 开唱：手画旋律或体验《琵琶行》',
        badge: '新手首选',
        example: '输入歌词 → 解析歌词 → 逐字画旋律（或载入《琵琶行》）',
        steps: [
          {
            action: '自己创作时，在左栏歌词框输入歌词后点击「解析歌词」自动注音；想先听现成示范，点左栏顶部「载入示例」即可载入内置《琵琶行》《长恨歌》及《关山酒》《壁上观》等多声部示范工程。',
            buttons: ['解析歌词', '载入示例'],
            inputExample: '春风吹又生',
          },
          {
            action: '解析后卷帘上方会弹出「配词助手」，点击「逐字画旋律」即可在琴键右侧按字顺序拖画音高与时长；习惯写简谱的话，也能在简谱框用《...》包起每字音高按 Ctrl+Enter 点「应用简谱」。',
            buttons: ['逐字画旋律', '应用简谱'],
            inputExample: '《[3]/ [2]/》 《[1]/ 6/》 《[1]/ [2]/》 《[3]/// [2]/// [3]/.》',
          },
          {
            action: '在顶栏挑一个喜欢的参考音色，按空格键立刻开唱；如果有多音字读偏了，在左栏音节表里点选正确读音。',
            buttons: ['人声试听', '合奏试听'],
          },
        ],
        tryAction: {
          label: '打开声乐编曲台',
          kind: 'open-module',
          navId: 'arranger',
        },
      },
      {
        id: 'arranger-import-lyrics',
        goal: '导入 MIDI / VSQX / SVP 并快速填词',
        badge: '扒谱翻唱',
        example: '青 山 - 远 黛 br 烟 雨 cl',
        steps: [
          {
            action: '点击左栏顶部「导入乐谱」选入 .mid、.vsqx 或 .svp 文件；MIDI 支持选轨并自动识别中文歌名与歌词，带词工程可点「填入 MIDI 歌词」。',
            buttons: ['导入乐谱', '填入 MIDI 歌词'],
          },
          {
            action: '在卷帘点中起始音符，点击「批量填词」一口气贴入整段词，用 `-` 接前字延音、`br` 插换气声、`cl` 加促音停顿。',
            buttons: ['批量填词'],
            inputExample: '风 - 吹 过 br 轻 轻 cl 落 下',
          },
          {
            action: '如果先写好了歌词再配旋律，点「解析歌词」后卷帘上方会弹出「配词助手」，可点「逐字画旋律」直接拖画，也能拖选音符或按参考轨一键配词。',
            buttons: ['解析歌词', '逐字画旋律', '配词助手'],
          },
        ],
        tryAction: {
          label: '去编曲台导入乐谱',
          kind: 'open-module',
          navId: 'arranger',
        },
      },
      {
        id: 'arranger-humanize',
        goal: '调出呼吸感与真人歌唱情感',
        badge: '进阶参数精调',
        example: '辅音抢拍 + 单字颤音渐弱 + 假声气声 + 滑音 λ',
        steps: [
          {
            action: '点开卷帘工具条的「辅音抢拍」按钮，默认仅清音字头提前进拍，也可按需勾选浊塞音/浊塞擦音或其他辅音类；唱古汉语或方言入声字时，再点旁侧「入声韵尾」切「歌唱顺口」无损优化连读与省尾。',
            buttons: ['辅音抢拍', '入声韵尾'],
          },
          {
            action: '单击长音块在微调浮窗里拉高「单字颤音」与「单字渐弱」；想做弯音或哭腔，可切「手绘 F0」亲手描出音高曲线。',
            buttons: ['手绘 F0', '单字颤音', '单字渐弱'],
          },
          {
            action: '点卷帘顶部字界条，给重点字加上气声、假声、嘎裂或喉位升降，再到底栏调「滑音 λ」微调换音快慢。',
            buttons: ['顶部字界条', '滑音 λ'],
          },
        ],
        tryAction: {
          label: '听听下方抢拍效果',
          kind: 'jump-demo',
        },
      },
      {
        id: 'arranger-export-stage',
        goal: '多轨混音后一键送剪辑做视频或导出',
        badge: '成品交付',
        example: '发送全轨到剪辑，人声伴奏、声道动画与字幕一步配齐',
        steps: [
          {
            action: '在左侧轨道列表检查每条轨的静音 M、独奏 S 和音量滑杆，点「合奏试听」确认人声和伴奏比例舒服。',
            buttons: ['合奏试听'],
          },
          {
            action: '点顶栏右侧「发送音频」，单轨选「发送到剪辑」，带伴奏或多声部合唱选「发送全轨到剪辑」，声道动画和双行字幕会自动排好。',
            buttons: ['发送音频', '发送全轨到剪辑'],
          },
          {
            action: '需要带到别的编曲软件继续混音，点顶栏「导出」保存多轨 MIDI、VSQX、SVP、合奏或分轨 WAV/MP3 以及 Praat 标注。',
            buttons: ['导出'],
          },
        ],
        tryAction: {
          label: '去编曲台整理导出',
          kind: 'open-module',
          navId: 'arranger',
        },
      },
    ],
    hasNotationPlayground: true,
    demoSpec: {
      id: 'demo-arranger-prebeat-v3',
      kind: 'arranger-prebeat',
      title: '听听看：《长恨歌》开/关「辅音抢拍」的真实区别',
      subtitle: '用默认女声试唱内置《长恨歌》「杨家有女初长成」真实乐句现场对比，直观感受清音字头提前进拍后为什么咬字立刻变干脆。',
      requiresEngine: 'optional-audio',
      tip: '演示对比的是默认「仅清音」预设与关闭状态：来回切换时看「家、初、长、成」的起点虚线，连续清辅音会自动跨到拍线前（如「家」仅 [tɕ] 提前，介音 [j] 落在拍点），浊音/响音起首则踩拍；实际编曲时点工具条「辅音抢拍」按钮还能按需把浊塞音、浊塞擦音等类别一并纳入抢拍。',
      buttonLabel: '对比开启/关闭辅音抢拍',
      autoRun: true,
    },
    quickTables: [
      {
        caption: '批量填词常用记号速查',
        tag: 'Batch Lyrics',
        headers: ['记号', '写法例子', '唱出来的效果'],
        rows: [
          ['延音拖腔', '-', '把当前音符连到前一个字的拖腔里，继续唱同一个韵母'],
          ['换气声', 'br', '在这个音符位置插入一口自然的换气声'],
          ['促音停顿', 'cl', '插一个短促的闭气或喉塞停顿，常用于日语促音或利落断句'],
          ['手动拆字', '+', '把多音节词按你想要的位置拆开分配到相邻音符'],
          ['直接写音标', '[pʰa]', '跳过词典，直接按方括号里的国际音标发音'],
        ],
      },
      {
        caption: '乐谱导入与成品导出速查',
        tag: 'MIDI / VSQX / SVP',
        headers: ['操作方向', '支持格式', '实用说明'],
        rows: [
          ['导入乐谱', '.mid · .vsqx · .svp', '支持多轨 MIDI 选轨与中文编码识别，VSQX/SVP 自动保留音素与延音'],
          ['导出乐谱工程', '.mid · .vsqx · .svp · .vcproj', '保留启用的轨道、歌词、音素、力度与速度变化，可直接进常见宿主软件'],
          ['导出音频标注', 'WAV / MP3 · .TextGrid · .PitchTier', '支持合奏、分轨打包或单轨人声干音，以及 Praat 音节与音高标注'],
        ],
      },
    ],
    tips: [
      {
        title: '人声轨的《》数量要跟歌词音节数一致',
        detail: '一对《...》管一个汉字（英语按拆分音节计），一字拖好几个音就全写在同一对《》里；粘贴网上没有书名号的纯简谱，先点「套用《》」省去手打。',
      },
      {
        title: '听着像慢半拍或入声字断得太生硬？调一下「辅音抢拍」与「入声韵尾」',
        detail: '默认开启「仅清音」抢拍；若中古音、吴语或外语里的浊塞音/浊塞擦音（b/d/ɡ/dz/dʑ）感觉拖拍，点「辅音抢拍」切至「清音 + 浊塞/浊塞擦」。唱入声字时点「入声韵尾」切「歌唱顺口」可自动在辅音前省尾、元音前轻除阻连读，全程不改原 IPA。',
      },
      {
        title: '导出或试听少了声部，先看左侧 M 和 S',
        detail: '只要任意轨道亮着 S（独奏），试听、发送全轨到剪辑和导出都只会包含独奏轨；单独试听单条人声轨时，系统不会偷偷给你叠钢琴伴奏。',
      },
      {
        title: '切到 VTL 物理声管时留意极高或极低音',
        detail: 'Tract2Vox-Lite 神经合成几乎覆盖整排钢琴音域；若切去 VTL 2.4 物理声管，超出 40–600 Hz 物理声门参数边界的音高会直接提示报错，切回神经合成就能继续唱。',
      },
      {
        title: '调整 BPM 会同步缩放整首歌',
        detail: '变速时所有轨道的音符、手绘 F0 和选段会一起等比例伸缩；如果某条轨道点了锁定，先点开锁再调 BPM。',
      },
    ],
    shortcuts: [
      ['从当前位置播放或暂停（有选区时在选区内播停）', 'Space'],
      ['只听当前选中的单字音节', 'Shift + Space'],
      ['把简谱框改动立刻同步到卷帘', 'Ctrl + Enter'],
      ['在空白网格快速加一个音符', '双击空白网格'],
      ['选中音符升 / 降半音', '↑ / ↓'],
      ['调整音符长短', '拖音块左 / 右缘'],
      ['删除选中音符或选段', 'Delete'],
      ['横向 / 纵向缩放钢琴卷帘', 'Ctrl + 滚轮 · Alt + 滚轮'],
      ['重命名当前轨道 / 取消选区或画笔', 'F2 · Esc'],
    ],
    advanced: {
      title: '幕后原理：辅音抢拍与滑音 λ 曲线',
      items: [
        '辅音抢拍的思路致谢开源物理声道歌唱项目 CHIMERA（MIT）：默认仅音节开头的连续清音字头提前排在拍点之前、介音（w / j / ɥ）与浊辅音从拍点起音；在「辅音抢拍」规则面板还可按清塞/清擦/浊塞/浊塞擦/浊擦/响音/介音分级开关，兼顾浊塞音除阻踩拍与严式研究需求。',
        '5 种简谱（JE 谱、Sparks NMN、jianpu-ly、jianpu-player、番茄简谱）共享同一份底层音符数据，切换记谱法只会改变文本写法，不会弄乱已经画好的旋律。',
        '底栏的「滑音 λ」决定相邻音高切换的速度：数值越小滑音越柔缓连绵，数值越大换音越干脆利落，展开下方曲线能一眼看出区别。',
        '从「声道动态重建」送来的真人录音会保留原本的动态口型，只把音高控制交给简谱和钢琴卷帘来改调演唱。',
      ],
      chartKey: 'arrangerOverview',
    },
    jumpAction: {
      label: '查看全站导出格式与快捷键',
      overlay: 'guide',
      guideSection: 'guideRedlines',
    },
  },
  {
    id: 'stage',
    sectionAnchor: 'mod-stage',
    navTitle: '多轨剪辑与导出',
    title: '多轨剪辑与导出',
    tagline: '编排声道动画、立绘、双行字幕与配乐，卡点导出 1080p 成片',
    icon: 'stage',
    categoryLabel: '成片制作',
    summary:
      '把语音合成、声道重建或编曲做好的素材汇到这里，排上 3D 完整头模、角色立绘、卡拉 OK 双行字幕与伴奏，再挑一套影棚调色、运镜转场和鼓点卡点，直接导出 1080p MP4 视频、多格式混音或 SRT/ASS 字幕。',
    blueprintKey: 'stage',
    blueprintCaption:
      '点下面缩略界面的 9 处区域，一眼找到监视器、媒体库、右侧检查器分组 Tab 以及时间轴上的磁吸、切分和卡点按钮。',
    hotspots: [
      {
        id: 'top-export',
        label: '顶栏本地目录与一键导出',
        area: '顶部栏',
        what: '点「本地目录」直接翻电脑里的素材文件夹，切换声源通道，剪好后点右上「导出」生成 1080p MP4 / WebM 视频、多格式总混音或 SRT / ASS 字幕（若有缺失素材可勾选跳过缺失音频继续导出）。',
        example: '整条科普短片排好后，检查完轨头没有误开静音或独奏，点右上「导出 → 1080p MP4」。',
      },
      {
        id: 'media-bin',
        label: '媒体库与 DPDFNet 一键降噪',
        area: '上左栏',
        what: '存放站内送来的成套素材和本地导入的音视频、立绘图片与字幕；选中带底噪的录音点底部「DPDFNet 降噪」立刻生成干净新素材，选中视频素材时按钮会自动显示为「提取音轨并降噪」。',
        example: '室内录的旁白带风扇声，选中素材点一下「DPDFNet 降噪」，直接把降噪后的干净音轨拖到时间轴。',
      },
      {
        id: 'monitor',
        label: '中央 16:9 节目监视器',
        area: '上中主区',
        what: '实时叠看 V0 背景、V1 声道、V2 立绘和 V3 字幕；选中片段可直接在画面里拖位置、拉四角缩放、开关安全框，双击字幕原地改字，点击声形海报右侧题目区域也可直达标题编辑。',
        example: '预览时发现字幕错了一个字，直接双击监视器里的那行字幕改完回车，不用切回别处。',
        shortcut: 'Space · J / K / L',
      },
      {
        id: 'inspector',
        label: '右侧属性检查器（带分组 Tab）',
        area: '上右栏',
        what: '内容会跟着当前选中的轨道变化，顶部有 2–3 个分组 Tab：选 V0 为「背景与运镜 | 质感与收尾」（默认「声形海报 (Figura)」，支持右侧竖排标题与 50%–160% 字号调节、中部实时钢琴卷帘及 3 种琴键标注模式），选 V1/V2 为「变换与关键帧 | 外观与转场」，选 V3 为「字幕与配色 | 变换与转场」，选人声轨为「混音与包络 | 音素与发声 | 声音迁移」。',
        example: '想把 V1 切换成「矢状面声道」或「完整头模」，先选 V1 片段，再到右侧检查器切「外观与转场」；在 V0 选「声形海报 (Figura)」还可打开中部钢琴卷帘并切换琴键标注。',
      },
      {
        id: 'edit-tools',
        label: '剪辑工具条（同源联动、磁吸与切分）',
        area: '时间轴顶栏左',
        what: '新增画面轨或人声轨，开关「同源联动」（挪动或剪切人声时自动带走配套 V1 声道与 V3 字幕），按 N 开关磁吸吸附，按 B 在播放头切分，也能点「按文字切分」快速拆句。',
        example: '要剪掉录音里念卡壳的一段，确认「同源联动」亮着，前后各按一下 B 切开删掉，声道和字幕照样严丝合缝。',
        shortcut: 'N · B',
      },
      {
        id: 'beat-sync',
        label: '节拍识别与 BPM 吸附',
        area: '时间轴顶栏右',
        what: '点「识别节拍」自动分析伴奏鼓点并在时间尺画上金色拍线；打开「BPM · 吸附」后，拖拽片段和转场边界会自动贴齐鼓点，按 `\\` 一键看全整条时间轴。',
        example: '导入伴奏后点「识别节拍」，点亮「BPM · 吸附」，把立绘入场和字幕切换都卡在强拍上。',
        shortcut: '\\',
      },
      {
        id: 'video-lanes',
        label: 'V0–V3 视频、声道与字幕轨',
        area: '时间轴上半区',
        what: '自下而上叠加：V0 管全局背景与影棚运镜，V1 是 2D/3D 声道动画（支持「矢状面声道 / 完整头模」），V2 放角色立绘，V3 放卡拉 OK 双行歌词和音标字幕（支持「逐字显现（单字）」、自适应高反差配色、描边/投影以及随机抖动字号、角度与颜色），V1–V3 各可加多条子轨。',
        example: '做两人对唱短片时加一条 V1 子轨，两个声道动画会自动并排同屏显示。',
      },
      {
        id: 'keyframes',
        label: '片段关键帧菱形与 8 档缓动',
        area: '轨道片段内',
        what: '开启右侧「自动插帧」或手动打点后，片段上出现菱形关键帧；移动播放头调缩放、位移或透明度就能做出丝滑动画，还能挑 8 档缓动曲线控制加速和回弹感。',
        example: '想让声道图在副歌重拍弹一下放大，在拍点前后各打一个缩放关键帧并选「过冲回弹」缓动。',
      },
      {
        id: 'audio-lanes',
        label: '人声轨（A1、A2、A4–A12）与 A3 伴奏轨',
        area: '时间轴下半区',
        what: '管理多条人声轨（A1、A2、A4–A12）与 A3 伴奏轨，每轨独立支持静音 M、独奏 S、音量滑杆与淡入淡出包络；点中人声片段后还能在右侧微调音素或做声音迁移。',
        example: '想单独听清楚人声咬字，选中人声轨按 S 开启独奏，检查完再按一次 S 恢复伴奏。',
        shortcut: 'M · S',
      },
    ],
    goals: [
      {
        id: 'stage-mv-export',
        goal: '给声道动画配乐、换 3D 完整头模、加双行字幕出 1080p MP4',
        badge: '完整出片',
        example: '10 套影棚调色 + V1 完整头模 + V3 双行字幕 + 1080p MP4',
        steps: [
          {
            action: '从语音合成、声道重建或编曲点「发送音频 → 发送到剪辑」，人声、V1 声道动画和 V3 双行字幕会成套排进时间轴，再把伴奏拖进 A3 伴奏轨。',
            buttons: ['发送音频', 'A3 伴奏轨'],
          },
          {
            action: '点中 V1 声道片段，在右侧检查器切到「外观与转场」，把画面设为 3D 并切换为「完整头模」（想聚焦舌位也可以切「矢状面声道」）。',
            buttons: ['外观与转场', '矢状面声道', '完整头模'],
          },
          {
            action: '点中 V0 背景轨，在「背景与运镜」选默认「声形海报 (Figura)」或其余 9 套影棚调色，按需开启中部钢琴卷帘与琴键标注，再切「质感与收尾」加上片尾字标，最后点顶栏「导出」生成 1080p MP4。',
            buttons: ['背景与运镜', '质感与收尾', '导出'],
          },
        ],
        tryAction: {
          label: '打开多轨剪辑台',
          kind: 'open-module',
          navId: 'stage',
        },
      },
      {
        id: 'stage-beat-sync',
        goal: '一键识别鼓点，做 BPM 吸附与节拍脉冲卡点',
        badge: '节奏卡点',
        example: '识别节拍 + BPM·吸附 + 节拍脉冲缩放',
        steps: [
          {
            action: '把带节奏的伴奏拖进 A3 伴奏轨，点时间轴右上角「识别节拍」，时间尺上会自动标出 BPM 拍点竖线与小节强拍。',
            buttons: ['识别节拍'],
          },
          {
            action: '点亮旁边的「BPM · 吸附」，拖立绘、字幕或转场入点都会自动贴齐鼓点；平时只需按 N 就能随时开关普通时间轴磁吸。',
            buttons: ['BPM · 吸附'],
          },
          {
            action: '选中 V0 背景轨，切到右侧「质感与收尾」，打开「节拍脉冲缩放」「高能频闪黑帧」或「落拍震屏冲击」，播一遍感受画面跟着鼓点呼吸。',
            buttons: ['质感与收尾', '节拍脉冲缩放'],
          },
        ],
        tryAction: {
          label: '在线玩下方调色卡点沙盒',
          kind: 'jump-demo',
        },
      },
      {
        id: 'stage-clean-cut',
        goal: '素材一键降噪，开同源联动按文字切分或剪气口',
        badge: '精剪去噪',
        example: 'DPDFNet 降噪 + 同源联动 + 按文字切分 / B 键切分',
        steps: [
          {
            action: '在左侧媒体库选中带杂音的音频或视频素材，点下方「DPDFNet 降噪」（选中视频时自动显示为「提取音轨并降噪」）一键生成干净副本，再拖到人声轨。',
            buttons: ['DPDFNet 降噪', '提取音轨并降噪'],
          },
          {
            action: '确认时间轴工具条上的「同源联动」处于开启状态，这样裁剪人声时，配套的 V1 声道动画和 V3 字幕会同步跟着裁。',
            buttons: ['同源联动'],
          },
          {
            action: '带文字标注的片段直接点「按文字切分」快速拆开各句；修剪多余气口时用 J / K / L 边听边停，在起止点按 B 切开再按 Delete 删除。',
            buttons: ['按文字切分'],
          },
        ],
        tryAction: {
          label: '去剪辑台整理素材',
          kind: 'open-module',
          navId: 'stage',
        },
      },
      {
        id: 'stage-inline-fix',
        goal: '监视器双击改字幕，或在人声轨局部微调重合成',
        badge: '原地返修',
        example: '双击监视器改错字 · 人声轨「音素与发声」局部重合成',
        steps: [
          {
            action: '只需要改字幕错字或标音显示时，直接在中央监视器双击字幕行修改，或在右侧「字幕与配色」切换「逐字显现（单字）」、自适应高反差与描边/投影，以及随机抖动字号、角度与颜色。',
            buttons: ['字幕与配色'],
          },
          {
            action: '如果要改声音本身的发音时长、音高或气声假声，点中人声片段，在右侧检查器切到「音素与发声」微调对应音素后点击重合成。',
            buttons: ['音素与发声'],
          },
          {
            action: '想把另一段录音的口型、语调或发声质感借用到这段人声上，切到人声检查器第三个 Tab「声音迁移」即可迁移。',
            buttons: ['声音迁移'],
          },
        ],
        tryAction: {
          label: '去剪辑台精修字幕与人声',
          kind: 'open-module',
          navId: 'stage',
        },
      },
    ],
    hasEasingPlayground: true,
    demoSpec: {
      id: 'demo-stage-cinema',
      kind: 'stage-cinema',
      title: '在线试玩：10 套影棚调色、运镜、转场与卡点（《杨家有女初长成》）',
      subtitle: '默认女声神经歌唱合成《杨家有女初长成》+ 伴奏、逐帧声道与逐字卡拉 OK 字幕（连本地引擎自动合成演唱，离线也可试玩伴奏与特效）。',
      requiresEngine: 'none',
      tip: '播放时随意切换左侧调色、运镜和转场感受成片氛围；右侧包络图会标出纯本地算出来的 BPM 鼓点与强拍位置。',
      buttonLabel: '启动在线调色与卡点试玩',
      autoRun: true,
    },
    quickTables: [
      {
        caption: '右侧属性检查器分组 Tab 速找地图',
        tag: 'Inspector Tabs',
        headers: ['选中的轨道', '检查器顶部 Tab', '里面能调什么'],
        rows: [
          ['V0 背景', '背景与运镜 · 质感与收尾', '默认「声形海报 (Figura)」（含中部钢琴卷帘与 3 种琴键标注）及 9 套影棚调色、透视网格、6 种运镜与手持晃动；暗角颗粒、3 种节拍特效、3 种片尾'],
          ['V1 声道动画', '变换与关键帧 · 外观与转场', '位置缩放透明度与 8 档缓动；2D/3D、「矢状面声道 / 完整头模」、6 种画风与 9 种转场'],
          ['V2 角色立绘', '变换与关键帧 · 外观与转场', '画布直拖构图与 8 档缓动关键帧；透明度与 9 种入场/出场转场'],
          ['V3 双行字幕', '字幕与配色 · 变换与转场', '逐字（单行/单字）/按音节/整行、自适应高反差、描边/投影与字号/角度/颜色随机抖动；位置缩放关键帧与 9 种转场'],
          ['人声轨（A1、A2、A4–A12）', '混音与包络 · 音素与发声 · 声音迁移', '轨名静音独奏与音量包络；单音时长/音高/发声局部重合成；跨片段借口型与发声'],
        ],
      },
    ],
    tips: [
      {
        title: '记住这四个顺手键：N 磁吸、S 独奏、M 静音、J/K/L 播控',
        detail: '时间轴磁吸吸附的快捷键是 N，S 是让当前音轨独奏，M 是静音，J/K/L 分别对应快退 5 帧、停止和播放；导出前留意轨头别误开 S 或 M。',
      },
      {
        title: '找不到开关时，瞄一眼右侧检查器顶部的分组 Tab',
        detail: '每个轨道的设置按常用程度分成了 2 到 3 个标签页，比如 V1 的「矢状面声道 / 完整头模」和入出场转场放在第二个 Tab「外观与转场」里。',
      },
      {
        title: '监视器双击改字幕只改画面文字，不会改动音频读音',
        detail: '想改错别字或音标展示直接双击监视器字幕最快；如果想让声音本身也跟着换读音或拉长，请选中人声片段切到「音素与发声」重合成。',
      },
      {
        title: '长片或高帧率成片优先导 1080p MP4',
        detail: 'MP4 走离线逐帧渲染，音画同步和帧率都更稳，WebM 更适合短片段快速试看；另外若 V0 放了背景视频，导出视频成片前请先移除背景视频或单独导混音。',
      },
      {
        title: '换电脑打开 .vcproj 工程时记得带原素材目录',
        detail: '工程文件只保存本地音乐与图片的引用位置，拷贝到新电脑后点左上「本地目录」重新指向同素材文件夹即可恢复。',
      },
    ],
    shortcuts: [
      ['从当前位置播放或暂停剪辑时间轴', 'Space'],
      ['快退 5 帧 / 停止 / 开始播放', 'J / K / L'],
      ['微移 1 帧 / 快移 5 帧', '← / → · Shift + ← / →'],
      ['跳到时间轴起点 / 终点', 'Home / End'],
      ['开关时间轴磁吸吸附', 'N'],
      ['在播放头位置切分选中片段', 'B'],
      ['当前音轨静音 / 独奏', 'M · S'],
      ['放大 / 缩小 / 一键适配全宽', '= / - · \\'],
      ['复制 / 粘贴 / 向后生成副本', 'Ctrl + C / V / D'],
      ['删除当前选中的片段或素材', 'Delete / Backspace'],
      ['撤销 / 重做剪辑操作', 'Ctrl + Z / Ctrl + Shift + Z'],
    ],
    advanced: {
      title: '幕后原理：8 档缓动曲线与本地节拍识别',
      items: [
        '监视器实时预览与离线 1080p MP4 导出共用同一套逐帧渲染引擎，运镜、转场、胶片颗粒和卡拉 OK 字幕位置完全一致。',
        '「识别节拍」完全在本地浏览器计算，通过检测伴奏低频鼓点能量推算稳定 BPM 与重拍；如果是无伴奏纯清唱，可先临时拖一条节拍伴奏轨再识别，或直接按 N 用磁吸对齐。',
        '展开下方曲线可以看到 8 档缓动从起点到终点的速度变化：比如「蓄力回拉」会先微幅后撤再冲出，「过冲回弹」会先冲过一点再稳稳弹回。',
      ],
      chartKey: 'stageCinemaCurves',
    },
    jumpAction: {
      label: '查看导出格式与全站快捷键',
      overlay: 'guide',
      guideSection: 'guideRedlines',
    },
  },
];

const CREATIVE_BTN_KEYS: Record<string, string> = {
  '解析歌词': 'gd.arr.g0.s0b0',
  '载入示例': 'gd.arr.g0.s0b1',
  '逐字画旋律': 'gd.arr.g0.s1b0',
  '应用简谱': 'gd.arr.g0.s1b1',
  '人声试听': 'gd.arr.g0.s2b0',
  '合奏试听': 'gd.arr.g0.s2b1',
  '导入乐谱': 'gd.arr.g1.s0b0',
  '填入 MIDI 歌词': 'gd.arr.g1.s0b1',
  '批量填词': 'gd.arr.g1.s1b0',
  '配词助手': 'gd.arr.g1.s2b2',
  '辅音抢拍': 'gd.arr.g2.s0b0',
  '入声韵尾': 'gd.arr.g2.s0b1',
  '手绘 F0': 'gd.arr.g2.s1b0',
  '单字颤音': 'gd.arr.g2.s1b1',
  '单字渐弱': 'gd.arr.g2.s1b2',
  '顶部字界条': 'gd.arr.g2.s2b0',
  '滑音 λ': 'gd.arr.g2.s2b1',
  '发送音频': 'gd.arr.g3.s1b0',
  '发送全轨到剪辑': 'gd.arr.g3.s1b1',
  '导出': 'gd.arr.g3.s2b0',
  'A3 伴奏轨': 'gd.stg.g0.s0b1',
  '外观与转场': 'gd.stg.g0.s1b0',
  '矢状面声道': 'gd.stg.g0.s1b1',
  '完整头模': 'gd.stg.g0.s1b2',
  '背景与运镜': 'gd.stg.g0.s2b0',
  '质感与收尾': 'gd.stg.g0.s2b1',
  '识别节拍': 'gd.stg.g1.s0b0',
  'BPM · 吸附': 'gd.stg.g1.s1b0',
  '节拍脉冲缩放': 'gd.stg.g1.s2b1',
  'DPDFNet 降噪': 'gd.stg.g2.s0b0',
  '提取音轨并降噪': 'gd.stg.g2.s0b1',
  '同源联动': 'gd.stg.g2.s1b0',
  '按文字切分': 'gd.stg.g2.s2b0',
  '字幕与配色': 'gd.stg.g3.s0b0',
  '音素与发声': 'gd.stg.g3.s1b0',
  '声音迁移': 'gd.stg.g3.s2b0',
};

function initCreativeGuideLocalization(): void {
  const [arr, stg] = CREATIVE_GUIDE_MODULES;

  // Arranger
  bindF(arr, 'navTitle', 'gd.arr.navTitle');
  bindF(arr, 'title', 'gd.arr.navTitle');
  bindF(arr, 'tagline', 'gd.arr.tagline');
  bindF(arr, 'categoryLabel', 'gd.arr.cat');
  bindF(arr, 'summary', 'gd.arr.summary');
  bindF(arr, 'blueprintCaption', 'gd.arr.bpCap');
  arr.hotspots.forEach((h, i) => {
    bindF(h, 'label', `gd.arr.h${i}.lbl`);
    bindF(h, 'area', `gd.arr.h${i}.area`);
    bindF(h, 'what', `gd.arr.h${i}.what`);
    bindF(h, 'example', `gd.arr.h${i}.ex`);
    if (i === 7 && h.shortcut) bindF(h, 'shortcut', 'gd.arr.s7k');
  });
  arr.goals.forEach((g, i) => {
    bindF(g, 'goal', `gd.arr.g${i}.goal`);
    if (g.badge) bindF(g, 'badge', `gd.arr.g${i}.badge`);
    if (g.example) bindF(g, 'example', `gd.arr.g${i}.ex`);
    g.steps.forEach((s, j) => {
      bindF(s, 'action', `gd.arr.g${i}.s${j}`);
      if (s.buttons?.length) {
        const origBtns = [...s.buttons];
        Object.defineProperty(s, 'buttons', {
          enumerable: true,
          configurable: true,
          get: () => origBtns.map((b) => (CREATIVE_BTN_KEYS[b] ? gp(CREATIVE_BTN_KEYS[b], b) : b)),
        });
      }
      if (s.inputExample && ((i === 0 && j === 0) || (i === 1 && j === 1))) {
        bindF(s, 'inputExample', `gd.arr.g${i}.s${j}in`);
      }
    });
    if (g.tryAction) bindF(g.tryAction, 'label', `gd.arr.g${i}.try`);
  });
  if (arr.demoSpec) {
    bindF(arr.demoSpec, 'title', 'gd.arr.demo.t');
    bindF(arr.demoSpec, 'subtitle', 'gd.arr.demo.sub');
    bindF(arr.demoSpec, 'tip', 'gd.arr.demo.tip');
    bindF(arr.demoSpec, 'buttonLabel', 'gd.arr.demo.btn');
  }
  arr.quickTables?.forEach((qt, ti) => {
    bindF(qt, 'caption', `gd.arr.qt${ti}.cap`);
    const origH = [...qt.headers];
    Object.defineProperty(qt, 'headers', {
      enumerable: true,
      configurable: true,
      get: () => origH.map((h, hi) => gp(`gd.arr.qt${ti}.h${hi}`, h)),
    });
    const origR = qt.rows.map((r) => [...r]);
    Object.defineProperty(qt, 'rows', {
      enumerable: true,
      configurable: true,
      get: () =>
        origR.map((row, ri) =>
          row.map((cell, ci) => (ci === 1 ? cell : gp(`gd.arr.qt${ti}.r${ri}c${ci}`, cell))),
        ),
    });
  });
  arr.tips.forEach((tip, i) => {
    bindF(tip, 'title', `gd.arr.t${i}.t`);
    bindF(tip, 'detail', `gd.arr.t${i}.d`);
  });
  const origArrSc = [...arr.shortcuts];
  const arrScK: Record<number, string> = { 3: 'gd.arr.s3k', 5: 'gd.arr.s5k', 7: 'gd.arr.s7k' };
  Object.defineProperty(arr, 'shortcuts', {
    enumerable: true,
    configurable: true,
    get: () =>
      origArrSc.map(([a, k], i) => [gp(`gd.arr.s${i}a`, a), arrScK[i] ? gp(arrScK[i], k) : k] as [string, string]),
  });
  if (arr.advanced) {
    bindF(arr.advanced, 'title', 'gd.arr.adv.t');
    const origItems = [...arr.advanced.items];
    Object.defineProperty(arr.advanced, 'items', {
      enumerable: true,
      configurable: true,
      get: () => origItems.map((it, ii) => gp(`gd.arr.adv.${ii}`, it)),
    });
  }
  if (arr.jumpAction) bindF(arr.jumpAction, 'label', 'gd.arr.jump');

  // Stage
  bindF(stg, 'navTitle', 'gd.stg.navTitle');
  bindF(stg, 'title', 'gd.stg.navTitle');
  bindF(stg, 'tagline', 'gd.stg.tagline');
  bindF(stg, 'categoryLabel', 'gd.stg.cat');
  bindF(stg, 'summary', 'gd.stg.summary');
  bindF(stg, 'blueprintCaption', 'gd.stg.bpCap');
  stg.hotspots.forEach((h, i) => {
    bindF(h, 'label', `gd.stg.h${i}.lbl`);
    bindF(h, 'area', `gd.stg.h${i}.area`);
    bindF(h, 'what', `gd.stg.h${i}.what`);
    bindF(h, 'example', `gd.stg.h${i}.ex`);
  });
  stg.goals.forEach((g, i) => {
    bindF(g, 'goal', `gd.stg.g${i}.goal`);
    if (g.badge) bindF(g, 'badge', `gd.stg.g${i}.badge`);
    if (g.example) bindF(g, 'example', `gd.stg.g${i}.ex`);
    g.steps.forEach((s, j) => {
      bindF(s, 'action', `gd.stg.g${i}.s${j}`);
      if (s.buttons?.length) {
        const origBtns = [...s.buttons];
        Object.defineProperty(s, 'buttons', {
          enumerable: true,
          configurable: true,
          get: () => origBtns.map((b) => (CREATIVE_BTN_KEYS[b] ? gp(CREATIVE_BTN_KEYS[b], b) : b)),
        });
      }
    });
    if (g.tryAction) bindF(g.tryAction, 'label', `gd.stg.g${i}.try`);
  });
  if (stg.demoSpec) {
    bindF(stg.demoSpec, 'title', 'gd.stg.demo.t');
    bindF(stg.demoSpec, 'subtitle', 'gd.stg.demo.sub');
    bindF(stg.demoSpec, 'tip', 'gd.stg.demo.tip');
    bindF(stg.demoSpec, 'buttonLabel', 'gd.stg.demo.btn');
  }
  stg.quickTables?.forEach((qt) => {
    bindF(qt, 'caption', 'gd.stg.qt0.cap');
    const origH = [...qt.headers];
    Object.defineProperty(qt, 'headers', {
      enumerable: true,
      configurable: true,
      get: () => origH.map((h, hi) => gp(`gd.stg.qt0.h${hi}`, h)),
    });
    const origR = qt.rows.map((r) => [...r]);
    Object.defineProperty(qt, 'rows', {
      enumerable: true,
      configurable: true,
      get: () =>
        origR.map((row, ri) =>
          row.map((cell, ci) => {
            if (ri === 2 && ci === 1) return gp('gd.stg.qt0.r1c1', cell);
            return gp(`gd.stg.qt0.r${ri}c${ci}`, cell);
          }),
        ),
    });
  });
  stg.tips.forEach((tip, i) => {
    bindF(tip, 'title', `gd.stg.t${i}.t`);
    bindF(tip, 'detail', `gd.stg.t${i}.d`);
  });
  const origStgSc = [...stg.shortcuts];
  const stgScA: Record<number, string> = {
    0: 'gd.sc.g8.r0a',
    1: 'gd.sc.g8.r1a',
    2: 'gd.stg.s2a',
    3: 'gd.sc.g8.r3a',
    4: 'gd.stg.s4a',
    5: 'gd.sc.g8.r5a',
    6: 'gd.sc.g8.r6a',
    7: 'gd.stg.s7a',
    8: 'gd.sc.g8.r8a',
    9: 'gd.sc.g8.r9a',
    10: 'gd.stg.s10a',
  };
  Object.defineProperty(stg, 'shortcuts', {
    enumerable: true,
    configurable: true,
    get: () => origStgSc.map(([a, k], i) => [gp(stgScA[i], a), k] as [string, string]),
  });
  if (stg.advanced) {
    bindF(stg.advanced, 'title', 'gd.stg.adv.t');
    const origItems = [...stg.advanced.items];
    Object.defineProperty(stg.advanced, 'items', {
      enumerable: true,
      configurable: true,
      get: () => origItems.map((it, ii) => gp(`gd.stg.adv.${ii}`, it)),
    });
  }
  if (stg.jumpAction) bindF(stg.jumpAction, 'label', 'gd.stg.jump');
}

initCreativeGuideLocalization();

/**
 * Single source of truth for curated phonetics, dialect, language-contrast,
 * and vocal acoustics keywords shared by server random search and frontend discovery.
 */
export const ZHIHU_EXPLORE_KEYWORD_POOL = Object.freeze([
  // 1. 语音学与发声生理
  '国际音标', '舌位图', '共振峰', '卷舌音', '平翘舌', '清浊塞音', '送气音', '气声',
  '嘎裂声', '假声', '喉塞音', '颤音', '小舌音', '边擦音', '圆唇元音', '鼻化元音',
  '挤喉音', '搭嘴音', '声门下压', 'VoQS 音质', '协同发音', '浊音起始时间 VOT', '声道重建',
  // 2. 汉语方言与声调
  '粤语入声', '粤语九声六调', '闽南语连读变调', '吴语清浊音', '上海话连读变调',
  '潮汕话鼻化', '客家话入声', '湘语全浊', '赣语送气', '江淮官话入声', '西南官话',
  '普通话上声变调', '儿化音', '尖团音', '中古全浊', '入派三声', '五度标记法', '平仄声调',
  // 3. 外语发音难点对比
  '汉语算和英语 swan', '日语促音', '日语高低音调', '英语元音松紧', '法语小舌音',
  '德语小舌音', '俄语大舌颤音', '韩语松紧送气', '阿拉伯语咽化音', '英语齿擦音 th',
  // 4. 声乐与特殊唱法
  '呼麦泛音', '美声共鸣', '混声换声点', '假声男高音', '怒音', '咽音', '喉位稳定',
  '胸声头声', '哨音发声', '颤音 vibrato', '声道共鸣', '咬字归韵', '闭合度', '气声唱法',
]);

export const FEATURED_ZHIHU_DISCOVERY_TOPICS = Object.freeze([
  '国际音标',
  '共振峰',
  '粤语入声',
  '汉语算和英语 swan',
  '呼麦泛音',
  '气声 嘎裂声',
]);

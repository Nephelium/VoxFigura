const MESSAGES: Record<string, string> = {
  'modules.mandarin-ipa.text.67436511c305': '轻声',
  'modules.vocal-tract.dictionary_invalid': '词典格式无效',
  'modules.vocal-tract.dictionary_load': '无法加载英语词典 cmudict.dict',
  'modules.vocal-tract.dictionary_line': '词典第 {line} 行格式无效',
  'modules.vocal-tract.text_brackets': '方括号 IPA 配对或内容无效',
  'modules.vocal-tract.kana_empty': '假名输入为空',
  'modules.vocal-tract.kana_unsupported': '暂不支持该假名字符',
};

export function tr(key: string, values?: Record<string, string | number>): string {
  const template = MESSAGES[key] ?? key;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (_m, k) => (k in values ? String(values[k]) : `{${k}}`));
}

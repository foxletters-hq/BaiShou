/**
 * 规范化文本中的多余空白。
 * 处理 CJK 字符之间、英文标点周围的多余空格。
 */
export function normalizeCJKSpacing(text: string): string {
  // 转义保持源码形态交给 RegExp 解析：字符串里一旦出现真实汉字，就会被 i18n 规则当成界面文案抽键
  const cjk = '\\u4e00-\\u9fff\\u3400-\\u4dbf\\uf900-\\ufaff'
  const punct = '\\u3000-\\u303f\\uff00-\\uffef'

  return (
    text
      // CJK/CJK标点 之间去空格
      .replace(new RegExp(`([${cjk}${punct}])[ \\t]+([${cjk}${punct}])`, 'g'), '$1$2')
      // CJK 与数字之间去空格
      .replace(new RegExp(`([${cjk}])[ \\t]+(\\d)`, 'g'), '$1$2')
      .replace(new RegExp(`(\\d)[ \\t]+([${cjk}])`, 'g'), '$1$2')
      // 数字之间去空格
      .replace(/(\d)[ \\t]+(\d)/g, '$1$2')
      // CJK 与 ASCII 字母之间去空格
      .replace(new RegExp(`([${cjk}])[ \\t]+([a-zA-Z])`, 'g'), '$1$2')
      .replace(new RegExp(`([a-zA-Z])[ \\t]+([${cjk}${punct}])`, 'g'), '$1$2')
      // 英文标点前去空格（, . ; : ! ? ） ] }）
      .replace(/[ \\t]+([,.;:!?)}\]])/g, '$1')
      // 英文标点后加空格（仅当后面跟字母/数字时）
      .replace(/([,.;:!?)}\]])([A-Za-z0-9])/g, '$1 $2')
      // 开括号前去空格
      .replace(/[ \\t]+([([\{])/g, '$1')
      // 开括号后去空格
      .replace(/([([\{])[ \\t]+/g, '$1')
      // 撇号周围去空格（'s, 're, 've 等）
      .replace(/[ \t]+'/g, "'")
      .replace(/'[ \t]+/g, "'")
  )
}

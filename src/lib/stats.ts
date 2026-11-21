/** 字数统计（状态栏用）：剔除 markdown 记号后按 CJK 逐字 + 英文按词计数 */
export function countStats(text: string): { chars: number; words: number } {
  // Remove markdown syntax for cleaner counting
  const clean = text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ''))
    .replace(/[#*_~`>[\]()!|-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  // Character count: all non-whitespace characters
  const chars = clean.replace(/\s/g, '').length

  // Word count: CJK characters counted individually, English words by spaces
  const cjkMatch = clean.match(/[一-鿿㐀-䶿豈-﫿]/g)
  const cjkCount = cjkMatch ? cjkMatch.length : 0
  const withoutCjk = clean.replace(/[一-鿿㐀-䶿豈-﫿]/g, ' ')
  const enWords = withoutCjk.split(/\s+/).filter((w) => w.length > 0)
  const enCount = enWords.length

  return { chars, words: cjkCount + enCount }
}

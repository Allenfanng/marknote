import { describe, it, expect } from 'vitest'
import { countStats } from '../stats'

describe('countStats（状态栏字数统计）', () => {
  it('CJK 逐字计数、英文按词计数', () => {
    expect(countStats('你好 world')).toEqual({ chars: 7, words: 3 })
  })

  it('纯英文', () => {
    expect(countStats('hello world foo')).toEqual({ chars: 13, words: 3 })
  })

  it('纯中文', () => {
    expect(countStats('中文按字数')).toEqual({ chars: 5, words: 5 })
  })

  it('代码块围栏符号不计入', () => {
    const s = countStats('```\ncode here\n```')
    expect(s.chars).toBe('codehere'.length)
    expect(s.words).toBe(2)
  })

  it('常见 markdown 记号被剔除', () => {
    // '# 标题' → '标题'：2 字 2 词
    expect(countStats('# 标题')).toEqual({ chars: 2, words: 2 })
  })

  it('多空白折叠、纯空白为 0', () => {
    expect(countStats('a   b\t\nc')).toEqual({ chars: 3, words: 3 })
    expect(countStats('   \n\t  ')).toEqual({ chars: 0, words: 0 })
  })
})

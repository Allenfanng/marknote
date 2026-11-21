import { describe, it, expect } from 'vitest'
import { parseOutline, findHeadingLine } from '../outline'

describe('parseOutline', () => {
  it('收集 ATX 标题并保留层级', () => {
    const md = '# 一级\n\n正文\n\n## 二级\n\n### 三级\n'
    expect(parseOutline(md)).toEqual([
      { level: 1, text: '一级' },
      { level: 2, text: '二级' },
      { level: 3, text: '三级' },
    ])
  })

  it('跳过代码块围栏内的 # 行', () => {
    const md = '# 真\n\n```md\n# 假\n## 也假\n```\n\n## 真二\n'
    expect(parseOutline(md)).toEqual([
      { level: 1, text: '真' },
      { level: 2, text: '真二' },
    ])
  })

  it('去掉标题尾部收束井号与空白', () => {
    expect(parseOutline('## 标题  ##\n')).toEqual([{ level: 2, text: '标题' }])
  })

  it('# 与文字之间无空格不构成标题（与 CommonMark 一致）', () => {
    expect(parseOutline('#无空格\n')).toEqual([])
  })

  it('无标题返回空数组', () => {
    expect(parseOutline('普通正文\n没有标题')).toEqual([])
  })
})

describe('findHeadingLine', () => {
  it('定位标题所在行号（0 基），跳过围栏内的同名行', () => {
    const md = 'a\nb\n\n```md\n# Target\n```\n\n# Target\nc'
    // 行号：0:a 1:b 2:'' 3:```md 4:#Target(围栏内) 5:``` 6:'' 7:#Target(命中)
    expect(findHeadingLine(md, 'Target')).toBe(7)
  })

  it('找不到返回 -1', () => {
    expect(findHeadingLine('# A\n', 'B')).toBe(-1)
  })
})

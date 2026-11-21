import { describe, it, expect } from 'vitest'
import { Schema } from 'prosemirror-model'
import type { Node as PMNode } from 'prosemirror-model'
import { findMatches } from '../findPlugin'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  },
})

function docOf(...paras: string[]): PMNode {
  return schema.nodes.doc.create(
    null,
    paras.map((p) => schema.nodes.paragraph.create(null, p ? schema.text(p) : undefined)),
  )
}

describe('findMatches（WYSIWYG 查找）', () => {
  it('跨段落收集全部匹配，区间内容恰为查询词', () => {
    const doc = docOf('foo bar foo', 'x foo')
    const m = findMatches(doc, 'foo', false)
    expect(m).toHaveLength(3)
    for (const x of m) expect(doc.textBetween(x.from, x.to)).toBe('foo')
    // 区间单调不减
    for (let i = 1; i < m.length; i++) expect(m[i].from).toBeGreaterThanOrEqual(m[i - 1].to)
  })

  it('大小写敏感开关', () => {
    const doc = docOf('Foo foo FOO')
    expect(findMatches(doc, 'foo', false)).toHaveLength(3)
    expect(findMatches(doc, 'foo', true)).toHaveLength(1)
  })

  it('跨节点边界不匹配（与多数编辑器一致）', () => {
    expect(findMatches(docOf('ab', 'cd'), 'abcd', false)).toEqual([])
  })

  it('同一段内多次出现全部命中且互不重叠', () => {
    const doc = docOf('a11b11c11')
    const m = findMatches(doc, '11', false)
    expect(m).toHaveLength(3)
    for (let i = 1; i < m.length; i++) expect(m[i].from).toBeGreaterThanOrEqual(m[i - 1].to)
  })

  it('空查询返回空数组', () => {
    expect(findMatches(docOf('x'), '', false)).toEqual([])
  })
})

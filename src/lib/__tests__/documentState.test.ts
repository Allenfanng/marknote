import { describe, expect, it } from 'vitest'
import { diskState, parseDisk, readBack, toDisk } from '../documentState'

describe('parseDisk / toDisk', () => {
  it('CRLF 文件在内存里是 LF，写回时还原', () => {
    const doc = parseDisk('a\r\nb\r\n')
    expect(doc).toEqual({ text: 'a\nb\n', eol: '\r\n' })
    expect(toDisk(doc.text, doc.eol, 'UTF-8')).toBe('a\r\nb\r\n')
  })

  it('LF 文件原样往返', () => {
    expect(parseDisk('a\nb')).toEqual({ text: 'a\nb', eol: '\n' })
    expect(toDisk('a\nb', '\n', 'UTF-8')).toBe('a\nb')
  })

  it('原文件带 BOM 时补回 BOM', () => {
    expect(toDisk('a', '\n', 'UTF-8 (BOM)')).toBe('\uFEFFa')
    expect(toDisk('a', '\n', 'GBK')).toBe('a')
  })
})

describe('readBack', () => {
  const clean = { tabId: 't', markdown: '* a\n', text: '- a\n', isDirty: false }

  it('编辑器内容没变时沿用原文，不标脏', () => {
    expect(readBack(clean, '* a\n')).toEqual({ text: '- a\n', isDirty: false })
  })

  it('尾部空行差异不算修改', () => {
    expect(readBack(clean, '* a\n\n')).toEqual({ text: '- a\n', isDirty: false })
  })

  it('内容变了就以编辑器为准并标脏', () => {
    expect(readBack(clean, '* ab\n')).toEqual({ text: '* ab\n', isDirty: true })
  })

  it('装载的是草稿时，没改动仍保持未保存', () => {
    expect(readBack({ ...clean, isDirty: true }, '* a\n')).toEqual({ text: '- a\n', isDirty: true })
  })
})

describe('diskState', () => {
  it('mtime 一致为 same，不一致为 changed，文件没了为 missing', () => {
    expect(diskState(5, 5)).toBe('same')
    expect(diskState(6, 5)).toBe('changed')
    expect(diskState(null, 5)).toBe('missing')
  })

  it('没有基准 mtime 时不当作冲突', () => {
    expect(diskState(6, null)).toBe('same')
    expect(diskState(6, undefined)).toBe('same')
  })
})

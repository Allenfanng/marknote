import { describe, expect, it } from 'vitest'
import { parseSession, serializeSession } from '../session'
import type { Tab } from '../../components/TabBar'

const base: Tab = {
  id: 'tab-1', filePath: 'C:/a.md', text: 'disk\n', savedText: 'disk\n', eol: '\n',
  isDirty: false, viewMode: 'wysiwyg', lastMtimeMs: 7,
}

describe('serializeSession', () => {
  it('只有未保存标签带草稿和基准 mtime', () => {
    const raw = serializeSession(
      [base, { ...base, id: 'tab-2', text: 'edited\n', isDirty: true }],
      'tab-2',
    )
    expect(JSON.parse(raw)).toEqual({
      version: 2,
      activeTabId: 'tab-2',
      tabs: [
        { id: 'tab-1', filePath: 'C:/a.md', viewMode: 'wysiwyg' },
        { id: 'tab-2', filePath: 'C:/a.md', viewMode: 'wysiwyg', draft: 'edited\n', lastMtimeMs: 7 },
      ],
    })
  })

  it('无路径且未修改的空白标签不保存', () => {
    const raw = serializeSession([{ ...base, filePath: null }], 'tab-1')
    expect(JSON.parse(raw).tabs).toEqual([])
  })
})

describe('parseSession', () => {
  it('旧格式：草稿取当时视图模式对应的字段', () => {
    const legacy = JSON.stringify({
      activeTabId: 'tab-2',
      tabs: [
        { id: 'tab-1', filePath: null, content: 'w', sourceContent: 's', isDirty: true, viewMode: 'source' },
        { id: 'tab-2', filePath: 'C:/a.md', content: 'c', sourceContent: 'c', isDirty: false, viewMode: 'wysiwyg' },
      ],
    })
    expect(parseSession(legacy)).toEqual({
      activeTabId: 'tab-2',
      tabs: [
        { id: 'tab-1', filePath: null, viewMode: 'source', draft: 's' },
        { id: 'tab-2', filePath: 'C:/a.md', viewMode: 'wysiwyg' },
      ],
    })
  })
})

import { describe, expect, it } from 'vitest'
import { joinTightList } from '../markdownStyle'

const paragraph = { type: 'paragraph', children: [{ type: 'text', value: 'a' }] }
const list = (extra: object, content = [{ type: 'text', value: 'b' }]) => ({
  type: 'list',
  children: [{ type: 'listItem', children: [{ type: 'paragraph', children: content }] }],
  ...extra,
})
const item = { type: 'listItem', spread: 'false' }

describe('joinTightList', () => {
  it('紧凑列表的条目之间、段落与嵌套列表之间不插空行', () => {
    expect(joinTightList(item, item, { type: 'list', spread: 'false' })).toBe(0)
    expect(joinTightList(paragraph, list({}), item)).toBe(0)
    expect(joinTightList(paragraph, list({ ordered: true, start: 1 }), item)).toBe(0)
  })

  it('不能打断段落的嵌套列表保留空行，否则重新解析会并进段落', () => {
    expect(joinTightList(paragraph, list({ ordered: true, start: 3 }), item)).toBeUndefined()
    expect(joinTightList(paragraph, list({}, []), item)).toBeUndefined()
  })
})

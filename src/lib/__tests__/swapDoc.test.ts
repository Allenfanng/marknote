// @vitest-environment jsdom
/**
 * swapDocument 的撤销语义回归锁。
 *
 * 背景：v1.10.0 的 setMarkdown 只设 addToHistory:false，上一个文档的
 * undo 栈残留——切标签后 Ctrl+Z 光标乱跳、按键空转（headless 实证后修复）。
 * 本文件用真实 prosemirror-history + 真实 EditorView 锁住修复语义。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { Schema } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { history, undo, redo } from 'prosemirror-history'
import { swapDocument } from '../swapDoc'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    // EditorView 渲染需要 toDOM
    paragraph: { content: 'text*', toDOM: () => ['p', 0] },
    text: {},
  },
})

function makeDoc(lines: string[]) {
  return schema.nodes.doc.create(
    null,
    lines.map((line) =>
      schema.nodes.paragraph.create(null, line ? schema.text(line) : undefined),
    ),
  )
}

function makeView(docLines: string[]) {
  return new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc: makeDoc(docLines), plugins: [history()] }),
  })
}

const views: EditorView[] = []
function track(view: EditorView): EditorView {
  views.push(view)
  return view
}

afterEach(() => {
  while (views.length) views.pop()?.destroy()
})

describe('swapDocument（切标签换文档）', () => {
  it('undo 栈被清空：换文档后 Ctrl+Z / Ctrl+Y 均无效果', () => {
    const view = track(makeView(['docA one', 'docA two']))
    // 在 docA 里制造真实历史事件
    view.dispatch(view.state.tr.insertText('X-', 0))
    view.dispatch(view.state.tr.insertText('Y-', 0))
    expect(view.state.doc.textContent).toContain('Y-X-docA')

    swapDocument(view, makeDoc(['document B content']))
    const before = view.state.doc.textContent
    expect(before).toBe('document B content')

    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(false)
    expect(view.state.doc.textContent).toBe(before)
    expect(redo(view.state, (tr) => view.dispatch(tr))).toBe(false)
    expect(view.state.doc.textContent).toBe(before)
  })

  it('换文档后光标回到开头、插件仍在链上', () => {
    const view = track(makeView(['docA']))
    view.dispatch(view.state.tr.insertText('tail', view.state.doc.content.size - 1))
    swapDocument(view, makeDoc(['docB first', 'docB second']))
    expect(view.state.selection.from).toBe(1)
    // 插件链保留：history 仍可用（新编辑可撤销）
    expect(view.state.plugins.length).toBeGreaterThan(0)
  })

  it('不误伤正常撤销：换文档后的新编辑可撤销、可重做', () => {
    const view = track(makeView(['docA']))
    swapDocument(view, makeDoc(['base']))
    view.dispatch(view.state.tr.insertText('new-', 0))
    expect(view.state.doc.textContent).toBe('new-base')

    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(true)
    expect(view.state.doc.textContent).toBe('base')
    expect(redo(view.state, (tr) => view.dispatch(tr))).toBe(true)
    expect(view.state.doc.textContent).toBe('new-base')
  })

  it('反例锁：不清历史的旧实现会残留 stale 事件（防退化对照）', () => {
    const view = track(makeView(['docA']))
    view.dispatch(view.state.tr.insertText('X-', 0))
    // 旧实现：只 replaceWith + addToHistory:false
    const docB = makeDoc(['document B content'])
    view.dispatch(
      view.state.tr
        .replaceWith(0, view.state.doc.content.size, docB.content)
        .setMeta('addToHistory', false),
    )
    // 旧实现下 undo 返回 true（stale 事件被消费）——证明本测试盯的回归真实存在
    expect(undo(view.state, (tr) => view.dispatch(tr))).toBe(true)
  })

  it('换文档后文档内容不含旧文档残留', () => {
    const view = track(makeView(['docA left a long editing trail']))
    view.dispatch(view.state.tr.insertText('PREFIX-', 0))
    view.dispatch(view.state.tr.insertText('SUFFIX', view.state.doc.content.size - 1))
    swapDocument(view, makeDoc(['clean B']))
    expect(view.state.doc.textContent).toBe('clean B')
  })
})

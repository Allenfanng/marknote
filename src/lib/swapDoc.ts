/**
 * 编辑器整体换文档（切标签用）。
 *
 * 两步走，缺一不可：
 *
 * 1) 先用 transaction 整体替换（addToHistory:false，不进 undo 历史）。
 *    milkdown listener 的 markdownUpdated 是 200ms debounce、只看闭包里
 *    的 latestTr：若只 updateState，切走文档遗留的 pending 回调不会被
 *    覆盖——无标题文档在打字后 200ms 内切标签，旧文档的序列化结果会
 *    写进新标签（内容串档 + 误标脏）。swap 事务把 latestTr 顶掉，回调
 *    即使触发，看到的也是新文档。
 *
 * 2) 再用 EditorState.create + view.updateState 重置全部插件状态——
 *    ProseMirror 重置插件状态的标准做法：
 *    - prosemirror-history 的 undo/redo 栈清空。只靠第 1) 步的
 *      addToHistory:false 时，上一个文档的历史事件仍留在栈里：切标签后
 *      按 Ctrl+Z，stale 事件被映射到新文档上——内容不变但光标乱跳、
 *      按键被空转吃掉（headless 实证，见 swapDoc.test.ts）
 *    - listener 的 prevDoc 重指新文档：第 1) 步事务的 debounce 回调
 *      触发时 prevDoc.eq(doc) 成立，markdownUpdated 不会发出
 *    - findPlugin / diagramPlugin 状态按新文档重新初始化
 *
 * 注意：换文档后插件链仍可能派发归一化事务（如 sync-heading-id 给标题
 * 补 id）并触发 markdownUpdated——调用方需用 baseline 吸收序列化结果
 * 未变化的回调（见 App.switchToTab）。
 */
import { EditorState, TextSelection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import type { Node as PMNode } from '@milkdown/kit/prose/model'

/** 用新文档整体替换编辑器内容：覆盖遗留回调、清空 undo 历史、重置全部插件状态。 */
export function swapDocument(view: EditorView, doc: PMNode): void {
  const tr = view.state.tr
    .replaceWith(0, view.state.doc.content.size, doc.content)
    .setMeta('addToHistory', false)
  tr.setSelection(TextSelection.atStart(tr.doc))
  view.dispatch(tr)

  view.updateState(
    EditorState.create({
      doc: view.state.doc,
      selection: view.state.selection,
      plugins: view.state.plugins,
    }),
  )
}

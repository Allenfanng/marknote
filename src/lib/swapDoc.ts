/**
 * 编辑器整体换文档（切标签用）。
 *
 * 不走 transaction，而是用 EditorState.create + view.updateState 重建编辑器
 * 状态——这是 ProseMirror 重置插件状态的标准做法，换文档意味着全新编辑会话：
 *
 *  - prosemirror-history 的 undo/redo 栈清空。此前 setMarkdown 只设
 *    addToHistory:false，上一个文档的历史事件仍留在栈里：切标签后按
 *    Ctrl+Z，stale 事件被映射到新文档上——内容不变但光标乱跳、按键被
 *    空转吃掉（headless 实证，见 swapDoc.test.ts）
 *  - listener 插件（markdownUpdated）的 prevDoc 重指新文档：换文档不产生
 *    transaction，也不会触发虚假回调，App 层无需 baseline 补偿
 *  - findPlugin / diagramPlugin 状态按新文档重新初始化：查找高亮与图表
 *    装饰天然归零重建
 *
 * 注意：updateState 不产生 transaction，selectionUpdated/updated 订阅者
 * 收不到通知——调用方需要手动触发一次（见 Editor.setMarkdown）。
 */
import { EditorState, TextSelection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import type { Node as PMNode } from '@milkdown/kit/prose/model'

/** 用新文档整体替换编辑器内容，同时清空 undo 历史、重置全部插件状态。 */
export function swapDocument(view: EditorView, doc: PMNode): void {
  view.updateState(
    EditorState.create({
      doc,
      selection: TextSelection.atStart(doc),
      plugins: view.state.plugins,
    }),
  )
}

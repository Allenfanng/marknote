/**
 * 序列化偏好：让编辑过的文档尽量少改动原有写法。只影响写出的 markdown。
 */
import { $remark } from '@milkdown/utils'
import { remarkStringifyOptionsCtx, type Editor } from '@milkdown/kit/core'
import { remarkGFMPlugin } from '@milkdown/kit/preset/gfm'

interface MdNode {
  type: string
  value?: string
  spread?: unknown
  ordered?: boolean | null
  start?: number | null
  children?: MdNode[]
}

const BR = /^<br\s*\/?>$/i
const PHRASING_PARENTS = new Set(['paragraph', 'tableCell', 'heading', 'emphasis', 'strong', 'delete', 'link'])
const HIDDEN_BR = 'marknoteInlineBr'

function walk(node: MdNode, visit: (child: MdNode, parent: MdNode) => void) {
  for (const child of node.children ?? []) {
    visit(child, node)
    walk(child, visit)
  }
}

/**
 * Milkdown 的「保留空行」插件会删掉文档里所有 <br>，包括表格单元格和段落里手写的。
 * 解析完、任何转换之前把行内 <br> 改名藏起来，转换跑完再改回 html。
 * 独占一行的 <br />（空行标记）不动。
 */
const keepInlineBr = $remark('marknoteKeepInlineBr', () => function (this: unknown) {
  const processor = this as { parser: (doc: string, file: unknown) => MdNode }
  const parse = processor.parser
  processor.parser = (doc, file) => {
    const tree = parse.call(processor, doc, file)
    walk(tree, (child, parent) => {
      const inline = PHRASING_PARENTS.has(parent.type) && parent.children!.length > 1
      if (inline && child.type === 'html' && BR.test(child.value ?? '')) child.type = HIDDEN_BR
    })
    return tree
  }
  return (tree: unknown) => {
    walk(tree as MdNode, (child) => {
      if (child.type === HIDDEN_BR) child.type = 'html'
    })
  }
})

/**
 * 紧凑列表保持紧凑。Milkdown 把 spread 存成字符串 "false"，序列化器当成未知值而插空行。
 * 列表项内部只对嵌套列表生效：两个段落之间去掉空行会把它们合并。
 */
export function joinTightList(_left: MdNode, right: MdNode, parent: MdNode): number | undefined {
  if (parent.spread !== 'false') return undefined
  if (parent.type === 'list') return 0
  if (parent.type === 'listItem' && right.type === 'list' && canInterruptParagraph(right)) return 0
  return undefined
}

/** CommonMark：有序列表须从 1 开始、首项非空，才能紧接在段落后面 */
function canInterruptParagraph(list: MdNode): boolean {
  if (list.ordered && (list.start ?? 1) !== 1) return false
  const first = list.children?.[0]?.children?.[0]
  return !!first && (first.type !== 'paragraph' || !!first.children?.length)
}

/** 文首的 `---` 会和后面的 `---` 一起被读成 frontmatter，这一处改用 `***` */
function thematicBreak(node: MdNode, parent: MdNode | undefined): string {
  return parent?.type === 'root' && parent.children?.[0] === node ? '***' : '---'
}

export function applyMarkdownStyle(editor: Editor): void {
  editor
    .config((ctx) => {
      ctx.update(remarkStringifyOptionsCtx, (options) => ({
        ...options,
        bullet: '-' as const,
        rule: '-' as const,
        join: [...(options.join ?? []), joinTightList],
        handlers: { ...options.handlers, thematicBreak },
      }))
      ctx.set(remarkGFMPlugin.options.key, { tablePipeAlign: false })
    })
    .use(keepInlineBr)
}

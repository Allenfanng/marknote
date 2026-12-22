/**
 * 文档状态的纯函数层，不变量见
 * docs/superpowers/specs/2026-12-22-document-state-design.md
 */
export type Eol = '\n' | '\r\n'

/** 磁盘内容 → 内存形式（统一 LF，记住原换行符） */
export function parseDisk(content: string): { text: string; eol: Eol } {
  const eol: Eol = content.includes('\r\n') ? '\r\n' : '\n'
  return { text: content.replace(/\r\n/g, '\n'), eol }
}

/** 内存形式 → 落盘内容。read_file 会剥掉 BOM，这里按 encoding 补回 */
export function toDisk(text: string, eol: Eol, encoding?: string): string {
  const body = eol === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text
  return encoding === 'UTF-8 (BOM)' ? `\uFEFF${body}` : body
}

/** 编辑器装载文档那一刻的快照 */
export interface EditorSnapshot {
  tabId: string
  /** 装载后立即序列化的结果（已被编辑器规范化，可能与原文不同） */
  markdown: string
  text: string
  isDirty: boolean
}

/** 把编辑器当前序列化结果换算成文档内容：没改过就沿用原文 */
export function readBack(snapshot: EditorSnapshot, markdown: string): { text: string; isDirty: boolean } {
  if (markdown.trimEnd() === snapshot.markdown.trimEnd()) {
    return { text: snapshot.text, isDirty: snapshot.isDirty }
  }
  return { text: markdown, isDirty: true }
}

export type DiskState = 'same' | 'changed' | 'missing'

/** 磁盘上的文件相对本标签所基于的版本 */
export function diskState(current: number | null, base: number | null | undefined): DiskState {
  if (current === null) return 'missing'
  return base != null && current !== base ? 'changed' : 'same'
}

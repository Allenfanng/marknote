/** 会话持久化格式（v2），兼容读取旧格式 */
import type { Tab, TabViewState } from '../components/TabBar'

export interface SessionTab {
  id: string
  filePath: string | null
  viewMode: Tab['viewMode']
  viewState?: TabViewState
  /** 仅未保存标签有 */
  draft?: string
  /** 草稿所基于的磁盘版本 */
  lastMtimeMs?: number | null
}

export interface Session {
  activeTabId: string
  tabs: SessionTab[]
}

export function serializeSession(tabs: Tab[], activeTabId: string): string {
  return JSON.stringify({
    version: 2,
    activeTabId,
    tabs: tabs
      // 无文件且未修改的空白标签没有恢复价值
      .filter((t) => t.filePath !== null || t.isDirty)
      .map((t): SessionTab => ({
        id: t.id,
        filePath: t.filePath,
        viewMode: t.viewMode,
        viewState: t.viewState,
        ...(t.isDirty ? { draft: t.text, lastMtimeMs: t.lastMtimeMs } : {}),
      })),
  })
}

interface LegacyTab {
  id: string
  filePath: string | null
  content: string
  sourceContent: string
  isDirty: boolean
  viewMode: Tab['viewMode']
  viewState?: TabViewState
}

export function parseSession(raw: string): Session {
  const data = JSON.parse(raw)
  if (data.version === 2) return { activeTabId: data.activeTabId, tabs: data.tabs }
  return {
    activeTabId: data.activeTabId,
    tabs: (data.tabs as LegacyTab[]).map((t) => ({
      id: t.id,
      filePath: t.filePath,
      viewMode: t.viewMode,
      viewState: t.viewState,
      ...(t.isDirty ? { draft: t.viewMode === 'source' ? t.sourceContent : t.content } : {}),
    })),
  }
}

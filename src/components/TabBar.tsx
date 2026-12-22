import { useState, useEffect, useRef } from 'react'
import { Moon, Sun, Code2, Plus, X, FolderOpen, Copy, XCircle, Minimize2, Maximize2 } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import type { WidthMode } from '../App'
import type { Eol } from '../lib/documentState'

/** 标签页离开时的视图状态快照，切回时恢复（纯内存，随标签页存亡） */
export interface TabViewState {
  /** WYSIWYG：滚动容器 scrollTop + ProseMirror Selection.toJSON() */
  wysiwyg?: { scrollTop?: number; selection?: Record<string, unknown> }
  /** 源码模式：textarea scrollTop + 光标区间（字符偏移） */
  source?: { scrollTop?: number; cursor?: { start: number; end: number } }
}

export interface Tab {
  id: string
  filePath: string | null
  /** 当前 markdown（LF）。WYSIWYG 活动标签的最新内容以编辑器为准，离开前由 App 读回 */
  text: string
  /** 磁盘上的内容（LF） */
  savedText: string
  eol: Eol
  isDirty: boolean
  viewMode: 'wysiwyg' | 'source'
  viewState?: TabViewState
  /** 文件打开时检测到的编码（UTF-8 / UTF-8 (BOM) / UTF-16 / GBK） */
  encoding?: string
  /** 最近一次已知的文件 mtime（毫秒），用于检测磁盘外部变更 */
  lastMtimeMs?: number | null
  /** 磁盘上的文件已被其他程序修改，待用户确认重新加载 */
  externalChanged?: boolean
  /** 用户点过「忽略」的磁盘版本：只是不再提示，写盘前仍视为冲突 */
  ignoredMtimeMs?: number | null
}

interface TabBarProps {
  tabs: Tab[]
  activeTabId: string
  onTabClick: (id: string) => void
  onTabClose: (id: string) => void
  onNewTab: () => void
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  viewMode: 'wysiwyg' | 'source'
  onToggleViewMode: () => void
  widthMode: WidthMode
  onToggleWidthMode: () => void
  /** 拖拽排序：把 fromId 拖到 toId 的位置 */
  onReorder?: (fromId: string, toId: string) => void
  /** 关闭除 tabId 外的标签（未保存的跳过） */
  onCloseOthers?: (tabId: string) => void
  /** 关闭 tabId 右侧的标签（未保存的跳过） */
  onCloseToRight?: (tabId: string) => void
}

interface ContextMenuState {
  x: number
  y: number
  tab: Tab
}

export default function TabBar({
  tabs,
  activeTabId,
  onTabClick,
  onTabClose,
  onNewTab,
  theme,
  onToggleTheme,
  viewMode,
  onToggleViewMode,
  widthMode,
  onToggleWidthMode,
  onReorder,
  onCloseOthers,
  onCloseToRight,
}: TabBarProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const lastWheelSwitchAt = useRef(0)
  // 拖拽排序状态
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) close()
    }
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [contextMenu])

  // Keep the active tab visible when tabs overflow (the tab strip's
  // scrollbars are hidden, so this is the only way it scrolls into view).
  useEffect(() => {
    tabsRef.current
      ?.querySelector('.tab-item.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  // Scroll wheel over the tab strip switches to the adjacent tab; throttled
  // so one wheel notch moves one tab instead of skipping several.
  const handleTabsWheel = (e: React.WheelEvent) => {
    if (tabs.length < 2 || e.deltaY === 0) return
    const now = Date.now()
    if (now - lastWheelSwitchAt.current < 150) return
    lastWheelSwitchAt.current = now
    const idx = tabs.findIndex((t) => t.id === activeTabId)
    if (idx < 0) return
    const dir = e.deltaY > 0 ? 1 : -1
    const nextIdx = Math.min(tabs.length - 1, Math.max(0, idx + dir))
    if (nextIdx !== idx) onTabClick(tabs[nextIdx].id)
  }

  const handleContextMenu = (e: React.MouseEvent, tab: Tab) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, tab })
  }

  const handleOpenFolder = async (tab: Tab) => {
    setContextMenu(null)
    if (!tab.filePath) return
    try {
      await invoke('open_in_folder', { path: tab.filePath })
    } catch (err) {
      alert('打开所在文件夹失败：' + err)
    }
  }

  const handleCopyPath = async (tab: Tab) => {
    setContextMenu(null)
    if (!tab.filePath) return
    try {
      await navigator.clipboard.writeText(tab.filePath)
    } catch {
      // clipboard may be unavailable; fallback ignored
    }
  }

  const handleCloseFromMenu = (tab: Tab) => {
    setContextMenu(null)
    onTabClose(tab.id)
  }

  return (
    <div className="tab-bar">
      <div
        className="tab-bar-tabs"
        ref={tabsRef}
        onWheel={handleTabsWheel}
      >
        {tabs.map((tab) => {
          const fileName = tab.filePath
            ? tab.filePath.split(/[\\/]/).pop()
            : '未命名'
          const isActive = tab.id === activeTabId
          return (
            <div
              key={tab.id}
              className={`tab-item ${isActive ? 'active' : ''}${dragId === tab.id ? ' dragging' : ''}${dropTargetId === tab.id ? ' drop-target' : ''}`}
              onClick={() => onTabClick(tab.id)}
              onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onTabClose(tab.id) } }}
              onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }}
              onContextMenu={(e) => handleContextMenu(e, tab)}
              title={tab.filePath ?? '未命名'}
              draggable
              onDragStart={(e) => {
                setDragId(tab.id)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', tab.id)
              }}
              onDragOver={(e) => {
                if (!dragId || dragId === tab.id) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setDropTargetId(tab.id)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragId && dragId !== tab.id) onReorder?.(dragId, tab.id)
                setDragId(null)
                setDropTargetId(null)
              }}
              onDragEnd={() => { setDragId(null); setDropTargetId(null) }}
            >
              <span className="tab-name">{fileName}</span>
              {tab.isDirty && <span className="tab-dirty-dot" />}
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  onTabClose(tab.id)
                }}
                title="关闭标签页"
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
        <button className="tab-new" onClick={onNewTab} title="新建标签页 (Ctrl+N)">
          <Plus size={14} />
        </button>
      </div>
      <div className="tab-bar-actions">
        <button
          className={`titlebar-btn ${viewMode === 'source' ? 'active' : ''}`}
          onClick={onToggleViewMode}
          title="源码模式 (Ctrl+/)"
        >
          <Code2 size={16} />
        </button>
        <button
          className="titlebar-btn"
          onClick={onToggleTheme}
          title="切换主题"
        >
          {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
        </button>
        <button
          className={`titlebar-btn ${widthMode === 'fluid' ? 'active' : ''}`}
          onClick={onToggleWidthMode}
          title={widthMode === 'narrow' ? '显示模式：窄栏（固定宽度）' : '显示模式：宽栏（跟随窗口）'}
        >
          {widthMode === 'narrow' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>

      {contextMenu && (
        <div
          ref={menuRef}
          className="tab-context-menu"
          style={{
            // 视口边缘钳制：避免在窗口右/下缘右键时菜单溢出窗外
            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 230)),
            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 300)),
          }}
        >
          <button
            className="context-menu-item"
            onClick={() => handleOpenFolder(contextMenu.tab)}
            disabled={!contextMenu.tab.filePath}
            title={contextMenu.tab.filePath ? '在资源管理器中显示' : '尚未保存到磁盘'}
          >
            <FolderOpen size={14} />
            <span>打开所在文件夹</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCopyPath(contextMenu.tab)}
            disabled={!contextMenu.tab.filePath}
          >
            <Copy size={14} />
            <span>复制文件路径</span>
          </button>
          <div className="context-menu-divider" />
          <button
            className="context-menu-item"
            onClick={() => {
              setContextMenu(null)
              onCloseOthers?.(contextMenu.tab.id)
            }}
            disabled={tabs.length < 2}
            title="未保存的标签会被跳过"
          >
            <XCircle size={14} />
            <span>关闭其他标签页</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              setContextMenu(null)
              onCloseToRight?.(contextMenu.tab.id)
            }}
            disabled={contextMenu.tab.id === tabs[tabs.length - 1]?.id}
            title="未保存的标签会被跳过"
          >
            <XCircle size={14} />
            <span>关闭右侧标签页</span>
          </button>
          <div className="context-menu-divider" />
          <button
            className="context-menu-item"
            onClick={() => handleCloseFromMenu(contextMenu.tab)}
          >
            <XCircle size={14} />
            <span>关闭标签页</span>
          </button>
        </div>
      )}
    </div>
  )
}

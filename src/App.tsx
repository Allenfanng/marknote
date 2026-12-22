import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen, emit } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { FileText } from 'lucide-react'
import type { EditorHandle } from './components/Editor'
import TabBar, { type Tab, type TabViewState } from './components/TabBar'
import Toolbar from './components/Toolbar'
import TableControls from './components/TableControls'
import DiagramViewer from './components/DiagramViewer'
import SourceView from './components/SourceView'
import Sidebar from './components/Sidebar'
import StatusBar from './components/StatusBar'
import FindReplace from './components/FindReplace'
import { prepareDiagrams } from './lib/diagram'
import { renderMarkdown } from './lib/markdown'
import { getDocDir } from './lib/imgSrc'
import { isTauri } from './lib/env'
import { parseOutline, findHeadingLine } from './lib/outline'
import { diskState, parseDisk, readBack, toDisk, type EditorSnapshot } from './lib/documentState'
import { parseSession, serializeSession } from './lib/session'
import { copyDroppedImage, insertMarkdownImage, isImagePath } from './lib/imageInsert'
import { DIAGRAM_ZOOM_EVENT, type DiagramZoomDetail } from './lib/diagramActions'
import './App.css'

const MD_EXTENSIONS = ['.md', '.markdown', '.txt']
const AUTO_SAVE_INTERVAL = 3 * 60 * 1000
const FONT_SIZE_STORAGE_KEY = 'marknote-font-size'
const DEFAULT_FONT_SIZE = 16
const WIDTH_MODE_STORAGE_KEY = 'marknote-width-mode'
const THEME_STORAGE_KEY = 'marknote-theme'

export type WidthMode = 'narrow' | 'fluid'

function getInitialFontSize(): number {
  const saved = Number(localStorage.getItem(FONT_SIZE_STORAGE_KEY))
  return Number.isInteger(saved) && saved >= 10 && saved <= 32 ? saved : DEFAULT_FONT_SIZE
}

function getInitialWidthMode(): WidthMode {
  return localStorage.getItem(WIDTH_MODE_STORAGE_KEY) === 'fluid' ? 'fluid' : 'narrow'
}

function getInitialTheme(): 'light' | 'dark' {
  return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'
}

let isFirstStartupFileOpen = true

let tabIdCounter = 0
function nextTabId() { return `tab-${++tabIdCounter}` }

function isMarkdownFile(path: string): boolean {
  const lower = path.toLowerCase()
  return MD_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

/** 查询单个文件 mtime（毫秒）；不存在返回 null */
async function getFileMtime(path: string): Promise<number | null> {
  try {
    const list = await invoke<(number | null)[]>('get_file_mtimes', { paths: [path] })
    return list[0] ?? null
  } catch {
    return null
  }
}

function createTab(overrides?: Partial<Tab>): Tab {
  const text = '# Welcome to MarkNote\n\nStart typing...\n'
  return {
    id: nextTabId(),
    filePath: null,
    text,
    savedText: text,
    eol: '\n',
    isDirty: false,
    viewMode: 'wysiwyg',
    ...overrides,
  }
}

/** 读磁盘文件并换算成内存形式 */
async function readDoc(path: string) {
  const res = await invoke<{ content: string; encoding: string }>('read_file', { path })
  return { ...parseDisk(res.content), encoding: res.encoding }
}

type SaveResult = 'saved' | 'cancelled' | 'conflict' | 'failed'

function App() {
  const [tabs, setTabs] = useState<Tab[]>(() => [createTab()])
  // useState initializer args are evaluated on every render — guard for the
  // empty-tabs state (all tabs closed).
  const [activeTabId, setActiveTabId] = useState(tabs[0]?.id ?? '')
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme)
  const editorRef = useRef<EditorHandle | null>(null)
  // editorHandle 提升为 state：渲染期读 ref.current 传 props 会让子组件
  // 拿到的引用过期（依赖别的 state 变化「碰巧」重渲染才刷新）
  const [editorHandle, setEditorHandle] = useState<EditorHandle | null>(null)
  const editorContainerRef = useRef<HTMLDivElement>(null)
  const [editorReady, setEditorReady] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [editorKey, setEditorKey] = useState(0)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [closeConfirm, setCloseConfirm] = useState<{ tabId: string; tabName: string } | null>(null)
  // 窗口关闭确认（Rust 拦截 CloseRequested 后发 close-requested 事件）
  const [exitConfirm, setExitConfirm] = useState(false)
  const [fontSize, setFontSize] = useState(getInitialFontSize)
  const [widthMode, setWidthMode] = useState<WidthMode>(getInitialWidthMode)
  // 图表全屏查看：由 diagramPlugin 里的悬浮按钮通过自定义事件唤起
  const [zoomDiagram, setZoomDiagram] = useState<DiagramZoomDetail | null>(null)
  // 查找替换面板（WYSIWYG 与源码模式通用）
  const [findOpen, setFindOpen] = useState(false)
  const [findShowReplace, setFindShowReplace] = useState(false)
  /** 编辑器当前装载的文档快照；null = 编辑器里没有可读回的文档 */
  const snapshotRef = useRef<EditorSnapshot | null>(null)
  /** 会话恢复完成前不得写会话，否则会用启动时的空白标签覆盖它 */
  const sessionRestoredRef = useRef(false)
  /** 正在写盘的标签：外部变更轮询要跳过，避免把自己的写入当成外部修改 */
  const savingRef = useRef(new Set<string>())
  const editorScrollRef = useRef<HTMLElement>(null)
  const sourceTextareaRef = useRef<HTMLTextAreaElement>(null)
  const [EditorModule, setEditorModule] = useState<React.ComponentType<{
    defaultValue: string
    onChange: (markdown: string) => void
    editorRef: React.RefObject<EditorHandle | null>
    docDir: string | null
    onReady?: () => void
  }> | null>(null)

  // Lazy-load Editor after mount and show window once rendered
  useEffect(() => {
    import('./components/Editor').then((mod) => {
      setEditorModule(() => mod.default)
    })
  }, [])

  const tabsRef = useRef(tabs)
  const activeTabIdRef = useRef(activeTabId)

  // 标签与激活态的唯一写入口：ref 同步更新，读到的永远是最新值
  const commitTabs = useCallback((fn: (prev: Tab[]) => Tab[]) => {
    tabsRef.current = fn(tabsRef.current)
    setTabs(tabsRef.current)
  }, [])

  const activate = useCallback((tabId: string) => {
    activeTabIdRef.current = tabId
    setActiveTabId(tabId)
  }, [])

  const findTab = useCallback((tabId: string) => tabsRef.current.find((t) => t.id === tabId), [])

  // 图表预览的「放大」按钮 → 打开全屏查看器
  useEffect(() => {
    const onZoom = (e: Event) => {
      const detail = (e as CustomEvent<DiagramZoomDetail>).detail
      if (!detail?.svg) return
      setZoomDiagram(detail)
    }
    document.addEventListener(DIAGRAM_ZOOM_EVENT, onZoom)
    return () => document.removeEventListener(DIAGRAM_ZOOM_EVENT, onZoom)
  }, [])

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0]

  const updateTab = useCallback((tabId: string, updates: Partial<Tab>) => {
    commitTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...updates } : t)))
  }, [commitTabs])

  /**
   * 读取编辑器里的最新 markdown。
   * 编辑器未就绪或内部异常时返回 null —— 调用方回退到 tab 里的缓存内容，
   * 绝不让编辑器故障阻塞保存/切换视图等文件操作
   * （v1.9.0 踩坑：Crepe 配置冲突导致 editor 初始化失败，getMarkdown 抛错
   *   直接中断了 toggleViewMode，源码模式点不进去）
   */
  const readEditorMarkdown = useCallback((): string | null => {
    const handle = editorRef.current
    if (!handle?.ready) return null
    try {
      return handle.getMarkdown()
    } catch (e) {
      console.error('getMarkdown failed:', e)
      return null
    }
  }, [])

  const takeSnapshot = useCallback((tab: Tab) => {
    const markdown = readEditorMarkdown()
    snapshotRef.current = markdown === null
      ? null
      : { tabId: tab.id, markdown, text: tab.text, isDirty: tab.isDirty }
  }, [readEditorMarkdown])

  /**
   * 把编辑器里的内容读回所属标签，返回本次序列化结果。
   * 任何离开编辑器的动作之前都要调用：listener 回调有 200ms 防抖，不能靠它。
   */
  const flushEditor = useCallback((): string | null => {
    const snapshot = snapshotRef.current
    if (!snapshot) return null
    const markdown = readEditorMarkdown()
    if (markdown === null) return null
    const next = readBack(snapshot, markdown)
    const tab = findTab(snapshot.tabId)
    if (tab && (tab.text !== next.text || tab.isDirty !== next.isDirty)) updateTab(tab.id, next)
    return markdown
  }, [readEditorMarkdown, findTab, updateTab])

  const resetEditor = useCallback(() => {
    snapshotRef.current = null
    setEditorReady(false)
    setEditorHandle(null)
    setEditorKey((k) => k + 1)
  }, [])

  // 记住当前标签页离开时的视图状态（滚动位置 + 光标/选区），
  // 切回时由下方两个恢复 effect 还原
  const captureViewState = useCallback(() => {
    const tab = findTab(activeTabIdRef.current)
    if (!tab) return
    const viewState: TabViewState = { ...tab.viewState }
    if (tab.viewMode === 'wysiwyg') {
      const el = editorScrollRef.current
      if (el) {
        viewState.wysiwyg = { ...viewState.wysiwyg, scrollTop: el.scrollTop }
      }
      const handle = editorRef.current
      const selection = handle?.ready ? handle.getSelectionSnapshot() : null
      if (selection) {
        viewState.wysiwyg = { ...viewState.wysiwyg, selection }
      }
    } else {
      const ta = sourceTextareaRef.current
      if (ta) {
        viewState.source = {
          scrollTop: ta.scrollTop,
          cursor: { start: ta.selectionStart, end: ta.selectionEnd },
        }
      }
    }
    updateTab(tab.id, { viewState })
  }, [findTab, updateTab])

  // 恢复 WYSIWYG 视图状态（选区 + 滚动）。图片/图表异步加载期间文档高度仍增长，
  // scrollTop 会被夹紧——用 rAF 重写直到定位准确且高度稳定（上限约 1s 防空转）。
  // 切标签（实例常驻）与编辑器重建就绪两条路径共用。
  const restoreWysiwygViewState = useCallback((viewState: TabViewState | undefined, tabId: string) => {
    const s = viewState?.wysiwyg
    if (!s) return
    if (s.selection) editorRef.current?.restoreSelectionSnapshot(s.selection)
    const target = s.scrollTop
    if (typeof target !== 'number' || target === 0) return
    let tries = 0
    let lastHeight = 0
    let stableFrames = 0
    const apply = () => {
      const container = editorScrollRef.current
      if (!container || activeTabIdRef.current !== tabId) return
      container.scrollTop = target
      const height = container.scrollHeight
      stableFrames = height === lastHeight ? stableFrames + 1 : 0
      lastHeight = height
      const stuck = Math.abs(container.scrollTop - target) < 1
      if ((stuck && stableFrames >= 5) || ++tries >= 60) return
      requestAnimationFrame(apply)
    }
    requestAnimationFrame(apply)
  }, [])

  /** 把常驻编辑器换到指定 WYSIWYG 标签。编辑器未就绪返回 false，由调用方重建 */
  const swapToTab = useCallback((tab: Tab): boolean => {
    const handle = editorRef.current
    if (!handle?.ready || tab.viewMode !== 'wysiwyg') return false
    // swapDocument：swap 事务覆盖遗留回调 + updateState 清 undo 栈、
    // 重置查找高亮/图表装饰/listener prevDoc
    handle.setMarkdown(tab.text, getDocDir(tab.filePath))
    takeSnapshot(tab)
    restoreWysiwygViewState(tab.viewState, tab.id)
    return true
  }, [takeSnapshot, restoreWysiwygViewState])

  /**
   * 激活标签后同步编辑器：WYSIWYG 换文档（实例常驻，不重建），源码模式清空
   * 快照、编辑器留在 DOM 里隐藏（切回时直接换文档，不重新初始化）。
   */
  const showTab = useCallback((tab: Tab | undefined) => {
    if (!tab) {
      resetEditor()
      return
    }
    if (tab.viewMode === 'wysiwyg') {
      if (!swapToTab(tab)) resetEditor()
    } else {
      snapshotRef.current = null
    }
  }, [swapToTab, resetEditor])

  // 统一的切换标签路径：捕获离开状态 → 读回内容 → 激活目标标签 → 换文档
  const switchToTab = useCallback((tabId: string) => {
    if (tabId === activeTabIdRef.current) return
    const toTab = findTab(tabId)
    if (!toTab) return
    captureViewState()
    flushEditor()
    activate(tabId)
    showTab(toTab)
    // 查找面板与标签绑定，切走即关闭
    setFindOpen(false)
    setFindShowReplace(false)
  }, [findTab, captureViewState, flushEditor, activate, showTab])

  useEffect(() => {
    document.body.setAttribute('data-theme', theme)
  }, [theme])

  // 显示模式（窄栏 / 跟随窗口）写入 localStorage，下次启动保持
  useEffect(() => {
    localStorage.setItem(WIDTH_MODE_STORAGE_KEY, widthMode)
  }, [widthMode])

  // 主题持久化：与字号/显示模式一致，重启后保持上次选择
  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  }, [theme])

  const toggleWidthMode = useCallback(() => {
    setWidthMode((prev) => (prev === 'narrow' ? 'fluid' : 'narrow'))
  }, [])

  // 主题切换后让 mermaid 按新配色重绘
  useEffect(() => {
    if (!editorReady) return
    editorRef.current?.setTheme(theme)
  }, [theme, editorReady])

  const loadFile = useCallback(async (path: string) => {
    try {
      // If this file is already open, switch to its tab instead of creating a
      // duplicate — the file-opened event (double-clicking a file in Explorer)
      // can fire repeatedly for the same path.
      const existing = tabsRef.current.find((t) => t.filePath === path)
      if (existing) {
        switchToTab(existing.id)
        return
      }
      // mtime 先于内容读取：两步之间被改写时只会多报一次，不会漏掉
      const mtime = await getFileMtime(path)
      const { text, eol, encoding } = await readDoc(path)
      // 读盘期间同一文件的另一次打开可能已经建好标签
      const opened = tabsRef.current.find((t) => t.filePath === path)
      if (opened) {
        switchToTab(opened.id)
        return
      }
      flushEditor()
      const soleTab = tabsRef.current.length === 1 ? tabsRef.current[0] : null
      const shouldReplace =
        isFirstStartupFileOpen && !!soleTab && soleTab.filePath === null && !soleTab.isDirty
      if (shouldReplace) isFirstStartupFileOpen = false
      const file = { filePath: path, text, savedText: text, eol, encoding, lastMtimeMs: mtime }
      let targetTabId: string
      if (shouldReplace) {
        targetTabId = soleTab.id
        updateTab(targetTabId, file)
      } else {
        const newTab = createTab(file)
        targetTabId = newTab.id
        captureViewState()
        commitTabs((prev) => [...prev, newTab])
      }
      activate(targetTabId)
      showTab(findTab(targetTabId))
      invoke('add_recent_file', { path }).catch(console.error)
    } catch (e) {
      console.error('Failed to load file:', e)
      alert('打开文件失败：' + path + '\n\n' + e)
    }
  }, [switchToTab, flushEditor, updateTab, captureViewState, commitTabs, activate, showTab, findTab])

  // 会话恢复：上次打开的标签（含未保存草稿与各自的滚动位置）。
  // 文件一律重读磁盘；未保存标签在其上叠加草稿
  const restoreSession = useCallback(async () => {
    try {
      const raw = await invoke<string | null>('get_session')
      if (!raw) return
      const session = parseSession(raw)
      // 复用持久化 id 前先把计数器抬到最大 id 之后，避免后续新建标签撞号
      for (const st of session.tabs) {
        const n = Number(String(st.id ?? '').replace(/^tab-/, ''))
        if (Number.isFinite(n) && n > tabIdCounter) tabIdCounter = n
      }
      const restored: Tab[] = []
      for (const st of session.tabs) {
        // 更早的会话不含 id：此时不覆盖，让 createTab 生成新 id
        const common = {
          ...(st.id ? { id: st.id } : {}),
          viewMode: st.viewMode,
          viewState: st.viewState,
        }
        const draft = st.draft === undefined ? undefined : parseDisk(st.draft).text
        if (!st.filePath) {
          if (draft !== undefined) {
            restored.push(createTab({ ...common, text: draft, savedText: '', isDirty: true }))
          }
          continue
        }
        const mtime = await getFileMtime(st.filePath)
        const disk = await readDoc(st.filePath).catch(() => null)
        const file = {
          ...common,
          filePath: st.filePath,
          savedText: disk?.text ?? '',
          eol: disk?.eol,
          encoding: disk?.encoding,
        }
        if (draft !== undefined) {
          // 基准沿用草稿当时的版本：应用关闭期间文件被改过就能发现
          // 旧格式草稿没有基准版本，无从判断磁盘是否被改过，按已改过处理
          const unknownBase = st.lastMtimeMs == null && !!disk && disk.text !== draft
          restored.push(createTab({
            ...file,
            eol: disk?.eol ?? '\n',
            text: draft,
            isDirty: true,
            lastMtimeMs: unknownBase ? 0 : st.lastMtimeMs ?? mtime,
            externalChanged: unknownBase,
          }))
        } else if (disk) {
          // 文件已不存在的未修改标签直接丢弃
          restored.push(createTab({ ...file, eol: disk.eol, text: disk.text, lastMtimeMs: mtime }))
        }
      }
      if (restored.length === 0) return
      isFirstStartupFileOpen = false
      sessionRestoredRef.current = true
      commitTabs(() => restored)
      activate(restored.find((t) => t.id === session.activeTabId)?.id ?? restored[0].id)
      // 编辑器可能已带着启动页内容挂载，必须按恢复出来的文档重建
      resetEditor()
    } catch (e) {
      console.error('restore session failed:', e)
    } finally {
      sessionRestoredRef.current = true
    }
  }, [commitTabs, activate, resetEditor])

  const persistSession = useCallback(async () => {
    if (!sessionRestoredRef.current) return
    try {
      await invoke('save_session', { session: serializeSession(tabsRef.current, activeTabIdRef.current) })
    } catch (e) {
      console.error('save session failed:', e)
    }
  }, [])

  // 会话保存（标签结构 + 未保存草稿），防抖 2s
  useEffect(() => {
    const handle = setTimeout(persistSession, 2000)
    return () => clearTimeout(handle)
  }, [tabs, activeTabId, persistSession])

  // 外部文件变更检测：每 5s 批量查询所有打开文件的 mtime，
  // 变了就在编辑器顶部提示重新加载/忽略
  useEffect(() => {
    const id = setInterval(async () => {
      const opened = tabsRef.current.filter(
        (t) => t.filePath !== null && t.lastMtimeMs != null && !t.externalChanged,
      )
      if (opened.length === 0) return
      try {
        const list = await invoke<(number | null)[]>('get_file_mtimes', {
          paths: opened.map((t) => t.filePath as string),
        })
        opened.forEach((t, i) => {
          const mtime = list[i]
          const current = findTab(t.id)
          if (!current || savingRef.current.has(t.id) || current.lastMtimeMs !== t.lastMtimeMs) return
          if (diskState(mtime, current.lastMtimeMs) === 'changed' && mtime !== current.ignoredMtimeMs) {
            updateTab(t.id, { externalChanged: true })
          }
        })
      } catch {
        // 查询失败静默跳过，下一轮再试
      }
    }, 5000)
    return () => clearInterval(id)
  }, [findTab, updateTab])

  // 外部变更提示条：从磁盘重新加载当前标签
  const handleReloadFromDisk = useCallback(async () => {
    const tab = findTab(activeTabIdRef.current)
    if (!tab?.filePath) return
    try {
      const mtime = await getFileMtime(tab.filePath)
      const { text, eol, encoding } = await readDoc(tab.filePath)
      updateTab(tab.id, {
        text,
        savedText: text,
        eol,
        encoding,
        isDirty: false,
        lastMtimeMs: mtime,
        externalChanged: false,
        ignoredMtimeMs: null,
        viewState: undefined,
      })
      if (activeTabIdRef.current === tab.id) showTab(findTab(tab.id))
    } catch (e) {
      alert('重新加载失败：' + e)
    }
  }, [findTab, updateTab, showTab])

  // 外部变更提示条：忽略只是收起提示，基准版本不变，写盘前仍会确认
  const handleIgnoreExternalChange = useCallback(async () => {
    const tab = findTab(activeTabIdRef.current)
    if (!tab?.filePath) return
    const mtime = await getFileMtime(tab.filePath)
    updateTab(tab.id, { externalChanged: false, ignoredMtimeMs: mtime })
  }, [findTab, updateTab])

  /**
   * 唯一的写盘入口。interactive=false（自动保存）时不弹任何对话框，
   * 遇到外部修改直接放弃。
   */
  const saveTab = useCallback(async (tabId: string, interactive: boolean): Promise<SaveResult> => {
    flushEditor()
    const tab = findTab(tabId)
    if (!tab) return 'cancelled'
    let path = tab.filePath
    savingRef.current.add(tabId)
    try {
      if (!path) {
        if (!interactive) return 'cancelled'
        path = await invoke<string | null>('save_file_dialog')
        if (!path) return 'cancelled'
      } else {
        const mtimeNow = await getFileMtime(path)
        const state = diskState(mtimeNow, tab.lastMtimeMs)
        // 未修改的标签永不写盘；磁盘版本更新时改为提示重新加载
        if (!tab.isDirty && state !== 'missing') {
          if (state === 'changed') updateTab(tabId, { externalChanged: true })
          return 'saved'
        }
        if (state === 'changed') {
          if (!interactive) {
            // 用户点过「忽略」的版本不再弹提示，但同样不覆盖
            if (mtimeNow !== tab.ignoredMtimeMs) updateTab(tabId, { externalChanged: true })
            return 'conflict'
          }
          if (!window.confirm(`${path}\n\n该文件已被其他程序修改。用当前内容覆盖吗？`)) return 'cancelled'
        }
      }

      // 上面的 await 期间用户可能又输入了内容
      const markdown = flushEditor()
      const owner = snapshotRef.current
      const latest = findTab(tabId)
      if (!latest) return 'cancelled'
      const { text } = latest
      // 非 BOM 文件一律按 UTF-8 写回（GBK/UTF-16 保存后转码），状态栏要如实反映
      const writtenEncoding = latest.encoding === 'UTF-8 (BOM)' ? 'UTF-8 (BOM)' : 'UTF-8'
      await invoke('write_file', { path, content: toDisk(text, latest.eol, latest.encoding) })
      const mtime = await getFileMtime(path)

      // markdown 是编辑器里那个标签的内容，保存后台标签时它并不属于 tabId
      const snapshot = snapshotRef.current
      if (markdown !== null && snapshot === owner && owner?.tabId === tabId) {
        snapshotRef.current = { tabId, markdown, text, isDirty: false }
      } else if (snapshot?.tabId === tabId && snapshot.text === text) {
        snapshotRef.current = { ...snapshot, isDirty: false }
      }
      flushEditor()
      const current = findTab(tabId)
      updateTab(tabId, {
        filePath: path,
        savedText: text,
        encoding: writtenEncoding,
        isDirty: current?.text !== text,
        lastMtimeMs: mtime,
        externalChanged: false,
        ignoredMtimeMs: null,
      })
      return 'saved'
    } catch (e) {
      console.error('Save failed:', path, e)
      if (interactive) alert('保存失败：' + path + '\n\n' + e)
      return 'failed'
    } finally {
      savingRef.current.delete(tabId)
    }
  }, [flushEditor, findTab, updateTab])

  // Listen for file-opened event (file association / OS open)
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    async function setup() {
      try {
        // 会话恢复必须先于 emit('frontend-ready') 完成：frontend-ready 是
        // Rust 发出 file-opened 的门槛，天然串行化，避免恢复与「双击打开」
        // 竞态覆盖彼此的标签列表
        await restoreSession()
        const fn = await listen<string>('file-opened', (event) => {
          loadFile(event.payload)
        })
        if (!cancelled) {
          unlisten = fn
        } else {
          fn()
        }
        await emit('frontend-ready')
      } catch (e) {
        console.error('Failed to setup file-opened listener:', e)
      }
    }
    setup()
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [loadFile, restoreSession])

  // 会话落盘后再销毁窗口（不等 2s 防抖）
  const quit = useCallback(async () => {
    await persistSession()
    invoke('confirm_close').catch(console.error)
  }, [persistSession])

  // 窗口 X：Rust 侧已 prevent_close，这里检查未保存标签，确认后才真正销毁
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    async function setup() {
      try {
        const fn = await listen('close-requested', () => {
          flushEditor()
          if (tabsRef.current.some((t) => t.isDirty)) {
            setExitConfirm(true)
          } else {
            void quit()
          }
        })
        if (!cancelled) unlisten = fn
        else fn()
      } catch (e) {
        console.error('close-requested listener failed:', e)
      }
    }
    setup()
    return () => { cancelled = true; unlisten?.() }
  }, [flushEditor, quit])

  // 「保存并退出」：逐个保存未保存标签（未落盘的依次弹另存对话框），全部成功才退出
  const handleExitSave = useCallback(async () => {
    setExitConfirm(false)
    flushEditor()
    for (const tab of tabsRef.current.filter((t) => t.isDirty)) {
      if (await saveTab(tab.id, true) !== 'saved') return
    }
    flushEditor()
    if (tabsRef.current.some((t) => t.isDirty)) return
    await quit()
  }, [flushEditor, saveTab, quit])

  // 「直接退出」：草稿留在会话里，下次启动恢复
  const handleExitDiscard = useCallback(() => {
    setExitConfirm(false)
    flushEditor()
    void quit()
  }, [flushEditor, quit])

  /** 当前文档的最新内容 */
  const currentText = useCallback(() => {
    flushEditor()
    return findTab(activeTabIdRef.current)?.text
  }, [flushEditor, findTab])

  const handleExportHtml = useCallback(async () => {
    try {
      const md = currentText()
      if (md === undefined) return
      const { text, blocks } = await prepareDiagrams(md)
      const html = renderMarkdown(text, blocks, null, 'keep')
      const css = getExportCss()
      await invoke('export_html', { markdown: html, css })
    } catch (e) {
      console.error('Export HTML failed:', e)
      alert('导出 HTML 失败：' + e)
    }
  }, [currentText])

  const handleExportPdf = useCallback(async () => {
    try {
      const md = currentText()
      if (md === undefined) return
      // 导出页写在临时目录，相对图片路径会失效 → 用 file:// 绝对路径
      const tab = findTab(activeTabIdRef.current)
      const { text, blocks } = await prepareDiagrams(md)
      const html = renderMarkdown(text, blocks, getDocDir(tab?.filePath ?? null), 'file')
      const css = getExportCss()
      await invoke('export_pdf', { markdown: html, css })
    } catch (e) {
      console.error('Export PDF failed:', e)
      alert('导出 PDF 失败：' + e + '\n\n将在浏览器中打开，请在打印对话框中选择"另存为 PDF"。')
    }
  }, [currentText, findTab])

  const handleOpen = useCallback(async () => {
    try {
      const path = await invoke<string | null>('open_file_dialog')
      if (path) await loadFile(path)
    } catch (e) {
      console.error('Open failed:', e)
    }
  }, [loadFile])

  const handleSave = useCallback(() => {
    void saveTab(activeTabIdRef.current, true)
  }, [saveTab])

  const handleNewTab = useCallback(() => {
    captureViewState()
    flushEditor()
    const text = '# Untitled\n\n'
    const newTab = createTab({ text, savedText: text })
    commitTabs((prev) => [...prev, newTab])
    activate(newTab.id)
    showTab(newTab)
  }, [captureViewState, flushEditor, commitTabs, activate, showTab])

  const closeTab = useCallback((tabId: string) => {
    const idx = tabsRef.current.findIndex((t) => t.id === tabId)
    if (idx < 0) return
    const closingActive = tabId === activeTabIdRef.current
    commitTabs((prev) => prev.filter((t) => t.id !== tabId))
    if (closingActive) {
      // 全部关闭 → 空状态（不自动新建）；否则激活相邻标签
      const remaining = tabsRef.current
      if (remaining.length === 0) {
        activate('')
        showTab(undefined)
      } else {
        const next = remaining[Math.min(idx, remaining.length - 1)]
        activate(next.id)
        showTab(next)
      }
    }
  }, [commitTabs, activate, showTab])

  const handleTabClose = useCallback((tabId: string) => {
    flushEditor()
    const tab = findTab(tabId)
    if (!tab) return
    if (tab.isDirty) {
      const fileName = tab.filePath ? tab.filePath.split(/[\\/]/).pop()! : '未命名'
      setCloseConfirm({ tabId, tabName: fileName })
      return
    }
    closeTab(tabId)
  }, [flushEditor, findTab, closeTab])

  const handleCloseConfirmSave = useCallback(async () => {
    const { tabId } = closeConfirm!
    setCloseConfirm(null)
    if (await saveTab(tabId, true) !== 'saved') return
    flushEditor()
    if (!findTab(tabId)?.isDirty) closeTab(tabId)
  }, [closeConfirm, saveTab, flushEditor, findTab, closeTab])

  const handleCloseConfirmDiscard = useCallback(() => {
    const { tabId } = closeConfirm!
    setCloseConfirm(null)
    closeTab(tabId)
  }, [closeConfirm, closeTab])

  const handleCloseConfirmCancel = useCallback(() => {
    setCloseConfirm(null)
  }, [])

  // listener 回调只当作「内容可能变了」的信号，内容一律现读：
  // 回调参数可能来自已被替换掉的旧编辑器实例
  const handleEditorChange = useCallback(() => {
    flushEditor()
  }, [flushEditor])

  const handleSourceChange = useCallback((value: string) => {
    const tab = findTab(activeTabIdRef.current)
    if (tab) updateTab(tab.id, { text: value, isDirty: value !== tab.savedText })
  }, [findTab, updateTab])

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
  }, [])

  const toggleViewMode = useCallback(() => {
    const tab = findTab(activeTabIdRef.current)
    if (!tab) return
    // 两种方向都先记住当前模式的位置（WYSIWYG ↔ 源码各自独立记忆）
    captureViewState()
    if (tab.viewMode === 'wysiwyg') {
      flushEditor()
      snapshotRef.current = null
      updateTab(tab.id, { viewMode: 'source' })
    } else {
      updateTab(tab.id, { viewMode: 'wysiwyg' })
      // 编辑器一直挂载在 DOM 里（源码模式下隐藏），直接把源码文本换进去
      showTab({ ...tab, viewMode: 'wysiwyg' })
    }
  }, [findTab, captureViewState, flushEditor, updateTab, showTab])

  // Auto-save every 3 minutes — all dirty tabs with a file path
  useEffect(() => {
    const id = setInterval(async () => {
      flushEditor()
      for (const tab of tabsRef.current) {
        if (tab.isDirty && tab.filePath) await saveTab(tab.id, false)
      }
    }, AUTO_SAVE_INTERVAL)
    return () => clearInterval(id)
  }, [flushEditor, saveTab])

  // 编辑器就绪（Editor 每次挂载后回调一次）：handle 提升为 state 供
  // Toolbar/TableControls 订阅，并记下装载快照
  const handleEditorReady = useCallback(() => {
    const handle = editorRef.current
    if (!handle?.ready) return
    setEditorReady(true)
    setEditorHandle(handle)
    const tab = findTab(activeTabIdRef.current)
    if (tab && tab.viewMode === 'wysiwyg') takeSnapshot(tab)
    else snapshotRef.current = null
  }, [findTab, takeSnapshot])

  // 切换标签页 / 视图模式后立即按记忆值定位：源码模式直接恢复 textarea 的
  // 光标与滚动；WYSIWYG 此时容器里还是即时预览，先大致定位，编辑器就绪后
  // 由下一个 effect 精确恢复。无记忆（首次打开）则确定性回到顶部——
  // 源码 textarea 在两个源码标签间是复用的，不覆写会残留上个标签的位置
  useEffect(() => {
    if (!activeTab) return
    const vs = activeTab.viewState
    if (activeTab.viewMode === 'source') {
      const ta = sourceTextareaRef.current
      if (!ta) return
      const s = vs?.source
      if (typeof s?.scrollTop === 'number') {
        // 先恢复光标再恢复滚动：setSelectionRange 可能把 textarea 滚向光标处
        if (s.cursor) ta.setSelectionRange(s.cursor.start, s.cursor.end)
        ta.scrollTop = s.scrollTop
      } else {
        ta.scrollTop = 0
      }
    } else if (editorScrollRef.current) {
      const st = vs?.wysiwyg?.scrollTop
      editorScrollRef.current.scrollTop = typeof st === 'number' ? st : 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, activeTab?.viewMode])

  // 编辑器重建就绪后精确恢复 WYSIWYG 视图状态。实例常驻的切标签路径在
  // switchToTab 里直接调 restoreWysiwygViewState，不走这里（editorKey 未变）
  useEffect(() => {
    if (!editorReady || !activeTab || activeTab.viewMode !== 'wysiwyg') return
    restoreWysiwygViewState(activeTab.viewState, activeTabIdRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorReady, editorKey])

  // Ctrl + wheel to zoom editor font size (persisted across sessions)
  useEffect(() => {
    localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(fontSize))
  }, [fontSize])

  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setFontSize((prev) => {
        const next = e.deltaY < 0 ? prev + 1 : prev - 1
        return Math.max(10, Math.min(32, next))
      })
    }
    const el = editorContainerRef.current
    if (!el) return
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key === 's') {
        e.preventDefault()
        handleSave()
      } else if (mod && e.key === 'o') {
        e.preventDefault()
        handleOpen()
      } else if (mod && e.key === 'n') {
        e.preventDefault()
        handleNewTab()
      } else if (mod && e.key === 't') {
        e.preventDefault()
        handleNewTab()
      } else if (mod && e.key === 'w') {
        e.preventDefault()
        if (activeTabIdRef.current) handleTabClose(activeTabIdRef.current)
      } else if (mod && e.key === 'Tab') {
        e.preventDefault()
        const list = tabsRef.current
        if (list.length < 2) return
        const idx = list.findIndex((t) => t.id === activeTabIdRef.current)
        if (idx < 0) return
        const dir = e.shiftKey ? -1 : 1
        const nextIdx = (idx + dir + list.length) % list.length
        switchToTab(list[nextIdx].id)
      } else if (mod && e.key === '/') {
        e.preventDefault()
        toggleViewMode()
      } else if (mod && e.key === 'f') {
        e.preventDefault()
        setFindOpen(true)
      } else if (mod && e.key === 'h') {
        e.preventDefault()
        setFindOpen(true)
        setFindShowReplace(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleSave, handleOpen, handleNewTab, toggleViewMode, handleTabClose, switchToTab])

  // 拖入的图片：复制到 assets/ 后插入；源码模式插入 markdown 语法
  const insertDroppedImage = useCallback((tabId: string, rel: string) => {
    if (activeTabIdRef.current !== tabId) return
    const tab = findTab(tabId)
    if (!tab) return
    if (tab.viewMode === 'source') {
      const ta = sourceTextareaRef.current
      const start = ta ? ta.selectionStart : tab.text.length
      const end = ta ? ta.selectionEnd : tab.text.length
      const next = insertMarkdownImage(tab.text, start, end, rel)
      updateTab(tabId, { text: next.text, isDirty: next.text !== tab.savedText })
      requestAnimationFrame(() => {
        const el = sourceTextareaRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(next.cursor, next.cursor)
      })
    } else if (editorRef.current?.ready) {
      editorRef.current.insertImage(rel)
    }
  }, [findTab, updateTab])

  const handleDroppedImages = useCallback(async (imgPaths: string[]) => {
    const tab = findTab(activeTabIdRef.current)
    const docDir = getDocDir(tab?.filePath ?? null)
    if (!tab || !docDir) {
      alert('请先保存文档（Ctrl+S），再拖入图片 —— 图片将写入文档目录下的 assets/ 文件夹。')
      return
    }
    const tabId = tab.id
    for (const p of imgPaths) {
      const rel = await copyDroppedImage(p, docDir)
      if (rel) insertDroppedImage(tabId, rel)
    }
  }, [findTab, insertDroppedImage])

  // Tauri v2 drag-drop — .md opens in a tab; images land in the editor
  useEffect(() => {
    // 纯浏览器 dev（npm run dev）没有 __TAURI_INTERNALS__：getCurrentWebview
    // 会抛未捕获异常炸掉整棵 React 树（白屏）。拖拽能力只在 Tauri 里提供。
    if (!isTauri()) return
    const webview = getCurrentWebview()
    const unlistenPromise = webview.onDragDropEvent((event) => {
      if (event.payload.type === 'enter') {
        setIsDragging(true)
      } else if (event.payload.type === 'drop') {
        setIsDragging(false)
        const mdFile = event.payload.paths.find(isMarkdownFile)
        if (mdFile) {
          const existingTab = tabsRef.current.find((t) => t.filePath === mdFile)
          if (existingTab) {
            switchToTab(existingTab.id)
          } else {
            loadFile(mdFile)
          }
          return
        }
        // 拖入图片文件 → 复制到当前文档 assets/ 并插入光标处
        const imgFiles = event.payload.paths.filter(isImagePath)
        if (imgFiles.length > 0) void handleDroppedImages(imgFiles)
      } else if (event.payload.type === 'leave') {
        setIsDragging(false)
      }
    })
    return () => {
      unlistenPromise.then((fn) => fn())
    }
  }, [loadFile, switchToTab, handleDroppedImages])

  const handleSidebarFileOpen = useCallback((path: string) => {
    const existingTab = tabsRef.current.find((t) => t.filePath === path)
    if (existingTab) {
      switchToTab(existingTab.id)
    } else {
      loadFile(path)
    }
  }, [loadFile, switchToTab])

  // 标签拖拽排序
  const handleReorderTabs = useCallback((fromId: string, toId: string) => {
    commitTabs((prev) => {
      const from = prev.findIndex((t) => t.id === fromId)
      const to = prev.findIndex((t) => t.id === toId)
      if (from < 0 || to < 0) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }, [commitTabs])

  // 批量关闭：未保存标签跳过并提示（避免无声丢失）
  const closeMany = useCallback((keepId: string, shouldClose: (t: Tab, index: number) => boolean) => {
    flushEditor()
    const targets = tabsRef.current.filter(shouldClose)
    if (targets.length === 0) return
    const closing = new Set(targets.filter((t) => !t.isDirty).map((t) => t.id))
    commitTabs((prev) => prev.filter((t) => !closing.has(t.id)))
    const skipped = targets.length - closing.size
    if (skipped > 0) alert(`${skipped} 个未保存标签已跳过（请单独关闭并保存）`)
    if (closing.has(activeTabIdRef.current)) {
      activate(keepId)
      showTab(findTab(keepId))
      setFindOpen(false)
    }
  }, [flushEditor, commitTabs, activate, showTab, findTab])

  const handleCloseOthers = useCallback((tabId: string) => {
    closeMany(tabId, (t) => t.id !== tabId)
  }, [closeMany])

  const handleCloseToRight = useCallback((tabId: string) => {
    const idx = tabsRef.current.findIndex((t) => t.id === tabId)
    if (idx >= 0) closeMany(tabId, (_t, i) => i > idx)
  }, [closeMany])

  const currentContent = activeTab?.text ?? ''

  // 文档大纲：共享解析（parseOutline）+ 防抖 300ms，避免每次按键全文扫描
  const [outlineContent, setOutlineContent] = useState(currentContent)
  useEffect(() => {
    const t = setTimeout(() => setOutlineContent(currentContent), 300)
    return () => clearTimeout(t)
  }, [currentContent])
  // WYSIWYG 的大纲直接取编辑器文档里的标题（与显示文字一致，带格式的标题也能对上）；
  // 源码模式仍按 markdown 文本解析
  const outlineHeadings = useMemo(() => {
    if (activeTab?.viewMode === 'wysiwyg' && editorReady && editorHandle) {
      return editorHandle.getHeadings()
    }
    return parseOutline(outlineContent)
  }, [activeTab?.viewMode, editorReady, editorHandle, outlineContent])

  // 大纲跳转：WYSIWYG 按标题序号滚动；源码模式定位到对应行
  const handleTocClick = useCallback((text: string, index: number) => {
    if (activeTab?.viewMode === 'wysiwyg') {
      editorRef.current?.scrollToHeading(index)
      return
    }
    const ta = sourceTextareaRef.current
    if (!ta) return
    const lineIdx = findHeadingLine(ta.value, text)
    if (lineIdx < 0) return
    ta.focus()
    const lines = ta.value.split('\n')
    const start = lines.slice(0, lineIdx).join('\n').length + (lineIdx > 0 ? 1 : 0)
    ta.setSelectionRange(start, start)
    const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 22
    ta.scrollTop = Math.max(0, lineIdx * lineHeight - ta.clientHeight / 3)
  }, [activeTab?.viewMode])

  return (
    <div className="app" data-width-mode={widthMode}>
      <TabBar
        tabs={tabs}
        activeTabId={activeTabId}
        onTabClick={switchToTab}
        onTabClose={handleTabClose}
        onNewTab={handleNewTab}
        theme={theme}
        onToggleTheme={toggleTheme}
        viewMode={activeTab?.viewMode ?? 'wysiwyg'}
        onToggleViewMode={toggleViewMode}
        widthMode={widthMode}
        onToggleWidthMode={toggleWidthMode}
        onReorder={handleReorderTabs}
        onCloseOthers={handleCloseOthers}
        onCloseToRight={handleCloseToRight}
      />
      <Toolbar
        editor={editorHandle}
        disabled={!activeTab || activeTab.viewMode === 'source' || !editorReady}
        onNew={handleNewTab}
        onOpen={handleOpen}
        onSave={handleSave}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onExportHtml={handleExportHtml}
        onExportPdf={handleExportPdf}
      />
      <div className="main-area">
        {sidebarOpen && (
          <Sidebar
            filePath={activeTab?.filePath ?? null}
            theme={theme}
            onFileOpen={handleSidebarFileOpen}
            outlineHeadings={outlineHeadings}
            onTocClick={handleTocClick}
          />
        )}
        <div
          className="editor-wrapper"
          ref={editorContainerRef}
          style={{ ['--editor-font-size' as string]: `${fontSize}px` }}
        >
          {!activeTab ? (
            <div className="empty-state">
              <FileText size={40} className="empty-state-icon" />
              <p className="empty-state-title">所有标签页已关闭</p>
              <p className="empty-state-hint">Ctrl+N 新建文档 · Ctrl+O 打开文件 · 或点击上方 ＋ 新建标签页</p>
            </div>
          ) : (
            <>
              {activeTab.externalChanged && (
                <div className="external-change-banner">
                  <span>文件已在磁盘上被其他程序修改</span>
                  <button className="external-change-btn" onClick={() => handleReloadFromDisk()}>重新加载</button>
                  <button className="external-change-btn ghost" onClick={() => handleIgnoreExternalChange()}>忽略</button>
                </div>
              )}
              {findOpen && (
                <FindReplace
                  mode={activeTab.viewMode}
                  editor={editorHandle}
                  editorReady={editorReady}
                  textareaRef={sourceTextareaRef}
                  content={activeTab.text}
                  onChange={handleSourceChange}
                  showReplace={findShowReplace}
                  onToggleShowReplace={setFindShowReplace}
                  onClose={() => setFindOpen(false)}
                />
              )}
              {/* 编辑器常驻：源码模式下只隐藏，不卸载，切回时直接换文档 */}
              <main
                className="editor-container"
                ref={editorScrollRef}
                style={activeTab.viewMode === 'source' ? { display: 'none' } : undefined}
              >
                {activeTab.viewMode === 'wysiwyg' && !editorReady && (
                  <div
                    className="content-preview"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(activeTab.text, [], getDocDir(activeTab.filePath)) }}
                  />
                )}
                <div style={editorReady ? undefined : { position: 'absolute', opacity: 0, pointerEvents: 'none' }}>
                  {EditorModule && (
                    <EditorModule
                      key={editorKey}
                      defaultValue={activeTab.text}
                      onChange={handleEditorChange}
                      editorRef={editorRef}
                      docDir={getDocDir(activeTab.filePath)}
                      onReady={handleEditorReady}
                    />
                  )}
                </div>
                {activeTab.viewMode === 'wysiwyg' && (
                  <TableControls
                    containerRef={editorScrollRef}
                    editor={editorHandle}
                    enabled={editorReady}
                  />
                )}
              </main>
              {activeTab.viewMode === 'source' && (
                <SourceView
                  value={activeTab.text}
                  onChange={handleSourceChange}
                  textareaRef={sourceTextareaRef}
                />
              )}
              <StatusBar content={currentContent} fontSize={fontSize} tabId={activeTabId} encoding={activeTab.encoding} />
            </>
          )}
        </div>
      </div>
      {zoomDiagram && (
        <DiagramViewer
          svg={zoomDiagram.svg}
          title={zoomDiagram.title}
          onClose={() => setZoomDiagram(null)}
        />
      )}
      {isDragging && (
        <div className="drop-overlay">
          <div className="drop-overlay-text">松开以在新标签页中打开</div>
        </div>
      )}
      {closeConfirm && (
        <dialog
          open
          className="close-confirm-dialog"
          onClick={(e) => { if (e.target === e.currentTarget) handleCloseConfirmCancel() }}
        >
          <div className="close-confirm-content">
            <p>保存对&ldquo;{closeConfirm.tabName}&rdquo;的更改吗？</p>
            <div className="close-confirm-actions">
              <button className="close-confirm-btn primary" onClick={handleCloseConfirmSave}>保存</button>
              <button className="close-confirm-btn" onClick={handleCloseConfirmDiscard}>不保存</button>
              <button className="close-confirm-btn" onClick={handleCloseConfirmCancel}>取消</button>
            </div>
          </div>
        </dialog>
      )}
      {exitConfirm && (
        <dialog
          open
          className="close-confirm-dialog"
          onClick={(e) => { if (e.target === e.currentTarget) setExitConfirm(false) }}
        >
          <div className="close-confirm-content">
            <p>有未保存的文档，退出前要保存吗？</p>
            <div className="close-confirm-actions">
              <button className="close-confirm-btn primary" onClick={handleExitSave}>保存并退出</button>
              <button className="close-confirm-btn" onClick={handleExitDiscard}>直接退出</button>
              <button className="close-confirm-btn" onClick={() => setExitConfirm(false)}>取消</button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  )
}

function getExportCss(): string {
  // Mirrors the in-app document typography (App.css) so exported files
  // look the same as the editor.
  return `
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif;
      max-width: 860px;
      margin: 0 auto;
      padding: 40px 48px;
      color: #1a1a2e;
      font-size: 16px;
      line-height: 1.75;
    }
    h1, h2, h3, h4, h5, h6 {
      font-family: 'LXGW WenKai', '霞鹜文楷', 'Microsoft YaHei UI', '微软雅黑', 'PingFang SC', sans-serif;
      font-weight: 600;
      line-height: 1.4;
      color: #1a1a2e;
    }
    h1 { font-size: 2em; margin: 1.1em 0 0.55em; padding-bottom: 0.25em; border-bottom: 1px solid #e5e7eb; }
    h2 { font-size: 1.5em; margin: 1em 0 0.5em; padding-bottom: 0.2em; border-bottom: 1px solid #e5e7eb; }
    h3 { font-size: 1.25em; margin: 0.9em 0 0.45em; }
    h4 { font-size: 1.1em; margin: 0.8em 0 0.4em; }
    h5 { font-size: 1em; margin: 0.7em 0 0.35em; }
    h6 { font-size: 0.9em; margin: 0.7em 0 0.35em; color: #6b7280; }
    h1:first-child, h2:first-child, h3:first-child { margin-top: 0; }
    p { margin: 0.55em 0; }
    ul, ol { margin: 0.55em 0; padding-left: 1.75em; }
    li { margin: 0.2em 0; }
    blockquote { margin: 0.9em 0; padding: 0.2em 0 0.2em 1em; border-left: 4px solid #d1d5db; color: #6b7280; }
    code { font-family: 'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Consolas', monospace; font-size: 0.875em; background: #f1f3f5; padding: 0.1em 0.35em; border-radius: 4px; }
    pre { background: #f8f9fa; border: none; border-radius: 8px; padding: 0.85em 1.1em; margin: 0.9em 0; overflow-x: auto; font-size: 0.875em; line-height: 1.55; }
    pre code { background: none; padding: 0; font-size: inherit; }
    pre.frontmatter { margin: 0 0 1.2em; padding: 0.55em 1em 0.7em; font-size: 0.8em; line-height: 1.65; color: #6b7280; white-space: pre-wrap; word-break: break-word; }
    a { color: #4a6fa5; text-decoration: none; }
    a:hover { text-decoration: underline; }
    hr { border: none; border-top: 1px solid #e5e7eb; margin: 1.4em 0; }
    table { border-collapse: collapse; margin: 0.9em 0; font-size: 0.95em; }
    th, td { border: 1px solid #dfe2e5; padding: 8px 16px; }
    th { background: #f1f3f5; font-weight: 600; }
    img { max-width: 100%; border-radius: 4px; }
    strong { font-weight: 700; }
    del { color: #6b7280; }
    .diagram-svg, .diagram-mermaid { margin: 1.2em 0; text-align: center; }
    .diagram-svg svg, .diagram-mermaid svg { max-width: 100%; height: auto; }
    .diagram-error { color: #dc3545; font-size: 0.9em; }
  `
}

export default App

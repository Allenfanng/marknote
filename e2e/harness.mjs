// 端到端测试台：无头 Edge 跑生产构建 dist/，Tauri 后端用内存文件系统模拟，
// 响应头带与打包版一致的 CSP。只用 Node 内置模块，无额外依赖。
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DIST = fileURLToPath(new URL('../dist', import.meta.url))
const EDGE = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const NONCE = 'abc123'
// 按 tauri.conf.json 的 security 配置模拟打包版行为：Tauri 会给 index.html 的内联
// 脚本/样式加 nonce 并把 nonce 写进 CSP，除非该指令在 dangerousDisableAssetCspModification 里。
const tauriConf = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src-tauri/tauri.conf.json', import.meta.url)), 'utf8'))
const security = tauriConf.app.security
const disabled = security.dangerousDisableAssetCspModification
const styleNonceDisabled = disabled === true || (Array.isArray(disabled) && disabled.includes('style-src'))
const CSP = security.csp
  .replace(/(style-src [^;]*)/, (m) => (styleNonceDisabled ? m : `${m} 'nonce-${NONCE}'`))
  .replace(/(script-src [^;]*)/, `$1 'nonce-${NONCE}'`)
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }
const VK = { Enter: 13, Escape: 27, End: 35, Home: 36, f: 70, n: 78, s: 83, w: 87, z: 90, '/': 191 }
export const CTRL = 2

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 注入到页面里的假后端（会被 toString 后执行，不能引用外部变量） */
function mockBackend(seed) {
  const m = (window.__mock = {
    files: seed.files || {}, encodings: seed.encodings || {}, mtimes: {}, writes: [], sessions: [], exports: [], csp: [],
    listeners: {}, alerts: [], confirms: [], confirmAnswer: false, closed: false,
  })
  const callbacks = new Map()
  const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0))
  let nextId = 0
  document.addEventListener('securitypolicyviolation', (e) => m.csp.push(e.violatedDirective))
  window.alert = (s) => m.alerts.push(String(s))
  window.confirm = (s) => { m.confirms.push(String(s)); return m.confirmAnswer }
  if (seed.fastAutosave) {
    const real = window.setInterval
    window.setInterval = (fn, ms, ...a) => real(fn, ms >= 60000 ? 1500 : ms >= 5000 ? 700 : ms, ...a)
  }
  localStorage.clear()
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback(fn) { callbacks.set(++nextId, fn); return nextId },
    unregisterCallback() {},
    convertFileSrc: (p) => p,
    async invoke(cmd, args) {
      switch (cmd) {
        case 'plugin:event|listen': (m.listeners[args.event] ||= []).push(args.handler); return args.handler
        case 'plugin:event|unlisten':
          m.listeners[args.event] = (m.listeners[args.event] || []).filter((h) => h !== args.eventId)
          return null
        case 'read_file': {
          await wait(m.readDelay)
          if (!(args.path in m.files)) throw new Error('not found: ' + args.path)
          const result = { content: m.files[args.path], encoding: m.encodings[args.path] || 'UTF-8' }
          // 模拟「读完内容之后、查 mtime 之前」被其他程序改写
          if (seed.changeAfterRead?.path === args.path) {
            m.files[args.path] = seed.changeAfterRead.content
            m.mtimes[args.path] = 99
          }
          return result
        }
        case 'write_file':
          await wait(m.writeDelay)
          m.writes.push({ path: args.path, content: args.content })
          m.files[args.path] = args.content
          m.mtimes[args.path] = (m.mtimes[args.path] || 1) + 1
          return null
        case 'save_image_asset':
          await wait(m.imageDelay)
          return 'assets/img-test.png'
        case 'get_file_mtimes': return args.paths.map((p) => (p in m.files ? m.mtimes[p] || 1 : null))
        case 'save_file_dialog': return 'C:/docs/new.md'
        case 'export_html':
        case 'export_pdf': m.exports.push({ cmd, ...args }); return null
        case 'get_session': return seed.session || null
        case 'save_session': m.sessions.push(args.session); return null
        case 'confirm_close': m.closed = true; return null
        case 'get_recent_files': return []
        case 'list_dir_files': return []
        default: return null
      }
    },
  }
  window.__fire = (event, payload) =>
    (m.listeners[event] || []).forEach((h) => callbacks.get(h)({ event, id: h, payload }))
}

export async function launch() {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('?')[0])
    const file = path.join(DIST, name === '/' ? 'index.html' : name)
    if (!file.startsWith(path.resolve(DIST)) || !fs.existsSync(file)) { res.writeHead(404); return res.end() }
    let body = fs.readFileSync(file)
    if (file.endsWith('index.html')) {
      body = body.toString()
        .replace('<style>', styleNonceDisabled ? '<style>' : `<style nonce="${NONCE}">`)
        .replace('<script>', `<script nonce="${NONCE}">`)
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': CSP })
    res.end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}/`

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'marknote-e2e-'))
  const edge = spawn(EDGE, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--window-size=1200,800', '--no-first-run', '--disable-gpu',
    // 无头页面会被当成后台页节流定时器（约 1s 对齐），固定等待就不可靠了
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    'about:blank',
  ], { stdio: 'ignore' })
  const portFile = path.join(profile, 'DevToolsActivePort')
  let target
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(100)
    try {
      const port = fs.readFileSync(portFile, 'utf8').split('\n')[0]
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')
    } catch { /* Edge 尚未就绪 */ }
  }
  if (!target) throw new Error('Edge 启动失败')

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let seq = 0
  const pending = new Map()
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data)
    pending.get(data.id)?.(data)
    pending.delete(data.id)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })

  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const waitFor = async (expression, ms = 15000) => {
    const start = Date.now()
    while (Date.now() - start < ms) {
      if (await ev(`!!(${expression})`)) return
      await sleep(25)
    }
    throw new Error('timeout: ' + expression)
  }
  const ready = `document.querySelector('.ProseMirror') && !document.querySelector('.content-preview')`

  let scriptId
  async function boot(seed = {}) {
    if (scriptId) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId })
    scriptId = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${mockBackend})(${JSON.stringify(seed)})` })).identifier
    await send('Page.navigate', { url: 'about:blank' })
    await sleep(100)
    await send('Page.navigate', { url: base })
    await send('Page.bringToFront')
    await waitFor(`window.__mock && window.__mock.listeners['file-opened'] && document.querySelector('.tab-item')`)
    await waitFor(`${ready} || document.querySelector('.source-textarea')`)
    await sleep(400)
  }

  async function open(file) {
    await ev(`__fire('file-opened', ${JSON.stringify(file)})`)
    await waitFor(`document.querySelector('.tab-item.active')?.title === ${JSON.stringify(file)}`)
    await waitFor(ready)
    await sleep(500)
  }

  async function key(name, modifiers = 0) {
    const p = {
      key: name, modifiers, windowsVirtualKeyCode: VK[name],
      code: name === '/' ? 'Slash' : name.length === 1 ? 'Key' + name.toUpperCase() : name,
    }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p, ...(name === 'Enter' ? { text: '\r' } : {}) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p })
  }

  async function click(selector, nth = 0) {
    const { x, y } = await ev(`(()=>{const e=document.querySelectorAll(${JSON.stringify(selector)})[${nth}];e.scrollIntoView({block:'nearest'});const b=e.getBoundingClientRect();return {x:b.x+Math.min(b.width/2,40),y:b.y+b.height/2}})()`)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    }
  }

  return {
    boot, open, key, click, ev, waitFor, sleep,
    type: (text) => send('Input.insertText', { text }),
    /** 光标放到最后一个顶层段落末尾 */
    caretEnd: async () => {
      await ev(`(()=>{const ps=[...document.querySelectorAll('.ProseMirror > p')].filter(p=>p.textContent);const p=ps.at(-1);document.querySelector('.ProseMirror').focus();const r=document.createRange();r.selectNodeContents(p);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r)})()`)
      await sleep(100)
    },
    tabs: () => ev(`[...document.querySelectorAll('.tab-item')].map(t=>({name:t.querySelector('.tab-name').textContent,dirty:!!t.querySelector('.tab-dirty-dot')}))`),
    writes: () => ev(`__mock.writes`),
    disk: (file) => ev(`__mock.files[${JSON.stringify(file)}]`),
    /** 模拟其他程序改写磁盘文件 */
    externalWrite: (file, content) => ev(`(__mock.files[${JSON.stringify(file)}]=${JSON.stringify(content)}, __mock.mtimes[${JSON.stringify(file)}]=99)`),
    editorText: () => ev(`document.querySelector('.ProseMirror').innerText`),
    sourceText: () => ev(`document.querySelector('.source-textarea').value`),
    async close() {
      ws.close()
      edge.kill()
      server.close()
      await sleep(500)
      try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* Edge 可能仍占用 */ }
    },
  }
}

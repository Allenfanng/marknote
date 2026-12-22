import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launch, CTRL } from './harness.mjs'

let app
before(async () => { app = await launch() })
after(async () => { await app.close() })

const A = 'C:/docs/a.md'
const MERMAID = '```mermaid\nflowchart LR\n  A[start] --> B[end]\n```\n'
const key = (name, mod = 0) => app.key(name, mod)

test('tauri.conf 只关闭 style-src 的 nonce 注入，保留脚本限制', () => {
  const conf = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src-tauri/tauri.conf.json', import.meta.url)), 'utf8'))
  const sec = conf.app.security
  assert.deepEqual(sec.dangerousDisableAssetCspModification, ['style-src'])
  assert.match(sec.csp, /script-src 'self'/)
  assert.match(sec.csp, /style-src [^;]*'unsafe-inline'/)
})

test('公式：KaTeX 样式生效、没有 CSP 拦截、文字不重复显示', async () => {
  const doc = 'intro $x^2 + ' + String.fromCharCode(92) + 'frac{a}{b}$ text\n'
  await app.boot({ files: { [A]: doc } })
  await app.open(A)
  await app.waitFor(`document.querySelector('.ProseMirror .katex')`)
  await app.sleep(800)
  const r = await app.ev(`(() => {
    const mathml = document.querySelector('.ProseMirror .katex-mathml')
    const html = document.querySelector('.ProseMirror .katex-html')
    return {
      violations: __mock.csp,
      mathmlPosition: mathml && getComputedStyle(mathml).position,
      hasHtml: !!html && html.getBoundingClientRect().height > 0,
    }
  })()`)
  assert.deepEqual(r.violations, [])
  assert.equal(r.mathmlPosition, 'absolute')
  assert.equal(r.hasHtml, true)
})

test('Mermaid：样式生效，切换主题后按新主题重绘', async () => {
  await app.boot({ files: { [A]: `intro\n\n${MERMAID}\ntail\n` } })
  await app.open(A)
  await app.waitFor(`document.querySelector('.diagram-preview svg')`)
  await app.sleep(800)
  const probe = () => app.ev(`(() => {
    const svg = document.querySelector('.diagram-preview svg')
    const rect = svg && svg.querySelector('.node rect')
    return {
      violations: __mock.csp.length,
      fill: rect ? getComputedStyle(rect).fill : null,
      sheetApplied: !!svg?.querySelector('style')?.sheet,
      markup: svg ? svg.outerHTML.length + ':' + (svg.querySelector('style')?.textContent ?? '').slice(0, 20) : null,
    }
  })()`)
  const light = await probe()
  assert.equal(light.violations, 0)
  assert.equal(light.sheetApplied, true)
  assert.notEqual(light.fill, 'rgb(0, 0, 0)')

  await app.click('.titlebar-btn[title="切换主题"]')
  let dark = light
  for (let i = 0; i < 20 && (dark.fill === light.fill || dark.markup === light.markup); i++) {
    await app.sleep(300)
    dark = await probe()
  }
  assert.notEqual(dark.fill, light.fill, '切换主题后节点颜色应随主题变化')
  assert.equal(dark.sheetApplied, true)
})

test('Mermaid：上方内容变长后点图仍进入源码编辑', async () => {
  await app.boot({ files: { [A]: `intro\n\n${MERMAID}\ntail paragraph\n` } })
  await app.open(A)
  await app.waitFor(`document.querySelector('.diagram-preview svg')`)
  await app.sleep(500)
  await app.click('.diagram-preview-body')
  await app.sleep(400)
  assert.equal(await app.ev(`!document.querySelector('.diagram-source-hidden')`), true, '未编辑时应能点进源码')

  await app.click('.ProseMirror > p')
  await app.sleep(200)
  await key('Home')
  await app.type('一条挺长的前置文字，用来把后面所有节点的位置都往后推一段距离')
  await key('Enter')
  await app.type('第二条前置文字，也足够长')
  await app.sleep(800)
  await app.click('.diagram-preview-body')
  await app.sleep(600)
  assert.equal(await app.ev(`!document.querySelector('.diagram-source-hidden')`), true, '编辑后仍应能点进源码')
})

test('大纲：显示编辑后的标题文字，带格式的标题也能跳转', async () => {
  const filler = Array.from({ length: 60 }, (_, i) => `para ${i}`).join('\n\n')
  const doc = `# Top\n\n${filler}\n\n## **Bold** and \`code\` heading\n\n${filler}\n\n## Plain heading\n\n${filler}\n`
  await app.boot({ files: { [A]: doc } })
  await app.open(A)
  await app.click('.toolbar-btn[data-tooltip="侧边栏"]')
  await app.sleep(300)
  await app.click('.sidebar-tab', 2)
  await app.sleep(500)
  const items = await app.ev(`[...document.querySelectorAll('.sidebar-outline-text')].map(e=>e.textContent)`)
  assert.deepEqual(items, ['Top', 'Bold and code heading', 'Plain heading'])

  const inView = () => app.ev(`(() => {
    const h = [...document.querySelectorAll('.ProseMirror h2')].find(e => e.textContent.startsWith('Bold'))
    if (!h) return { visible: false, scrollTop: 0 }
    const c = document.querySelector('.editor-container').getBoundingClientRect()
    const r = h.getBoundingClientRect()
    return { visible: r.top >= c.top - 5 && r.top < c.bottom, scrollTop: Math.round(document.querySelector('.editor-container').scrollTop) }
  })()`)
  await app.click('.sidebar-outline-item', 1)
  let v = await inView()
  for (let i = 0; i < 15 && !v.visible; i++) { await app.sleep(200); v = await inView() }
  assert.equal(v.visible, true, '点击大纲后标题应滚入视野')
  assert.ok(v.scrollTop > 0)
})

test('源码模式下的大纲跳转仍然可用', async () => {
  const filler = Array.from({ length: 60 }, (_, i) => `para ${i}`).join('\n\n')
  await app.boot({ files: { [A]: `# Top\n\n${filler}\n\n## Target heading\n\n${filler}\n` } })
  await app.open(A)
  await key('/', CTRL)
  await app.sleep(400)
  await app.click('.toolbar-btn[data-tooltip="侧边栏"]')
  await app.sleep(300)
  await app.click('.sidebar-tab', 2)
  await app.sleep(500)
  await app.click('.sidebar-outline-item', 1)
  await app.sleep(300)
  const r = await app.ev(`(() => { const ta = document.querySelector('.source-textarea'); return { scrollTop: ta.scrollTop, sel: ta.value.slice(ta.selectionStart).split('\\n')[0] } })()`)
  assert.ok(r.scrollTop > 0)
  assert.match(r.sel, /^#{1,6} Target heading/) // 光标落在标题行首（旧行为）
})

test('导出 PDF：相对路径图片改为 file URL；导出 HTML 保持相对路径', async () => {
  await app.boot({ files: { [A]: '# T\n\n![pic](assets/pic.png)\n\n![](https://a.b/x.png)\n' } })
  await app.open(A)
  await app.click('.toolbar-btn[data-tooltip="导出"]')
  await app.sleep(200)
  await app.click('.export-menu-item', 1)
  await app.waitFor(`__mock.exports.length === 1`)
  const pdf = await app.ev(`__mock.exports[0]`)
  assert.equal(pdf.cmd, 'export_pdf')
  assert.ok(pdf.markdown.includes('src="file:///C:/docs/assets/pic.png"'), pdf.markdown)
  assert.ok(pdf.markdown.includes('src="https://a.b/x.png"'))
  assert.equal(pdf.markdown.includes('src="assets/pic.png"'), false)

  await app.click('.toolbar-btn[data-tooltip="导出"]')
  await app.sleep(200)
  await app.click('.export-menu-item', 0)
  await app.waitFor(`__mock.exports.length === 2`)
  const html = await app.ev(`__mock.exports[1]`)
  assert.equal(html.cmd, 'export_html')
  assert.ok(html.markdown.includes('src="assets/pic.png"'), html.markdown)
})

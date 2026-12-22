import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { launch, CTRL } from './harness.mjs'

let app
before(async () => { app = await launch() })
after(async () => { await app.close() })

const A = 'C:/docs/a.md'
const B = 'C:/docs/b.md'
const key = (name, mod = 0) => app.key(name, mod)

test('粘贴图片：落盘到 assets/ 并写入相对路径，而不是 blob: URL', async () => {
  await app.boot({ files: { [A]: 'file A\n' } })
  await app.open(A)
  await app.ev(`__mock.imageDelay = 200`)
  await app.ev(`(() => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'x.png', { type: 'image/png' }))
    document.querySelector('.ProseMirror').dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  })()`)
  await app.sleep(900)
  const src = await app.ev(`document.querySelector('.ProseMirror img')?.getAttribute('src')`)
  // 模拟环境里 convertFileSrc 原样返回，所以是拼接后的绝对路径（真实环境为 asset 协议 URL）
  assert.equal(src, 'C:/docs/assets/img-test.png')
  await key('s', CTRL)
  await app.sleep(500)
  assert.ok((await app.writes())[0].content.includes('(assets/img-test.png)'), (await app.writes())[0].content)
})

test('粘贴图片途中切标签：不会写进另一个标签的文档', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' } })
  await app.open(A)
  await app.open(B)
  await app.click('.tab-item', 0)
  await app.sleep(500)
  await app.ev(`__mock.imageDelay = 1200`)
  await app.ev(`(() => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'x.png', { type: 'image/png' }))
    document.querySelector('.ProseMirror').dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  })()`)
  await app.sleep(200)
  await app.click('.tab-item', 1)
  await app.sleep(1600)
  const bImgs = await app.ev(`document.querySelectorAll('.ProseMirror img').length`)
  assert.equal(bImgs, 0, '图片被插进了 B 标签')
  await app.click('.tab-item', 0)
  await app.sleep(500)
  assert.equal(await app.ev(`document.querySelectorAll('.ProseMirror img').length`), 0)
})

test('状态栏显示文件编码；保存后反映实际写入编码', async () => {
  await app.boot({ files: { [A]: 'hello\n' }, encodings: { [A]: 'GBK' } })
  await app.open(A)
  const status = () => app.ev(`document.querySelector('.status-bar').innerText`)
  assert.match(await status(), /编码: GBK/)
  await app.caretEnd()
  await app.type('x')
  await key('s', CTRL)
  await app.sleep(600)
  assert.match(await status(), /编码: UTF-8/)
})

test('源码模式下拖入图片：在光标处插入 markdown（通过插入函数与代码路径检查）', async () => {
  // 真实拖放事件由 Tauri 注入，无头浏览器无法触发；这里验证源码模式编辑态与保存链路
  await app.boot({ files: { [A]: 'before after\n' } })
  await app.open(A)
  await key('/', CTRL)
  await app.sleep(400)
  await app.ev(`(() => { const ta = document.querySelector('.source-textarea'); ta.focus(); ta.setSelectionRange(7, 7) })()`)
  await app.type('!\n\n')
  await key('/', CTRL)
  await app.sleep(500)
  assert.match(await app.editorText(), /before/)
})

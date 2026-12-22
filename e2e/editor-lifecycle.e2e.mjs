import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { launch, CTRL } from './harness.mjs'

let app
before(async () => { app = await launch() })
after(async () => { await app.close() })

const A = 'C:/docs/a.md'
const B = 'C:/docs/b.md'
const key = (name, mod = 0) => app.key(name, mod)
const sameEditor = () => app.ev(`document.querySelector('.ProseMirror') === window.__pm`)

test('源码模式往返：编辑器不卸载、复用同一实例，源码修改带回所见即所得', async () => {
  await app.boot({ files: { [A]: '* one\n* two\n' } })
  await app.open(A)
  await app.ev(`void (window.__pm = document.querySelector('.ProseMirror'))`)
  await key('/', CTRL)
  await app.sleep(500)
  assert.equal(await sameEditor(), true, '源码模式下编辑器应仍在 DOM 中且是同一实例')
  assert.equal(await app.ev(`!!document.querySelector('.source-textarea')`), true)
  assert.equal(await app.ev(`!!document.querySelector('.content-preview')`), false, '来回切换不应出现预览闪烁')
  await app.ev(`(() => { const ta = document.querySelector('.source-textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length) })()`)
  await app.type('tail')
  await app.sleep(300)
  await key('/', CTRL)
  await app.sleep(600)
  assert.equal(await sameEditor(), true)
  assert.match(await app.editorText(), /tail/)
  // 只改了源码、没在所见即所得里编辑：保存应逐字节保留原 markdown 写法
  await key('s', CTRL)
  await app.sleep(500)
  assert.equal((await app.writes())[0]?.content, '* one\n* two\ntail')
})

test('打开第二个文件：复用编辑器，不重建', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' } })
  await app.open(A)
  await app.ev(`void (window.__pm = document.querySelector('.ProseMirror'))`)
  await app.open(B)
  assert.equal(await sameEditor(), true)
  assert.match(await app.editorText(), /file B/)
  await app.click('.tab-item', 0)
  await app.sleep(500)
  assert.equal(await sameEditor(), true)
  assert.match(await app.editorText(), /file A/)
})

test('新建标签、关闭标签：复用同一个编辑器实例', async () => {
  await app.boot({ files: { [A]: 'file A\n' } })
  await app.open(A)
  await app.ev(`void (window.__pm = document.querySelector('.ProseMirror'))`)
  await key('n', CTRL)
  await app.sleep(500)
  assert.deepEqual((await app.tabs()).map((t) => t.name), ['a.md', '未命名'])
  assert.equal(await sameEditor(), true)
  assert.match(await app.editorText(), /Untitled/)
  // 关闭按钮悬停才显示：先把鼠标移到标签上
  await app.click('.tab-item.active')
  await app.sleep(150)
  await app.click('.tab-item.active .tab-close')
  await app.sleep(500)
  assert.deepEqual((await app.tabs()).map((t) => t.name), ['a.md'])
  assert.equal(await sameEditor(), true)
  assert.match(await app.editorText(), /file A/)
})

test('从磁盘重新加载：复用编辑器并换上新内容', async () => {
  await app.boot({ files: { [A]: 'mine\n' } })
  await app.open(A)
  await app.ev(`void (window.__pm = document.querySelector('.ProseMirror'))`)
  await app.externalWrite(A, 'THEIRS\n')
  await app.waitFor(`!!document.querySelector('.external-change-banner')`)
  await app.click('.external-change-btn')
  await app.sleep(800)
  assert.equal(await sameEditor(), true)
  assert.equal((await app.editorText()).trim(), 'THEIRS')
})

test('源码标签之间切换与切回所见即所得：编译器内容正确', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' } })
  await app.open(A)
  await app.open(B)
  await key('/', CTRL)
  await app.sleep(400)
  await app.click('.tab-item', 0)
  await app.sleep(400)
  // A 是所见即所得：编辑器应显示 A 的内容
  assert.match(await app.editorText(), /file A/)
  // B 还是源码模式
  await app.click('.tab-item', 1)
  await app.sleep(400)
  assert.equal(await app.sourceText(), 'file B\n')
  await key('/', CTRL)
  await app.sleep(500)
  assert.match(await app.editorText(), /file B/)
})

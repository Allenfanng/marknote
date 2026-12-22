import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { launch, CTRL } from './harness.mjs'

let app
before(async () => { app = await launch() })
after(async () => { await app.close() })

const A = 'C:/docs/a.md'
const B = 'C:/docs/b.md'
const BANNER = `!!document.querySelector('.external-change-banner')`
const CONFIRM = `!!document.querySelector('.close-confirm-dialog')`

/** 序列化后一定会「变样」的文档：CRLF、- 列表、---、表格、转义字符、裸网址 */
const MESSY = '# Title\r\n\r\n- a\r\n- b\r\n\r\n---\r\n\r\n| x | y |\r\n|---|---|\r\n| 1<br>2 | 3 |\r\n\r\nmail user@host, snake_case, about ~50, see www.a.com\r\n'

test('打开后直接 Ctrl+S：零写入，不误报外部修改', async () => {
  await app.boot({ files: { [A]: MESSY }, fastAutosave: true })
  await app.open(A)
  await app.key('s', CTRL)
  await app.sleep(1800)
  assert.deepEqual(await app.writes(), [])
  assert.equal(await app.ev(BANNER), false)
  assert.equal((await app.tabs())[0].dirty, false)
})

test('切标签、点进正文、切源码往返：不标脏，源码显示磁盘原文', async () => {
  await app.boot({ files: { [A]: MESSY, [B]: 'text\n\n```js\nlet a = 1\n```\n' } })
  await app.open(A)
  await app.open(B)
  await app.click('.ProseMirror > p')
  await app.sleep(400)
  await app.click('.tab-item', 0)
  await app.sleep(500)
  await app.click('.tab-item', 1)
  await app.sleep(500)
  await app.click('.tab-item', 0)
  await app.sleep(500)
  await app.key('/', CTRL)
  await app.sleep(400)
  assert.equal(await app.sourceText(), MESSY.replace(/\r\n/g, '\n'))
  await app.key('/', CTRL)
  await app.sleep(900)
  assert.deepEqual((await app.tabs()).map((t) => t.dirty), [false, false])
})

test('编辑后保存：保留 CRLF、列表符号、紧凑列表、分隔线、行内 <br>，表格不补齐', async () => {
  await app.boot({ files: { [A]: MESSY + '\r\ntail\r\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' more')
  await app.key('s', CTRL)
  await app.sleep(600)
  const [write] = await app.writes()
  assert.ok(write.content.includes('- a\r\n- b\r\n'), write.content)
  assert.ok(write.content.includes('\r\n---\r\n'), write.content)
  assert.ok(write.content.includes('| - | - |'), write.content)
  assert.ok(write.content.includes('1<br>2'), write.content)
  assert.ok(write.content.includes('tail more'), write.content)
  assert.equal(write.content.replace(/\r\n/g, '').includes('\n'), false, '不应混入裸 LF')
  assert.equal((await app.tabs())[0].dirty, false)
  await app.sleep(200)
  assert.equal(await app.ev(BANNER), false)
})

test('带 BOM 的文件编辑保存后仍带 BOM', async () => {
  await app.boot({ files: { [A]: 'hello\n' }, encodings: { [A]: 'UTF-8 (BOM)' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' x')
  await app.key('s', CTRL)
  await app.sleep(400)
  assert.equal((await app.writes())[0].content, '\uFEFFhello x\n')
})

test('撤销回原样后视为未修改，不写盘', async () => {
  await app.boot({ files: { [A]: MESSY + '\r\ntail\r\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' more')
  await app.sleep(500)
  assert.equal((await app.tabs())[0].dirty, true)
  await app.key('z', CTRL)
  await app.sleep(500)
  assert.equal((await app.tabs())[0].dirty, false)
  await app.key('s', CTRL)
  await app.sleep(400)
  assert.deepEqual(await app.writes(), [])
})

test('输入后立刻切标签：保留改动并标脏', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' } })
  await app.open(A)
  await app.open(B)
  await app.caretEnd()
  await app.type(' TYPED')
  await app.click('.tab-item', 0)
  await app.sleep(600)
  assert.deepEqual((await app.tabs()).map((t) => t.dirty), [false, true])
  await app.click('.tab-item', 1)
  await app.sleep(500)
  await app.click('.tab-item.active .tab-close')
  await app.sleep(300)
  assert.equal(await app.ev(CONFIRM), true)
})

test('输入后立刻 Ctrl+W：弹确认，选保存写入最新内容', async () => {
  await app.boot({ files: { [A]: 'file A\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' TYPED')
  await app.key('w', CTRL)
  await app.sleep(300)
  assert.equal(await app.ev(CONFIRM), true)
  await app.click('.close-confirm-btn.primary')
  await app.sleep(500)
  assert.equal(await app.disk(A), 'file A TYPED\n')
})

test('输入后立刻关窗口：先提示，不直接退出', async () => {
  await app.boot({ files: { [A]: 'file A\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' TYPED')
  await app.ev(`__fire('close-requested')`)
  await app.sleep(300)
  assert.equal(await app.ev(CONFIRM), true)
  assert.equal(await app.ev(`__mock.closed`), false)
})

test('新文档 Ctrl+S 后标签绑定到保存路径', async () => {
  await app.boot()
  await app.key('n', CTRL)
  await app.sleep(1200)
  await app.key('s', CTRL)
  await app.sleep(600)
  assert.deepEqual((await app.tabs()).map((t) => t.name), ['未命名', 'new.md'])
})

test('外部修改后：自动保存不覆盖，忽略提示后仍不覆盖', async () => {
  await app.boot({ files: { [A]: 'mine\n' }, fastAutosave: true })
  await app.open(A)
  await app.externalWrite(A, 'THEIRS\n')
  await app.caretEnd()
  await app.type(' edited')
  await app.sleep(3500)
  assert.equal(await app.disk(A), 'THEIRS\n')
  assert.equal(await app.ev(BANNER), true)
  assert.equal((await app.tabs())[0].dirty, true)
  await app.click('.external-change-btn.ghost')
  await app.sleep(3500)
  assert.equal(await app.disk(A), 'THEIRS\n')
  assert.equal(await app.ev(BANNER), false)
})

test('外部修改后手动保存：先确认，取消不写，确认才覆盖', async () => {
  await app.boot({ files: { [A]: 'mine\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' edited')
  await app.externalWrite(A, 'THEIRS\n')
  await app.key('s', CTRL)
  await app.sleep(500)
  assert.equal(await app.disk(A), 'THEIRS\n')
  assert.equal(await app.ev(`__mock.confirms.length`), 1)
  await app.ev(`__mock.confirmAnswer = true`)
  await app.key('s', CTRL)
  await app.sleep(500)
  assert.equal(await app.disk(A), 'mine edited\n')
})

for (const source of [false, true]) {
  test(`查找框连按回车只跳转、不改文字（${source ? '源码' : '所见即所得'}模式）`, async () => {
    const doc = 'alpha beta gamma beta delta beta\n'
    await app.boot({ files: { [A]: doc } })
    await app.open(A)
    if (source) { await app.key('/', CTRL); await app.sleep(400) }
    await app.key('f', CTRL)
    await app.sleep(300)
    await app.type('beta')
    await app.sleep(600)
    for (let i = 0; i < 2; i++) { await app.key('Enter'); await app.sleep(300) }
    const text = source ? await app.sourceText() : await app.editorText()
    assert.equal(text.trim(), doc.trim())
    assert.equal(await app.ev(`document.querySelector('.fr-count').textContent`), '3/3')
    assert.equal((await app.tabs())[0].dirty, false)
  })
}

test('会话只为未保存标签存草稿，重启后恢复', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' } })
  await app.open(A)
  await app.open(B)
  await app.caretEnd()
  await app.type(' draft')
  await app.sleep(2800)
  const raw = await app.ev(`__mock.sessions.at(-1)`)
  const session = JSON.parse(raw)
  assert.equal(session.version, 2)
  assert.deepEqual(session.tabs.map((t) => t.draft), [undefined, 'file B draft\n'])

  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' }, session: raw })
  await app.sleep(800)
  assert.deepEqual(await app.tabs(), [{ name: 'a.md', dirty: false }, { name: 'b.md', dirty: true }])
  assert.equal((await app.editorText()).trim(), 'file B draft')
})

test('旧版会话里的草稿可以恢复', async () => {
  const legacy = JSON.stringify({
    activeTabId: 'tab-3',
    tabs: [
      { id: 'tab-2', filePath: A, content: 'stale cache\n', sourceContent: 'stale cache\n', isDirty: false, viewMode: 'wysiwyg' },
      { id: 'tab-3', filePath: null, content: 'old draft\n', sourceContent: 'ignored\n', isDirty: true, viewMode: 'wysiwyg' },
    ],
  })
  await app.boot({ files: { [A]: 'file A\n' }, session: legacy })
  await app.sleep(800)
  assert.deepEqual(await app.tabs(), [{ name: 'a.md', dirty: false }, { name: '未命名', dirty: true }])
  assert.equal((await app.editorText()).trim(), 'old draft')
})

test('草稿对应的文件在应用关闭期间被改过：不自动覆盖', async () => {
  const session = JSON.stringify({
    version: 2, activeTabId: 'tab-2',
    tabs: [{ id: 'tab-2', filePath: A, viewMode: 'wysiwyg', draft: 'my draft\n', lastMtimeMs: 42 }],
  })
  await app.boot({ files: { [A]: 'NEWER\n' }, session, fastAutosave: true })
  await app.sleep(3500)
  assert.equal(await app.disk(A), 'NEWER\n')
  assert.equal(await app.ev(BANNER), true)
})

test('空行标记仍按空行处理，代码里和段落内的 <br> 原样保留', async () => {
  const doc = 'one\n\n<br />\n\n```html\na<br>b\n```\n\ninline `<br>` and<br/>real\n\ntail\n'
  await app.boot({ files: { [A]: doc } })
  await app.open(A)
  assert.equal((await app.editorText()).includes('<br />'), false, '空行标记不应显示成文字')
  await app.caretEnd()
  await app.type(' x')
  await app.key('s', CTRL)
  await app.sleep(500)
  const [write] = await app.writes()
  assert.equal(write.content, doc.replace('tail', 'tail x'))
})

test('同一文件的打开事件连续到达两次只开一个标签', async () => {
  await app.boot({ files: { [A]: 'file A\n' } })
  await app.ev(`(__fire('file-opened', '${A}'), __fire('file-opened', '${A}'))`)
  await app.sleep(1500)
  assert.deepEqual((await app.tabs()).map((t) => t.name), ['a.md'])
})

test('未修改的文件在外部被改后按 Ctrl+S：不写盘，只提示', async () => {
  await app.boot({ files: { [A]: 'mine\n' } })
  await app.open(A)
  await app.externalWrite(A, 'THEIRS\n')
  await app.ev(`__mock.confirmAnswer = true`)
  await app.key('s', CTRL)
  await app.sleep(500)
  assert.equal(await app.disk(A), 'THEIRS\n')
  assert.equal(await app.ev(`__mock.confirms.length`), 0)
  assert.equal(await app.ev(BANNER), true)
})

test('旧会话里有路径的草稿与磁盘不同：不自动覆盖', async () => {
  const legacy = JSON.stringify({
    activeTabId: 'tab-2',
    tabs: [{ id: 'tab-2', filePath: A, content: 'old draft\n', sourceContent: 'old draft\n', isDirty: true, viewMode: 'wysiwyg' }],
  })
  await app.boot({ files: { [A]: 'maybe newer\n' }, session: legacy, fastAutosave: true })
  await app.sleep(3500)
  assert.equal(await app.disk(A), 'maybe newer\n')
  assert.equal(await app.ev(BANNER), true)
})

test('读盘过程中文件被改写：能发现，不当作已同步', async () => {
  await app.boot({ files: { [A]: 'mine\n' }, changeAfterRead: { path: A, content: 'THEIRS\n' }, fastAutosave: true })
  await app.open(A)
  await app.sleep(1600)
  assert.equal(await app.ev(BANNER), true)
})

test('开头的分隔线编辑保存后仍是分隔线，不变成 frontmatter', async () => {
  await app.boot({ files: { [A]: '***\n\nintro\n\n***\n\ntail\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' x')
  await app.key('s', CTRL)
  await app.sleep(500)
  assert.equal((await app.writes())[0].content, '***\n\nintro\n\n---\n\ntail x\n')
})

test('后台标签写盘途中切到它：保存后保持未修改', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' edited')
  await app.open(B)
  await app.ev(`__fire('close-requested')`)
  await app.sleep(300)
  await app.ev(`__mock.writeDelay = 1500`)
  await app.click('.close-confirm-btn.primary')
  await app.sleep(300)
  await app.click('.tab-item', 0)
  await app.sleep(2200)
  await app.ev(`__mock.writeDelay = 0`)
  await app.key('s', CTRL)
  await app.sleep(500)
  assert.equal((await app.writes()).length, 1)
  assert.deepEqual((await app.tabs()).map((t) => t.dirty), [false, false])
})

test('关标签保存途中又输入：标签不关闭，改动保留', async () => {
  await app.boot({ files: { [A]: 'file A\n' } })
  await app.open(A)
  await app.caretEnd()
  await app.type(' one')
  await app.key('w', CTRL)
  await app.sleep(300)
  await app.ev(`__mock.writeDelay = 1200`)
  await app.click('.close-confirm-btn.primary')
  await app.sleep(300)
  await app.caretEnd()
  await app.type(' two')
  await app.sleep(1800)
  assert.deepEqual(await app.tabs(), [{ name: 'a.md', dirty: true }])
  assert.equal((await app.editorText()).trim(), 'file A one two')
})

test('重新加载途中切走：不重建别的标签的编辑器', async () => {
  await app.boot({ files: { [A]: 'file A\n', [B]: 'file B\n' }, fastAutosave: true })
  await app.open(B)
  await app.open(A)
  await app.externalWrite(A, 'THEIRS\n')
  await app.waitFor(BANNER)
  await app.ev(`__mock.readDelay = 1200`)
  await app.click('.external-change-btn')
  await app.click('.tab-item', 0)
  await app.sleep(300)
  await app.ev(`void (window.__editorDom = document.querySelector('.ProseMirror'))`)
  await app.sleep(1500)
  assert.equal(await app.ev(`document.querySelector('.ProseMirror') === window.__editorDom`), true)
})

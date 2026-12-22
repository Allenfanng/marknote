import { describe, expect, it } from 'vitest'
import { resolveImgSrcFile, toFileUrl } from '../imgSrc'
import { renderMarkdown } from '../markdown'
import { insertMarkdownImage } from '../imageInsert'

describe('toFileUrl', () => {
  it('Windows 盘符路径（含空格和中文）转成 file URL', () => {
    expect(toFileUrl('C:\\docs\\a b\\图.png')).toBe('file:///C:/docs/a%20b/%E5%9B%BE.png')
  })
  it('Unix 绝对路径', () => {
    expect(toFileUrl('/home/u/a.png')).toBe('file:///home/u/a.png')
  })
})

describe('resolveImgSrcFile', () => {
  it('相对路径按文档目录解析，绝对路径直接转换，网络地址原样', () => {
    expect(resolveImgSrcFile('assets/x.png', 'C:/docs')).toBe('file:///C:/docs/assets/x.png')
    expect(resolveImgSrcFile('D:\\pic\\x.png', 'C:/docs')).toBe('file:///D:/pic/x.png')
    expect(resolveImgSrcFile('https://a.b/x.png', 'C:/docs')).toBe('https://a.b/x.png')
    expect(resolveImgSrcFile('assets/x.png', null)).toBe('assets/x.png')
  })
})

describe('renderMarkdown 图片模式', () => {
  it('file 模式把相对图片解析成 file URL', () => {
    const html = renderMarkdown('![a](assets/x.png)', [], 'C:/docs', 'file')
    expect(html).toContain('src="file:///C:/docs/assets/x.png"')
  })
  it('keep 模式原样保留相对和绝对本地路径', () => {
    expect(renderMarkdown('![a](assets/x.png)', [], null, 'keep')).toContain('src="assets/x.png"')
    // markdown-it 自己会把反斜杠规范化成 %5C；这里只验证不再被换成 asset/file URL
    expect(renderMarkdown('![a](D:\\pic\\x.png)', [], null, 'keep')).toContain('src="D:%5Cpic%5Cx.png"')
  })
})

describe('insertMarkdownImage', () => {
  it('在光标处插入图片语法并返回新光标位置', () => {
    const r = insertMarkdownImage('before after', 7, 7, 'assets/x.png')
    expect(r.text).toBe('before ![image](assets/x.png)after')
    expect(r.cursor).toBe(7 + '![image](assets/x.png)'.length)
  })
  it('有选中文字时替换选中内容', () => {
    const r = insertMarkdownImage('a OLD b', 2, 5, 'assets/x.png')
    expect(r.text).toBe('a ![image](assets/x.png) b')
  })
})

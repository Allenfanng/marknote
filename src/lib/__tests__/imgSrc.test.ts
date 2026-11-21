import { describe, it, expect } from 'vitest'
import { getDocDir, joinRelPath, resolveImgSrc } from '../imgSrc'

// vitest node 环境无 __TAURI_INTERNALS__：safeConvert 走非 Tauri 分支
// 原样返回，正好可以断言「拼接正确性」而不涉及 asset 协议转换

describe('getDocDir', () => {
  it('win 与 unix 分隔符都取到目录', () => {
    expect(getDocDir('C:/docs/a.md')).toBe('C:/docs')
    expect(getDocDir('C:\\docs\\sub\\a.md')).toBe('C:\\docs\\sub')
    expect(getDocDir('/home/u/a.md')).toBe('/home/u')
  })

  it('无路径 / 只有文件名返回 null', () => {
    expect(getDocDir(null)).toBeNull()
    expect(getDocDir('a.md')).toBeNull()
  })
})

describe('joinRelPath', () => {
  it('普通相对路径拼接', () => {
    expect(joinRelPath('C:/docs', 'img/a.png')).toBe('C:/docs/img/a.png')
  })

  it('消解 ./ 与 ../', () => {
    expect(joinRelPath('C:/docs', './img/a.png')).toBe('C:/docs/img/a.png')
    expect(joinRelPath('C:/docs/sub', '../img/a.png')).toBe('C:/docs/img/a.png')
  })

  it('.. 不越过盘符根', () => {
    expect(joinRelPath('C:/docs', '../../a.png')).toBe('C:/a.png')
  })

  it('相对路径里的反斜杠归一为斜杠', () => {
    expect(joinRelPath('C:\\docs', 'img\\a.png')).toBe('C:/docs/img/a.png')
  })

  it('UNC 路径保留 // 前缀', () => {
    expect(joinRelPath('\\\\server\\share', 'img/a.png')).toBe('//server/share/img/a.png')
  })
})

describe('resolveImgSrc（非 Tauri 环境：不做 asset 协议转换）', () => {
  it('http/data/asset 协议原样放行', () => {
    expect(resolveImgSrc('https://x/y.png', null)).toBe('https://x/y.png')
    expect(resolveImgSrc('data:image/png;base64,xx', null)).toBe('data:image/png;base64,xx')
  })

  it('无 docDir 时相对路径原样返回', () => {
    expect(resolveImgSrc('assets/a.png', null)).toBe('assets/a.png')
  })

  it('有 docDir 时拼接（此环境下不转 asset 协议，直接可见拼接结果）', () => {
    expect(resolveImgSrc('assets/a.png', 'C:/docs')).toBe('C:/docs/assets/a.png')
    expect(resolveImgSrc('../b.png', 'C:/docs/sub')).toBe('C:/docs/b.png')
  })

  it('src 里的 HTML 实体先解转义', () => {
    expect(resolveImgSrc('a&amp;b.png', null)).toBe('a&b.png')
  })
})

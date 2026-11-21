import { describe, it, expect } from 'vitest'
import { renderMarkdown } from '../markdown'

describe('renderMarkdown（即时预览 / 导出共用管线）', () => {
  it('基础排版：标题 / 粗体 / 链接', () => {
    const html = renderMarkdown('# T\n\n**b** [x](https://a.b)')
    expect(html).toContain('<h1>T</h1>')
    expect(html).toContain('<strong>b</strong>')
    expect(html).toContain('<a href="https://a.b">x</a>')
  })

  it('javascript: 链接被 validateLink 拦截', () => {
    const html = renderMarkdown('[x](javascript:alert(1))')
    expect(html).not.toContain('href="javascript:')
  })

  it('原始 HTML 不渲染（XSS 防线，html:false）', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
  })

  it('frontmatter 渲染为等宽面板，其后正文正常渲染', () => {
    const html = renderMarkdown('---\ntitle: x\n---\n\n# A\n')
    expect(html).toContain('<pre class="frontmatter">')
    expect(html).toContain('title: x')
    expect(html).toContain('<h1>A</h1>')
    expect(html).not.toContain('<hr')
  })

  it('行内与块级数学公式渲染为 KaTeX MathML', () => {
    expect(renderMarkdown('$a^2$')).toContain('<math')
    expect(renderMarkdown('$$\nE=mc^2\n$$')).toContain('<math')
  })

  it('相对图片按 imgBaseDir 解析（非 Tauri 环境原样保留拼接结果）', () => {
    const html = renderMarkdown('![a](assets/x.png)', [], 'C:/docs')
    expect(html).toContain('src="C:/docs/assets/x.png"')
  })

  it('data:image 兜底路径放行', () => {
    const html = renderMarkdown('![a](data:image/png;base64,xx)')
    expect(html).toContain('src="data:image/png;base64,xx"')
  })

  it('图表占位符回填到渲染结果', () => {
    const placeholder = '\uE000' + '0' + '\uE001'
    const html = renderMarkdown(`before\n\n${placeholder}\n\nafter`, ['<div class="diagram-svg">X</div>'])
    expect(html).toContain('<div class="diagram-svg">X</div>')
    expect(html).not.toContain(placeholder)
  })
})

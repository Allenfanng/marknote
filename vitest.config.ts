import { defineConfig } from 'vitest/config'

// 独立于 vite.config.ts（那边是 Tauri dev server 配置）。
// 默认 node 环境跑纯函数；需要真实 DOM 的用例（swapDoc 的 EditorView）
// 在文件头用 `// @vitest-environment jsdom` 单独指定。
export default defineConfig({
  test: {
    environment: 'node',
  },
})

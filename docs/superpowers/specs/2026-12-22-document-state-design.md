# 文档状态模型（数据安全，第一阶段）

## 不变量

1. **未修改的文档永不写盘。** 打开、切换、切视图、Ctrl+S 都不得改动磁盘上的字节。
2. **任何离开编辑器的动作之前，先同步读取编辑器内容**（不依赖 200ms 防抖回调）。
3. **磁盘上的版本不是本标签所基于的版本时，不静默覆盖。** 自动保存跳过；手动保存先确认。

## 状态

每个标签：`text`（当前 markdown，LF）、`savedText`（磁盘内容，LF）、`isDirty`、`eol`、`encoding`、`lastMtimeMs`、`externalChanged`、`ignoredMtimeMs`。

编辑器装载文档时记一份快照 `{ tabId, markdown, text, isDirty }`，其中 `markdown` 是装载后立即序列化的结果。
之后读取编辑器：序列化结果等于快照的 `markdown`，说明没改过，沿用快照的原文；否则以序列化结果为准并标脏。
撤销回原样因此自动回到「未修改」。

## 落盘

换行符按原文件还原；原文件带 UTF-8 BOM 则补回。GBK / UTF-16 文件一旦编辑仍按 UTF-8 保存（不变）。
所有保存入口（Ctrl+S、自动保存、关标签、退出）走同一个函数。

## 会话

`{ version: 2, activeTabId, tabs: [{ id, filePath, viewMode, viewState, draft?, lastMtimeMs? }] }`，
只有未保存的标签带 `draft`。可读取旧格式；首次覆盖旧格式前由 Rust 备份为 `session.v1.bak.json`。

## 序列化偏好（仅影响编辑过的文档）

列表符号 `-`、分隔线 `---`、表格不补齐、紧凑列表保持紧凑、行内 `<br>` 保留。

## 边界规则（复查后补充）

- 未修改的标签按保存：磁盘版本更新时只提示重新加载，绝不用旧内容覆盖。
- mtime 一律先于内容读取。
- 旧格式会话的草稿没有基准版本：与磁盘内容不同即视为冲突。
- 保存途中又有输入：不关闭标签、不退出。
- 文首分隔线写成 `***`，避免和后续 `---` 组成 frontmatter。

## 验证

`npm test`（纯函数）、`npm run test:e2e`（无头 Edge 跑生产构建，模拟后端，需要本机 Edge，路径可用 `EDGE_PATH` 覆盖）。

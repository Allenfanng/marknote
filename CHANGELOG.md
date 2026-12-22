# 更新日志

各版本变更记录。v1.9.0 及更早的部分于 2026-12-22 从项目根目录的 CLAUDE.md 迁入，原文保留。

## 未发布（fix/data-safety 分支）

### 第一阶段：文档状态模型

- 未修改的文档永不写盘：打开、切标签、切源码、Ctrl+S 都保持磁盘字节不变；源码模式显示磁盘原文
- 编辑器装载时记快照，序列化结果未变就沿用原文；撤销回原样自动回到未修改
- 所有离开编辑器的动作前同步读回编辑器内容（不再依赖 200ms 防抖回调），快速切标签/关闭不丢字
- 保存入口收敛为 saveTab：未保存不覆盖外部修改（自动保存跳过、手动保存先确认，取消即放弃）
- 会话 v2 只存未保存草稿；旧格式可读，首次覆盖前由 Rust 备份为 `session.v1.bak.json`
- 序列化偏好：`-` 列表、`---` 分隔线、紧凑列表保持紧凑、表格不补齐、行内 `<br>` 保留；写入还原 CRLF 与 UTF-8 BOM
- 查找框连按回车只跳转、不改文字（所见即所得与源码模式）
- 新增端到端测试台 `e2e/`（无头 Edge 跑生产构建，模拟 Tauri 后端）与纯函数单测

### 第二阶段：公式、图表、大纲、导出

- 引入 `katex.min.css`（katex 成为正式依赖），公式不再重复显示
- `tauri.conf.json` 设 `dangerousDisableAssetCspModification: ["style-src"]`：CodeMirror / KaTeX / Mermaid 的运行时样式恢复；`script-src` 保持 nonce
- 图表 widget 的 key 带上主题，切换主题按新主题重绘
- 图表 widget 位置改为点击时按当前文档现查，上方编辑后仍能点进源码
- WYSIWYG 大纲取编辑器内标题（带格式标题显示与跳转一致），按序号定位；源码模式不变
- 导出 PDF 时相对图片解析成 `file://` 绝对路径；导出 HTML 保持相对路径
- 源码模式拖入图片插入 markdown 语法

### 第三阶段：编辑器常驻与收尾

- 编辑器常驻：源码模式下只隐藏不卸载，切回时换文档；打开文件、新建、关闭、重新加载、切源码都走同一换文档路径，不重建实例
- 粘贴图片改走 Crepe upload 插件自定义 uploader：落盘到 `assets/` 并写相对路径（修复此前默认 uploader 写入 `blob:` URL 的问题）；切标签途中不串进别的文档
- 状态栏显示文件编码；保存后按实际写入编码（UTF-8 / 保留 BOM）更新
- `tsconfig.app.json` / `tsconfig.node.json` 开启 `strict`
- 移除已无引用的 `src/lib/cspNonce.ts`

## v1.11.3（2026-11-22）

- 表格跨格拖选回归浏览器原生文本选择（Typora 风格）：摘掉 tableEditing 的 mousedown 钩子，保留表格结构兜底与 Tab 换格
- 版本号对齐 1.11.3

## v1.11.2（2026-11-22）

- 禁用 Crepe table 特性，修复表格跨行跨列选择概率性失败；表格样式自包含（含 `.selectedCell`）
- 修复纯浏览器 dev 白屏（非 Tauri 环境拖放 effect 守卫）
- 版本号对齐 1.11.2

## v1.11.1（2026-11-21）

- `swapDocument` 改两步（替换事务 + `EditorState.create`/`updateState`），修复切标签误标已编辑与内容串档
- 版本号对齐 1.11.1

## v1.11.0（2026-11-21）

- 切标签撤销历史清空（实证回归）；删除 `?file=` 启动死代码；TableControls 位置反查改 `posAtDOM`；编辑器就绪改 onReady 回调
- 新增 vitest 前端测试网（纯函数 + swapDocument 回归锁）
- 版本号四文件对齐 1.11.0

## v1.10.0（2026-11-11）

- 代码审计阶段 A/B/C：拆分打包耦合（mermaid 真正懒加载）、源码查找陈旧匹配、WYSIWYG 全部替换 O(N)、会话活动标签、docDir 过期、最近文件去重、StrictMode 纯度、主题持久化等
- 导出 HTML/PDF 渲染 KaTeX（MathML）；安装包策略经决策保留 offlineInstaller
- 编辑器实例常驻（WYSIWYG↔WYSIWYG 换文档）、图表/统计/大纲扫描治理、工具栏激活态事件驱动
- 重构 README，添加 MIT LICENSE

## v1.9.0 更新内容（2026-10-20）

### 安全与可靠性（P0 五连修）

* **原子写入**：`write_file` 先写同目录 `.<name>.marknote-tmp` 再 `fs::rename` 替换；失败路径清理临时文件。崩溃/断电不再截断原文件
* **关窗确认**：Rust `on_window_event` 拦截 `CloseRequested`（`api.prevent_close()` + emit `close-requested`）→ 前端有 dirty 标签弹「保存并退出 / 直接退出 / 取消」→ 处理完调 `confirm_close` 命令 `window.destroy()`。注意：destroy 不再触发 CloseRequested，不会死循环
* **XSS 修复**：`markdownToHtml` 迁移 markdown-it 后由 `validateLink` 统一把关（`javascript:`/`vbscript:`/`data:`（除 `data:image/`）默认拦截）；`html: false` 禁原始 HTML；另配 CSP（`default-src 'self'` + `img-src 'self' asset: http://asset.localhost data: blob: http: https:` + `connect-src ipc: http://ipc.localhost`，devCsp 额外放行 localhost:1420 ws）
* **编码自适应**：`read_file` 读 bytes → UTF-8 BOM / UTF-16 LE+BE BOM / 严格 UTF-8 → 均失败走 `encoding_rs::GBK` 兜底，返回 `{content, encoding}`。已知限制：保存一律写 UTF-8（GBK 文件保存后转码，状态栏/打开信息可见 encoding）
* **静默失败修复**：`loadFile`/`handleSave` 失败 alert 提示；最近文件列表过滤已删除路径

### 新功能

* **查找替换**（`findPlugin.ts` + `FindReplace.tsx`）：ProseMirror 插件扫全部 text node 生成 matches + `Decoration.inline` 高亮（激活项 class 不同）；跳转 = `TextSelection.create` + scrollIntoView + setMeta 更新激活；`replaceAll` 循环替换 `matches[0]` 直至无匹配（防御上限 10000）。源码模式（textarea）做计数 + 选中跳转 + 滚动定位（行号 × lineHeight 估算）。Ctrl+F/Ctrl+H/Esc/Enter/Shift+Enter
* **本地图片**：`tauri.conf.json` `assetProtocol: {enable, scope: ["**"]}` + tauri `protocol-asset` feature；`imgSrc.ts` 把相对/绝对/盘符/UNC 路径解析为 `convertFileSrc()` URL；WYSIWYG 用 `$view(imageSchema.node)` 自定义 nodeView（`ignoreMutation: () => true` 防 PM 把 asset URL 当外部变更）；导出时 `imgBaseDir=null` 保持相对路径（HTML 与 md 同目录即可显示）
* **粘贴/拖拽图片**：`handlePaste` 拦剪贴板图片 → `save_image_asset`（Rust 写 `assets/img-<时间戳>-<rand>.<ext>`，时间格式手写 civil_from_days 算法免 chrono）→ 插 image 节点；拖拽走 Tauri `onDragDropEvent` 的 `copy_image_asset`（Tauri 接管窗口拖放，DOM drop 事件不可用，这是唯一路径）；文档未保存时粘贴退化为 data URI（>2MB 提示先保存）
* **会话恢复**：`session.json`（app data）存 tabs + viewState + dirty 草稿；2s 防抖保存 + 退出即存；恢复放在 `emit('frontend-ready')` **之前**（frontend-ready 是 Rust 发 file-opened 的门槛，天然串行化，避免与「双击打开」竞态覆盖标签列表）；未修改文件恢复时重读磁盘，dirty 恢复草稿
* **外部变更检测**：每 5s 批量 `get_file_mtimes`，mtime 与 `tab.lastMtimeMs` 不符 → 顶部提示条（重新加载/忽略）；保存后同步更新 lastMtimeMs 避免自触发
* **文档大纲**：侧边栏第三个 tab；ATX 标题解析（跳过代码块）；WYSIWYG 走 `scrollToHeading`（nodeDOM.scrollIntoView + TextSelection.near），源码模式算行号定位
* **KaTeX**：Crepe `features.latex: true` —— **必须同时开 `'code-mirror': true`**。Crepe 的 LaTeX 特性硬依赖 CodeMirror，两者冲突时 `new Crepe()` 直接抛 `You need to enable CodeMirror to use LaTeX feature`，编辑器初始化失败；随后 `getMarkdown()` 抛错中断 `toggleViewMode`，表现为「点源码模式没反应」。附带收益：代码块有语法高亮、手打 ` ``` ` 围栏可创建代码块（v1.7.0 的老限制解除）
* **编辑器故障隔离**：App 层统一走 `readEditorMarkdown()`（try/catch → null），调用方回退到 tab 缓存内容。任何编辑器内部异常都不允许阻塞保存 / 切换视图 / 导出
* **标签增强**：拖拽排序（HTML5 draggable + drop 目标高亮）、右键「关闭其他/右侧」（dirty 跳过 + 提示）、Ctrl+W / Ctrl+Tab / Ctrl+T

### 改进

* 自动保存遍历所有 dirty 且有 filePath 的标签（此前仅活动标签）；保存后比对内容一致才清 isDirty（防用户边存边输）
* 500ms 输入宽限期改为 baseline 对比（编辑器 ready 时记 `getMarkdown()` 快照；与 baseline 相同的是 Milkdown 初始化虚假回调，不同的一定是真实输入）
* markdown-it 统一渲染（`lib/markdown.ts`），预览/导出与编辑器行为一致；占位符改 Unicode 私用区 `\uE000n\uE001`（避免 `\x00` 触发 no-control-regex）
* editorHandle 提升为 state（消除渲染期读 ref 传 props 的反模式）
* Rust I/O 全 tokio::fs；capabilities 收紧至 core:default + event + path
* svgCache 上限 60；ESLint 23 错清零

### v1.8.0 更新内容（2026-10-07）

### 新增

* **标签页切换位置记忆**：多标签页之间来回切换后，每个标签页仍显示上次离开时的滚动位置和光标/选区（此前整实例重建，位置乱跳回顶部/开头）。WYSIWYG 与源码模式各自独立记忆；Ctrl+/ 切换视图模式往返同样保持。纯内存（随标签页存亡），不做跨启动持久化

### 实现要点 / 踩坑

* **根因**：切换标签 = `resetEditor()` 自增 `editorKey` → `<Editor>` 整棵卸载重建（新 ProseMirror 实例、光标回文档开头），`.editor-container` 的 scrollTop 在子树卸载瞬间被浏览器夹紧归零——没有任何显式重置代码，纯重建副作用
* **数据结构**：`Tab.viewState?: TabViewState`（`TabBar.tsx`），按模式分桶 `{ wysiwyg?: { scrollTop, selection }, source?: { scrollTop, cursor } }`；WYSIWYG 的 selection 存 ProseMirror `Selection.toJSON()`，经 `EditorHandle.getSelectionSnapshot/restoreSelectionSnapshot`（`Editor.tsx` 新增）读写，App 层不碰 ProseMirror
* **捕获时机**：所有离开路径统一走 `switchToTab(tabId)`（capture → saveContent → setActiveTabId → resetEditor），收敛了原先 5 处重复的三连调用；`handleNewTab`/`toggleViewMode`/`loadFile` 新文件路径各自补 capture。`closeTab` 不需要（被关标签直接销毁，邻居恢复走通用 effect）
* **恢复时机分两段**：commit 后立即按记忆值定位一次（源码 textarea 精确；WYSIWYG 此时是即时预览，先大致定位）；编辑器 ready 后再精确恢复——先 `restoreSelectionSnapshot`（不带 scrollIntoView、不聚焦），再恢复 scrollTop。**顺序不能反**：setSelectionRange / dispatch 选区都可能触发滚动，必须先选区后滚动。**无记忆（首次打开）要显式回顶部**：源码 textarea 在两个源码标签间是复用不重挂载的，不覆写会残留上个标签的滚动位置（"位置乱变"的一部分）
* **rAF 重试循环**：Milkdown 初始渲染与图片/mermaid 异步加载期间文档高度仍增长，scrollTop 会被夹紧——每帧重写直到「定位准确 && scrollHeight 连续 5 帧稳定」，上限 60 帧（约 1s）防空转；循环内校验 `activeTabIdRef` 未变，防止快速切换时旧循环把新标签页拽到旧位置
* **边界处理**：选区快照偏移失效（如在源码模式改过内容再切回）时 `Selection.fromJSON` 抛错被吞、放弃恢复只保滚动；恢复选区不含文档变更，不触发 `markdownUpdated`，不会误标 isDirty；`loadFile` 启动期替换唯一空白标签（targetTabId === 当前 tab）不捕获
* TS 细节：`loadFile` 的 `targetTabId` 改为 `string | undefined`（setTabs updater 的赋值依赖 React eager-state 同步执行，提前读取需显式判空）

## v1.7.0 更新内容（2026-09-05）

### 新增

* **工具栏「插入图表」下拉**（`Toolbar.tsx` + `EditorHandle.insertDiagram`）：可选插入 Mermaid 图 / SVG 图，插入的是带语言标注（`language=mermaid|svg`）的 code_block，模板内容处于选中态，直接敲字即可整块替换。光标停在空段落时直接替换该段落，不留空行
* **图表预览悬浮操作条**（`diagramPlugin.ts`）：鼠标移到图上浮出「全屏查看 / 导出 SVG / 编辑源码」三个按钮，图没渲染出来前禁用
* **图表全屏查看器**（`DiagramViewer.tsx`）：编辑器里的图受正文栏宽度限制，宽图（时序图/架构图）会被压小、字看不清。全屏层把图放大到整个窗口，支持按钮/滚轮/`+ -` 键缩放、`0` 适应窗口、`1` 原始大小、拖拽平移、`Esc` 关闭，右下角有棋盘底衬底便于看透明图
* **导出 SVG**（`src/lib/diagramActions.ts`）：把预览里的 SVG 序列化成独立 .svg 文件（去掉百分比尺寸与 `max-width`，按 viewBox 补固定 width/height + xml 声明），走 Tauri 另存为对话框落盘

### 实现要点 / 踩坑

* **已知限制**：Crepe 里 ` ``` ` 围栏的输入规则由 `code-mirror` 特性提供，而本项目关掉了 `code-mirror: false`，所以**手打 ```mermaid 不会创建代码块**——只能粘贴完整围栏、打开已有 md、或用新增的「插入图表」按钮
* 图表只认 `code_block` 节点且 `language` 为 mermaid/mmd/svg：粘贴裸的 mermaid 源码（不带围栏）只会变成普通文本，不会出图
* widget 是命令式 DOM，用不了 React 组件：图标内联 lucide path；「编辑源码」按钮通过冒泡的 `diagram-edit-request` 自定义事件把请求交给插件的 `view()` 钩子处理
* 全屏查看器与编辑器的通信走 `document` 上的 `marknote:diagram-zoom` 自定义事件（App 监听后渲染 `<DiagramViewer />`），避免把 ProseMirror 实例拖进 React 依赖
* 导出 SVG 复用了通用的 `save_file_as` Rust 命令（可指定默认文件名/标题/扩展名过滤），原 `save_file_dialog` 的过滤器是写死 Markdown 的

## v1.6.0 更新内容（2026-09-04）

### 新增

* **表格边缘控件**（`TableControls.tsx`）：鼠标移到表格上/边缘时，右缘浮出「+」（在悬停行下方插行）、下缘浮出「+」（在悬停列右侧插列）；左上角手柄打开菜单（上/下插行、左/右插列、删行/删列/删表）。实现为编辑器上方的绝对定位覆盖层（0×0 盒子 + 内容坐标），通过 `view.nodeDOM` 把 DOM 表格映射回文档位置，`EditorHandle.runTableOp(op, index, tablePos)` 执行 prosemirror-tables 命令
* **Mermaid / SVG 图表**（`src/lib/diagram.ts` + `diagramPlugin.ts`）：```mermaid 与 ```svg 代码块就地渲染成图；点击图表 → 光标进入代码块编辑源码，移开光标恢复图形。用 decoration 隐藏代码块 + widget 承载渲染结果，不改 schema、不破坏序列化往返。mermaid 动态 import（独立 chunk ~3.3MB，按需加载不影响冷启动），按（主题, 源码）缓存渲染结果；导出 HTML/PDF 时 `prepareDiagrams` 预渲染并以内联 SVG 写入
* **显示模式切换**：标签栏最右上角新按钮，窄栏（固定 860px 居中，默认）/ 宽栏（正文铺满窗口）两种模式切换，写入 localStorage（`marknote-width-mode`）跨启动保持

### 实现要点 / 踩坑

* 表格控件坐标：`TableMap.map` 的值是**相对表格内容起点**的偏移（tablePos + 1 起算），单元格文档位置 = tablePos + 1 + map[i]，+1 进入单元格
* 指针移出表格外（去点边缘按钮 / 手柄）时沿用最后悬停的行列索引——否则一碰手柄 rowIndex 就跳回 0（表头），菜单操作目标全错
* 表头行（index 0）禁止删除（UI disabled + runTableOpImpl 双保险）：删掉 table_header_row 后文档不再是合法 GFM 结构，会被自动修复机制搅乱（实证：删表头 → 幻影加行 / 表头单元格消失）
* prosemirror-tables 此版本只导出底层 `removeRow/removeColumn(tr, rect)`，state 级命令是 `deleteRow/deleteColumn(state, dispatch)`，基于 selectedRect（光标所在单元格的 1×1 矩形）
* Crepe 表格块自带一个隐藏的 `drag-preview` 空 `<table>` 模板，表格控件的 querySelectorAll 必须排除（`.closest('.drag-preview')`），否则干扰命中判定
* diagram 插件的 widget 用 `side: -1`（作为 `<pre>` 的前置兄弟插入）——默认 side 会被塞进 `display:none` 的代码块里一起隐藏
* mermaid 渲染的 SVG 带 inline `background-color`，CSS `background: transparent !important` 覆盖，交给容器背景适配暗色主题
* dev 模式在 `window.__marknoteEditor` 暴露 getMarkdown / getView / runTableOp，供自动化测试直读文档真相

### 依赖

* 新增 `mermaid@11.17.2`（动态 import；注意本机 npm 走 WorkBuddy 的 safe-delete shim 批量删目录会超时，安装时清空 NODE_OPTIONS 绕过）

## v1.5.0 更新内容（2026-08-22）

### 新增

* 工具栏"插入表格"按钮：对话框输入 X 行 X 列（默认 3×3，首行为表头），调用 Milkdown `insertTableCommand`；仅 WYSIWYG 模式可用（与其他插入按钮一致）
* 状态栏显示鼠标选中区域的词数（`已选: X 词`，选中时出现，复用 countStats 统计口径；WYSIWYG 走 `document selectionchange`，源码模式走 textarea selectionStart/End）
* 标签栏滚轮切换标签页（下滚下一个/上滚上一个，两端夹紧，150ms 节流；切换时 active 标签自动 scrollIntoView）

### 改进

* 关闭所有标签页后进入空状态（不再自动新建 Untitled 标签），Ctrl+N/Ctrl+O/＋按钮均可恢复
* 删除标签栏上下滑动的纵向滚动条（`overflow-x: auto` 使 overflow-y 计算为 auto + active 标签 1px 下探溢出所致；`::-webkit-scrollbar { display: none }` 修复，不可用 overflow-y: hidden——会裁掉 1px 衔接效果）
* 界面文案全面中文化：工具栏 18 个 tooltip、标签栏 title、导出菜单、关闭确认框、链接/图片输入提示、拖放提示、关于框、源码模式 placeholder；未保存标签兜底名 Untitled → 未命名

### 空状态实现要点（GUI 测试中发现并修复的两处崩溃）

* `useState` 初始值参数每次渲染都会求值：`useState(tabs[0].id)` 在 tabs 为空时崩溃，须写 `tabs[0]?.id ?? ''`
* effect 依赖数组同样每次渲染求值：`[editorReady, activeTab.viewMode]` 须写 `activeTab?.viewMode`（body 有守卫但依赖数组没有）

### 修复

* 重复打开同一文件不断新建标签页：`file-opened` 事件（资源管理器双击同一 .md）直达 `loadFile`，而 `loadFile` 缺少已打开判断。去重逻辑下沉到 `loadFile` 入口（已打开则切换到对应标签），统一覆盖所有打开路径（工具栏打开/侧边栏/拖放此前各自去重，现冗余但无害）

## v1.4.2 更新内容（2026-08-16）

### 修复（编辑器初始化崩溃，4 个表象同一根因）

* **根因**：`$remark` 的 `initialOptions` 缺省为 `{}`，`remark-frontmatter` 收到 `{}` 抛 `Missing type in matter`，整个编辑器初始化被杀死 → 页面永远停留在即时预览。表象：表格显示为原始管道符（预览不支持表格）、代码块行间有空行（预览段落正则把 pre 内部行包了 `<p>`）、源码模式打不开（toggle 调 getMarkdown 抛异常）。修复：`$remark('remarkFrontmatter', () => frontmatter, 'yaml')` 显式传 options
* markdownToHtml 重写为多行结构安全版：代码块先提取为占位符再跑行级正则（此前代码里的 `# 注释` 会变成标题、内部行被 `<p>` 切碎——影响即时预览和导出 HTML/PDF）；支持未闭合代码块（延伸至文件末尾，与 GFM 一致）
* markdownToHtml 新增 GFM 表格支持（表头/分隔行/数据行 → table，单元格内联格式照常），预览与导出不再是原始管道符

### 改进（参考 MarkText 排版指标微调）

* 代码块去边框、浅底圆角（MarkText/Typora 风格），行高 1.55
* 表格单元格 padding 8px 16px（GitHub/Typora 标准）
* MarkText 参考指标（从其 app.asar 提取）：栏宽 750px / 正文 rgba(0,0,0,.7) / 代码块底 rgba(0,0,0,.03)；本版保留 860px 栏宽（对标 Typora）

### 调试设施（已验证后移除）

* 临时 vite 测试页 + headless Chrome（puppeteer-core 装在系统临时目录，未进项目依赖）复现并验证：编辑器 6 表格块/14 代码块/1 frontmatter 面板渲染正常，getMarkdown 回写 frontmatter 逐字节正确；预览/导出路径表格数与编辑器一致

## v1.4.1 更新内容（2026-08-15）

### 修复

* 打开含 YAML frontmatter 的文件（如 skills.md），开头元数据被渲染成巨大加粗标题：根因是 CommonMark 把 `---` 结束分隔线 + 前面的 `name:`/`description:` 行当 Setext 二级标题解析。修复：引入 `remark-frontmatter` + 自定义 Milkdown `frontmatter` 节点（atom，等宽面板渲染，对标 Typora/MarkText）；WYSIWYG 中只读，源码模式可编辑；序列化回写与原文逐字节一致（remark 侧已验证 round-trip）
* 即时预览与导出的 markdownToHtml 同样识别 frontmatter，渲染为面板而非 hr+段落

### 依赖

* 新增 `remark-frontmatter@5`（与 Milkdown 的 unified 11 / remark-parse 11 兼容）

## v1.4.0 更新内容（2026-08-15）

### 修复

* Ctrl+滚轮缩放只影响局部元素、重启后失效：根因是 Crepe `reset.css` 把 h1-h6/p 字号写死为 px（h1=42px、p=16px），且 Editor 动态导入导致 Crepe CSS 加载在 App.css 之后，同优先级下我们的 em 覆盖失效。修复：编辑器排版选择器统一加 `.editor-wrapper` 前缀（优先级 0-3-1 > Crepe 0-2-1，与加载顺序无关），全部字号改为基于 `--editor-font-size` 的 em 体系，整页等比缩放；字号写入 localStorage（`marknote-font-size`），重启自动恢复
* 打开以标题开头的文件（如 SKILL.md）首行显示过大：同一根因，h1 被渲染成 42px 而非设计的 2em(32px)
* 即时预览与编辑器排版指标不一致（预览 800px 栏 vs 编辑器 120px 左右 padding），编辑器就绪瞬间版面跳动：统一为 860px 栏宽 + `32px 48px 96px` padding，切换零跳动

### 改进

* 对标 Typora 全面重排文档排版：标题阶梯 2/1.5/1.25/1.1/1/0.9em + 字重 600（h1/h2 带下边框，h6 灰色）、正文行高 1.75、段落间距 0.55em、列表缩进 1.75em、引用竖条 + 灰字、行内代码浅底圆角、代码块 8px 圆角 + 细边框、表格 0.95em + 表头底色、链接去下划线（hover 显示）、图片圆角、accent 色光标与 checkbox
* 预览与编辑器共用同一段排版 CSS（`.content-preview` 与 `.editor-wrapper .milkdown .ProseMirror` 双选择器），单一来源保证一致
* 导出 HTML/PDF 的 CSS 与编辑器排版同步
* 字体栈收敛为 CSS 变量：`--font-body` / `--font-title`（保留霞鹜文楷标题）/ `--font-code`

## v1.3.0 更新内容（2026-07-24）

### 修复

* 导出 PDF：临时 HTML 加入 `window.onload → window.print()` 自动触发打印对话框，并保留可见「打印 / 另存为 PDF」按钮作为兜底；前端导出失败时弹窗提示而非静默吞错
* 首次安装启动不显示窗口：`tauri.conf.json` 显式 `visible: true` + `setup` 中调用 `restore_main_window()`（show + unminimize + set_focus）
* 新打开文件误报已修改状态：编辑器 ready 后用 `editorReadyAtRef` 时间戳做 500ms 宽限期，吸收 Milkdown 初始化期虚假 `markdownUpdated` 回调，消除「未修改却提示保存」的不一致
* 最小化时双击文件不弹窗：单实例回调改用统一的 `restore_main_window()`（先 `show()` 再 `unminimize()` + `set_focus()`），可靠恢复

### 新增

* **Ctrl + 滚轮缩放字体**（10–32px），通过 CSS 变量 `--editor-font-size` 同步作用于 Milkdown 编辑器、内容预览、源码视图；状态栏显示当前字号
* **标签页右键菜单**：打开所在文件夹（Rust `open_in_folder` 命令，Windows `explorer /select`）/ 复制文件路径 / 关闭标签页
* **.txt 文件支持**：`list_dir_files`、文件关联、单实例回调、CLI 启动参数均识别 `.txt`

### 改进

* Rust 抽出 `restore_main_window()` 统一窗口恢复逻辑
* 版本号对齐：`package.json` / `Cargo.toml` / `tauri.conf.json` / `Toolbar.tsx` 统一为 1.3.0

## v1.2.5 更新内容（2026-06-15）

### 修复

* 软件最小化时双击 .md 文件，窗口不再保持最小化，自动恢复并聚焦（单实例回调中加 `unminimize()` + `set_focus()`）
* 标签栏溢出时，鼠标滚轮可水平滚动（`onWheel` 将 `deltaY` 映射到 `scrollLeft`）
* `file-opened` 监听器 cleanup 竞态条件修复（`cancelled` 标志位 + 直接存 unlisten 函数）

### 改进

* 构建产物自动同步脚本 `scripts/copy-release.mjs`：从 `package.json` 读取版本号，清理旧文件后只复制当前版本
* 版本号对齐：`package.json` / `Cargo.toml` / `tauri.conf.json` / `Toolbar.tsx` 统一为 1.2.5

## v1.2.4 更新内容（2026-06-07）

### 新增

* 单实例插件：软件已运行时双击 .md 文件直接在新标签页打开，不再弹出对话框
* 构建产物自动同步到 `/release` 目录（安装包 + portable exe）

### 修复

* 源码模式编辑后切换到展示模式，编辑内容丢失（未同步 sourceContent → content）
* 双击 .md 文件启动时不再出现多余的 Untitled 标签页
* WebView2 安装失败（embedBootstrapper 国内网络下载失败 → offlineInstaller 离线安装）
* `***` 水平线后文字显示过大（markdownToHtml 正则缺失 `***`/`___` 匹配 + Milkdown 标题字号对齐 Typora）

### 改进

* 关于对话框：居中显示 + 入场缩放动画 + 背景模糊 + 蓝色微光阴影 + 版本号 pill 标签

## v1.2.3 更新内容（2026-06-02）

### 修复

* 文件关联竞态条件：`emit('frontend-ready')` 改为 await `listen('file-opened')` 后再发出，确保监听器先注册再通知 Rust

* PDF 导出无反应：`window.open(blobUrl)` 方案在 Tauri v2 中不可用，改为 Rust `export_pdf` 命令 → 写入临时 HTML → `open::that` 默认浏览器打开

### 新增

* 状态栏显示启动时间：极简实现，`index.html` 记录 `window.__appStart`，`StatusBar` 读取并显示 "软件启动时间：XXms"

### 改进

* 关于对话框版本号更新为 v1.2.3，作者改为 "作者：FZ"，新增 "联系邮箱：fung9108@163.com"，优化排版

* Cargo.toml 版本对齐为 1.2.2

## v1.2.2 更新内容（2026-06-02）

### 修复

* os error 5 构建失败：旧 marknote.exe 进程未退出导致无法覆盖写入，构建前自动杀进程

* 文件关联 500ms 固定延迟改为事件握手：前端就绪后 emit `frontend-ready`，Rust 收到后才发送 `file-opened`，避免过早或过晚触发

### 改进

* Editor 懒加载：`import('./components/Editor')` 动态加载，Milkdown 1.1MB 不再阻塞首屏

* Milkdown chunk 策略：从共享 vendor chunk 移除，随 Editor 异步加载

### 清理

* 移除启动计时调试代码：状态栏橙色文字、Rust `log_timing` 系列、`performance.mark` 打点

## v1.2.1 更新内容（2026-06-02）

### 新增

* 浏览器式标签页（替换标题栏，支持新建/切换/关闭/未保存确认）

* 编辑器即时内容预览（Milkdown 初始化期间先用 HTML 渲染显示内容，就绪后无缝切换为 WYSIWYG 编辑器）

### 修复

* 导出下拉菜单被 toolbar overflow-x: auto 裁剪导致不可见

* 拖拽文件改为在当前窗口新开标签页（不再开新窗口）

* 新打开文件误报未保存状态（Milkdown 初始化回调跳过 isDirty 标记）

### 改进

* Ctrl+N/Ctrl+O/侧边栏点击均打开新标签页

* 侧边栏点击已打开文件时切换到对应标签

* 关闭最后一个标签页自动新建 Untitled 标签

* 关闭有未保存修改的标签弹出确认对话框（保存/不保存/取消）

* 启动优化：编辑器初始化期间零状态更新（justLoadedRef），避免重渲染风暴

## v1.2.0 更新内容（2026-06-02）

### 修复

* 文件关联后双击 .md 文件打开显示初始界面 → 注册 fileAssociations + CLI 参数检测 + file-opened 事件

### 新增

* 自动保存（3 分钟间隔，仅已保存文件，静默保存）

* 字数统计状态栏（右下角，字符 + 词数，中文按字符计）

* 导出 HTML（完整 HTML 文件 + 样式）

* 导出 PDF（渲染 HTML 后调用 window\.print()）

* 侧边栏（可折叠，当前目录文件列表 / 最近打开文件）

### 改进

* 启动优化：代码分割（react 182KB / milkdown 1.4MB / lucide 14KB / 主 chunk 37KB）

* 应用图标更新（marknote\_v1.2\_fix.png）

* 工具栏新增侧边栏切换和导出下拉菜单

## v1.1.0 更新内容（2026-06-01）

### 修复

* 切换日间模式后编辑区域仍为深色 → 添加显式 `[data-theme='light']` Milkdown CSS 变量覆盖

* 不支持文件拖拽 → Tauri v2 `onDragDropEvent` 实现，拖拽文件在新窗口打开

* 回车后光标消失 → 修复 `key={content}` 导致的编辑器每次输入重建问题

* 默认跟随系统主题 → 改为默认日间模式

### 新增

* 顶部工具栏（文件、格式、标题、块级、插入分组，Lucide 图标，hover tooltip，激活态高亮）

* 源码模式（`Ctrl+/` 切换，textarea 全页编辑，双向内容同步）

* 拖拽文件到新窗口打开（不影响当前编辑内容）

* 关于对话框（工具栏 ⓘ 按钮，显示版本号和作者）

* 表格单元格边框可见（浅色分隔线 + 表头底色）

### UI 改进

* 标题栏精简（文件操作下沉到工具栏，保留主题切换和源码切换）

* Notion/Linear 风格中性配色（灰白底、细边框、低饱和度）

* 禁用 Crepe 所有内置 UI 元素（block-edit、toolbar、top-bar、link-tooltip、list-item 等）

* 中文字体优化（标题：霞鹜文楷/微软雅黑 UI，正文：系统默认）

* 新应用图标（marknote\_v1.1.png）

## v1.0.0 已实现功能

* [x] WYSIWYG Markdown 编辑（Milkdown Crepe）

* [x] 文件打开/保存（系统原生对话框，rfd）

* [x] 亮色/暗色主题切换（手动切换）

* [x] 键盘快捷键（Ctrl+S 保存, Ctrl+O 打开, Ctrl+N 新建）

* [x] 未保存修改提示（标题栏蓝点）

* [x] Windows 安装包（exe + msi）

* [x] 文件关联（.md 双击打开）

* [x] 自动保存（3 分钟间隔）

* [x] 字数统计

* [x] 导出 HTML / PDF

* [x] 侧边栏（目录 / 最近文件）

* [x] 代码分割优化

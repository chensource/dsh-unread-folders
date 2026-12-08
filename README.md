# dsh-unread-folders

DSH 侧边栏插件：在每个工作区文件夹名字后面显示"已完成但还没点开"的会话数量。

## 行为

- 绿色小角标，数字 = 该工作区下 `completionUnread === true` 的会话数（已归档会话不计）。
- 不属于任何工作区的散会话统一记到空 key 上。
- 会话重新进入运行态、或成为当前打开的会话时，计数自动归零（由 core 的 session status 驱动，插件只渲染）。
- 通过 MutationObserver 跟随侧栏 DOM 增删，不需要改 core。

## 会话右键菜单「删除会话」

- 在会话右键菜单最后加一项 **删除会话**（红色，order 700，`ctx.contextMenus.register`）。
- 核心没有删除会话的 API，这一项目前复用 `ctx.uiWorkspace.archiveSession()`：把会话从列表隐藏，文件不动，可从「已归档」恢复。
- 真删除（删目录 + 投影缓存 + 注册表）需要核心提供接口，暂不做。

## 文件夹徽标与「运行中」转圈（0.3.0）

- 文件夹名后缀一个 11px 的转圈环，表示该工作区里有会话正在跑；`prefers-reduced-motion: reduce` 下停转。
- 名字用 `<span class="dsh-unread-folders-name">` 包起来，保证转圈/角标不会被 flex 挤进省略号。

## 有新消息的文件夹自动置顶（0.4.0）

- 工作区从「无未读/未运行」变为「有未读完成会话 或 有会话在运行」时，调核心的 `workspaces.insertBefore()` 把它移到最上面（与拖拽排序同一个接口，顺序持久化到 `~/.dsh/storages/workspace.json`）。
- 一直活跃的文件夹不会每轮重复上移；会话结束、未读清掉后解除标记，下次再有消息才重新置顶。
- 首次挂载以当前活跃集合为基线，刷新后不会整列乱跳。

## 会话右键菜单「移动到文件夹」（0.5.0）

- 核心不允许把会话挪到别的工作区：会话归属由它的工作目录决定（`attachSession` 校验 `header.cwd === workspace.path`），`workspace/insertSessionBefore` 也只能在本工作区内排序。
- 所以这里做成「在新文件夹继续」：右键 → **移动到文件夹** → 选目标文件夹 → `session/create({ workspaceId })` 新开一个会话，再用 `session/prompt` 把原会话最近的消息（最多 16 条文本，截断到 6000 字符）作为交接文本发过去，最后 `uiWorkspace.openSession()` 切到新会话。原会话保留在原文件夹。

## 文件夹右键菜单「置顶文件夹」（0.6.0）

- 文件夹右键 → **置顶文件夹** / **取消置顶**（`ctx.contextMenus.register({ target: 'workspace' })`）。
- 置顶名单存在 `localStorage['dsh-unread-folders.pins']`；置顶时调 `workspaces.insertBefore(id, 第一个非置顶工作区)`，把文件夹挪到置顶块末尾，顺序持久化到核心 registry。
- 名字后面挂一个小标签「置顶」（`.dsh-unread-folders-pin`，半透明描边，9px）。
- 活跃自动置顶只在非置顶块内排序，不会把置顶的文件夹挤下去；置顶的文件夹也不参与自动置顶。

## 目录

| 文件 | 作用 |
| --- | --- |
| `index.js` | host 半边，空实现（纯前端插件） |
| `client.js` | 浏览器半边，`window.__ModuleLoader__.load` 注册；读取 `useWorkspaces` / `useSessionStatus`，在 `sidebar.footer.action` 槽位挂一个只渲染角标的组件；另注册会话右键菜单「删除会话」 |
| `cordis.patch.yml` | bundle 声明（`insert` 一个 id 为 `dsh-unread-folders` 的条目） |
| `package.json` | `dsh.client.platform=web`、`immediately=true`、依赖的 client 包 inject 列表 |
| `locale/`、`icon.svg` | 插件页文案与图标 |

无构建步骤：`exports["./client"]` 直接指向源码 `client.js`（与同仓库的 `dsh-process-todo` 一致）。

## 安装（profile 侧）

`~/.dsh/profiles/desktop/package.json`：

```json
"dependencies": { "@local/dsh-unread-folders": "link:D:/Source/erp_sourcecode/devtools/dsh-unread-folders" },
"dsh": { "profile": { "bundles": [ "...", "@local/dsh-unread-folders" ] } }
```

再在 `~/.dsh/profiles/desktop/node_modules/@local/` 下建同名 junction 指向本目录，重启 DSH 生效。

注意：`super-injector` 的 `dev_inject_plugin` 会要求存在 `lib/client.js`（脚手架约定），本插件的 client 在根目录，会被它误拦；走 profile bundles + 重启即可。

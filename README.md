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

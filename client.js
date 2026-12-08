window.__ModuleLoader__.load({
  id: '@local/dsh-unread-folders',
  factory(require) {
    const React = require('react')
    const { useLayoutEffect } = React

    const STYLE_ID = 'dsh-unread-folders-style'
    let latest = { counts: new Map(), running: new Set(), runningCounts: new Map() }

    // 「置顶文件夹」：核心没有工作区置顶接口，这里把置顶名单存在 localStorage，
    // 用 workspace/insertBefore 把文件夹挪到置顶块末尾，并在名字后面挂一个「置顶」标签。
    const PIN_KEY = 'dsh-unread-folders.pins'
    let pinned = readPins()
    function readPins() {
      try {
        const raw = window.localStorage.getItem(PIN_KEY)
        const list = raw ? JSON.parse(raw) : []
        return Array.isArray(list) ? list.map(String) : []
      } catch {
        return []
      }
    }
    function writePins(list) {
      try { window.localStorage.setItem(PIN_KEY, JSON.stringify(list)) } catch { /* 隐私模式忽略 */ }
    }
    function isPinned(id) {
      return pinned.includes(String(id))
    }

    // 「有新消息的文件夹置顶」：记录上一轮活跃集合，只对「刚变活跃」的工作区做一次上移，
    // 顺序写入核心的 workspace registry（与拖拽排序同一个接口），刷新后依然有效。
    let pluginCtx = null
    let lastOrder = []
    let lastItems = []
    let prevActive = null
    let promoteQueue = []
    let promoting = false
    const promoted = new Set()

    function workspaceService() {
      const read = (host) => {
        try {
          const value = host && typeof host.get === 'function' ? host.get('workspaces') : undefined
          return value && typeof value.insertBefore === 'function' ? value : undefined
        } catch {
          return undefined
        }
      }
      return read(pluginCtx) || read(pluginCtx && pluginCtx.reflect) || null
    }

    function pumpPromotions() {
      if (promoting) return
      const service = workspaceService()
      if (!service) return
      while (promoteQueue.length) {
        const id = promoteQueue.shift()
        if (promoted.has(id) || !lastOrder.includes(id)) continue
        const index = lastOrder.indexOf(id)
        if (index <= 0) continue
        promoted.add(id)
        // 置顶块永远在最上面：活跃置顶只能排到置顶块末尾，非置顶的排到第一个非置顶位
        const anchor = lastOrder.find(other => other !== id && !isPinned(other))
          ?? lastOrder.find(other => other !== id)
        if (anchor === undefined) continue
        promoting = true
        Promise.resolve()
          .then(() => service.insertBefore(id, anchor))
          .catch(error => console.warn('[dsh-unread-folders] 置顶失败', error))
          .finally(() => { promoting = false; setTimeout(pumpPromotions, 400) })
        return
      }
    }

    function labelOf(id) {
      const item = (Array.isArray(lastItems) ? lastItems : []).find(entry => String(entry.workspaceId) === String(id))
      if (!item) return ''
      return item.title || baseName(item.path) || ''
    }

    // 置顶：写名单 + 挪到置顶块末尾（第一个非置顶工作区之前），顺序落到核心 registry。
    function setPinned(workspaceId, want) {
      const id = String(workspaceId)
      if (want) {
        if (!pinned.includes(id)) {
          pinned = pinned.concat(id)
          writePins(pinned)
        }
        promoted.delete(id)
        const service = workspaceService()
        const anchor = lastOrder.find(other => other !== id && !isPinned(other))
        if (service && anchor) {
          Promise.resolve()
            .then(() => service.insertBefore(id, anchor))
            .catch(error => console.warn('[dsh-unread-folders] 置顶失败', error))
            .finally(() => paint(latest))
        } else {
          paint(latest)
        }
        const label = labelOf(id)
        toast(label ? '已置顶「' + label + '」' : '已置顶')
      } else {
        pinned = pinned.filter(other => other !== id)
        writePins(pinned)
        paint(latest)
        toast('已取消置顶')
      }
    }

    function orderByActivity(workspaces, state) {
      const items = Array.isArray(workspaces?.items) ? workspaces.items : []
      lastItems = items
      lastOrder = items.map(item => String(item.workspaceId))
      const active = new Set()
      state.running.forEach(id => { if (id) active.add(id) })
      state.counts.forEach((_count, id) => { if (id) active.add(id) })
      for (const id of [...promoted]) if (!active.has(id)) promoted.delete(id)
      if (prevActive === null) {
        prevActive = active
        return
      }
      const fresh = []
      for (const id of lastOrder) {
        if (active.has(id) && !prevActive.has(id) && !promoted.has(id) && !isPinned(id)) fresh.push(id)
      }
      prevActive = active
      if (!fresh.length) return
      promoteQueue = fresh
      pumpPromotions()
    }

    // 「移动到文件夹」：核心里会话的归属就是它的工作目录，没有跨工作区搬移的接口
    // （attachSession 会校验会话 header.cwd === 工作区路径，insertSessionBefore 只在本工作区内排序）。
    // 所以这里做的是：在目标文件夹新开一个会话，把原会话最近的对话作为交接文本发过去，原会话保留。
    function remoteSession() {
      const candidates = []
      try { if (pluginCtx && typeof pluginCtx.get === 'function') candidates.push(pluginCtx.get('remote.session')) } catch { /* 未注册 */ }
      try { if (pluginCtx && pluginCtx.remote) candidates.push(pluginCtx.remote.session) } catch { /* 未注入 */ }
      for (const session of candidates) {
        if (session && typeof session.create === 'function' && typeof session.prompt === 'function') return session
      }
      return null
    }

    function uuid() {
      try { return crypto.randomUUID() } catch { return 'move-' + Date.now() + '-' + Math.random().toString(16).slice(2) }
    }

    function timeZone() {
      try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return undefined }
    }

    function baseName(path) {
      const parts = String(path || '').split(/[\\/]+/).filter(Boolean)
      return parts.length ? parts[parts.length - 1] : ''
    }

    function messageBlocks(data) {
      if (!data || typeof data !== 'object') return []
      if (Array.isArray(data.content)) return data.content
      if (data.message && Array.isArray(data.message.content)) return data.message.content
      return []
    }

    function excerptOf(records) {
      const rows = []
      for (const record of Array.isArray(records) ? records : []) {
        const event = record && record.event
        if (!event) continue
        const who = event.type === 'user/message' ? '用户'
          : event.type === 'assistant/message' ? '助手'
          : null
        if (!who) continue
        const text = messageBlocks(event.data)
          .filter(block => block && block.type === 'text' && typeof block.text === 'string')
          .map(block => block.text.trim())
          .filter(Boolean)
          .join('\n')
        if (text) rows.push(who + '：' + text)
      }
      const joined = rows.join('\n\n')
      return joined.length > 6000 ? '…（前面省略）\n' + joined.slice(joined.length - 6000) : joined
    }

    async function buildHandoff(sessionId, workspace) {
      const own = lastItems.find(item => (item.sessionIds ?? []).includes(sessionId))
      let excerpt = ''
      const session = remoteSession()
      if (session && typeof session.page === 'function') {
        try {
          const page = await session.page({ address: { kind: 'session', sessionId }, maxMessages: 16 })
          if (page && page.ok === true) excerpt = excerptOf(page.value && page.value.records)
        } catch (error) {
          console.warn('[dsh-unread-folders] 读取原会话失败', error)
        }
      }
      const lines = ['【换文件夹交接】', '原会话 id：' + sessionId]
      if (own && own.title) lines.push('原会话标题：' + own.title)
      if (own && own.path) lines.push('原工作目录：' + own.path)
      lines.push('新工作目录：' + (workspace.path || ''))
      lines.push('')
      lines.push(excerpt || '（原会话最近的消息没读到，只有上面的信息）')
      lines.push('')
      lines.push('请接着上面的工作继续。原会话还留在原来的文件夹，需要对照细节可以回去看。')
      return lines.join('\n')
    }

    function toast(message, bad) {
      try {
        const node = document.createElement('div')
        node.textContent = message
        node.style.cssText = [
          'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483000',
          'max-width:360px', 'padding:8px 12px', 'border-radius:8px',
          'font-size:12px', 'line-height:18px', 'box-shadow:0 6px 24px rgba(0,0,0,.35)',
          bad ? 'background:#43212a;color:#ffb4c0' : 'background:#1d2b24;color:#a7f3c9',
        ].join(';')
        document.body.appendChild(node)
        setTimeout(() => node.remove(), bad ? 6000 : 3000)
      } catch { /* 静默 */ }
    }

    function failureText(result) {
      const error = result && result.error
      if (!error) return '未知错误'
      return [error.code, error.message].filter(Boolean).join(': ') || '未知错误'
    }

    async function moveToFolder(sessionId, workspace) {
      const session = remoteSession()
      if (!session) { toast('会话服务不可用，移动失败', true); return }
      const handoff = await buildHandoff(sessionId, workspace)
      const created = await session.create({ workspaceId: workspace.workspaceId })
      if (!created || created.ok !== true) { toast('新建会话失败 — ' + failureText(created), true); return }
      const newId = created.value && created.value.sessionId
      if (!newId) { toast('新建会话没有返回 id，移动失败', true); return }
      const sent = await session.prompt({
        requestId: uuid(),
        sessionId: newId,
        mode: 'queue',
        content: [{ type: 'text', text: handoff }],
        clientTimeZone: timeZone(),
      })
      if (!sent || sent.ok !== true) { toast('交接消息发送失败 — ' + failureText(sent), true); return }
      const label = workspace.title || baseName(workspace.path) || '目标文件夹'
      toast('已在「' + label + '」新开会话继续')
      try {
        if (pluginCtx.uiWorkspace && typeof pluginCtx.uiWorkspace.openSession === 'function') {
          pluginCtx.uiWorkspace.openSession(newId)
        }
      } catch (error) {
        console.warn('[dsh-unread-folders] 打开新会话失败', error)
      }
    }

    function snapshot(workspaces, status) {
      const counts = new Map()
      const running = new Set()
      const runningCounts = new Map()
      const seen = new Set()
      const archived = new Set(workspaces?.archivedSessionIds ?? [])
      const items = Array.isArray(workspaces?.items) ? workspaces.items : []
      for (const workspace of items) {
        let count = 0
        let busy = false
        let busyCount = 0
        for (const id of workspace.sessionIds ?? []) {
          if (archived.has(id)) continue
          const value = status?.get(id)
          if (!value) continue
          if (value.running === true) {
            seen.add(id)
            busy = true
            busyCount += 1
            continue
          }
          if (value.completionUnread === true) {
            seen.add(id)
            count += 1
          }
        }
        if (count > 0) counts.set(String(workspace.workspaceId), count)
        if (busy) running.add(String(workspace.workspaceId))
        if (busyCount > 0) runningCounts.set(String(workspace.workspaceId), busyCount)
      }
      let loose = 0
      let looseBusy = false
      let looseBusyCount = 0
      if (status && typeof status.forEach === 'function') {
        status.forEach((value, id) => {
          if (seen.has(id) || archived.has(id)) return
          if (value?.running === true) {
            looseBusy = true
            looseBusyCount += 1
          } else if (value?.completionUnread === true) loose += 1
        })
      }
      if (loose > 0) counts.set('', loose)
      if (looseBusy) running.set('', true)
      if (looseBusyCount > 0) runningCounts.set('', looseBusyCount)
      return { counts, running, runningCounts }
    }

    function parts(row) {
      const title = row.querySelector(':scope > [class*="projectText"] > [class*="title"]')
      const host = title || row
      let name = host.querySelector(':scope > .dsh-unread-folders-name')
      if (title && !name) {
        name = document.createElement('span')
        name.className = 'dsh-unread-folders-name'
        while (title.firstChild) name.appendChild(title.firstChild)
        title.appendChild(name)
      }
      let pin = host.querySelector(':scope > .dsh-unread-folders-pin')
      if (!pin) {
        pin = document.createElement('span')
        pin.className = 'dsh-unread-folders-pin'
        pin.textContent = '置顶'
        pin.title = '已置顶，右键可取消置顶'
      }
      let spin = host.querySelector(':scope > .dsh-unread-folders-spin')
      if (!spin) {
        spin = document.createElement('span')
        spin.className = 'dsh-unread-folders-spin'
        spin.setAttribute('aria-hidden', 'true')
        spin.title = '这个文件夹里有会话正在运行'
      }
      let badge = host.querySelector(':scope > .dsh-unread-folders-badge')
      if (!badge) {
        badge = document.createElement('span')
        badge.className = 'dsh-unread-folders-badge'
      }
      if (title) {
        const last = title.lastElementChild
        const prev = last ? last.previousElementSibling : null
        const prev2 = prev ? prev.previousElementSibling : null
        if (last !== badge || prev !== spin || prev2 !== pin) {
          title.appendChild(pin)
          title.appendChild(spin)
          title.appendChild(badge)
        }
      }
      return { pin, spin, badge }
    }

    function paint(state) {
      latest = state
      const rows = document.querySelectorAll('[data-row-key^="workspace:"]')
      const used = new Set()
      rows.forEach(row => {
        const key = row.getAttribute('data-row-key').slice('workspace:'.length)
        const count = state.counts.get(key) || 0
        const busyCount = state.runningCounts?.get(key) || 0
        const { pin, spin, badge } = parts(row)
        used.add(pin)
        used.add(spin)
        used.add(badge)
        pin.hidden = !isPinned(key)
        spin.hidden = busyCount === 0
        if (busyCount > 0) spin.title = '这个文件夹里有 ' + busyCount + ' 个会话正在运行'
        if (count > 0) {
          badge.textContent = String(count)
          badge.hidden = false
          badge.title = '还有 ' + count + ' 个完成会话没点开'
        } else {
          badge.textContent = ''
          badge.hidden = true
          badge.removeAttribute('title')
        }
      })
      document.querySelectorAll('.dsh-unread-folders-pin').forEach(node => {
        if (!used.has(node)) node.remove()
      })
      document.querySelectorAll('.dsh-unread-folders-spin').forEach(node => {
        if (!used.has(node)) node.remove()
      })
      document.querySelectorAll('.dsh-unread-folders-badge').forEach(badge => {
        if (!used.has(badge)) badge.remove()
      })
    }

    function BadgeSource(props) {
      const workspaces = props.useWorkspaces ? props.useWorkspaces(value => value) : undefined
      const status = props.useSessionStatus ? props.useSessionStatus(value => value) : undefined
      useLayoutEffect(() => {
        const state = snapshot(workspaces, status)
        paint(state)
        orderByActivity(workspaces, state)
      })
      return null
    }

    return {
      inject: ['slots', 'uiWorkspace', 'contextMenus', 'remote'],
      apply(ctx) {
        pluginCtx = ctx
        ctx.effect(() => {
          if (!document.getElementById(STYLE_ID)) {
            const style = document.createElement('style')
            style.id = STYLE_ID
            style.textContent = [
              '[data-row-key^="workspace:"] > [class*="projectText"] > [class*="title"] {',
              '  display: flex;',
              '  align-items: center;',
              '}',
              '.dsh-unread-folders-name {',
              '  min-width: 0;',
              '  overflow: hidden;',
              '  text-overflow: ellipsis;',
              '}',
              '.dsh-unread-folders-badge {',
              '  flex: none;',
              '  margin-left: 6px;',
              '  min-width: 16px;',
              '  height: 16px;',
              '  padding: 0 4px;',
              '  border-radius: 8px;',
              '  background: var(--dsw-alias-state-business-primary, #3dd68c);',
              '  color: #102117;',
              '  font-size: 11px;',
              '  font-weight: 600;',
              '  line-height: 16px;',
              '  text-align: center;',
              '  font-variant-numeric: tabular-nums;',
              '}',
              '.dsh-unread-folders-badge[hidden] { display: none !important; }',
              '.dsh-unread-folders-pin {',
              '  flex: none;',
              '  margin-left: 6px;',
              '  padding: 0 4px;',
              '  height: 14px;',
              '  box-sizing: border-box;',
              '  border: 1px solid currentColor;',
              '  border-radius: 3px;',
              '  font-size: 9px;',
              '  line-height: 12px;',
              '  letter-spacing: 0.5px;',
              '  opacity: 0.55;',
              '  white-space: nowrap;',
              '}',
              '.dsh-unread-folders-pin[hidden] { display: none !important; }',
              '.dsh-unread-folders-spin {',
              '  flex: none;',
              '  width: 11px;',
              '  height: 11px;',
              '  margin-left: 6px;',
              '  box-sizing: border-box;',
              '  border-radius: 50%;',
              '  border: 1.5px solid currentColor;',
              '  border-right-color: transparent;',
              '  opacity: 0.75;',
              '  animation: dsh-unread-folders-spin 0.8s linear infinite;',
              '}',
              '.dsh-unread-folders-spin[hidden] { display: none !important; }',
              '@keyframes dsh-unread-folders-spin {',
              '  to { transform: rotate(360deg); }',
              '}',
              '@media (prefers-reduced-motion: reduce) {',
              '  .dsh-unread-folders-spin { animation: none; }',
              '}',
            ].join('\n')
            document.head.appendChild(style)
          }
          return () => {
            document.getElementById(STYLE_ID)?.remove()
            document.querySelectorAll('.dsh-unread-folders-badge').forEach(node => node.remove())
            document.querySelectorAll('.dsh-unread-folders-pin').forEach(node => node.remove())
            document.querySelectorAll('.dsh-unread-folders-spin').forEach(node => node.remove())
            document.querySelectorAll('.dsh-unread-folders-name').forEach(name => {
              const parent = name.parentElement
              if (!parent) return
              while (name.firstChild) parent.insertBefore(name.firstChild, name)
              name.remove()
            })
          }
        })

        const root = document.body
        const observer = new MutationObserver(records => {
          const relevant = records.some(record => {
            if (record.target instanceof Element && record.target.closest('.dsh-unread-folders-badge')) return false
            const nodes = [...record.addedNodes, ...record.removedNodes]
            return nodes.some(node => node instanceof Element
              && (node.matches('[data-row-key^="workspace:"]') || node.querySelector('[data-row-key^="workspace:"]')))
          })
          if (relevant) paint(latest)
        })
        observer.observe(root, { childList: true, subtree: true })
        ctx.effect(() => () => observer.disconnect())

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'dsh-unread-folders',
          order: 20,
        }, BadgeSource))

        // 「删除会话」菜单项：核心没有删除接口，这里复用归档把会话从列表隐藏，可从「已归档」恢复。
        ctx.effect(() => ctx.contextMenus.register({
          id: 'unread-folders.delete',
          target: 'session',
          order: 700,
          resolve: target => [{
            id: 'delete',
            label: '删除会话',
            icon: { key: 'workspace.delete' },
            danger: true,
            separatorBefore: true,
            failureLabel: '删除会话失败',
            run: () => ctx.uiWorkspace.archiveSession(target.sessionId),
          }],
        }), 'dsh-unread-folders: delete menu')

        // 「移动到文件夹」菜单项：核心没有跨工作区搬会话的能力（归属由 cwd 决定），
        // 这里做成「在目标文件夹新开会话 + 交接原会话最近的对话」，原会话保留在原文件夹。
        ctx.effect(() => ctx.contextMenus.register({
          id: 'unread-folders.move',
          target: 'session',
          order: 690,
          resolve: target => {
            if (!target || !target.sessionId) return []
            const items = Array.isArray(lastItems) ? lastItems : []
            const own = items.find(item => (item.sessionIds ?? []).includes(target.sessionId))
            const choices = items
              .filter(item => item && item.workspaceId !== (own && own.workspaceId))
              .slice(0, 24)
            if (!choices.length) return []
            return [{
              id: 'move',
              label: '移动到文件夹',
              separatorBefore: true,
              children: choices.map(item => ({
                id: 'move-' + item.workspaceId,
                label: item.title || baseName(item.path) || item.workspaceId,
                run: () => moveToFolder(target.sessionId, item),
              })),
            }]
          },
        }), 'dsh-unread-folders: move menu')

        // 「置顶文件夹」菜单项：核心没有工作区置顶接口，这里用置顶名单（localStorage）
        // + workspace/insertBefore 把文件夹挪到置顶块末尾，名字后挂「置顶」标签；
        // 活跃自动置顶只在非置顶块内排序，不会把置顶的挤下去。
        ctx.effect(() => ctx.contextMenus.register({
          id: 'unread-folders.pin',
          target: 'workspace',
          order: 250,
          resolve: target => {
            const raw = target && (target.workspaceId ?? (target.value && target.value.workspaceId))
            const id = raw === undefined || raw === null ? '' : String(raw)
            if (!id) return []
            const on = isPinned(id)
            return [{
              id: 'toggle-pin',
              label: on ? '取消置顶' : '置顶文件夹',
              icon: { key: on ? 'workspace.unpin' : 'workspace.pin' },
              run: () => setPinned(id, !on),
            }]
          },
        }), 'dsh-unread-folders: pin menu')
      },
    }
  },
})

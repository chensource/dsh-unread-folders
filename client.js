window.__ModuleLoader__.load({
  id: '@local/dsh-unread-folders',
  factory(require) {
    const React = require('react')
    const { useLayoutEffect } = React

    const STYLE_ID = 'dsh-unread-folders-style'
    let latest = { counts: new Map(), running: new Set() }

    // 「有新消息的文件夹置顶」：记录上一轮活跃集合，只对「刚变活跃」的工作区做一次上移，
    // 顺序写入核心的 workspace registry（与拖拽排序同一个接口），刷新后依然有效。
    let pluginCtx = null
    let lastOrder = []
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
        const anchor = lastOrder.find(other => other !== id)
        if (anchor === undefined) continue
        promoting = true
        Promise.resolve()
          .then(() => service.insertBefore(id, anchor))
          .catch(error => console.warn('[dsh-unread-folders] 置顶失败', error))
          .finally(() => { promoting = false; setTimeout(pumpPromotions, 400) })
        return
      }
    }

    function orderByActivity(workspaces, state) {
      const items = Array.isArray(workspaces?.items) ? workspaces.items : []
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
        if (active.has(id) && !prevActive.has(id) && !promoted.has(id)) fresh.push(id)
      }
      prevActive = active
      if (!fresh.length) return
      promoteQueue = fresh
      pumpPromotions()
    }

    function snapshot(workspaces, status) {
      const counts = new Map()
      const running = new Set()
      const seen = new Set()
      const archived = new Set(workspaces?.archivedSessionIds ?? [])
      const items = Array.isArray(workspaces?.items) ? workspaces.items : []
      for (const workspace of items) {
        let count = 0
        let busy = false
        for (const id of workspace.sessionIds ?? []) {
          if (archived.has(id)) continue
          const value = status?.get(id)
          if (!value) continue
          if (value.running === true) {
            seen.add(id)
            busy = true
            continue
          }
          if (value.completionUnread === true) {
            seen.add(id)
            count += 1
          }
        }
        if (count > 0) counts.set(String(workspace.workspaceId), count)
        if (busy) running.add(String(workspace.workspaceId))
      }
      let loose = 0
      let looseBusy = false
      if (status && typeof status.forEach === 'function') {
        status.forEach((value, id) => {
          if (seen.has(id) || archived.has(id)) return
          if (value?.running === true) looseBusy = true
          else if (value?.completionUnread === true) loose += 1
        })
      }
      if (loose > 0) counts.set('', loose)
      if (looseBusy) running.set('', true)
      return { counts, running }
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
        if (last !== badge || prev !== spin) {
          title.appendChild(spin)
          title.appendChild(badge)
        }
      }
      return { spin, badge }
    }

    function paint(state) {
      latest = state
      const rows = document.querySelectorAll('[data-row-key^="workspace:"]')
      const used = new Set()
      rows.forEach(row => {
        const key = row.getAttribute('data-row-key').slice('workspace:'.length)
        const count = state.counts.get(key) || 0
        const busy = state.running.has(key)
        const { spin, badge } = parts(row)
        used.add(spin)
        used.add(badge)
        spin.hidden = !busy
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
      inject: ['slots', 'uiWorkspace', 'contextMenus'],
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
      },
    }
  },
})

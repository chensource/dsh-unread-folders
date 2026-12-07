window.__ModuleLoader__.load({
  id: '@local/dsh-unread-folders',
  factory(require) {
    const React = require('react')
    const { useLayoutEffect } = React

    const STYLE_ID = 'dsh-unread-folders-style'
    let latest = new Map()

    function countsOf(workspaces, status) {
      const counts = new Map()
      const seen = new Set()
      const archived = new Set(workspaces?.archivedSessionIds ?? [])
      const items = Array.isArray(workspaces?.items) ? workspaces.items : []
      for (const workspace of items) {
        let count = 0
        for (const id of workspace.sessionIds ?? []) {
          if (archived.has(id) || status?.get(id)?.completionUnread !== true) continue
          seen.add(id)
          count += 1
        }
        if (count > 0) counts.set(String(workspace.workspaceId), count)
      }
      let loose = 0
      if (status && typeof status.forEach === 'function') {
        status.forEach((value, id) => {
          if (value?.completionUnread !== true || seen.has(id) || archived.has(id)) return
          loose += 1
        })
      }
      if (loose > 0) counts.set('', loose)
      return counts
    }

    function paint(counts) {
      latest = counts
      const rows = document.querySelectorAll('[data-row-key^="workspace:"]')
      const used = new Set()
      rows.forEach(row => {
        const key = row.getAttribute('data-row-key').slice('workspace:'.length)
        const count = counts.get(key) || 0
        let badge = row.querySelector(':scope > [class*="projectText"] > [class*="title"] > .dsh-unread-folders-badge')
        if (!badge) {
          const title = row.querySelector(':scope > [class*="projectText"] > [class*="title"]')
          badge = document.createElement('span')
          badge.className = 'dsh-unread-folders-badge'
          if (title) {
            const name = document.createElement('span')
            name.className = 'dsh-unread-folders-name'
            while (title.firstChild) name.appendChild(title.firstChild)
            title.appendChild(name)
            title.appendChild(badge)
          }
          else row.appendChild(badge)
        }
        used.add(badge)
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
      document.querySelectorAll('.dsh-unread-folders-badge').forEach(badge => {
        if (!used.has(badge)) badge.remove()
      })
    }

    function BadgeSource(props) {
      const workspaces = props.useWorkspaces ? props.useWorkspaces(value => value) : undefined
      const status = props.useSessionStatus ? props.useSessionStatus(value => value) : undefined
      useLayoutEffect(() => {
        paint(countsOf(workspaces, status))
      })
      return null
    }

    return {
      inject: ['slots', 'uiWorkspace', 'contextMenus'],
      apply(ctx) {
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
            ].join('\n')
            document.head.appendChild(style)
          }
          return () => {
            document.getElementById(STYLE_ID)?.remove()
            document.querySelectorAll('.dsh-unread-folders-badge').forEach(node => node.remove())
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

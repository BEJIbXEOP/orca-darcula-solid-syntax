import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse } from 'node:path'
import { promisify } from 'node:util'
import { scan } from './project.mjs'

const run = promisify(execFile)
const bundled = join(dirname(process.execPath), 'resources', 'bin', 'orca-ide')

export function sourceArgs(workspace, path, line, column) {
  const selector = /^(identity|folder):/.test(workspace.id) ? workspace.id : 'id:' + workspace.id
  return [
    'file', 'open', '--path', join(workspace.path, path),
    '--worktree', selector, '--line', String(line), '--column', String(column),
    '--focus', '--environment', 'local', '--json'
  ]
}

async function openSource(workspace, path, line, column, signal) {
  const cli = SOLID_CLI || (existsSync(bundled) ? bundled : 'orca-ide')
  const { stdout } = await run(cli, sourceArgs(workspace, path, line, column),
    { signal, timeout: 8000, windowsHide: true })
  if (!JSON.parse(stdout).ok) throw Error('Orca не открыла исходник.')
}

function item({ name, path, kind, owner, line, column }) {
  return { name, path, kind, owner: owner || '', line, column }
}

export default function activate(orca, reveal = openSource) {
  let active
  async function current(signal) {
    const context = await orca.host.call('workspace.readContext', {}, { signal })
    if (!context?.workspaceId) throw Error('Откройте локальный проект.')
    const { workspaces } = await orca.host.call('workspace.list', {}, { signal })
    const workspace = workspaces.find(w => w.id === context.workspaceId)
    if (!workspace || ![null, 'local'].includes(workspace.hostId) || !isAbsolute(workspace.path)) {
      throw Error('Навигация доступна в локальном проекте.')
    }
    const root = await realpath(workspace.path)
    if (root === parse(root).root) throw Error('Откройте папку проекта.')
    if (active?.id !== workspace.id || active.root !== root) {
      active?.controller?.abort()
      active = { id: workspace.id, name: workspace.name, root, path: workspace.path }
    }
    return active
  }
  orca.panels.handle('context', async (_, { signal, panel }) => {
    const { id, name } = await current(signal)
    return { id, name, surface: panel.surface }
  })
  orca.panels.handle('navigate', async (input, { signal }) => {
    const ws = await current(signal)
    if (input?.id !== ws.id) throw Error('Проект изменился. Обновите индекс.')
    const { action, path } = input
    if (action === 'index') {
      if (!ws.pending && (!ws.index || input.refresh || Date.now() - ws.scanned > 30000)) {
        ws.controller = new AbortController()
        let sent = 0
        ws.pending = scan(ws.root, ws.index, ws.controller.signal, count => {
          if (Date.now() - sent < 350) return
          sent = Date.now()
          orca.panels.post('progress', { id: ws.id, count })
        }).then(index => {
          ws.index = index
          ws.scanned = Date.now()
        }).finally(() => { ws.pending = null })
      }
      await ws.pending
      if (await current(signal) !== ws) throw Error('Проект изменился.')
      return ws.index.stats
    }
    const index = ws.index
    if (!index) throw Error('Обновите индекс проекта.')
    if (input.hash && path && index.files.get(path)?.hash !== input.hash) {
      throw Error('Файл изменился. Обновите индекс.')
    }
    switch (action) {
      case 'identify': return index.identify(input.hash)
      case 'search': return index.search(String(input.query).slice(0, 180)).map(item)
      case 'resolve': return (await index.resolve(path, input.offset)).map(item)
      case 'read': return { text: await index.source(path) }
      case 'open': {
        const { line, column } = input
        const text = await index.source(path)
        if (!Number.isSafeInteger(line) || line < 1 || line > text.split('\n').length ||
            !Number.isSafeInteger(column) || column < 1 || column > text.length + 1) {
          throw Error('Неверная позиция.')
        }
        await reveal(ws, path, line, column, signal)
        return { opened: true }
      }
      default: throw Error('Неизвестный запрос.')
    }
  })
}

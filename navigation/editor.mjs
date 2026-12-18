import { EditorView } from '@codemirror/view'
import { codeEditor } from '../src/editor.mjs'
import { normalize, fingerprint } from './document.mjs'
import manifest from '../orca-plugin.json' with { type: 'json' }

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]))
ui.version.textContent = 'v' + manifest.version
const request = (name, args) => orca.plugin.request(name, args, { timeoutMs: 90000 })
const run = (action, data = {}) => request('navigate', { id: context.id, action, ...data })
let context, editor, current, summary = '', initial, generation = 0, searchTimer, searchId = 0
let documentSubscription, documentVersion
const back = [], forward = []
const status = (message = summary, error = false) => {
  ui.status.textContent = message
  ui.status.classList.toggle('error', error)
}
function failure(e) { status(e.message || String(e), true) }
function pathLabel(label) { ui.path.textContent = label; ui.path.title = label }
function hide() {
  searchId++
  clearTimeout(searchTimer)
  ui.results.hidden = true
  ui.query.value = ''
}
function position() {
  const { doc, selection } = editor.view.state
  const head = selection.main.head
  const line = doc.lineAt(head)
  return { path: current.path, line: line.number, column: head - line.from + 1 }
}
function show(path, text, line = 1, column = 1) {
  editor?.destroy()
  hide()
  current = { path, hash: fingerprint(text) }
  pathLabel(path || 'Документ')
  ui.source.disabled = !path
  ui.back.disabled = !back.length
  ui.forward.disabled = !forward.length
  editor = codeEditor(ui.code, {
    text, file: path || '', label: path || 'Документ',
    extra: [EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false
        const offset = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (offset == null) return false
        event.preventDefault()
        view.dispatch({ selection: { anchor: offset } })
        view.focus()
        define(offset).catch(failure)
        return true
      }
    })]
  })
  const view = editor.view
  const row = view.state.doc.line(Math.min(line, view.state.doc.lines))
  const offset = Math.min(row.to, row.from + column - 1)
  view.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: 'center' }) })
  view.focus()
  status()
}

async function go(target, history = null) {
  if (context.surface === 'panel') {
    await run('open', target)
    status()
    return
  }
  const id = ++generation
  const { text } = await run('read', { path: target.path })
  if (id !== generation) return
  if (history) history.pop()
  else forward.length = 0
  if (current?.path) {
    const stack = history === back ? forward : back
    stack.push(position())
    if (stack.length > 100) stack.shift()
  }
  show(target.path, text, target.line, target.column)
}

function results(items, pick = go) {
  ui.results.replaceChildren()
  ui.results.hidden = !items.length
  status(items.length ? summary : 'Определений не найдено. Попробуйте поиск по имени.')
  for (const item of items) {
    const button = document.createElement('button')
    for (const [tag, text] of [['span', item.kind], ['b', item.owner ? item.owner + '::' + item.name : item.name],
      ['small', item.path + ':' + item.line]]) {
      const node = document.createElement(tag)
      node.textContent = text
      button.append(node)
    }
    button.title = button.innerText
    button.onclick = () => pick(item).catch(failure)
    ui.results.append(button)
  }
}

async function define(offset) {
  if (!current?.path) return status('Выберите исходный файл или найдите символ по имени.')
  hide()
  const id = ++generation
  const items = await run('resolve', { path: current.path, offset, hash: current.hash })
  if (generation !== id) return
  if (items.length === 1) await go(items[0])
  else {
    results(items)
    if (items.length) ui.results.firstChild.focus()
  }
}

async function load(refresh, retry = true) {
  const id = ++generation
  hide()
  editor?.destroy()
  editor = current = null
  ui.back.disabled = ui.forward.disabled = true
  ui.query.disabled = ui.refresh.disabled = true
  ui.source.disabled = true
  status('Индексация проекта…')
  try {
    const next = await request('context', {})
    if (id !== generation) return
    context = next
    const panel = context.surface === 'panel'
    document.body.classList.toggle('panel', panel)
    pathLabel(context.name)
    if (!panel) {
      const doc = await orca.document.get()
      if (id !== generation) return
      back.length = forward.length = 0
      documentVersion = doc.version
      documentSubscription ??= orca.document.onDidChange?.(next => {
        if (next.version !== documentVersion) load(true).catch(failure)
      })
      initial = normalize(doc.content.text)
      show(null, initial)
      status('Индексация проекта…')
      // When opening a tab across workspaces the frame can precede the focus change.
      const focused = await request('context', {})
      if (id !== generation) return
      context = focused
    }
    const stats = await run('index', { refresh })
    if (id !== generation) return
    summary = stats.files + ' файлов · ' + stats.symbols + ' символов' +
      (stats.skipped ? ' · пропущено ' + stats.skipped : '') +
      (stats.incomplete ? ' · неполный разбор ' + stats.incomplete : '') +
      (stats.limited ? ' · достигнут лимит' : '')
    status()
    ui.query.disabled = false
    if (panel) {
      ui.query.focus()
      return
    }
    const matches = await run('identify', { hash: fingerprint(initial) })
    if (generation !== id) return
    async function select(item) {
      const { text } = await run('read', { path: item.path })
      if (id !== generation) return
      if (text !== initial) throw Error('Исходник не совпадает с документом.')
      const pos = position()
      show(item.path, initial, pos.line, pos.column)
    }
    if (matches.length === 1) await select(matches[0])
    else {
      if (matches.length) results(matches, select)
      status(matches.length ? 'Несколько одинаковых файлов. Выберите исходный.' :
        'Нет точного совпадения. Сохраните файл в Source и обновите индекс. Доступен поиск по имени.')
    }
  } catch (error) {
    if (generation !== id) return
    if (retry && context?.surface === 'editor') {
      const focused = await request('context', {})
      if (generation !== id) return
      if (context.id !== focused.id) return load(false, false)
    }
    throw error
  } finally {
    if (generation === id) ui.refresh.disabled = false
  }
}

ui.query.oninput = () => {
  clearTimeout(searchTimer)
  const id = ++searchId
  const query = ui.query.value.trim()
  ui.results.hidden = true
  if (!query) return status()
  searchTimer = setTimeout(async () => {
    try {
      const items = await run('search', { query })
      if (searchId === id) results(items)
    } catch (e) { failure(e) }
  }, 120)
}
ui.refresh.onclick = () => load(true).catch(failure)
ui.back.onclick = () => go(back.at(-1), back).catch(failure)
ui.forward.onclick = () => go(forward.at(-1), forward).catch(failure)
ui.source.onclick = () => run('open', { ...position(), hash: current.hash }).catch(failure)
document.addEventListener('keydown', event => {
  ui.code.classList.toggle('links', event.ctrlKey || event.metaKey)
  const target = event.target
  if (event.key === 'Escape' && (!ui.results.hidden || target === ui.query)) {
    hide()
    status()
    editor?.view.focus()
  } else if (target === ui.query && event.key === 'Enter' && !ui.results.hidden) ui.results.firstChild?.click()
  else if (event.key === 'ArrowDown' && !ui.results.hidden) {
    if (target === ui.query) ui.results.firstChild?.focus()
    else target.nextElementSibling?.focus()
  } else if (event.key === 'ArrowUp' && ui.results.contains(target)) {
    (target.previousElementSibling || ui.query).focus()
  } else if (event.key === 'F12' && editor) define(editor.view.state.selection.main.head).catch(failure)
  else if (event.altKey && event.key === 'ArrowLeft') ui.back.click()
  else if (event.altKey && event.key === 'ArrowRight') ui.forward.click()
  else return
  event.preventDefault()
  event.stopPropagation()
}, true)
document.addEventListener('keyup', e => ui.code.classList.toggle('links', e.ctrlKey || e.metaKey))
window.addEventListener('blur', () => ui.code.classList.remove('links'))
orca.plugin.on('progress', info => {
  if (info.id === context?.id && ui.refresh.disabled) status('Индексация · ' + info.count + ' файлов')
})
function font(value) {
  // Orca reports zero for automatic line height. CSS interprets 0px literally.
  const size = value.fontSize > 0 ? value.fontSize : 13
  const line = value.lineHeight >= size ? value.lineHeight : Math.round(size * 1.6)
  if (value.cssFontFamily) ui.code.style.setProperty('--mono', value.cssFontFamily)
  ui.code.style.setProperty('--size', size + 'px')
  ui.code.style.setProperty('--line', line + 'px')
  ui.code.style.setProperty('--weight', value.fontWeight || '400')
  editor?.view.requestMeasure()
}
orca.on('editor.typography.changed', font)
if (orca.host?.has('editor.readTypography')) orca.host.call('editor.readTypography').then(font).catch(() => {})
orca.on('workspace.changed', ({ context: next }) => {
  if (context?.surface === 'panel' && next?.workspaceId !== context.id) load(false).catch(failure)
})
load(false).catch(failure)

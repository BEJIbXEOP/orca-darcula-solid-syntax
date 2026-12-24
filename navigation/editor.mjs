import { Decoration, EditorView } from '@codemirror/view'
import { codeEditor, decorationLayer } from '../src/editor.mjs'
import { normalize, fingerprint } from './document.mjs'
import manifest from '../orca-plugin.json' with { type: 'json' }

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]))
ui.version.textContent = 'v' + manifest.version
ui.settingsVersion.textContent = ui.version.textContent
const request = (name, args) => orca.plugin.request(name, args, { timeoutMs: 90000 })
const run = (action, data = {}) => request('navigate', { id: context.id, action, ...data })
const modifierSpec = manifest.contributes.settings.find(setting => setting.key === 'definitionClickModifier')
const modifierFlags = { Ctrl: 'ctrlKey', Alt: 'altKey', Shift: 'shiftKey', Cmd: 'metaKey' }
const linkLayer = decorationLayer()
const linkMark = Decoration.mark({ class: 'definition-link' })
let definitionModifier = modifierSpec.default
let context, editor, current, summary = '', initial, generation = 0, searchTimer, searchId = 0
let documentSubscription, documentVersion
let indexing
let updateHoveredLink
const back = [], forward = []
const status = (message = summary, error = false) => {
  ui.status.textContent = message
  ui.status.classList.toggle('error', error)
}
function failure(e) { status(e.message || String(e), true) }
function matchesModifier(event) {
  const flag = modifierFlags[definitionModifier]
  return event[flag] && Object.values(modifierFlags).every(key => key === flag || !event[key])
}

function showModifier(value) {
  definitionModifier = modifierSpec.enum.includes(value) ? value : modifierSpec.default
  ui.definitionClickModifier.value = definitionModifier
  ui.gesture.textContent = (definitionModifier === 'Cmd' ? '⌘' : definitionModifier) + ' + клик'
  ui.hint.textContent = ui.gesture.textContent + ' или F12 · Alt + ← назад'
}

function settings() {
  ui.definitionClickModifier.replaceChildren(...modifierSpec.enum.map((value, i) =>
    new Option(modifierSpec.enumLabels[i], value)))
  showModifier(definitionModifier)
  if (!orca.settings) return
  const read = async () => showModifier(await orca.settings.get(modifierSpec.key))
  read().catch(failure)
  orca.settings.onDidChange(() => read().catch(failure))
  ui.options.hidden = false
  ui.options.onclick = () => {
    ui.settingsStatus.hidden = true
    ui.preferences.showModal()
  }
  ui.definitionClickModifier.onchange = async () => {
    const field = ui.definitionClickModifier
    const value = field.value
    field.disabled = true
    ui.settingsStatus.hidden = true
    try {
      await orca.settings.set(modifierSpec.key, value)
      showModifier(value)
    } catch (error) {
      field.value = definitionModifier
      ui.settingsStatus.textContent = error.message
      ui.settingsStatus.hidden = false
    } finally { field.disabled = false }
  }
}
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
  let linkFrom = -1
  let linkTo = -1
  let pointer
  function showLink(view, from = -1, to = -1) {
    if (linkFrom === from && linkTo === to) return
    linkFrom = from
    linkTo = to
    linkLayer.set(view, from < 0 ? [] : [linkMark.range(from, to)])
  }
  function updateLink(view, linking) {
    if (!current?.path || !linking || !pointer) return showLink(view)
    const offset = view.posAtCoords(pointer, true)
    if (offset == null) return showLink(view)
    const line = view.state.doc.lineAt(offset)
    const column = offset - line.from
    for (const word of line.text.matchAll(/[\p{L}\p{N}_$]+(?:-[\p{L}\p{N}_$]+)*/gu)) {
      if (word.index <= column && column <= word.index + word[0].length) {
        const from = line.from + word.index
        return showLink(view, from, from + word[0].length)
      }
    }
    showLink(view)
  }
  editor = codeEditor(ui.code, {
    text, file: path || '', label: path || 'Документ',
    extra: [linkLayer.field, EditorView.domEventHandlers({
      mousemove(event, view) {
        pointer = { x: event.clientX, y: event.clientY }
        const linking = matchesModifier(event)
        ui.code.classList.toggle('links', linking)
        updateLink(view, linking)
      },
      mouseleave(_event, view) {
        pointer = undefined
        showLink(view)
      },
      mousedown(event, view) {
        if (event.button !== 0 || !matchesModifier(event)) return false
        const offset = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (offset == null) return false
        event.preventDefault()
        view.dispatch({ selection: { anchor: offset } })
        view.focus()
        define(offset, openDefinition).catch(failure)
        return true
      }
    })]
  })
  const view = editor.view
  updateHoveredLink = linking => updateLink(view, linking)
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

async function openDefinition(target) {
  await run('open', target)
  hide()
  status()
}

async function define(offset, pick = go) {
  if (!current?.path) return status('Выберите исходный файл или найдите символ по имени.')
  hide()
  const id = ++generation
  const items = await run('resolve', { path: current.path, offset, hash: current.hash })
  if (generation !== id) return
  if (items.length === 1) await pick(items[0])
  else {
    results(items, pick)
    if (items.length) ui.results.firstChild.focus()
  }
}

async function load(refresh, retry = true) {
  const id = ++generation
  hide()
  editor?.destroy()
  editor = current = null
  updateHoveredLink = undefined
  ui.back.disabled = ui.forward.disabled = true
  ui.query.disabled = ui.refresh.disabled = true
  ui.source.disabled = true
  status('Подключение к проекту…')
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
      status('Подключение к проекту…')
      // When opening a tab across workspaces the frame can precede the focus change.
      const focused = await request('context', {})
      if (id !== generation) return
      context = focused
    }
    indexing = id
    const stats = await run('index', { refresh })
    if (id !== generation) return
    indexing = null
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
    if (generation === id) {
      indexing = null
      ui.refresh.disabled = false
    }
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
  if (ui.preferences.open) return
  const linking = matchesModifier(event)
  ui.code.classList.toggle('links', linking)
  updateHoveredLink?.(linking)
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
document.addEventListener('keyup', event => {
  const linking = matchesModifier(event)
  ui.code.classList.toggle('links', linking)
  updateHoveredLink?.(linking)
})
window.addEventListener('blur', () => {
  ui.code.classList.remove('links')
  updateHoveredLink?.(false)
})
orca.plugin.on('progress', info => {
  if (info.id === context?.id && indexing === generation) {
    status('Индексация · ' + info.count + ' файлов')
  }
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
settings()
load(false).catch(failure)

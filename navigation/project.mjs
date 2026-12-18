import { open, readdir, realpath, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { parseFile, symbols } from './symbols.mjs'
import { fingerprint, normalize } from './document.mjs'

const skip = new Set(['node_modules', 'dist', 'build', 'coverage', 'storage', 'cache'])
const deferred = new Set(['public', 'static', 'assets', 'tests', 'fixtures', 'vendor'])
const maxBytes = 384 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })

async function read(root, path) {
  const full = join(root, path)
  if (await realpath(full) !== full) throw Error('Ссылки не индексируются.')
  const file = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxBytes) throw Error('Файл недоступен для индексации.')
    const bytes = Buffer.alloc(info.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== info.size) throw Error('Файл изменился во время чтения.')
    return normalize(decoder.decode(bytes.subarray(0, offset)))
  } finally {
    await file.close()
  }
}

export async function scan(root, previous, signal, progress = () => {}) {
  const files = new Map()
  // Give application code priority over dependencies and generated assets in large workspaces.
  const queue = [''], later = []
  let bytes = 0, skipped = 0, incomplete = 0, visited = 0, limited = false
  let next = 0, extra = 0
  while (next < queue.length || extra < later.length) {
    const dir = next < queue.length ? queue[next++] : later[extra++]
    signal?.throwIfAborted()
    const absolute = join(root, dir)
    if (await realpath(absolute).catch(() => '') !== absolute) continue
    const entries = await readdir(absolute, { withFileTypes: true }).catch(error => {
      if (!dir) throw error
      skipped++
      return []
    })
    for (const entry of entries) {
      const name = entry.name
      if (name.startsWith('.') || entry.isSymbolicLink() || /[\x00-\x1f\\]/.test(name)) continue
      const path = dir ? dir + '/' + name : name
      if (entry.isDirectory()) {
        if (!skip.has(name)) {
          // Only the Laravel framework is in scope under Composer's vendor directory.
          const target = deferred.has(name) ? later : queue
          if (queue.length + later.length < 20000) target.push(name === 'vendor' ? path + '/laravel/framework/src/Illuminate' : path)
          else limited = true
        }
        continue
      }
      if (!entry.isFile() || !/\.(php|vue|[jt]sx?|mjs)$/.test(name) || /(\.min\.js|\.d\.ts)$/.test(name)) continue
      if (++visited % 50 === 0) {
        progress(files.size)
        await setImmediate()
        signal?.throwIfAborted()
      }
      if (files.size >= 20000 || bytes >= 128 * 1024 * 1024) { limited = true; break }
      try {
        const info = await stat(join(root, path))
        if (info.size > maxBytes) { skipped++; continue }
        bytes += info.size
        const stamp = [info.size, info.mtimeMs, info.ctimeMs, info.ino].join(':')
        let file = previous?.files.get(path)
        if (!file || file.stamp !== stamp) {
          const text = await read(root, path)
          file = parseFile(path, text)
          file.stamp = stamp
          file.hash = fingerprint(text)
        }
        files.set(path, file)
        if (file.incomplete) incomplete++
      } catch {
        skipped++
      }
    }
    if (limited) break
  }
  signal?.throwIfAborted()
  const index = symbols(files)
  function find(path) {
    const file = files.get(path)
    if (!file) throw Error('Файла нет в индексе. Обновите список.')
    return file
  }
  async function source(path) {
    const file = find(path)
    const text = await read(root, path)
    if (fingerprint(text) !== file.hash) throw Error('Файл изменился. Обновите индекс.')
    return text
  }
  return {
    files, source,
    stats: { files: files.size, symbols: index.all.length, skipped, incomplete, limited },
    identify(hash) {
      return [...files.values()].filter(f => f.hash === hash).slice(0, 40).map(f => index.start(f.path))
    },
    search(query) {
      const q = query.trim().toLowerCase().replace(/::|->/g, '.')
      if (!q) return []
      const best = [], prefix = [], partial = []
      const match = symbol => {
        const name = symbol.name.toLowerCase()
        const full = symbol.owner ? symbol.owner.toLowerCase() + '.' + name : symbol.full?.toLowerCase()
        if (name === q || full === q) best.push(symbol)
        else if (prefix.length < 60 && name.startsWith(q)) prefix.push(symbol)
        else if (partial.length < 60 && (name.includes(q) || full?.includes(q))) partial.push(symbol)
      }
      for (const symbol of index.all) match(symbol)
      for (const path of files.keys()) if (path.toLowerCase().includes(q)) match(index.start(path))
      return [...best, ...prefix, ...partial].slice(0, 60)
    },
    async resolve(path, offset) {
      const text = await source(path)
      if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return []
      return index.resolve(find(path), text, offset).slice(0, 60)
    }
  }
}

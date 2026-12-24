import php from 'php-parser'
import { parse } from '@babel/parser'
import { posix as path } from 'node:path'

const engine = new php.Engine({ parser: { suppressErrors: true }, ast: { withPositions: true } })
const last = name => name.split('\\').at(-1)
const lower = name => name.toLowerCase()
const component = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()).toLowerCase()
const types = new Set(['class', 'interface', 'trait', 'enum'])
const extensions = ['.vue', '.ts', '.js', '.tsx', '.jsx', '.mjs']

function at(text, offset) {
  return { line: text.slice(0, offset).split('\n').length, column: offset - text.lastIndexOf('\n', offset - 1) }
}

function phpDeclarations(file, text, declare) {
  const aliases = file.imports
  const visit = (nodes, ns = '') => {
    for (const n of nodes) {
      if (n.kind === 'namespace') {
        file.ns = n.name
        visit(n.children, n.name)
      } else if (n.kind === 'usegroup') {
        for (const item of n.items) {
          const full = [n.name, item.name].filter(Boolean).join('\\').replace(/^\\/, '')
          aliases.set(lower(item.alias?.name || last(full)), full)
        }
      } else if ((types.has(n.kind) || n.kind === 'function') && n.name?.name) {
        const owner = [ns, n.name.name].filter(Boolean).join('\\')
        const id = (node, kind, parent = '') => {
          const { line, column } = node.loc.start
          return declare(node.name, kind, { line, column: column + 1 }, parent)
        }
        const symbol = id(n.name, n.kind)
        symbol.full = owner
        if (!types.has(n.kind)) continue
        const base = n.extends?.name
        symbol.base = base && qualify(file, base)
        symbol.parents = symbol.base ? [symbol.base] : []
        const interfaces = Array.isArray(n.extends) ? n.extends : n.implements
        symbol.interfaces = (interfaces ?? []).map(parent => qualify(file, parent.name))
        if (owner.startsWith('Illuminate\\Support\\Facades\\')) {
          const doc = text.slice(0, n.loc.start.offset)
          for (const match of doc.matchAll(/@see\s+\\(Illuminate\\[\w\\]+)/g)) symbol.parents.push(match[1])
        }
        symbol.end = n.loc.end.line
        for (const member of n.body) {
          if (member.kind === 'traituse') {
            for (const trait of member.traits) symbol.parents.unshift(qualify(file, trait.name))
          } else if (member.kind === 'propertystatement') {
            const doc = text.slice(Math.max(0, member.loc.start.offset - 512), member.loc.start.offset)
            const annotation = doc.match(/@var\s+\??([\w\\]+)[^*]*\*\/\s*$/)?.[1]
            for (const prop of member.properties) id(prop.name, 'property', owner).type = prop.type?.name || annotation
          } else if (member.kind === 'classconstant') {
            for (const constant of member.constants) id(constant.name, 'constant', owner)
          } else if (member.kind === 'method') {
            const method = id(member.name, 'method', owner)
            method.end = member.loc.end.line
            method.params = new Map()
            for (const arg of member.arguments) {
              if (arg.type?.name) method.params.set(arg.name.name, arg.type.name)
              if (arg.flags) id(arg.name, 'property', owner).type = arg.type?.name
            }
            if (method.name === '__construct') {
              const body = text.slice(member.loc.start.offset, member.loc.end.offset)
              for (const m of body.matchAll(/\$this->(\w+)\s*=\s*(?:\$(\w+)|new\s+([\w\\]+))\s*;/g)) {
                const prop = file.symbols.find(s => s.owner === owner && s.kind === 'property' && s.name === m[1])
                if (prop && !prop.type) prop.type = m[3] || method.params.get(m[2])
              }
            }
          }
        }
      }
    }
  }
  if (text.includes('<?')) visit(engine.parseCode(text).children)
  if (/(^|\/)routes\//.test(file.path)) {
    for (const m of text.matchAll(/->\s*name\(\s*(['"])([\w.-]+)\1\s*\)/g)) {
      declare(m[2], 'route', at(text, m.index + m[0].indexOf(m[1]) + 1))
    }
  }
}

function qualify(file, name) {
  if (name.startsWith('\\')) return name.slice(1)
  const [first, ...rest] = name.split('\\')
  const alias = file.imports.get(lower(first))
  return [alias || [file.ns, first].filter(Boolean).join('\\'), ...rest].join('\\')
}

function jsDeclarations(file, text, declare) {
  const vue = file.path.endsWith('.vue')
  const scripts = vue ? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)] : [[text, text]]
  const filename = path.basename(file.path, path.extname(file.path))
  if (vue) declare(filename, 'component', { line: 1, column: 1 })
  for (const block of scripts) {
    const code = block[1]
    const start = vue ? block.index + block[0].indexOf('>') + 1 : 0
    const ast = parse(code, {
      sourceType: 'unambiguous', errorRecovery: true, startLine: at(text, start).line,
      startColumn: at(text, start).column - 1, startIndex: start,
      plugins: ['typescript', 'decorators-legacy', ...(/\.[jt]sx$|lang=["'][jt]sx/i.test(vue ? block[0].split('>')[0] : file.path) ? ['jsx'] : [])]
    })
    function id(node, kind, owner = '') {
      const name = node?.name ?? node?.value
      if (typeof name !== 'string') return
      const { line, column } = node.loc.start
      declare(name, kind, { line, column: column + 1 }, owner)
    }
    function object(node, owner) {
      if (node?.type === 'CallExpression') node = node.arguments[0]
      if (node?.type !== 'ObjectExpression') return
      for (const prop of node.properties) {
        const key = prop.key?.name
        if (['methods', 'computed', 'actions', 'getters', 'mutations'].includes(key)) {
          object(prop.value, owner)
        } else if (key === 'components') {
          for (const p of prop.value?.properties ?? []) {
            if (p.key?.name && p.value?.name) file.components.set(component(p.key.name), p.value.name)
          }
        } else if (prop.type === 'ObjectMethod' || /Function/.test(prop.value?.type)) {
          id(prop.key, 'method', owner)
        }
      }
    }
    for (const statement of ast.program.body) {
      const n = statement.declaration ?? statement
      if (n.type === 'ImportDeclaration') {
        for (const spec of n.specifiers) {
          file.imports.set(spec.local.name, { source: n.source.value, name: spec.imported?.name })
        }
      } else if (n.type === 'VariableDeclaration') {
        for (const d of n.declarations) {
          id(d.id, /Function/.test(d.init?.type) ? 'function' : 'variable')
          object(d.init, d.id.name)
        }
      } else if (n.type === 'ClassDeclaration') {
        id(n.id, 'class')
        for (const member of n.body.body) id(member.key, member.type.includes('Method') ? 'method' : 'property', n.id?.name)
      } else if (/^(FunctionDeclaration|TSInterfaceDeclaration|TSTypeAliasDeclaration|TSEnumDeclaration)$/.test(n.type)) {
        id(n.id, n.type === 'FunctionDeclaration' ? 'function' : 'type')
      } else if (statement.type === 'ExportDefaultDeclaration') object(n, filename)
    }
  }
}

export function parseFile(path, text) {
  const file = { path, php: path.endsWith('.php'), imports: new Map(), components: new Map(), symbols: [] }
  const declare = (name, kind, position, owner = '') => {
    const symbol = { path, name, kind, owner, ...position }
    file.symbols.push(symbol)
    return symbol
  }
  try {
    if (file.php) phpDeclarations(file, text, declare)
    else jsDeclarations(file, text, declare)
  } catch {
    // A malformed or partially edited document must not stop project indexing.
    file.incomplete = true
  }
  return file
}

function scope(file, line) {
  return file.symbols.filter(s => s.end && s.line <= line && line <= s.end)
}

function phpTargets(index, file, name, before, line, after = '') {
  const enclosing = scope(file, line)
  const current = enclosing.find(s => types.has(s.kind))
  const method = enclosing.find(s => s.kind === 'method')
  const action = before.match(/([\w\\]+)::class\s*,\s*['"]$|([\w\\]+)@$/)
  const receiver = before.match(/([\w\\]+)::\s*$|\$(?:this(?:\?->|->))?(\w+)(?:\?->|->)\s*$/)
  const matches = index.named(name, true)
  if (before.match(/(?:^|[^\w])route\(\s*['"]$/)) return matches.filter(s => s.kind === 'route')
  if (/(?:view|@include|@extends)\(\s*['"]$/.test(before)) {
    const suffix = 'resources/views/' + name.replaceAll('.', '/') + '.blade.php'
    return index.filesEnding(suffix)
  }
  if (action || receiver) {
    const variable = receiver?.[2]
    let type = action?.[1] || action?.[2] || receiver?.[1]
    if (variable) {
      if (variable === 'this') type = 'self'
      else if (receiver[0].startsWith('$this')) {
        type = file.symbols.find(s => s.kind === 'property' && s.owner === current?.full && s.name === variable)?.type
      } else {
        type = method?.params.get(variable)
        const assigned = before.slice(before.lastIndexOf('function ')).matchAll(/\$(\w+)\s*=\s*new\s+([\w\\]+)/g)
        for (const m of assigned) if (m[1] === variable) type = m[2]
      }
    }
    const constant = receiver?.[1] && !/^\s*\(/.test(after)
    const candidates = matches.filter(s => s.owner && (constant
      ? s.kind === 'constant' && s.name === name
      : s.kind !== 'constant'))
    if (!type) return candidates
    const owner = /^(self|static)$/i.test(type) ? current?.full :
      type === 'parent' ? current?.base : qualify(file, type)
    if (!owner) return []
    let roots = index.classes(owner)
    if (!roots.length && !type.includes('\\') && !file.imports.has(lower(type))) {
      roots = index.classes('Illuminate\\Support\\Facades\\' + type)
    }
    if (!roots.length && action?.[2]) roots = index.named(last(type), true).filter(s => types.has(s.kind))
    const seen = new Set()
    const interfaces = new Set()
    let eloquent = false
    while (roots.length) {
      const found = candidates.filter(s => roots.some(root => s.path === root.path && s.owner === root.full))
      if (found.length) return found
      roots.forEach(s => seen.add(s))
      if (constant) roots.forEach(root => root.interfaces.forEach(parent => interfaces.add(parent)))
      if (roots.some(s => s.full === 'Illuminate\\Database\\Eloquent\\Model')) eloquent = true
      roots = [...new Set(roots.flatMap(s => s.parents.flatMap(p => index.classes(p))))].filter(s => !seen.has(s))
      if (!roots.length && interfaces.size) {
        roots = [...interfaces].flatMap(parent => index.classes(parent)).filter(s => !seen.has(s))
        interfaces.clear()
      }
    }
    if (eloquent) {
      for (const builder of ['Eloquent', 'Query']) {
        const found = candidates.filter(s => s.owner === 'Illuminate\\Database\\' + builder + '\\Builder')
        if (found.length) return found
      }
    }
    return []
  }
  if (/^(self|static|parent)$/.test(name) && current) return name === 'parent'
    ? (current.base ? index.classes(current.base) : []) : [current]
  const prefix = before.match(/[\w\\]*\\$/)?.[0] ?? ''
  const full = /\buse\s+[\w\\]*$/.test(before) ? (prefix + name).replace(/^\\/, '') : qualify(file, prefix + name)
  const exact = index.named(last(full), true).filter(s => lower(s.full ?? '') === lower(full))
  return exact.length ? exact : matches.filter(s => !s.owner)
}

function jsTargets(index, file, name, before, literal) {
  const tag = /<\/?$/.test(before)
  const local = file.components.get(component(name)) || name
  const ref = file.imports.get(local) || (tag && [...file.imports].find(([key]) => component(key) === component(local))?.[1])
  const member = before.match(/(\w+)\??\.$/)?.[1]
  const source = literal || ref?.source || file.imports.get(member)?.source
  if (source) {
    const target = index.module(file.path, source)
    if (target) {
      const exact = target.symbols.filter(s => s.name === (ref?.name ?? name))
      return exact.length ? exact : [index.start(target.path)]
    }
    if (literal) return []
  }
  const own = file.symbols.filter(s => s.name === name && (!member || member === 'this' || member === s.owner))
  if (own.length) return own
  if (tag) return index.components.get(component(name)) ?? []
  return index.named(name, false).filter(s => s.name === name)
}

export function symbols(files) {
  const names = new Map()
  const components = new Map()
  const all = []
  function add(map, key, item) {
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(item)
  }
  for (const file of files.values()) {
    for (const sym of file.symbols) {
      add(names, lower(sym.name), sym)
      if (sym.kind === 'component') add(components, component(sym.name), sym)
      all.push(sym)
    }
  }
  const start = pathName => ({ path: pathName, name: path.basename(pathName), line: 1, column: 1, kind: 'file' })
  const index = {
    all, components, start,
    named(name, php) {
      return (names.get(lower(name)) || []).filter(s => files.get(s.path).php === php)
    },
    classes(full) {
      return this.named(last(full), true).filter(s => types.has(s.kind) && lower(s.full) === lower(full))
    },
    filesEnding(suffix) {
      return [...files.keys()].filter(p => p === suffix || p.endsWith('/' + suffix)).map(start)
    },
    module(from, source) {
      const alias = source.startsWith('@/') || source.startsWith('~/')
      const bases = []
      if (alias) {
        let dir = path.dirname(from)
        while (dir !== '.') {
          bases.push(path.join(dir, source.slice(2)))
          dir = path.dirname(dir)
        }
        for (const root of ['resources/js', 'src', '.']) bases.push(path.join(root, source.slice(2)))
      } else if (source.startsWith('.')) bases.push(path.join(path.dirname(from), source))
      for (const base of bases) {
        for (const suffix of ['', ...extensions, ...extensions.map(ext => '/index' + ext)]) {
          if (files.has(base + suffix)) return files.get(base + suffix)
        }
      }
    },
    resolve(file, text, offset) {
      const lineStart = text.lastIndexOf('\n', offset - 1) + 1
      const row = text.slice(lineStart, text.indexOf('\n', offset) < 0 ? undefined : text.indexOf('\n', offset))
      const pos = offset - lineStart
      const on = re => [...row.matchAll(re)].find(m => m.index <= pos && m.index + m[0].length >= pos)
      const quoted = on(/(['"])[^'"]+\1/g)
      const literal = quoted?.[0].slice(1, -1)
      if (!file.php && literal && /^(\.{1,2}|@|~)\//.test(literal)) return jsTargets(index, file, '', '', literal)
      const word = on(file.php ? /[\p{L}\d_]+/gu : /[\p{L}\d_$]+(?:-[\p{L}\d_$]+)*/gu)
      if (!word) return []
      const start = lineStart + word.index
      const before = text.slice(Math.max(0, start - 4096), start)
      if (file.php) {
        if (literal && /^(?:[\w-]+\.)*[\w-]+$/.test(literal)) {
          const prefix = text.slice(Math.max(0, lineStart + quoted.index - 80), lineStart + quoted.index + 1)
          if (/(?:route|view|@extends|@include)\(\s*['"]$/.test(prefix)) {
            return phpTargets(index, file, literal, prefix, 0)
          }
        }
        const after = text.slice(start + word[0].length)
        return phpTargets(index, file, word[0], before, at(text, offset).line, after)
      }
      return jsTargets(index, file, word[0], before)
    }
  }
  return index
}

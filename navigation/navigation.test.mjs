import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, symlink, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { symbols, parseFile } from './symbols.mjs'
import { scan } from './project.mjs'
import { fingerprint, normalize } from './document.mjs'
import activate, { sourceArgs } from './worker.mjs'

const sources = {
  'src/app/Base.php': '<?php namespace App; class Base { public function inherited() {} }',
  'src/app/User.php': '<?php namespace App; class User { public function save() {} }',
  'src/app/Other.php': '<?php namespace Other; class User { public function save() {} }',
  'src/app/Api.php': String.raw`<?php
namespace App\Http;
use App\{User as Account, Base};
class Api extends Base {
    public function __construct(private Account $account) {}
    public function index(Account $user) {
        $this->account->save();
        $user->save();
        $this->inherited();
        $this->index();
        $unknown->save();
        return view('users.card');
    }
}`,
  'src/routes/web.php': String.raw`<?php
use App\Http\Api;
Route::get('/users', [Api::class, 'index'])->name('users.list');`,
  'src/resources/views/users/card.blade.php': '<a href="{{ route(\'users.list\') }}">Users</a>',
  'src/resources/js/Card.vue': '<script setup lang="ts">\nconst limit: number = 2\n</script>',
  'src/resources/js/List.vue': `<template><user-card @click="load" /></template>
<script>
import UserCard from '@/Card.vue'
import { fetchUsers as fetch } from './api'
export default { components: {UserCard}, methods: { load() { fetch() } } }
</script>`,
  'src/resources/js/api.ts': 'export function fetchUsers(): void {}'
}
const files = new Map(Object.entries(sources).map(([path, text]) => [path, parseFile(path, text)]))
const index = symbols(files)
test('CLI receives identity and folder selectors unchanged and prefixes raw ids', () => {
  for (const id of ['identity:git:local:one', 'folder:two', 'repo::path']) {
    const args = sourceArgs({ id, path: tmpdir() }, 'File name.php', 17, 8)
    assert.equal(args[args.indexOf('--worktree') + 1], id === 'repo::path' ? 'id:' + id : id)
    assert.equal(args[args.indexOf('--path') + 1], join(tmpdir(), 'File name.php'))
    assert.equal(args[args.indexOf('--line') + 1], '17')
  }
})
function lookup(where, needle, column = 0) {
  const path = Object.keys(sources).find(p => p.endsWith(where))
  const offset = sources[path].indexOf(needle)
  assert.ok(offset !== -1)
  return index.resolve(files.get(path), sources[path], offset + column).map(s => [s.path.split('/').pop(), s.line])
}

test('PHP resolves group imports, typed parameters, promoted properties and inherited methods', () => {
  assert.deepEqual(lookup('Api.php', 'Account $user'), [['User.php', 1]])
  assert.deepEqual(lookup('Api.php', '$user->save', 8), [['User.php', 1]])
  assert.deepEqual(lookup('Api.php', 'account->save', 10), [['User.php', 1]])
  assert.deepEqual(lookup('Api.php', 'inherited'), [['Base.php', 1]])
  assert.deepEqual(lookup('Api.php', '->index', 3), [['Api.php', 6]])
  assert.equal(lookup('Api.php', 'unknown->save', 10).length, 2)
})

test('PHP resolves class constants exactly and distinguishes them from static methods', () => {
  const sources = {
    'Kinds.php': `<?php namespace App;
interface Kinds { const OTHER = 'Other'; }
class Base implements Kinds {
    public const OPTICAL = 'Оптика', RADIO = 'Радио';
    public static function optical() {}
}`,
    'Derived.php': String.raw`<?php namespace App\Http;
use App\Base as ParentKind;
class Derived extends ParentKind {
    public function show() {
        return [ParentKind::OPTICAL, self::RADIO, static::OTHER, parent::OPTICAL,
            ParentKind::OPTICAL(), ParentKind::optical, $this->OPTICAL()];
    }
}`
  }
  const files = new Map(Object.entries(sources).map(([path, text]) => [path, parseFile(path, text)]))
  const table = symbols(files)
  const source = sources['Derived.php']
  const resolve = (expression, member) => {
    const offset = source.indexOf(expression + member)
    assert.ok(offset >= 0)
    return table.resolve(files.get('Derived.php'), source, offset + expression.length)
      .map(({ name, kind, line }) => [name, kind, line])
  }
  assert.deepEqual(resolve('ParentKind::', 'OPTICAL,'), [['OPTICAL', 'constant', 4]])
  assert.deepEqual(resolve('self::', 'RADIO'), [['RADIO', 'constant', 4]])
  assert.deepEqual(resolve('static::', 'OTHER'), [['OTHER', 'constant', 2]])
  assert.deepEqual(resolve('parent::', 'OPTICAL'), [['OPTICAL', 'constant', 4]])
  assert.deepEqual(resolve('ParentKind::', 'OPTICAL()'), [['optical', 'method', 5]])
  assert.deepEqual(resolve('ParentKind::', 'optical,'), [])
  assert.deepEqual(resolve('$this->', 'OPTICAL()'), [['optical', 'method', 5]])
})

test('Laravel resolves a controller action, route helper and Blade view', () => {
  assert.deepEqual(lookup('web.php', 'Api::class'), [['Api.php', 4]])
  assert.deepEqual(lookup('web.php', 'index'), [['Api.php', 6]])
  assert.deepEqual(lookup('Api.php', 'users.card'), [['card.blade.php', 1]])
  assert.deepEqual(lookup('card.blade.php', 'users.list'), [['web.php', 3]])
})
test('Vue resolves kebab-case components, options methods, setup variables and TypeScript imports', () => {
  assert.deepEqual(lookup('List.vue', 'user-card'), [['Card.vue', 1]])
  assert.deepEqual(lookup('List.vue', '@/Card.vue', 3), [['Card.vue', 1]])
  assert.deepEqual(lookup('List.vue', 'load'), [['List.vue', 5]])
  assert.deepEqual(lookup('List.vue', 'fetch()'), [['api.ts', 1]])
  assert.deepEqual(lookup('Card.vue', 'limit'), [['Card.vue', 2]])
})
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'solid-nav-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  await writeFile(join(root, 'Foo.php'), '<?php\r\nclass Foo { function save() {} }\r\n')
  return root
}
test('index excludes dependencies and symlinks, refreshes renamed files and rejects stale positions', async t => {
  const root = await fixture(t)
  await mkdir(join(root, 'vendor'))
  await writeFile(join(root, 'vendor/bar.php'), '<?php class Bar {}')
  await symlink(join(root, 'Foo.php'), join(root, 'link.php'))
  const project = await scan(root)
  assert.equal(project.stats.files, 1)
  assert.equal(project.search('Foo::save')[0].line, 2)
  assert.equal(project.identify(fingerprint(normalize(await project.source('Foo.php'))))[0].path, 'Foo.php')
  await assert.rejects(project.source('../file.php'))
  await writeFile(join(root, 'Foo.php'), '<?php class Baz {}')
  await assert.rejects(project.source('Foo.php'), /изменился/)
  await rename(join(root, 'Foo.php'), join(root, 'Baz.php'))
  const next = await scan(root, project)
  assert.equal(next.search('Foo').length, 0)
  assert.equal(next.search('Baz')[0].path, 'Baz.php')
})
test('worker opens an indexed line only in the matching local workspace', async t => {
  const path = await fixture(t)
  const handlers = {}, opened = []
  const ws = { id: 'one', name: 'one', path, hostId: 'local' }
  const orca = {
    panels: { handle(k, fn) { handlers[k] = fn }, post() {} },
    host: { async call(k) { return k === 'workspace.list' ? { workspaces: [ws] } : {workspaceId: ws.id} } }
  }
  activate(orca, async (_, file, line, column) => opened.push([file, line, column]))
  const run = (action, data = {}) => handlers.navigate({ action, id: 'one', ...data }, {})
  await run('index')
  const [target] = await run('search', {query: 'save'})
  await run('open', target)
  assert.deepEqual(opened, [['Foo.php', 2, 22]])
  await assert.rejects(run('open', {...target, path: '../Foo.php'}))
  ws.id = 'two'
  await assert.rejects(run('read', target), /Проект изменился/)
  ws.hostId = 'ssh:remote'
  await assert.rejects(run('index'), /локальном/)
  assert.equal(opened.length, 1)
})

test('opening another file or returning to a workspace reuses its index until refresh', async t => {
  const first = await fixture(t)
  const second = await fixture(t)
  await writeFile(join(second, 'OnlySecond.php'), '<?php class OnlySecond {}')
  const workspaces = [
    { id: 'one', name: 'One', hostId: 'local', path: first },
    { id: 'two', name: 'Two', hostId: 'local', path: second }
  ]
  const handlers = new Map()
  const progress = []
  const statusBar = []
  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  let id = 'one'
  activate({
    host: { async call(name, data) {
      if (name === 'statusBar.update') {
        statusBar.push(data)
        return {ok: true}
      }
      return name === 'workspace.list' ? { workspaces } : {workspaceId: id}
    } },
    panels: { handle: (name, fn) => handlers.set(name, fn), post: (_, data) => progress.push(data.id) }
  })
  const run = (action, data = {}) => handlers.get('navigate')({ action, id, ...data }, {})
  const initial = await run('index')
  assert.equal(initial.files, 1)
  assert.deepEqual(statusBar.map(item => item.visible), [false, true, false])
  assert.match(statusBar[1].text, /▰▰.+0 файлов/)
  await writeFile(join(first, 'New.php'), '<?php class NewItem {}')
  time += 60_000
  assert.deepEqual(await run('index'), initial)
  id = 'two'
  assert.equal((await run('index')).files, 2)
  assert.equal((await run('search', {query: 'OnlySecond'}))[0].path, 'OnlySecond.php')
  id = 'one'
  assert.deepEqual(await run('index'), initial)
  assert.deepEqual(await run('search', {query: 'OnlySecond'}), [])
  assert.deepEqual(progress, ['one', 'two'])
  assert.equal(statusBar.filter(item => item.visible).length, 2)
  assert.equal((await run('index', {refresh: true})).files, 2)
  assert.equal((await run('search', {query: 'NewItem'}))[0].path, 'New.php')
  assert.deepEqual(progress, ['one', 'two', 'one'])
})

test('the worker indexes the active workspace and subsequent workspace switches without an open editor', async t => {
  const first = await fixture(t)
  const second = await fixture(t)
  await writeFile(join(second, 'OnlySecond.php'), '<?php class OnlySecond {}')
  let id = 'one'
  let changed
  let finished
  const progress = []
  const handlers = new Map()
  activate({
    host: { async call(name, data) {
      if (name === 'statusBar.update') {
        progress.push(data.visible)
        if (!data.visible && progress.at(-2)) finished?.()
        return {ok: true}
      }
      if (name === 'workspace.list') {
        return {workspaces: [{id: 'one', hostId: 'local', path: first}, {id: 'two', hostId: 'local', path: second}]}
      }
      return {workspaceId: id}
    } },
    events: { on(event, handler) {
      assert.equal(event, 'workspace.changed')
      changed = handler
    } },
    panels: { handle: (name, fn) => handlers.set(name, fn), post() {} }
  })
  await new Promise(resolve => { finished = resolve })
  assert.ok(progress.includes(true))
  const search = query => handlers.get('navigate')({ action: 'search', id, query }, {})
  assert.equal((await search('Foo'))[0].path, 'Foo.php')
  id = 'two'
  const next = new Promise(resolve => { finished = resolve })
  changed({context: {workspaceId: id}})
  await next
  assert.equal((await search('OnlySecond'))[0].path, 'OnlySecond.php')
})

test('Laravel facades resolve documented targets and models prefer local overrides before Eloquent', () => {
  const values = {
    'Router.php': String.raw`<?php namespace Illuminate\Routing; class Router { function get() {} }`,
    'Route.php': String.raw`<?php namespace Illuminate\Support\Facades;
/** @see \Illuminate\Routing\Router */
class Route {}`,
    'Model.php': String.raw`<?php namespace Illuminate\Database\Eloquent; class Model {}`,
    'Builder.php': String.raw`<?php namespace Illuminate\Database\Eloquent; class Builder { function find() {} function create() {} }`,
    'App.php': String.raw`<?php namespace App;
use Illuminate\Database\Eloquent\Model;
class User extends Model { function create() {} }
Route::get('/demo', Demo::class);
User::find(1);
User::create();`
  }
  const parsed = new Map(Object.entries(values).map(([file, value]) => [file, parseFile(file, value)]))
  const table = symbols(parsed)
  for (const [needle, path] of [['get(', 'Router.php'], ['find(', 'Builder.php'], ['create(', 'App.php']]) {
    const targets = table.resolve(parsed.get('App.php'), values['App.php'], values['App.php'].lastIndexOf(needle))
    assert.deepEqual(targets.map(s => s.path), [path])
  }
})

test('injected services can use untyped properties in older Laravel applications', () => {
  const text = String.raw`<?php namespace App;
class Controller {
    private $service;
    public function __construct(User $user) { $this->service = $user; }
    public function run() { $this->service->save(); }
}`
  const caller = parseFile('Controller.php', text)
  assert.deepEqual(index.resolve(caller, text, text.indexOf('save')).map(s => s.owner), ['App\\User'])
})

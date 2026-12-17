import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { createServer as pipeServer } from 'node:net'
import { classify } from '../app/worker.mjs'
import { localOllama } from '../app/ollama.mjs'
import { dashboard } from '../app/launcher.mjs'
import { writeFileSync } from 'node:fs'

const temp = mkdtempSync(join(tmpdir(), 'seeker-test-'))
process.env.SEEKER_HOME = join(temp, '测试资料')
const { project, guidance } = await import('../app/core.mjs')
after(() => rmSync(temp, { recursive: true, force: true }))
const app = resolve(import.meta.dirname, '../app')
function fixture() {
  const cwd = mkdtempSync(join(temp, 'project-'))
  mkdirSync(join(cwd, '.git'))
  const p = project(cwd)
  const view = () => p.run({ op: 'view' })
  const mode = (mode) => p.run({ op: 'settings', mode })
  function hook(turn, prompt, extra = {}) {
    const input = JSON.stringify({
      cwd,
      session_id: 'one',
      turn_id: String(turn),
      prompt,
      hook_event_name: 'UserPromptSubmit',
      ...extra,
    })
    const result = spawnSync(process.execPath, [join(app, 'hook.mjs')], {
      input,
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).hookSpecificOutput?.additionalContext || ''
  }
  return { ...p, view, mode, hook, cwd }
}
const sample = {
  topic: 'vector',
  aliases: '迭代器 扩容 insert',
  kind: 'question',
  detail: '未扩容时插入会怎样？',
  status: 'active',
}

test('off, record, simple, deep and idempotent Stop', () => {
  const { hook, mode, view, run, database } = fixture()
  assert.equal(hook(0, '我知道 vector'), '')
  assert.ok(!existsSync(database))
  assert.equal(view().config.mode, 'off')
  run({ op: 'put', item: sample })
  assert.equal(hook(1, '我知道 vector'), '')
  assert.deepEqual(view().stats, [])
  mode('record')
  assert.equal(hook(2, '我知道 vector 扩容，我不理解迭代器失效'), '')
  assert.equal(hook(2, '我知道 vector 扩容'), '')
  for (let i = 0; i < 2; i++)
    hook(2, null, { hook_event_name: 'Stop', last_assistant_message: '我知道 Python' })
  assert.deepEqual(view().stats, [{ n: 1, state: 'added', stopped: 1 }])
  assert.equal(view().items.filter((i) => i.status === 'pending').length, 2)
  mode('simple')
  const simple = hook(3, '修复 vector 迭代器失效')
  assert.match(simple, /最多两句/)
  assert.match(simple, /未扩容/)
  assert.doesNotMatch(simple, /我知道/)
  assert.ok(Buffer.byteLength(simple) <= 600)
  assert.equal(hook(3, '修复 vector 插入'), '')
  mode('deep')
  assert.match(hook(4, '如何判断迭代器有效性'), /迁移方法/)
  assert.equal(hook(5, '只给 vector 补丁'), '')
  assert.equal(hook(6, '讨论 Python 切片'), '')
  assert.equal(hook(7, '这次别记录 vector'), '')
  assert.equal(hook(8, '我知道 vector 密码'), '')
  assert.equal(hook(9, '我知道 vector', { agent_id: 'child' }), '')
  assert.equal(
    view().stats.reduce((s, x) => s + x.n, 0),
    5,
  )
})

test('pause skips exactly one eligible turn including its retries', () => {
  const { mode, run, view, hook } = fixture()
  mode('simple')
  run({ op: 'put', item: sample })
  run({ op: 'pause', paused: true })
  assert.equal(hook(1, '我理解 vector'), '')
  assert.equal(hook(1, '我理解 vector'), '')
  assert.equal(view().paused, false)
  assert.deepEqual(view().stats, [])
  assert.equal(view().items.length, 1)
  assert.match(hook(2, 'vector 插入'), /未扩容/)
})

test('Chinese, C++ and aliases, edit conflict, mute, delete, project isolation', () => {
  const { run, cwd } = fixture()
  const sub = join(cwd, 'sub')
  mkdirSync(sub)
  const put = (item) => run({ op: 'put', item }).item
  const lookup = (query) => run({ op: 'preview', query }).items
  const saved = put({ ...sample, aliases: 'C++ 迭代器 insert' })
  assert.deepEqual(lookup('C++'), [saved])
  assert.deepEqual(lookup('C#'), [])
  assert.deepEqual(project(sub).run({ op: 'preview', query: 'std::vector' }).items, [saved])
  assert.deepEqual(fixture().view().items, [])
  const changed = put({ ...saved, detail: '已理解未扩容情况', kind: 'ability' })
  assert.throws(() => put(saved), /刷新/)
  assert.deepEqual(lookup('INSERT'), [changed])
  const muted = put({ ...changed, status: 'muted' })
  assert.deepEqual(lookup('迭代器'), [])
  const active = put({ ...muted, status: 'active' })
  run({ op: 'remove', item: active })
  assert.deepEqual(lookup('vector'), [])
  assert.deepEqual(run({ op: 'view' }).items, [])
  put({ ...sample, kind: 'preference' })
  assert.deepEqual(lookup('vector'), [])
  assert.equal(guidance('record', [sample]), '')
})

test('late model writes cannot override corrections or revive records', () => {
  const { mode, run, view } = fixture()
  mode('record')
  const submit = (key) => run({ op: 'submit', key, eligible: true })
  const finish = (key) => run({ op: 'finish', key, proposals: [sample] })
  submit('a')
  mode('off')
  mode('simple')
  finish('a')
  assert.deepEqual(view().items, [])
  submit('b')
  const item = run({ op: 'put', item: sample }).item
  submit('c')
  run({ op: 'remove', item })
  finish('b')
  finish('c')
  assert.deepEqual(view().items, [])
  submit('d')
  assert.throws(() => run({ op: 'finish', key: 'd', proposals: [sample, { ...sample, kind: 'bad' }] }))
  assert.deepEqual(view().items, [])
  assert.equal(finish('d').added, 1)
  assert.equal(view().items[0].status, 'pending')
})

test('offline worker does not block guidance or persist private signals', () => {
  const { run, hook, view } = fixture()
  run({ op: 'settings', mode: 'simple', model: 'missing' })
  run({ op: 'put', item: sample })
  assert.match(hook(1, '我了解 std::vector'), /未扩容/)
  assert.deepEqual(view().stats, [{ n: 1, state: 'failed', stopped: 0 }])
  assert.equal(view().items.length, 1)
  assert.equal(guidance('simple', [
    { ...sample, detail: '界'.repeat(120) },
    { ...sample, kind: 'preference', detail: '用反例' },
  ]), '')
})

test('project Ollama endpoint and Qwen settings stay local to one project', async () => {
  const p = fixture()
  p.view()
  const file = p.database + '.ollama.json'
  writeFileSync(file, JSON.stringify({ port: 11435, gpuLayers: 24 }))
  const server = localOllama(p)
  assert.equal(localOllama(fixture()).endpoint, 'http://127.0.0.1:11434/api/')
  await classify('seeker-qwen3.5:9b-q4_k_m', ['我想学习 SQLite'], async (url, request) => {
    const body = JSON.parse(request.body)
    assert.equal(url, 'http://127.0.0.1:11435/api/chat')
    assert.equal(body.think, false)
    assert.equal(body.options.num_ctx, 2048)
    assert.equal(body.options.num_gpu, 24)
    return Response.json({ message: { content: '{"items":[]}' } })
  }, server)
  writeFileSync(file, JSON.stringify({ port: '11435/other' }))
  assert.throws(() => localOllama(p), /端口无效/)
})

test('model labels must be grounded in original statements', async () => {
  const mock = (topic) => async () =>
    Response.json({
      message: {
        content: JSON.stringify({
          items: [{ index: 0, topic, kind: 'question' }],
        }),
      },
    })
  const signals = ['我不理解 vector 扩容']
  assert.deepEqual(await classify('demo', signals, mock('vector')), [
    { topic: 'vector', kind: 'question', detail: signals[0] },
  ])
  await assert.rejects(classify('demo', signals, mock('deque')))
})

test('MCP protocol, scope checks and idempotent changes', async (t) => {
  const { cwd, view } = fixture()
  view()
  const child = spawn(process.execPath, [join(app, 'mcp.mjs')], { cwd })
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  async function request(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    return JSON.parse((await lines.next()).value).result
  }
  const call = (name, args = {}) => request('tools/call', { name, arguments: { workspace: cwd, ...args } })
  const output = (r) => JSON.parse(r.content[0].text)
  assert.equal((await request('initialize', { protocolVersion: '2025-06-18' })).protocolVersion, '2025-06-18')
  const tools = (await request('tools/list')).tools
  assert.equal(tools.length, 5)
  assert.ok(tools.some(t => t.name === 'open_dashboard'))
  assert.equal((await call('open_dashboard', { workspace: temp })).isError, true)
  assert.equal((await call('get_status', { workspace: temp })).isError, true)
  const { change } = output(await call('preview_changes', { item: sample }))
  assert.ok(change)
  assert.equal(view().items.length, 0)
  const saved = output(await call('apply_changes', { change }))
  assert.deepEqual(output(await call('apply_changes', { change })), saved)
  assert.deepEqual(output(await call('search_items', { query: '扩容' })), [saved.item])
  child.stdin.end()
  await once(child, 'exit')
})

test('dashboard starts on demand, reuses per-project ports and leaves recording off', async (t) => {
  const processes = []
  const start = (...args) => {
    const child = spawn(...args)
    processes.push(child)
    return child
  }
  t.after(async () => {
    for (const child of processes) {
      if (child.exitCode !== null || child.signalCode) continue
      const stopped = once(child, 'exit')
      child.kill()
      await stopped
    }
  })
  const a = fixture()
  const b = fixture()
  assert.ok(!existsSync(a.database))
  const first = await dashboard(a, start)
  assert.match(first.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal((await fetch(first.url)).status, 200)
  assert.equal(a.view().config.mode, 'off')
  assert.deepEqual(await dashboard(a, start), { url: first.url, reused: true })
  assert.notEqual((await dashboard(b, start)).url, first.url)
  assert.equal(processes.length, 2)
})

test('local dashboard API, preview is read only and legacy discovery checks registration', async (t) => {
  const p = fixture()
  const { cwd, view } = p
  const server = spawn(process.execPath, [join(app, 'dashboard.mjs'), cwd], {
    env: { ...process.env, SEEKER_PORT: '0' },
  })
  t.after(() => server.kill())
  const [line] = await once(server.stdout, 'data')
  const origin = line.toString().trim()
  const legacy = pipeServer((socket) => socket.once('data', () => socket.end()))
  const old = { ...p, pipe: p.pipe + '-old' }
  legacy.listen(old.pipe)
  t.after(() => legacy.close())
  await once(legacy, 'listening')
  await assert.rejects(dashboard(old), /旧版/)
  writeFileSync(p.database + '.legacy.json', JSON.stringify({ pid: server.pid, port: Number(new URL(origin).port) }))
  assert.deepEqual(await dashboard(old), { url: origin, reused: true })
  const post = (body, source = origin) =>
    fetch(origin + '/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: source },
      body: JSON.stringify(body),
    })
  assert.equal((await post({ op: 'view' }, 'http://localhost')).status, 403)
  assert.equal((await post({ op: 'put', item: sample })).status, 200)
  const before = view()
  const result = await (await post({ op: 'preview', mode: 'simple', query: 'vector' })).json()
  assert.match(result.context, /未扩容/)
  assert.deepEqual(view(), before)
  server.kill()
  await once(server, 'exit')
})

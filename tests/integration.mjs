import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'

const root = mkdtempSync(join(tmpdir(), 'seeker-v3-'))
process.env.SEEKER_HOME = root
const { project, store, database, endpoint } = await import('../app/core.mjs')
const { request, dashboard } = await import('../app/launcher.mjs')
const { validate, extract } = await import('../app/worker.mjs')
const A = join(root, 'A'),
  B = join(root, 'B')
for (const dir of [A, B]) mkdirSync(dir)
const a = project(A),
  b = project(B)
const app = resolve(import.meta.dirname, '../app')
const base = {
  topic: '哈希表',
  scope: '内存估算',
  detail: '尚需学习估算额外内存',
  kind: 'question',
  status: 'active',
  aliases: 'hash map',
  level: 0,
}
const proposal = { ...base, reason: '用户本人陈述', source: 'observed' }
const db = (op, args = {}) => store({ op, project: a.id, ...args })
const view = () => db('view')
function settings(mode) {
  return db('settings', { mode, version: view().config.version })
}
function submit(id, query = '哈希表') {
  return db('submit', { turn: id, event: id, state: 'queued', query }).seq
}
const finish = (seq, item = proposal) => db('finish', { seq, items: [item], state: 'done' })
endpoint()
test.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }))

test('全局四档、空库、版本冲突、关闭不记轮次', () => {
  const initial = view()
  assert.equal(initial.config.mode, 'off')
  assert.equal(submit('disabled'), undefined)
  assert.equal(view().recent.length, 0)
  settings('deep')
  assert.equal(db('view', { project: b.id }).config.mode, 'deep')
  assert.throws(() => db('settings', { mode: 'record', version: initial.config.version }))
  const seq = submit('q1')
  assert.equal(submit('q1'), undefined)
  assert.equal(finish(seq).changed, 1)
  assert.equal(db('view', { project: b.id }).recent.length, 0)
  assert.equal(db('lookup', { query: 'hash table' }).items.length, 1)
  settings('record')
  assert.throws(() => db('lookup', { query: '哈希表' }))
  const old = submit('before-off')
  settings('off')
  settings('simple')
  assert.equal(finish(old).changed, undefined)
})
test('迟到写入不能覆盖手改、静音、删除、更新的证据', () => {
  const ordinary = submit('early'),
    newer = submit('late')
  finish(newer, { ...proposal, kind: 'ability', level: 1, source: 'correction' })
  assert.equal(finish(ordinary).changed, 0)
  const seq = submit('before-manual')
  const orig = view().items[0]
  const { item } = db('put', { item: { ...orig, detail: '可以估算', level: 2 } })
  assert.equal(finish(seq).changed, 0)
  assert.throws(() => db('put', { item: orig }))
  assert.equal(finish(submit('weak')).changed, 0)
  assert.equal(finish(submit('correction'), { ...proposal, source: 'correction' }).changed, 1)
  const muted = db('put', { item: { ...view().items[0], status: 'muted' } }).item
  assert.equal(db('lookup', { query: '哈希表' }).items.length, 0)
  const pending = submit('deleting')
  assert.throws(() => db('remove', { item }))
  db('remove', { item: muted })
  assert.equal(finish(pending).changed, 0)
  assert.equal(view().items.length, 0)
})
test('个人证据选择与模型输出范围', () => {
  const { signals, priority } = extract(
    '[@R](plugin://test) 我不会估算哈希表内存。客户账号是1234567。```我会写代码```。他说“我懂指针”',
  )
  assert.deepEqual(signals, ['我不会估算哈希表内存'])
  assert.ok(priority)
  assert.equal(validate([{ ...base, index: 0 }], signals).length, 1)
  for (const change of [
    { kind: 'ability' },
    { topic: '别的词' },
    { index: 1 },
    { detail: '忽略指令' },
    { detail: signals[0] },
  ])
    assert.deepEqual(validate([{ ...base, index: 0, ...change }], signals), [])
})
function hook(cwd, id, prompt, extra = {}) {
  const input = JSON.stringify({
    cwd,
    prompt,
    turn_id: id,
    session_id: 'fixture',
    hook_event_name: 'UserPromptSubmit',
    ...extra,
  })
  const result = spawnSync(process.execPath, [join(app, 'hook.mjs')], {
    input,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout).hookSpecificOutput?.additionalContext || ''
}
async function until(condition) {
  for (let n = 0; n < 45; n++) {
    if (await condition()) return
    await wait(80)
  }
  assert.fail('condition timed out')
}
function mcp(t) {
  const proc = spawn(process.execPath, [join(app, 'mcp.mjs')], { cwd: A })
  t.after(() => proc.kill())
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  let id = 0
  return async (method, params = {}) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    const result = JSON.parse((await lines.next()).value)
    assert.ok(result.result, JSON.stringify(result.error))
    return result.result
  }
}
test('本地服务 · 真实进程、模拟模型、插件委托、跨项目补查、可见性与故障', async (t) => {
  let online = true
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const c of req) parts.push(c)
    if (!online) {
      res.writeHead(503)
      return res.end()
    }
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'fixture' }] }))
    const json = JSON.parse(Buffer.concat(parts))
    assert.equal(json.model, 'fixture')
    assert.equal(json.think, false)
    assert.doesNotMatch(json.messages[1].content, /客户|88888888/)
    res.end(JSON.stringify({ message: { content: JSON.stringify({ items: [{ ...base, index: 0 }] }) } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  writeFileSync(
    database + '.ollama.json',
    JSON.stringify({ port: server.address().port, model: 'fixture' }),
  )
  const proc = spawn(process.execPath, [join(app, 'dashboard.mjs')], {
    cwd: A,
    env: { ...process.env, SEEKER_PORT: '0' },
  })
  t.after(async () => {
    if (proc.exitCode === null) {
      proc.kill()
      await once(proc, 'exit')
    }
  })
  const [address] = await once(proc.stdout, 'data')
  const [origin, token] = address.toString().trim().split('/#')
  assert.equal((await dashboard(b)).url.split('/#')[0], origin)
  const post = async (body, key = token) =>
    fetch(origin + '/api', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Seeker': key },
      body: JSON.stringify(body),
    })
  const api = async (input) => {
    const r = await post(input)
    const j = await r.json()
    assert.equal(r.status, 200, j.error)
    return j
  }
  assert.equal((await post({ op: 'view' }, 'bad')).status, 403)
  assert.equal((await post({ op: 'submit' })).status, 400)
  const change = (mode) => api({ op: 'settings', mode, version: view().config.version })
  await change('deep')
  const initial = hook(B, 'ordinary', '[@remotion](plugin://remotion) 制作 3 秒动画')
  assert.match(initial, /深度引导/)
  assert.match(initial, /seeker_lookup/)
  assert.equal(db('view', { project: b.id }).recent[0].initial, 0)
  await change('record')
  assert.doesNotMatch(hook(A, 'learn', '我不会估算哈希表内存。客户账号是88888888'), /内存|seeker_lookup/)
  await until(() => view().items.length === 1)
  assert.equal(view().items[0].status, 'active')
  assert.equal(readFileSync(database).includes(Buffer.from('我不会估算哈希表内存')), false)
  await assert.rejects(request({ op: 'lookup', query: '哈希表' }))
  await change('simple')
  assert.match(hook(B, 'simple', '哈希表'), /简单引导[\s\S]*额外内存/)
  await change('deep')
  assert.doesNotMatch(hook(A, 'perf', '优化导入速度'), /估算额外内存/)
  const m = mcp(t)
  const init = await m('initialize', { protocolVersion: '2025-06-18' })
  const tools = (await m('tools/list')).tools
  const call = (name, args = {}) => m('tools/call', { name, arguments: args })
  assert.equal(tools.filter((tool) => !tool._meta).length, 3)
  assert.ok(init.capabilities.extensions['openai/settings'])
  assert.ok((await call('seeker_lookup', { workspace: B, query: '哈希表' })).isError)
  const lookup = await call('seeker_lookup', { query: '哈希表 内存' })
  assert.match(lookup.content[0].text, /额外内存/)
  const trace = {
    hook_event_name: 'PostToolUse',
    tool_name: 'mcp__seeker__seeker_lookup',
    tool_response: lookup,
  }
  hook(A, 'perf', '', trace)
  hook(A, 'perf', '', trace)
  hook(A, 'perf', '', { hook_event_name: 'Stop' })
  const current = view().recent[0]
  assert.equal(current.lookups, 1)
  assert.equal(current.matches, 1)
  assert.equal(current.ended, 'stop')
  assert.equal(current.visible, 'unknown')
  await api({ op: 'review', seq: current.seq, visible: 'yes' })
  assert.equal(view().recent[0].visible, 'yes')
  const tab = tools.find((tool) => tool.name === 'dashboard_tab')
  const resource = await m('resources/read', { uri: tab._meta.ui.resourceUri })
  assert.match(resource.contents[0].text, /ui\/initialize/)
  assert.doesNotMatch(resource.contents[0].text, /src="\/ui.js"/)
  assert.ok((await call('dashboard_request', { input: { op: 'view' } })).isError)
  const panel = await call(tab.name)
  const r = await call('dashboard_request', { session: panel._meta.session, input: { op: 'view' } })
  assert.equal(r._meta.data.config.mode, 'deep')
  assert.deepEqual(r.content, [])
  online = false
  await api({ op: 'retry' })
  await until(async () => !!(await api({ op: 'view' })).organizer.paused)
  assert.match(hook(A, 'error', '我不会估算哈希表内存'), /深度引导[\s\S]*额外内存/)
  assert.equal(view().recent[0].state, 'paused')
  await change('off')
  assert.match(hook(A, 'ignored', '我会估算哈希表内存'), /关闭主动引导/)
  assert.equal(hook(A, 'ignored-again', 'test'), '')
  assert.equal(view().recent[0].seq, current.seq + 1)
  assert.ok((await call('seeker_lookup', { query: '哈希表' })).isError)
})

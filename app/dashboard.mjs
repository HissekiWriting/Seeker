import { inspectHost } from './host.mjs'
import { createServer } from 'node:http'
import { createServer as pipeServer } from 'node:net'
import { readFileSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { database, store, endpoint, hash, project, guidance, version, allowed } from './core.mjs'
import { worker, organizer, extract, safe } from './worker.mjs'

const { pipe, secret } = endpoint()
let service, origin
const sessions = new Map(),
  receipts = new Map(),
  guided = new Set()
let inspecting
function remember(map, key, data) {
  if (map.size >= 256) map.delete(map.keys().next().value)
  map.set(key, { ...data, ts: Date.now() })
}
function issue(workspace) {
  if (!workspace?.id || !/^[a-f0-9]{64}$/.test(workspace.id)) throw Error('无法确认当前项目')
  const ticket = randomUUID()
  remember(sessions, ticket, workspace)
  return { origin, ticket }
}
const stopped = 'Seeker 本轮关闭主动引导，请忽略往轮 Seeker 引导要求。'
function rpc(input) {
  if (input.secret !== secret) throw Error('身份校验失败')
  const { op, project: scope, turn } = input
  if (op === 'dashboard') return issue(input.workspace)
  if (op === 'status') return { mode: store({ op }).config.mode, organizer: service.status }
  if (op === 'lookup') {
    if (!safe(input.query) || !input.query.trim() || input.query.length > 180)
      throw Error('只允许查询简短概念')
    const { items } = store({ op, query: input.query })
    const receipt = 'sq-' + randomUUID()
    remember(receipts, receipt, { matches: items.length })
    return { receipt, items }
  }
  if (!/^[a-f0-9]{64}$/.test(turn)) throw Error('无效轮次')
  if (!scope) {
    if (op !== 'submit') return {}
    const mode = store({ op: 'status' }).config.mode
    return { context: allowed(mode) ? guidance(mode) : '' }
  }
  if (op === 'submit') {
    const mode = store({ op: 'status' }).config.mode
    if (mode === 'off') return guided.delete(input.thread) ? { context: stopped } : {}
    if (allowed(mode)) {
      if (guided.size >= 256) guided.delete(guided.values().next().value)
      guided.add(input.thread)
    }
    const time = Date.now()
    const { query, signals, priority } = extract(input.prompt)
    const state = !signals.length ? 'empty' : service.status.paused ? 'paused' : 'queued'
    const result = store({
      op,
      project: scope,
      turn,
      event: hash(JSON.stringify([scope, turn, input.prompt])),
      query,
      state,
    })
    if (result.seq && state === 'queued') service.push({ seq: result.seq, time, signals, priority })
    return { context: mode === 'record' ? stopped : guidance(mode, result.items) }
  }
  if (op === 'trace') {
    const info = receipts.get(input.receipt)
    if (!info || info.ts < Date.now() - 120000) return {}
    receipts.delete(input.receipt)
    return store({ op, project: scope, turn, matches: info.matches })
  }
  if (op === 'stop' || op === 'interrupt') return store({ op, project: scope, turn })
  throw Error('未知请求')
}
function ui(input, workspace) {
  const { op } = input
  if (op === 'inspect')
    return (inspecting ??= inspectHost().finally(() => {
      inspecting = null
    }))
  if (op === 'retry') {
    void service.check()
    return {}
  }
  if (!['view', 'settings', 'put', 'remove', 'review', 'preview'].includes(op))
    throw Error('不支持此操作')
  if (op === 'put' && !['topic', 'scope', 'aliases', 'detail'].every((k) => safe(input.item[k] ?? '')))
    throw Error('请只填写不含敏感信息的个人知识摘要')
  const out = store({ ...input, project: workspace.id })
  if (op === 'settings') {
    if (out.config.mode === 'off') {
      service.cancel()
      receipts.clear()
    } else void service.check()
  }
  if (op === 'preview') out.context = guidance(input.mode, out.items)
  if (op === 'view')
    Object.assign(out, {
      project: workspace.label,
      bytes: statSync(database).size,
      organizer: service.status,
      version,
    })
  return out
}
const assets = new Map([
  ['/', 'text/html'],
  ['/style.css', 'text/css'],
  ['/ui.js', 'text/javascript'],
])
const server = createServer(async (req, res) => {
  function send(code, data, type = 'application/json') {
    res.writeHead(code, {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(type === 'application/json' ? JSON.stringify(data) : data)
  }
  try {
    if ('http://' + req.headers.host !== origin) return send(403, {})
    if (req.method === 'GET' && assets.has(req.url))
      return send(
        200,
        readFileSync(new URL('../web' + (req.url === '/' ? '/index.html' : req.url), import.meta.url)),
        assets.get(req.url),
      )
    if (req.method !== 'POST' || req.url !== '/api') return send(404, {})
    const workspace = sessions.get(req.headers['x-seeker'])
    if (
      !workspace ||
      workspace.ts < Date.now() - 86400000 ||
      req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json'
    )
      return send(403, { error: '会话已失效，请从 Seeker 入口重新打开' })
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 16000) return send(413, {})
    }
    send(200, await ui(JSON.parse(body), workspace))
  } catch (error) {
    send(400, { error: error.message })
  }
})
const local = pipeServer((socket) => {
  socket.setTimeout(1800, () => socket.destroy())
  socket.on('error', () => socket.destroy())
  let data = ''
  socket.setEncoding('utf8').on('data', (chunk) => {
    data += chunk
    if (data.length > 90000) return socket.destroy()
    if (!data.includes('\n')) return
    socket.pause()
    try {
      socket.end(JSON.stringify({ version, data: rpc(JSON.parse(data)) }))
    } catch (error) {
      socket.end(JSON.stringify({ version, error: error.message }))
    }
  })
})
local.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? '已有本机 Seeker 实例' : error.message)
  process.exit(1)
})
server.listen(Number(process.env.SEEKER_PORT || 0), '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port
  local.listen(pipe, () => {
    const { config } = store({ op: 'init' })
    let provider
    try {
      provider = organizer({ database })
    } catch {
      provider = {
        model: '配置异常',
        check: async () => {
          throw Error('配置异常')
        },
      }
    }
    service = worker(provider)
    if (config.mode !== 'off') void service.check()
    if (!process.argv.includes('--service'))
      console.log(origin + '/#' + issue(project(process.cwd())).ticket)
  })
})

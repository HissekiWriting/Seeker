import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { project } from './core.mjs'
import { dashboard } from './launcher.mjs'

const p = project(process.cwd())
const previews = new Map()
const str = { type: 'string' }
const item = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    version: { type: 'integer' },
    topic: str,
    aliases: str,
    detail: str,
    kind: { enum: ['ability', 'interest', 'question', 'preference'] },
    status: { enum: ['active', 'pending', 'muted'] },
  },
  required: ['topic', 'kind', 'detail', 'status'],
  additionalProperties: false,
}
function tool(name, description, properties = {}, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { workspace: str, ...properties },
      required: ['workspace', ...required],
      additionalProperties: false,
    },
  }
}
const tools = [
  tool('open_dashboard', '仅当用户要求打开 Seeker 仪表盘时，启动或复用当前项目工作台，返回本机地址'),
  tool('get_status', '获取当前项目 Seeker 模式和资料数量'),
  tool('search_items', '按关键词查找学习资料，最多返回五条', { query: str }),
  tool('preview_changes', '预览用户明确要求的新建或修改。已有条目需要 id 和 version', { item }, ['item']),
  tool('apply_changes', '提交经用户授权的变更编号', { change: str }, ['change']),
]
async function call(name, args) {
  if (project(args.workspace).id !== p.id) throw Error('MCP 与当前项目不一致，请检查启动目录')
  if (name === 'open_dashboard') return dashboard(p)
  if (!existsSync(p.database)) throw Error('请先打开 Seeker 仪表盘')
  const { config, items } = p.run({ op: 'view' })
  if (name === 'get_status') return { mode: config.mode, count: items.length }
  if (name === 'search_items') {
    const q = (args.query || '').toLowerCase()
    return items.filter((i) => [i.topic, i.aliases, i.detail].join(' ').toLowerCase().includes(q)).slice(0, 5)
  }
  if (name === 'preview_changes') {
    const after = args.item
    const before = items.find((i) => i.id === after.id)
    if (after.id && (!before || before.version !== after.version)) throw Error('版本不一致')
    const change = randomUUID()
    if (previews.size >= 32) previews.delete(previews.keys().next().value)
    previews.set(change, { after, expires: Date.now() + 300000 })
    return { change, before, after }
  }
  if (name === 'apply_changes') {
    const change = previews.get(args.change)
    if (!change || change.expires < Date.now()) throw Error('未知或过期的变更编号')
    return (change.result ??= p.run({ op: 'put', item: change.after }))
  }
  throw Error('未知工具')
}

for await (const line of createInterface({ input: process.stdin })) {
  let req
  try {
    req = JSON.parse(line)
    if (req.id === undefined) continue
    let result
    if (req.method === 'initialize') {
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
      const version = req.params?.protocolVersion
      result = {
        protocolVersion: versions.includes(version) ? version : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'seeker', version: '0.2.0' },
      }
    } else if (req.method === 'tools/list') result = { tools }
    else if (req.method === 'ping') result = {}
    else if (req.method === 'tools/call') {
      try {
        result = {
          content: [{ type: 'text', text: JSON.stringify(await call(req.params.name, req.params.arguments)) }],
        }
      } catch (err) {
        result = { isError: true, content: [{ type: 'text', text: err.message }] }
      }
    } else {
      console.log(
        JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } }),
      )
      continue
    }
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }))
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: '2.0',
        id: req?.id ?? null,
        error: { code: -32600, message: 'Invalid request' },
      }),
    )
  }
}

import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dashboard } from './launcher.mjs'

const asset = (name) => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8')
const resource = {
  uri: 'ui://seeker/dashboard-v3.html',
  name: 'Seeker 仪表盘',
  mimeType: 'text/html;profile=mcp-app',
}
const empty = { type: 'object', properties: {}, additionalProperties: false }
const app = { ui: { visibility: ['app'] } }
const readOnly = { readOnlyHint: true, openWorldHint: false }
const modes = { availableDisplayModes: ['fullscreen'], preferredDisplayMode: 'fullscreen' }
const settings = { readTool: 'dashboard_settings', updateTool: 'dashboard_settings_update' }
const icon = asset('index.html')
  .match(/<svg class="logo"[^>]*>[\s\S]*?<\/svg>/)[0]
  .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
const icons = [
  { src: 'data:image/svg+xml;base64,' + Buffer.from(icon).toString('base64'), mimeType: 'image/svg+xml' },
]

export const panelCapabilities = {
  resources: {},
  experimental: { 'openai/settings': settings },
  extensions: { 'openai/settings': settings },
}

function entry(name, title, entrypoints) {
  return {
    name,
    title,
    icons,
    description: '在 Codex 内展示Seeker 学习工作台',
    inputSchema: empty,
    annotations: readOnly,
    _meta: {
      ui: { ...app.ui, resourceUri: resource.uri },
      'openai/ui': { entrypoints },
    },
  }
}

export const panelTools = [
  entry('dashboard_show', '打开 Seeker 仪表盘', []),
  entry('dashboard_tab', 'Seeker 仪表盘', [{ type: 'thread' }]),
  {
    name: settings.readTool,
    inputSchema: empty,
    annotations: readOnly,
    _meta: app,
    outputSchema: {
      type: 'object',
      properties: {
        schema: { type: 'object' },
        values: { type: 'object' },
        layout: { type: 'array', items: { type: 'object' } },
      },
      required: ['schema', 'values'],
    },
  },
  {
    name: settings.updateTool,
    annotations: readOnly,
    _meta: app,
    inputSchema: {
      type: 'object',
      properties: { set: empty },
      required: ['set'],
      additionalProperties: false,
    },
    outputSchema: { type: 'object', properties: { values: empty }, required: ['values'] },
  },
  {
    name: 'dashboard_request',
    _meta: app,
    description: '处理已打开仪表盘里的交互，仅供工作台使用',
    inputSchema: {
      type: 'object',
      properties: { session: { type: 'string' }, input: { type: 'object' } },
      required: ['session', 'input'],
      additionalProperties: false,
    },
  },
]

export function resources(uri) {
  if (uri === undefined) return { resources: [resource] }
  if (uri !== resource.uri) throw Error('未知仪表盘资源')
  // Embed the same frontend. No iframe to localhost, no extra CORS permissions.
  const text = asset('index.html')
    .replace(
      '<link rel="stylesheet" href="/style.css" />',
      () => '<style>' + asset('style.css') + '</style>',
    )
    .replace(
      '<script type="module" src="/ui.js"></script>',
      () => '<script type="module">' + asset('panel.js') + '\n' + asset('ui.js') + '</script>',
    )
  return { contents: [{ ...resource, text, _meta: { 'openai/ui': modes } }] }
}

// UI data travels only in tool-result metadata. Never put learning records
// or the panel's session handle in model-visible text or structuredContent.
const sessions = new Map()
export async function panelCall(p, name, args = {}) {
  if (name === 'dashboard_request') {
    if (!sessions.has(args.session)) throw Error('请重新打开 Seeker 仪表盘')
    const info = sessions.get(args.session)
    const { url } = info.url ? info : await dashboard(p)
    info.url = url
    const [origin, ticket] = url.split('/#')
    const res = await fetch(origin + '/api', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { Origin: origin, 'X-Seeker': ticket, 'Content-Type': 'application/json' },
      body: JSON.stringify(args.input),
    })
    const data = await res.json()
    if (!res.ok) info.url = null
    if (!res.ok) throw Error(data.error || '工作台请求失败')
    return { content: [], _meta: { data } }
  }
  if (name === settings.updateTool) {
    if (!args.set || Object.keys(args.set).length) throw Error('请在仪表盘内修改配置')
    return { content: [], structuredContent: { values: {} } }
  }
  if (Object.keys(args).length) throw Error('仪表盘入口不接受参数')
  if (name === settings.readTool) {
    return {
      content: [],
      structuredContent: {
        schema: { type: 'object', properties: {} },
        values: {},
        layout: [
          { kind: 'group', title: '学习工作台', items: [{ kind: 'tool', tool: 'dashboard_show' }] },
        ],
      },
    }
  }
  if (name !== 'dashboard_show' && name !== 'dashboard_tab') throw Error('未知入口')
  const session = randomUUID()
  if (sessions.size >= 64) sessions.delete(sessions.keys().next().value)
  sessions.set(session, {})
  return { content: [], _meta: { session } }
}

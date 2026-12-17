import { createServer } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { project, guidance } from './core.mjs'
import { models, worker } from './worker.mjs'
import { localOllama } from './ollama.mjs'

const p = project(process.argv[2] || process.cwd())
const assets = new Map([
  ['/', 'text/html'],
  ['/style.css', 'text/css'],
  ['/ui.js', 'text/javascript'],
])
p.run({ op: 'view' })
const ollama = localOllama(p)
const service = worker(p, ollama, () => server.address().port)
service.on('error', () => {
  console.error('当前项目已有服务，或无法建立本地管道')
  process.exit(1)
})
service.once('listening', () => console.log(origin))
let origin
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
    if (req.method === 'GET' && assets.has(req.url)) {
      const file = req.url === '/' ? '/index.html' : req.url
      return send(200, readFileSync(new URL('../web' + file, import.meta.url)), assets.get(req.url))
    }
    if (req.method !== 'POST' || req.url !== '/api') return send(404, {})
    if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
      return send(403, {})
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 16000) return send(413, {})
    }
    const input = JSON.parse(body)
    if (input.op === 'models') return send(200, { models: await models(ollama) })
    if (!['view', 'put', 'remove', 'settings', 'preview', 'pause'].includes(input.op)) return send(400, {})
    if (
      input.op === 'settings' &&
      input.model &&
      input.mode !== 'off' &&
      !(await models(ollama)).includes(input.model)
    )
      throw Error('请选用本机已有模型')
    const result = p.run(input)
    if (input.op === 'view') {
      result.project = basename(p.root)
      result.bytes = statSync(p.database).size
    }
    if (input.op === 'preview') result.context = guidance(input.mode, result.items)
    send(200, result)
  } catch (error) {
    send(400, { error: error.message })
  }
})
server.listen(Number(process.env.SEEKER_PORT || 0), '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port
  service.listen(p.pipe)
})

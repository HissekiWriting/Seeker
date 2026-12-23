import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// Ask the host what it loaded. Never change trust or launch a model turn.
export async function inspectHost(cwd = process.cwd()) {
  const child = spawn('codex', ['app-server'], {
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  let id = 0
  const waiting = new Map()
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    try {
      const msg = JSON.parse(line)
      const callback = waiting.get(msg.id)
      if (callback) {
        waiting.delete(msg.id)
        callback(msg)
      }
    } catch {
      /* not a JSON-RPC reply */
    }
  })
  function stop() {
    for (const callback of waiting.values()) callback({ error: true })
    waiting.clear()
  }
  child.once('error', stop)
  child.once('exit', stop)
  child.stdin.on('error', stop)
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, (msg) =>
        msg.error ? reject(Error('无法核实 Codex 接入，请检查本机 CLI')) : resolve(msg.result),
      )
      child.stdin.write(JSON.stringify({ method, params, id }) + '\n')
    })
  const timer = setTimeout(stop, 12000)
  try {
    await send('initialize', {
      clientInfo: { name: 'seeker_check', title: 'Seeker', version: '0.3.0' },
      capabilities: { experimentalApi: true },
    })
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n')
    const resp = await send('hooks/list', { cwds: [cwd] })
    const hooks = resp.data
      .flatMap((e) => e.hooks)
      .filter((x) => x.pluginId === 'seeker@seeker-local')
      .map(({ eventName, enabled, trustStatus }) => ({ eventName, enabled, trustStatus }))
    const result = await send('mcpServerStatus/list', { serverName: 'seeker' })
    const mcp = result.data.find((x) => x.name === 'seeker')
    const lookup = !!mcp?.tools?.seeker_lookup
    const ready =
      lookup &&
      ['userPromptSubmit', 'postToolUse', 'stop', 'interrupt'].every((name) =>
        hooks.some((h) => h.eventName === name && h.enabled && h.trustStatus === 'trusted'),
      )
    return {
      hooks,
      lookup,
      ready,
      tools: Object.keys(mcp?.tools || {}),
      resources: mcp?.resources?.map((r) => r.uri) || [],
    }
  } finally {
    clearTimeout(timer)
    lines.close()
    child.stdin.end()
    child.kill()
    child.stdout.destroy()
    child.unref()
  }
}

// Included only in the MCP App resource. The ordinary localhost page uses fetch.
async function connectPanel() {
  const pending = new Map()
  let sequence = 0
  let receiveSession
  const session = new Promise((resolve) => {
    receiveSession = resolve
  })
  const send = (msg) => window.parent.postMessage({ jsonrpc: '2.0', ...msg }, '*')
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence
      const timeout = setTimeout(() => {
        pending.delete(id)
        reject(Error('Codex 连接超时，请重新打开仪表盘'))
      }, 40000)
      pending.set(id, (msg) => {
        clearTimeout(timeout)
        pending.delete(id)
        if (msg.error) reject(Error(msg.error.message))
        else resolve(msg.result)
      })
      send({ id, method, params })
    })
  }
  function layout(context) {
    if (!context?.safeAreaInsets) return
    const { top, right, bottom, left } = context.safeAreaInsets
    document.body.style.padding = [top, right, bottom, left].map((v) => (v || 0) + 'px').join(' ')
  }
  window.addEventListener('message', ({ source, data }) => {
    if (source !== window.parent || data?.jsonrpc !== '2.0') return
    if (data.method === 'ui/notifications/tool-result' && data.params?._meta?.session) {
      receiveSession(data.params._meta.session)
    } else if (data.method === 'ui/notifications/host-context-changed') layout(data.params)
    else if (data.method === 'ui/resource-teardown') send({ id: data.id, result: {} })
    else if (!data.method) pending.get(data.id)?.(data)
  })
  const host = await rpc('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'Seeker', version: '0.3.0' },
    appCapabilities: { availableDisplayModes: ['fullscreen'] },
  })
  send({ method: 'ui/notifications/initialized', params: {} })
  layout(host.hostContext)
  const version = host.hostInfo?.version
  if (/^26\.\d+\.\d+/.test(version) && version.localeCompare('26.928.20710', 'en', { numeric: true }) < 0)
    throw Error('请更新 Codex 桌面端后打开仪表盘。')
  const key = await Promise.race([
    session,
    new Promise((_, reject) => setTimeout(() => reject(Error('未收到工作台会话，请重新打开')), 15000)),
  ])
  window.seekerRequest = async (input) => {
    const result = await rpc('tools/call', {
      name: 'dashboard_request',
      arguments: { session: key, input },
    })
    if (result.isError || !result._meta?.data)
      throw Error(result.content?.[0]?.text || '工作台未返回数据')
    return result._meta.data
  }
}

try {
  await connectPanel()
} catch (error) {
  document.body.textContent = error.message + ' 也可以在会话里发送“打开 Seeker 仪表盘”。'
  throw error
}

import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// The project's existing worker pipe owns discovery. Never follow a URL supplied
// by a tool caller or look for open ports in unrelated projects.
function discover(project) {
  return new Promise((resolve, reject) => {
    const socket = connect(project.pipe)
    let reply = ''
    socket.setTimeout(1000, () => socket.destroy(new Error('Seeker 服务响应超时')))
    socket.once('connect', () => socket.write('{"op":"dashboard"}\n'))
    socket.setEncoding('utf8').on('data', (chunk) => {
      reply += chunk
      if (reply.length > 5) socket.destroy(new Error('Seeker 端口无效'))
    })
    socket.once('error', (error) => {
      if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) resolve(null)
      else reject(error)
    })
    socket.once('end', () => {
      if (reply === '') return resolve(legacyDashboard(project))
      if (!/^\d{1,5}$/.test(reply) || Number(reply) > 65535 || !Number(reply)) {
        reject(new Error('请重启旧版 Seeker 工作台后重试'))
        return
      }
      resolve('http://127.0.0.1:' + reply)
    })
  })
}

// A v0.1 worker closes an unknown command without a reply. Only reuse a
// registered, still-running project instance serving this installation's UI.
async function legacyDashboard(project) {
  try {
    const { pid, port } = JSON.parse(await readFile(project.database + '.legacy.json', 'utf8'))
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1 || port > 65535)
      throw Error()
    process.kill(pid, 0) // Liveness probe only.
    const url = 'http://127.0.0.1:' + port
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) })
    const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8')
    if (res.ok && (await res.text()) === html) return url
  } catch {
    // No verified legacy service. Do not start another worker on the same pipe.
  }
  throw Error('请重启旧版 Seeker 工作台后重试')
}

export async function dashboard(project, start = spawn) {
  const existing = await discover(project)
  if (existing) return { url: existing, reused: true }

  const child = start(process.execPath, [join(import.meta.dirname, 'dashboard.mjs'), project.root], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, SEEKER_PORT: '0' },
  })
  let failure
  child.once('error', (err) => {
    failure = err
  })
  child.unref()
  // A concurrent launch can win the pipe. Always return the actual owner's port.
  for (let i = 0; i < 60; i++) {
    await delay(100)
    const url = await discover(project)
    if (url) return { url, reused: false }
    if (failure) throw failure
    if (child.exitCode !== null && i > 5) break
  }
  throw Error('Seeker 工作台启动失败，请检查本机编译产物和数据目录权限')
}

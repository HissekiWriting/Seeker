import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { endpoint, project, version } from './core.mjs'

function exchange({ pipe, secret }, input) {
  return new Promise((resolve, reject) => {
    const socket = connect(pipe)
    let data = ''
    socket.setTimeout(1300, () => socket.destroy(Error('后台响应超时')))
    socket.on('error', reject)
    socket.once('connect', () => socket.write(JSON.stringify({ ...input, secret }) + '\n'))
    socket.setEncoding('utf8').on('data', (part) => {
      data += part
      if (data.length > 8e6) socket.destroy(Error('后台响应过长'))
    })
    socket.once('end', () => {
      try {
        const result = JSON.parse(data)
        if (result.version !== version) throw Error('后台版本已变更，请重启 Seeker')
        if (result.error) throw Error(result.error)
        resolve(result.data)
      } catch (error) {
        reject(error)
      }
    })
  })
}
export async function request(input, start = spawn) {
  const port = endpoint()
  const send = () =>
    exchange(port, input).catch((error) => {
      if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) return null
      throw error
    })
  const existing = await send()
  if (existing !== null) return existing
  const child = start(process.execPath, [join(import.meta.dirname, 'dashboard.mjs'), '--service'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: import.meta.dirname,
  })
  let failure
  child.once('error', (error) => {
    failure = error
  })
  child.unref()
  for (let i = 0; i < 30; ++i) {
    await delay(40)
    const result = await send()
    if (result !== null) return result
    if (failure) throw failure
  }
  throw Error('无法启动 Seeker，请检查编译产物和本机权限')
}
export async function dashboard(workspace = project(process.cwd())) {
  const { origin, ticket } = await request({ op: 'dashboard', workspace })
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin) || !/^[a-f0-9-]{36}$/.test(ticket))
    throw Error('本机地址异常')
  return { url: origin + '/#' + ticket }
}

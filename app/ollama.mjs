import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Machine-specific configuration stays alongside the personal database, outside the repository.
export function localOllama(project) {
  const path = project.database + '.ollama.json'
  const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  const { port = 11434, modelsDir, gpuLayers, model = 'seeker-qwen3.5:9b-q4_k_m' } = config
  if (typeof model !== 'string' || !model || /cloud/i.test(model)) throw Error('仅支持本地 Ollama 模型')
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Ollama 端口无效')
  if (modelsDir && (!isAbsolute(modelsDir) || !existsSync(modelsDir))) throw Error('本地模型库不存在')
  if (gpuLayers !== undefined && (!Number.isInteger(gpuLayers) || gpuLayers < 0))
    throw Error('Ollama GPU 层数无效')
  const host = '127.0.0.1:' + port
  const endpoint = 'http://' + host + '/api/'
  let starting
  async function ensureServer() {
    if (!modelsDir) return
    const alive = async () => {
      try {
        const res = await fetch(endpoint + 'version', {
          redirect: 'error',
          signal: AbortSignal.timeout(1000),
        })
        return res.ok && typeof (await res.json()).version === 'string'
      } catch {
        return false
      }
    }
    if (await alive()) return
    const child = spawn('ollama', ['serve'], {
      env: {
        ...process.env,
        OLLAMA_HOST: host,
        OLLAMA_MODELS: modelsDir,
        OLLAMA_NOPRUNE: 'true',
        OLLAMA_NO_CLOUD: '1',
      },
      stdio: 'ignore',
      windowsHide: true,
    })
    let failed = false
    child.on('error', () => {
      failed = true
    })
    const stop = () => child.kill()
    process.once('exit', stop)
    child.once('close', () => process.off('exit', stop))
    child.unref()
    for (let i = 0; i < 40 && !failed; i++) {
      await delay(500)
      if (await alive()) return
      if (child.exitCode !== null) break
    }
    throw Error('本地 Ollama 实例启动失败')
  }
  return {
    endpoint,
    model,
    gpuLayers,
    ready() {
      return (starting ??= ensureServer().finally(() => {
        starting = undefined
      }))
    },
  }
}

import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { project, hash, guidance } from './core.mjs'

const patterns = [
  ['question', /^(?:我)?(?:还|仍然)?(?:不知道|不清楚|不理解|不懂|没弄懂|不确定)(.+)$/u],
  ['ability', /^我(?:已经|已)?(?:掌握了?|理解了?|了解|熟悉|知道|会用)(.+)$/u],
  ['interest', /^我(?:最近|现在)?(?:想学习?|正在学习|在学)(.+)$/u],
  ['preference', /^我(?:更)?(?:喜欢|偏好)(.+)$/u],
]
function explicitSignals(prompt) {
  const proposals = []
  for (const clause of prompt.split(/[，。！？,!?；;]/u)) {
    for (const [kind, pattern] of patterns) {
      const match = pattern.exec(clause.trim())
      if (!match) continue
      const detail = match[0]
      const content = match[1].trim()
      const topic = content.replaceAll('std::', '').match(/[a-z][a-z0-9+#.]{1,24}/i)?.[0] ||
        [...content].slice(0, 20).join('')
      if ([...topic].length >= 2 && Buffer.byteLength(detail) <= 360) proposals.push({ topic, detail, kind })
      break
    }
    if (proposals.length === 3) break
  }
  return proposals
}

function enqueue(pipe, data) {
  return new Promise((resolve) => {
    const socket = connect(pipe)
    const end = (ok) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(120, () => end(false))
    socket.on('error', () => end(false))
    socket.on('connect', () => socket.write(JSON.stringify(data) + '\n'))
    socket.once('data', (b) => end(b.toString() === '1'))
    socket.once('close', () => resolve(false))
  })
}

async function handle(event) {
  if (!event.cwd || !event.turn_id || !event.session_id || event.agent_id || event.agent_type) return {}
  const p = project(event.cwd)
  if (!existsSync(p.database)) return {}
  const key = hash(JSON.stringify([event.session_id, event.turn_id]))
  if (event.hook_event_name === 'Stop') {
    p.run({ op: 'stop', key }, 350)
    return {}
  }
  if (event.hook_event_name !== 'UserPromptSubmit') return {}
  const prompt = event.prompt?.trim()
  if (!prompt || /不(?:要|用)?记录|别记|不要保存|do not (record|save)|don't (record|save)/i.test(prompt))
    return {}
  // Conservative boundary for this release: never enqueue multiline, quoted or code-like content.
  if (
    Buffer.byteLength(prompt) > 1800 ||
    /[\x00-\x1f\x7f'"\x60{}<>\\/:=@]|密码|密钥|令牌|token|secret|password|api.key|sk-|https?|\d{7}/i.test(
      prompt.replaceAll('::', ''),
    )
  )
    return {}
  const guide = !/仅输出|只(?:给|要|输出|返回)|不要解释|别讲解|不要引导|json|only (?:return|output)/i.test(
    prompt,
  )
  const proposals = explicitSignals(prompt)
  const eligible = proposals.length > 0
  const state = p.run({ op: 'submit', key, query: prompt, guide, eligible }, 350)
  if (!state.config) return {}
  if (eligible) {
    const model = state.config.model
    if (model) {
      const ok = await enqueue(p.pipe, { key, model, signals: proposals.map((x) => x.detail) })
      if (!ok) p.run({ op: 'finish', key, proposals: [], failed: true }, 350)
    } else {
      p.run({ op: 'finish', key, proposals }, 350)
    }
  }
  const additionalContext = guidance(state.config.mode, state.items)
  return additionalContext
    ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }
    : {}
}

try {
  console.log(JSON.stringify(await handle(JSON.parse(readFileSync(0, 'utf8')))))
} catch {
  // A broken installation must never block or print private inputs to the user.
  console.log('{}')
}

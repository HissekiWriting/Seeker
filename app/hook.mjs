import { readFileSync } from 'node:fs'
import { project, hash } from './core.mjs'
import { request } from './launcher.mjs'

async function handle(event) {
  const { session_id, turn_id, hook_event_name, cwd } = event
  if (!session_id || !turn_id || event.agent_id || event.agent_type) return {}
  const op = { UserPromptSubmit: 'submit', Stop: 'stop', Interrupt: 'interrupt', PostToolUse: 'trace' }[
    hook_event_name
  ]
  if (!op) return {}
  const input = { op, thread: hash(session_id), turn: hash(JSON.stringify([session_id, turn_id])) }
  if (op === 'trace') {
    if (!/^mcp__seeker__seeker_lookup$/.test(event.tool_name)) return {}
    const m = JSON.stringify(event.tool_response ?? '').match(/sq-[a-f0-9-]{36}/)
    if (!m) return {}
    input.receipt = m[0]
  }
  try {
    input.project = project(cwd)?.id
  } catch {
    /* no trustworthy scope */
  }
  if (op === 'submit') input.prompt = String(event.prompt || '').slice(0, 12000)
  const result = await request(input)
  if (!result.context) return {}
  return { hookSpecificOutput: { hookEventName: hook_event_name, additionalContext: result.context } }
}
try {
  console.log(JSON.stringify(await handle(JSON.parse(readFileSync(0, 'utf8')))))
} catch {
  console.log('{}')
} // Seeker must never block an original task or log its input.

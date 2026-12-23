// Explicit opt-in real model check. Use separate storage, never user messages or live profile.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { database } from '../app/core.mjs'
const config = readFileSync(database + '.ollama.json')
const home = mkdtempSync(join(tmpdir(), 'seeker-qwen-'))
const dir = resolve(import.meta.dirname, '../app')
process.env.SEEKER_HOME = home
const core = await import('../app/core.mjs?fixture')
core.endpoint()
writeFileSync(core.database + '.ollama.json', config)
const proc = spawn(process.execPath, [join(dir, 'dashboard.mjs')], { cwd: home })
try {
  await once(proc.stdout, 'data')
  const view = () => core.store({ op: 'view', project: core.project(home).id })
  core.store({ op: 'settings', mode: 'deep', version: 1 })
  const send = (id, prompt) => {
    const start = Date.now()
    const { stdout } = spawnSync(process.execPath, [join(dir, 'hook.mjs')], {
      input: JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        cwd: home,
        session_id: 'fixture',
        turn_id: id,
        prompt,
      }),
      encoding: 'utf8',
    })
    console.log('Hook ms', Date.now() - start)
    return JSON.parse(stdout).hookSpecificOutput?.additionalContext || ''
  }
  async function verify(id, text) {
    assert.match(send(id, text), /深度引导/)
    for (let n = 0; n < 180; n++) {
      const { recent, items } = view()
      if (recent[0].state !== 'queued') {
        console.log(
          recent[0].state,
          recent[0].elapsed,
          'ms',
          items.map((i) => [i.topic, i.scope, i.kind, i.level, i.version]),
        )
        assert.equal(recent[0].state, 'updated')
        return items
      }
      await delay(1000)
    }
    assert.fail('model timeout')
  }
  assert.match(send('empty', '[@Remotion](plugin://remotion) 制作 3 秒片头'), /深度引导/)
  const first = await verify('first', '我不会估算哈希表额外内存开销')
  assert.equal(first[0].kind, 'question')
  const after = await verify('update', '纠正一下，我已经会估算哈希表内存开销')
  assert.equal(after.length, 1)
  assert.equal(after[0].kind, 'ability')
  assert.equal(after[0].version, 2)
  assert.match(send('again', '哈希表'), /内存/)
} finally {
  proc.kill()
  await once(proc, 'exit')
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}

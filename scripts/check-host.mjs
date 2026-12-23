import { inspectHost } from '../app/host.mjs'
const result = await inspectHost()
console.log(JSON.stringify(result, null, 2))
if (!result.ready) {
  console.error('尚未确认 Seeker 完整接入。请核对 Codex 设置中的 Hooks 及 MCP 加载情况。')
  process.exitCode = 1
}

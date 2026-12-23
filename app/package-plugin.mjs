import { cpSync, mkdirSync, writeFileSync, existsSync, readdirSync, copyFileSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { binary, version } from './core.mjs'

if (!existsSync(binary)) throw Error('请先编译 seeker')
const root = resolve(import.meta.dirname, '../build/marketplace')
const target = join(root, 'plugins/seeker')
const save = (path, data) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}
const category = 'Education & Research'
save(join(root, '.agents/plugins/marketplace.json'), {
  name: 'seeker-local',
  interface: { displayName: 'Seeker Local' },
  plugins: [
    {
      name: 'seeker',
      source: { source: 'local', path: './plugins/seeker' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
      category,
    },
  ],
})
const info = {
  name: 'seeker',
  version,
  description: '根据当轮实际发现检索个人学习资料，用本地 Ollama 异步整理',
}
const presentation = {
  displayName: 'Seeker',
  shortDescription: '结合任务事实引导学习，管理个人知识与会话记录',
  brandColor: '#116654',
  category,
  defaultPrompt: ['打开当前项目的 Seeker 仪表盘'],
}
if ([...presentation.shortDescription].length > 30) throw Error('插件副标题过长')
const schema = 'https://agent-plugins.org/schemas/1.0.0/'
save(join(target, 'plugin.json'), {
  $schema: schema + 'plugin.schema.json',
  ...info,
  extensions: { 'com.openai': { interface: presentation, hooks: './hooks/hooks.json' } },
})
// The Codex overlay runs the packaged copy. Absolute paths match this local marketplace only.
const command = 'node "' + join(target, 'app/hook.mjs') + '"'
const group = { hooks: [{ type: 'command', command, timeout: 3 }] }
const hooks = {
  UserPromptSubmit: [group],
  Stop: [group],
  Interrupt: [group],
  PostToolUse: [{ ...group, matcher: '^mcp__seeker__seeker_lookup$' }],
}
save(join(target, 'hooks/hooks.json'), { hooks })
save(join(target, '.codex-plugin/plugin.json'), {
  ...info,
  interface: presentation,
  skills: './skills/',
  mcpServers: './.mcp.json',
  hooks: { hooks },
})
const server = { command: process.execPath, args: [join(target, 'app/mcp.mjs')] }
save(join(target, '.mcp.json'), { mcpServers: { seeker: server } })
save(join(target, 'mcp.json'), {
  $schema: schema + 'mcp.schema.json',
  mcpServers: { seeker: { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/app/mcp.mjs'] } },
})
for (const dir of ['skills', 'web', 'app'])
  cpSync(resolve(import.meta.dirname, '..', dir), join(target, dir), {
    recursive: true,
    filter: (src) => basename(src) !== 'package-plugin.mjs',
  })
mkdirSync(join(target, 'build'), { recursive: true })
for (const file of readdirSync(dirname(binary))) {
  if (
    file === basename(binary) ||
    /^lib(?:gcc_s_seh-1|stdc\+\+-6|winpthread-1|sqlite3-0|jsoncpp-26)\.dll$/.test(file)
  )
    copyFileSync(join(dirname(binary), file), join(target, 'build', file))
}
console.log(root)

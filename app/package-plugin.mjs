import { cpSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { binary } from './core.mjs'

if (!existsSync(binary)) throw Error('请先编译 seeker')
const root = resolve(import.meta.dirname, '../build/marketplace')
const target = join(root, 'plugins/seeker')
const save = (path, data) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}
save(join(root, '.agents/plugins/marketplace.json'), {
  name: 'seeker-local',
  interface: { displayName: 'Seeker Local' },
  plugins: [
    {
      name: 'seeker',
      source: { source: 'local', path: './plugins/seeker' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
      category: 'Productivity',
    },
  ],
})
const hook = join(import.meta.dirname, 'hook.mjs')
const command = '"' + process.execPath + '" "' + hook + '"'
const handler = [{ hooks: [{ type: 'command', command, timeout: 3 }] }]
save(join(target, '.codex-plugin/plugin.json'), {
  name: 'seeker',
  version: '0.2.0',
  description: '按当前项目管理学习资料和回答引导',
  interface: {
    displayName: 'Seeker',
    shortDescription: '打开项目仪表盘，管理学习资料与 Codex 回答引导',
    brandColor: '#116654',
    defaultPrompt: ['打开当前项目的 Seeker 仪表盘'],
  },
  skills: './skills/',
  mcpServers: './.mcp.json',
  hooks: { hooks: { UserPromptSubmit: handler, Stop: handler } },
})
save(join(target, '.mcp.json'), {
  mcpServers: {
    seeker: { command: process.execPath, args: [join(import.meta.dirname, 'mcp.mjs')] },
  },
})
cpSync(resolve(import.meta.dirname, '../skills'), join(target, 'skills'), { recursive: true })
console.log(root)

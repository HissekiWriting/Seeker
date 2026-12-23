import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { project } from './core.mjs'
import { dashboard } from './launcher.mjs'

// The local environment action does not need a chat turn or MCP session.
const { url } = await dashboard(project(process.cwd()))
console.log(url)
if (!process.argv.includes('--print')) {
  const command =
    process.platform === 'win32'
      ? join(process.env.SystemRoot, 'explorer.exe')
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open'
  const browser = spawn(command, [url], { detached: true, stdio: 'ignore', windowsHide: true })
  browser.on('error', () => console.error('无法自动打开浏览器，请点击上面的本机地址。'))
  browser.unref()
}

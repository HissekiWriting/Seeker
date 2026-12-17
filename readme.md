# Seeker

面向 Codex 的本地学习资料库。你可以手动记录一个知识边界，检查下次相关提问会带入哪些信息，也可以开启按项目整理和回答引导。

当前为 Windows 开发版 v0.2。首次启动默认关闭自动处理，**单独使用仪表盘不需要安装插件或模型**。

## 从 Codex 打开工作台

安装下文的 Seeker 插件后，选择启动提示「打开当前项目的 Seeker 仪表盘」，也可以在技能列表选择「打开 Seeker 仪表盘」或直接发送同名请求。支持内置浏览器时，Skill 会请求在 Codex 内展示页面。没有内置浏览器时，使用回复中的本机链接。

这是插件启动提示，具体客户端可能还需发送消息或批准工具调用。当前版本没有注册常驻侧边栏按钮。仪表盘入口使用 MCP，独立于两个自动处理 Hook 的信任状态。

工作台按项目复用。首次调用在后台启动服务，重复调用通过项目管道获取本机端口，无需手动运行 npm 或记住地址。关闭页面不会停止后台服务。打开工作台不改变模型、记录模式或学习资料。若只想管理资料，可保持关闭模式。

自动处理由受信任的 Hook 触发。仅记录时不注入历史资料，简单和深度模式只在命中已启用资料且允许讲解时附加提示。使用 Ollama 整理时，后台工作台进程必须运行。重启电脑后可用插件入口重新启动。

## 快速体验

已编译的工作区可直接在项目根目录运行以下命令。

```powershell
npm start
```

打开终端输出的本机地址。每个项目同时运行一个工作台服务，用 Ctrl+C 退出。要管理其他项目，运行 `node app/dashboard.mjs "D:\Projects\Example"`。

1. 空库里点击「试用 vector 示例」，检查预填内容后保存。
2. 点击「预览提示」，对比简单与深度引导。试问不调用模型，不写学习记录，也不会改变当前档位。
3. 点击资料行，修改陈述或改为「已静音」，再试问。旧结论应当消失。
4. 装好插件后，在项目仪表盘切换到「仅记录」，在同一项目的新 Codex 会话输入“我不清楚 vector 扩容后引用是否有效”。刷新工作台，在「待确认」里校正主题并改为「已启用」。
5. 打开「简单引导」或「深度引导」，询问相关主题。主模型是否采纳提示由当前任务与用户要求决定。需要暂停时，可跳过下一次符合处理条件的提交及其重复事件。

## 从源码构建

已验证的环境为 Windows、PowerShell 7、MSYS2 UCRT64 GCC 15、CMake 4.1、Ninja、SQLite 3.51（启用 FTS5）、JsonCpp、Node.js 24。运行时仅使用 Node 内置模块，无需安装 npm 依赖。要求 Node.js 22.13 以上、CMake 3.21 以上及支持 C++20 的编译器。

在 MSYS2 UCRT64 环境中可用以下命令准备原生依赖。

```sh
pacman -S --needed mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-sqlite3 mingw-w64-ucrt-x86_64-jsoncpp mingw-w64-ucrt-x86_64-ninja
```

在 PowerShell 中确认 CMake 和 Node.js 可用后运行以下命令。

```powershell
$env:Path = "C:\msys64\ucrt64\bin;$env:Path"
./scripts/build.ps1
npm start
```

构建脚本先编译 `build/seeker.exe`，再运行 CTest 并生成本地插件市场。若没有全局 Ninja，也可预先执行 `py -3 -m pip install --target build/tools ninja`。非默认安装目录可传 `-Prefix` 并调整 PATH。单独回归测试可执行 `npm test`，测试只使用临时资料库。

## Codex 本地插件（可选）

插件通过 Codex 事件获得本轮输入。启用前可检查 `app/hook.mjs`、`app/mcp.mjs` 和生成的 `build/marketplace/plugins/seeker/.codex-plugin/plugin.json`。在需要安装插件的 Codex 配置环境里执行以下命令。

```powershell
npm run plugin
codex plugin marketplace add ./build/marketplace
codex plugin add seeker@seeker-local
codex plugin list --marketplace seeker-local --json
```

重新打开 Codex 会话，按宿主提示审核并信任两个命令 Hook。CLI 可用 `/hooks` 检查状态。未信任时插件可以被列出，但自动处理不会工作。开发插件引用本机 Node 和本仓库脚本的绝对路径，移动仓库、变更 Skill 或替换 Node 后须重新生成并更新安装。保持源码目录可信。

| 入口 | 用途 |
| --- | --- |
| UserPromptSubmit | 读取工作区档位，检索相关主题，收集明确的学习短句 |
| Stop | 只标记已有轮次结束，忽略助手回复和会话文件 |
| seeker-dashboard | 发现或启动当前项目工作台，优先在内置浏览器展示 |
| seeker-library | 按用户要求查询、整理、预览和提交资料变更 |
| seeker-review | 根据已启用资料出一道迁移练习 |

MCP 通过 stdio 提供 `open_dashboard`、`get_status`、`search_items`、`preview_changes`、`apply_changes`。传入的工作区必须和 MCP 进程启动项目一致。项目不一致时不会回退到别的资料库。明确发起的手动管理独立于自动档位，工具返回内容会进入当前会话。

## 本机 Ollama 与 Qwen3.5

本机 Seeker 项目选用 `seeker-qwen3.5:9b-q4_k_m`，由 `E:\modelscope\Qwen3.5-9B-Q4_K_M\Modelfile` 指向的 GGUF 导入。保留原始文件和现有 Ollama 模型库。模型选择和自动处理档位分开保存，关闭时不会自动分类。

当前机器的默认 Ollama 服务无法通过 Windows 目录联接读取模型清单。Seeker 在项目数据库旁读取 `<项目哈希>.sqlite.ollama.json`，使用如下本机配置。其他项目没有此文件时仍访问默认端口 11434。

```json
{
  "port": 11435,
  "modelsDir": "E:\\modelscope\\OllamaModels",
  "gpuLayers": 24
}
```

`modelsDir` 是 Ollama 管理的模型库，包含 blobs 和 manifests。打开仪表盘查询模型或执行分类时，若指定端口没有服务，Seeker 会用该路径启动本机 Ollama 子进程。启动参数仅对子进程生效。Qwen3.5 分类请求关闭思考模式，使用 2048 上下文，最多等待 150 秒。GPU 层数是这台机器的配置，不随仓库分发。

## 数据和限制

- 项目取距当前目录最近的 Git 根目录，若没有 Git 就取当前目录。按规范化路径的 SHA-256 分库，移动项目后会视为新项目。默认保存到 `%LOCALAPPDATA%\Seeker\`，可用绝对路径环境变量 `SEEKER_HOME` 覆盖。工作台和 Codex 须使用同一用户及数据目录。
- SQLite 保存资料、设置和有限的轮次状态。仅记录模式不向主模型注入历史资料。两种引导模式会把选中的陈述随上下文发送到当前 Codex 模型。已发送的上下文无法撤回。数据库未单独加密，永久删除不保证抹除磁盘残留。
- 仅处理简短、单行的主会话输入，按“我知道”“我不清楚”“我想学”等中文表述提取最多三条原句。含代码、路径或敏感标记的输入尽量跳过。规则可能误判，处理隐私信息前请关闭自动处理。自动新增只进入待确认区，绝不会自行启用。
- 默认本地规则无需模型。可选择本机 Ollama 已安装的本地模型，由工作台后台通过本机回环地址为已筛选短句分类。请确认所选模型实际在本地运行。程序不主动下载模型。后台只保留内存队列，未运行或过载时可能漏记，不会回读历史对话。
- 已启用的主题和别名通过 FTS5 检索，支持中文二元切分和英文标识符。每次最多一个主题，两条内容加一条偏好。提示按 UTF-8 字节数限制在 600 / 1050 字节以内，尚未实现按模型精确计费。试问用于模拟检索，不包含真实事件的隐私和格式过滤。
- 每个项目最多 2000 条资料，自动新增时待确认区上限 200 条。待确认资料及轮次状态在后续有效提交时清除超过 14 天的部分。已启用和静音资料不自动清除。暂未实现跨项目通用层、变更历史、批量合并和按磁盘容量回收。

设计背景见 [设计方案报告](.dev/初步构想/设计方案报告.md)，已验证的范围见 [开发日志](.dev/开发日志.md)。

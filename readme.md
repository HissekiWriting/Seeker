# Seeker · v0.3.0

Windows 本机 Codex 学习引导 Demo。在普通委托中，Codex 根据执行中新发现的事实补查个人经验，先交付成果再按档位引导。本机 Ollama 从用户本人的表达中异步整理资料。仪表盘可以随时关闭。

## 第一次打开

1. 在 Codex 桌面端的 **设置 → Hooks** 审阅 Seeker 的 `UserPromptSubmit`、`PostToolUse`、`Stop`、`Interrupt`。也可以在 Codex CLI 里运行 `/hooks`。安装或更新插件后可能需要重新审阅。
2. 重新打开 Codex 并新建会话。通过插件详情页的「打开 Seeker 仪表盘」、会话标签菜单或本仓库本地操作「Seeker 仪表盘」进入。也可以在本仓库执行 `node app/open.mjs`。`npm start` 会打印本机访问链接，链接含临时会话凭证，请勿转发。
3. 点击「检查接入」。它查询新启动的本机 Codex App Server，核对四个 Hook 和 `seeker_lookup`。也可在本仓库运行 `npm run doctor`。当前桌面会话的实际接入需通过下一步核对。
4. 选择全局档位。首次默认关闭，旧项目档位和资料不会自动迁入。开启引导后，相关能力摘要可能随会话发送给当前 Codex 模型。关闭页面，再给 Codex 一次普通委托。无需点名 Seeker。
5. 重开仪表盘，对照「会话检查」和真实回复。初查零命中仍可引导。未出现新资料可能只因没有可用证据。补查计数依赖工具返回和 `PostToolUse` 关联。引导可见性由用户手动核对。

| 档位 | 自动整理 | 向 Agent 提供个人资料 | 主动引导 |
| --- | --- | --- | --- |
| 关闭 | 关闭 | 关闭 | 无 |
| 仅记录 | 开启 | 关闭 | 无 |
| 简单引导 | 开启 | 开启 | 轻量点拨 |
| 深度引导 | 开启 | 开启 | 结合任务讲方法、取舍和原理，留开放问题 |

用户在仪表盘直接调档。Agent 可建议调档，不能通过资料查询工具修改档位。手动修改词条后再次查询即生效。已送入宿主上下文的内容无法撤回。关闭时取消排队和在途自动写入。开启期间整理服务失败会显示暂停，修复后点「检测服务」。已有资料仍可用于引导。不会自动切换到其他模型服务。

## 本机运行方式

- `app/hook.mjs` 适配主会话事件。`app/mcp.mjs` 提供只读补查 `seeker_lookup`、`get_status` 与 `open_dashboard`。工作台工具仅提供给应用界面。`app/launcher.mjs` 按需唤起单用户服务。`app/dashboard.mjs` 管理命名管道、回环 WebUI、四档和运行状态。
- `src/library.cpp` 和 SQLite FTS5 处理检索和事务。`app/worker.mjs` 排队、验证证据和整理建议。主题与具体范围共同标识一项能力。掌握程度从未知到熟练，自动判断可能误分或重复。可按主题检索、手动纠正或静音。
- `%LOCALAPPDATA%\Seeker\v3` 保存个人库、进程通信密钥和本机模型配置。可指定 `SEEKER_HOME` 为其他绝对目录，程序在其下使用 `v3` 子目录。运行记录按项目过滤，优先以最近的 Git 根目录识别项目。无 Git 时按当前目录。打开页面所用进程的目录可能与会话不同，请核对页面项目名。全局最近提交时间用于确认后台是否接到过事件。
- 不读取会话历史文件。筛选短线索后在本机内存排队，排除部分代码、引用和敏感模式。数据库存摘要、依据类别、版本及有限的事件状态，不另存会话全文。过滤有误判风险，处理敏感内容前请关闭。资料库未额外加密。进程中断可能漏记。自动整理数量有界，队列最多 32 项，词条最多 2000 项，提交时清理超过 14 天的已完成诊断。

### 本机 Qwen3.5

个人配置文件为 `%LOCALAPPDATA%\Seeker\v3\personal.sqlite.ollama.json`。本机现用的 `qwen3.5:latest` 权重层对应 `E:\modelscope\Qwen3.5-9B-Q4_K_M\Qwen3.5-9B-Q4_K_M.gguf`。示例中的 `modelsDir` 是 Ollama 已导入权重的存储位置。该配置保留在用户目录，避免把本机设置打包到别人的插件里。

```json
{
  "model": "qwen3.5:latest",
  "port": 11435,
  "modelsDir": "E:\\modelscope\\OllamaModels",
  "gpuLayers": 24
}
```

指定 `modelsDir` 后，必要时后台会在该本机端口启动 Ollama，保留默认服务。未配置时使用本机 11434 端口和 `seeker-qwen3.5:9b-q4_k_m`。不会下载模型。修改配置需要重启该用户的 Seeker 后台。`node scripts/check-ollama.mjs` 用独立临时库和合成输入，检查真实模型能否把同一能力从疑问修正为已了解。

## 构建、安装与检查

依赖 Node.js 22.13 及以上、CMake、Ninja、C++20、SQLite3（FTS5）与 JsonCpp。Windows 建议 MSYS2 UCRT64，默认前缀 `C:/msys64/ucrt64`。构建脚本会编译、运行 CTest 并生成本机市场包。

```powershell
./scripts/build.ps1
codex plugin marketplace add ./build/marketplace
codex plugin add seeker@seeker-local --json
npm run doctor
```

已注册同名市场时可跳过添加市场。更新时重新构建，再执行 `codex plugin add seeker@seeker-local --json` 并检查新版本与信任状态。Hook 调用本机市场目录中的脚本，保留该目录并确保 `node` 在 Codex 的 PATH 中。`npm test` 在独立目录运行模拟模型集成测试，不要求启动真实模型。`npm run doctor` 在 Hook 未全部信任或补查工具缺失时返回非零。

## Demo 核对

先在全新项目、空资料库、深度档下发出带其他插件引用的委托。检查本轮是否有引导。然后只说“帮我优化导入速度”，在实际排查得到关键机制后检查补查与讲解。分别只换瓶颈、只换个人经验做对照。后台收到事件、模型采纳提示和用户是否有所收获要分开判断。

设计取舍和后续验收见 [设计方案报告](.dev/初步构想/设计方案报告.md)，实测记录见 [开发日志](.dev/开发日志.md)。

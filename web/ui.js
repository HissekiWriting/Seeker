const $ = (id) => document.getElementById(id)
const kinds = { question: '疑问', ability: '能力', preference: '偏好', interest: '兴趣' }
const statuses = { active: '已启用', muted: '已静音' }
const notices = {
  off: '全局自动处理已关闭。你仍可手动维护学习资料和试问。',
  record: '本地 Ollama 自动整理个人学习线索。不会向模型提供历史资料或主动引导。',
  simple: '交付后补充轻量点拨。命中的资料将随上下文发送给当前 Codex 模型。',
  deep: '交付后结合任务事实讲解判断依据与原理，留下开放问题。命中的资料将随上下文发送给当前 Codex 模型。',
}
const example = {
  topic: 'vector',
  aliases: '迭代器 insert 扩容',
  kind: 'question',
  status: 'active',
  detail: '已了解扩容的影响，想知道容量足够时插入操作会让哪些迭代器失效。',
}
let data,
  tab = 'all',
  editing,
  timer
function node(tag, text, cls) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}
function message(text) {
  const el = $('message')
  ;($('editor').open ? $('editor') : document.body).append(el)
  el.textContent = text
  el.hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => (el.hidden = true), 3500)
}
async function api(op, params = {}) {
  if (window.seekerRequest) return window.seekerRequest({ op, ...params })
  const res = await fetch('/api', {
    method: 'POST',
    headers: { 'X-Seeker': location.hash.slice(1), 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, ...params }),
  })
  const out = await res.json()
  if (!res.ok) throw Error(out.error || '请求失败')
  return out
}
function render() {
  const filter = $('filter').value.trim().toLowerCase()
  const list = $('list')
  list.replaceChildren()
  $('tabs').replaceChildren()
  const visible = data.items.filter((i) =>
    [i.topic, i.scope, i.detail, i.aliases].join(' ').toLowerCase().includes(filter),
  )
  for (const [key, label] of Object.entries({ all: '全部', ...statuses })) {
    const rows = visible.filter((i) => key === 'all' || i.status === key)
    const button = node('button', label + ' ' + rows.length)
    button.setAttribute('aria-pressed', tab === key)
    button.onclick = () => {
      tab = key
      render()
    }
    $('tabs').append(button)
    if (tab !== key) continue
    if (!rows.length) {
      const empty = node('div', '', 'empty')
      empty.innerHTML =
        '<svg width="102" height="80" viewBox="0 0 102 80" aria-hidden="true"><circle cx="50" cy="40" r="39" fill="#eef5ef"/><g stroke="#226454" stroke-width="2" stroke-linejoin="round"><path fill="#bfddca" d="M18 25h22l6 7h36v32H18z"/><path fill="#fff" d="M32 15h43v40H32z"/><path d="M39 24h26M39 31h17"/><path fill="#d5f4a6" d="M18 64l7-24h62l-7 24z"/></g></svg>'
      empty.append(node('b', data.items.length ? '没有符合条件的资料' : '还没有个人资料'))
      empty.append(
        node(
          'p',
          data.items.length
            ? '换个关键词或切换状态。'
            : '开启记录或引导后，Seeker 会从你的表达中整理经验。空库也能引导。',
        ),
      )
      if (!data.items.length) {
        const demo = node('button', '试用 vector 示例')
        demo.onclick = () => edit(example)
        empty.append(demo)
      }
      list.append(empty)
    }
    for (const item of rows) {
      const row = node('button', '', 'entry')
      const meta = node('div', '', 'meta')
      meta.append(
        node('span', kinds[item.kind]),
        node('b', [item.topic, item.scope].filter(Boolean).join(' · ')),
        node('small', statuses[item.status] + '  ·  编辑 ↗'),
      )
      row.append(
        meta,
        node('div', item.detail),
        node(
          'small',
          [
            item.kind === 'ability' ? levels[item.level] : '',
            item.reason,
            new Date(item.updated * 1000).toLocaleDateString(),
            'v' + item.version,
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      )
      row.onclick = () => edit(item)
      list.append(row)
    }
  }
}
const levels = ['未知', '初步了解', '可独立判断', '熟练运用']
const modeNames = { off: '关闭', record: '仅记录', simple: '简单', deep: '深度' }
const states = {
  queued: '整理中',
  empty: '无新增',
  updated: '已更新',
  invalid: '整理结果无效',
  superseded: '已忽略旧证据',
  cancelled: '已取消',
  interrupted: '整理中断',
  paused: '整理已暂停',
  overflow: '队列已满',
}
const date = (ts) =>
  new Date(ts * 1000).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
function diagnostics() {
  const { organizer: o, config, recent } = data
  $('version').textContent = 'v' + data.version
  $('scopeLabel').textContent = '当前项目 · ' + data.project
  $('lastSeen').textContent = data.last
    ? '本机最近收到提交 · ' + date(data.last)
    : '尚未观察到开启状态下的会话提交'
  $('health').textContent =
    config.mode === 'off'
      ? '已关闭'
      : o.checking
        ? '检测中'
        : o.paused
          ? '已暂停'
          : o.running
            ? '正在整理'
            : '就绪'
  $('health').className = o.paused && config.mode !== 'off' ? 'warning' : ''
  $('modelNote').textContent = o.paused ? o.paused + '。修复后点击检测服务。' : '本地 Ollama · ' + o.model
  $('retry').disabled = o.checking
  $('stats').textContent = '排队 ' + o.waiting + ' 项 · 已整理 ' + data.items.length + ' 条资料'
  const list = $('recent')
  list.replaceChildren()
  if (!recent.length)
    list.append(
      node(
        'p',
        config.mode === 'off'
          ? '关闭时不保存新轮次。'
          : '当前项目尚无记录。请在本项目新会话提交一次委托，核对 Hook 是否已信任。',
        'hint',
      ),
    )
  for (const r of recent) {
    const row = node('div', '', 'receipt')
    const title = node('div', '', 'row')
    title.append(
      node('b', `${modeNames[r.mode]} · ${states[r.state]}${r.changed ? ' ' + r.changed + ' 项' : ''}`),
      node('small', date(r.created)),
    )
    const facts = [r.ended === 'stop' ? '收到结束信号' : r.ended ? '已中断' : '尚无结束信号']
    if (r.mode !== 'record')
      facts.push(
        `初查 ${r.initial} 项`,
        r.lookups ? `补查 ${r.lookups} 次，命中 ${r.matches} 项` : '未观察到补查',
      )
    if (r.elapsed) facts.push(`整理 ${(r.elapsed / 1000).toFixed(1)} 秒`)
    row.append(title, node('p', facts.join(' · ')))
    if (r.mode !== 'record') {
      const select = node('select')
      select.setAttribute('aria-label', '手动核对实际引导')
      for (const [v, t] of Object.entries({ unknown: '引导未核对', yes: '已看到引导', no: '未看到引导' }))
        select.add(new Option(t, v))
      select.value = r.visible
      select.onchange = guard(async () => {
        await api('review', { seq: r.seq, visible: select.value })
        await load()
      })
      row.append(select)
    }
    list.append(row)
  }
}
let loadNumber = 0
async function load() {
  const n = ++loadNumber
  const next = await api('view')
  if (n !== loadNumber) return
  const changed = data?.config.version !== next.config.version
  data = next
  $('project').textContent = data.project
  $('size').textContent = Math.ceil(data.bytes / 1024) + ' KiB'
  const { mode } = data.config
  document
    .querySelectorAll('[data-mode]')
    .forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.mode === mode))
  $('notice').textContent = notices[mode]
  if (changed) {
    $('level').value = mode === 'deep' ? 'deep' : 'simple'
    $('result').hidden = true
  }
  render()
  diagnostics()
}
const form = $('form')
for (const [key, values] of Object.entries({ kind: kinds, status: statuses }))
  for (const [value, text] of Object.entries(values)) form.elements[key].add(new Option(text, value))
function edit(item = { kind: 'question', status: 'active' }) {
  editing = item
  $('remove').textContent = '永久删除'
  $('title').textContent = item.id ? '编辑资料' : '新建资料'
  $('remove').hidden = !item.id
  for (const key of ['topic', 'aliases', 'scope', 'kind', 'status', 'detail', 'level'])
    form.elements[key].value = item[key] ?? (key === 'level' ? 0 : '')
  form.elements.level.disabled = item.kind !== 'ability'
  form.elements.kind.onchange = () => {
    form.elements.level.disabled = form.elements.kind.value !== 'ability'
  }
  $('editor').showModal()
}
async function save(op) {
  const item = { ...editing, ...Object.fromEntries(new FormData(form)) }
  item.level = Number(item.level || 0)
  item.detail = item.detail.replace(/\s+/g, ' ').trim()
  await api(op, { item })
  $('editor').close()
  tab = 'all'
  $('filter').value = ''
  if (editing === example) $('query').value = 'vector 插入后，旧迭代器还有效吗？'
  await load()
  message(op === 'put' ? '已保存资料' : '已删除资料')
}
function guard(action) {
  return async (event) => {
    try {
      await action(event)
    } catch (err) {
      message(err.message)
    }
  }
}
$('new').onclick = () => edit()
$('cancel').onclick = () => $('editor').close()
form.onsubmit = guard((e) => {
  e.preventDefault()
  return save('put')
})
$('remove').onclick = guard(() => {
  if (window.seekerRequest) {
    // Native confirm() can be disabled in sandboxed MCP App webviews.
    if ($('remove').textContent === '永久删除') {
      $('remove').textContent = '确认永久删除'
      return message('此操作无法撤销，再次点击确认删除。')
    }
    return save('remove')
  }
  if (confirm('永久删除这条资料？此操作无法撤销。')) return save('remove')
})
$('refresh').onclick = guard(load)
$('filter').oninput = render
$('retry').onclick = guard(async () => {
  await api('retry')
  await load()
})
for (const button of document.querySelectorAll('[data-mode]'))
  button.onclick = guard(async () => {
    const mode = button.dataset.mode
    if (!data || mode === data.config.mode) return
    try {
      await api('settings', { mode, version: data.config.version })
    } finally {
      await load()
    }
  })
$('preview').onclick = guard(async () => {
  const query = $('query').value.trim().replace(/\s+/g, ' ')
  if (!query) return message('请先输入试问内容')
  const result = await api('preview', { query, mode: $('level').value })
  $('result').textContent = `命中 ${result.items.length} 项\n${result.context}`
  $('result').hidden = false
})
$('query').oninput = $('level').onchange = () => ($('result').hidden = true)
await guard(load)()
setInterval(() => {
  if (document.hidden || $('editor').open || document.activeElement?.closest('#recent,#tabs,#list'))
    return
  load().catch(() => {
    $('health').textContent = '连接中断，请刷新'
  })
}, 5000)
$('inspect').onclick = async () => {
  $('inspect').disabled = true
  $('hostNote').textContent = '正在读取本机 Codex 配置…'
  try {
    const { hooks, lookup, ready } = await api('inspect')
    const trusted = hooks.filter((h) => h.trustStatus === 'trusted' && h.enabled).length
    $('hostNote').textContent =
      `本机检查 · Hook 已信任 ${trusted}/4 · 补查工具${lookup ? '已加载' : '未加载'}。` +
      (ready
        ? '请在真实会话核对生效情况。'
        : hooks.length
          ? '请在 Codex 设置 → Hooks 中审阅 Seeker，再新开会话。'
          : '请检查本机 Seeker 插件安装和启用状态。')
  } catch (error) {
    $('hostNote').textContent = error.message
  } finally {
    $('inspect').disabled = false
  }
}

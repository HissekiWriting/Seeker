const $ = (id) => document.getElementById(id)
const kinds = { question: '疑问', ability: '能力', preference: '偏好', interest: '兴趣' }
const statuses = { active: '已启用', pending: '待确认', muted: '已静音' }
const notices = {
  off: '当前项目已暂停自动处理。你仍可手动维护学习资料和试问。',
  record: '仅整理明确的学习陈述，保存为待确认条目。不会把历史资料附加到回答。',
  simple: '允许在任务完成后补充一两句说明。命中的资料将随上下文发送给当前 Codex 模型。',
  deep: '允许在任务完成后解释原理、反例和迁移方法。命中的资料将随上下文发送给当前 Codex 模型。',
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
  const res = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
    [i.topic, i.detail, i.aliases].join(' ').toLowerCase().includes(filter),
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
      empty.append(node('b', data.items.length ? '没有符合条件的资料' : '从一个具体问题开始'))
      empty.append(
        node('p', data.items.length ? '换个关键词或切换状态。' : '记录一个疑问，再用试问查看引导效果。'),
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
        node('b', item.topic),
        node('small', statuses[item.status] + '  ·  编辑 ↗'),
      )
      row.append(meta, node('div', item.detail))
      row.onclick = () => edit(item)
      list.append(row)
    }
  }
}
async function load() {
  data = await api('view')
  $('project').textContent = data.project
  $('size').textContent = Math.ceil(data.bytes / 1024) + ' KiB'
  const { mode, model } = data.config
  document
    .querySelectorAll('[data-mode]')
    .forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.mode === mode))
  $('notice').textContent = data.paused ? '下一次可处理的提交将跳过记录和引导，之后自动恢复。' : notices[mode]
  $('pause').hidden = mode === 'off'
  $('pause').textContent = data.paused ? '取消暂停' : '暂停下一轮'
  $('level').value = mode === 'deep' ? 'deep' : 'simple'
  $('result').hidden = true
  const sum = (states) =>
    data.stats.filter((r) => !states || states.includes(r.state)).reduce((s, r) => s + r.n, 0)
  $('stats').textContent =
    '近 7 天 · ' + sum() + ' 轮  /  ' + sum(['added']) + ' 轮新增  /  ' + sum(['failed']) + ' 轮失败'
  if (model && ![...$('model').options].some((o) => o.value === model))
    $('model').add(new Option(model, model))
  $('model').value = model
  $('modelNote').textContent = model
    ? '仅用本机 Ollama 为短句分类。请保持工作台服务运行。'
    : '自动识别“我知道”“我不清楚”等短句。确认后才参与检索。'
  render()
}
const form = $('form')
for (const [key, values] of Object.entries({ kind: kinds, status: statuses }))
  for (const [value, text] of Object.entries(values)) form.elements[key].add(new Option(text, value))
function edit(item = { kind: 'question', status: 'active' }) {
  editing = item
  $('title').textContent = item.id ? '编辑资料' : '新建资料'
  $('remove').hidden = !item.id
  for (const key of ['topic', 'aliases', 'kind', 'status', 'detail'])
    form.elements[key].value = item[key] || ''
  $('editor').showModal()
}
async function save(op) {
  const item = { ...editing, ...Object.fromEntries(new FormData(form)) }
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
  if (confirm('永久删除这条资料？此操作无法撤销。')) return save('remove')
})
$('refresh').onclick = guard(load)
$('pause').onclick = guard(async () => {
  await api('pause', { paused: !data.paused })
  await load()
})
$('filter').oninput = render
async function settings(mode, model) {
  try {
    await api('settings', { mode, model })
  } finally {
    await load()
  }
}
for (const button of document.querySelectorAll('[data-mode]'))
  button.onclick = guard(() => {
    if (button.dataset.mode !== data.config.mode) return settings(button.dataset.mode, data.config.model)
  })
$('model').onchange = guard(() => settings(data.config.mode, $('model').value))
$('preview').onclick = guard(async () => {
  const query = $('query').value.trim().replace(/\s+/g, ' ')
  if (!query) return message('请先输入试问内容')
  const result = await api('preview', { query, mode: $('level').value })
  $('result').textContent =
    result.context ||
    (result.items.length ? '资料超出提示预算，请缩短陈述。' : '没有匹配的已启用资料。请检查主题和别名。')
  $('result').hidden = false
})
$('query').oninput = $('level').onchange = () => ($('result').hidden = true)
await guard(load)()
try {
  const { models } = await api('models')
  for (const name of models) if (name !== data.config.model) $('model').add(new Option(name, name))
} catch {
  if (data?.config.model) $('modelNote').textContent = 'Ollama 未就绪，请检查服务或切换为本地规则。'
}

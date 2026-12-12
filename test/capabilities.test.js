import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../index.js'

function mount(services) {
  const routes = new Map()
  apply({
    get: (key) => services[key],
    webServer: { register: ({ path, handler }) => routes.set(path, handler) },
    effect: (fn) => fn(),
  })
  return async (path, sessionId = 'example', lang = 'zh') => {
    const url = `${path}?sessionId=${encodeURIComponent(sessionId)}&lang=${lang}&download=1`
    const reply = {}
    await routes.get(path)(
      { method: 'GET', url },
      {
        writeHead: (status, headers) => Object.assign(reply, { status, headers }),
        end: (chunk) => {
          reply.body = String(chunk)
        },
      },
    )
    return reply
  }
}

async function share(events, lang = 'zh') {
  const session = { id: 'example', header: { createdAt: 1000 }, snapshotEvents: () => events }
  const request = mount({
    sessions: new Map([[session.id, session]]),
    sessionQuery: { inspectSession: () => assert.fail('live session should be used directly') },
  })
  async function get(path) {
    const reply = await request(path, session.id, lang)
    assert.equal(reply.status, 200)
    return reply.body
  }
  const json = JSON.parse(await get('/dsh-share/api/analysis'))
  const html = await get('/dsh-share/page')
  const md = await get('/dsh-share/md')
  // Separate requests can have different generation times in their footers.
  assert.equal(md.split('\n---\n').at(0), json.markdown.split('\n---\n').at(0))
  return { json, cap: json.analysis.capabilities, html, md }
}

const call = (callId, name, args = {}, time = 1000) => ({
  type: 'tool/call',
  time,
  data: { callId, name, arguments: JSON.stringify(args) },
})
const result = (id, time = 1055, isError = false, error) => ({
  type: 'tool/result',
  time,
  data: { message: { toolCallId: id, isError, content: 'PRIVATE_RESULT_BODY' }, error },
})

test('first open reads only the selected stored session before the Host releases it', async () => {
  const seen = []
  const sessions = new Map()
  const get = mount({
    sessions,
    sessionQuery: {
      async inspectSession(id, read) {
        seen.push(id)
        await Promise.resolve()
        const { proxy, revoke } = Proxy.revocable(
          {
            id,
            header: { createdAt: 1000 },
            snapshotEvents: () => [call('a', 'skill', { name: 'stored-skill' }), result('a')],
          },
          {},
        )
        try {
          return read(proxy)
        } finally {
          revoke()
        }
      },
    },
  })
  const reply = await get('/dsh-share/api/analysis', 'selected')
  assert.equal(reply.status, 200)
  const { analysis } = JSON.parse(reply.body)
  assert.equal(analysis.session.id, 'selected')
  assert.equal(analysis.capabilities.skills[0].name, 'stored-skill')
  for (const path of ['/dsh-share/page', '/dsh-share/md']) {
    const doc = await get(path, 'selected')
    assert.equal(doc.status, 200)
    assert.match(doc.headers['content-disposition'], /^attachment;/)
    assert.match(doc.body, /stored-skill/)
  }
  assert.deepEqual(seen, ['selected', 'selected', 'selected'])
  assert.equal(sessions.size, 0)
})

test('missing sessions and storage failures stay distinct and do not expose host errors', async () => {
  let reads = 0
  const get = mount({
    sessions: new Map(),
    sessionQuery: {
      async inspectSession(id) {
        reads++
        const code = id === 'missing' ? 'SESSION_QUERY_SESSION_NOT_FOUND' : 'SESSION_QUERY_PERSISTENCE_FAILED'
        throw Object.assign(new Error('PRIVATE_HOST_PATH'), { code })
      },
    },
  })
  assert.equal((await get('/dsh-share/api/analysis', '')).status, 400)
  assert.equal(reads, 0)
  for (const path of ['/dsh-share/api/analysis', '/dsh-share/page', '/dsh-share/md']) {
    const missing = await get(path, 'missing')
    assert.equal(missing.status, 404)
    assert.doesNotMatch(missing.body, /not loaded|PRIVATE_HOST_PATH/)
    const failed = await get(path, 'broken')
    assert.equal(failed.status, 500)
    assert.doesNotMatch(failed.body, /PRIVATE_HOST_PATH/)
  }
})

test('DSH commands, delegation, skills and MCP names are counted once per call', async () => {
  const { cap, html, md } = await share([
    { type: 'turn/start', time: 1000, data: { turn: 3 } },
    call('a', 'pwsh', { command: 'Get-Location' }),
    result('a'),
    call('b', 'delegation_execute', { tool: 'pwsh', arguments: { command: 'Get-Date' } }),
    result('b'),
    call('c', 'delegation_plan', { goal: 'Review tests' }),
    result('c'),
    call('d', 'wait_agent'),
    result('d'),
    call('e', 'skill', { name: 'oil-ui' }),
    result('e'),
    call('f', 'read', { file_path: 'C:/Users/privateuser/.codex/skills/oil-ui/SKILL.md' }),
    result('f'),
    call('g', 'mcp__dev_flow__inspect'),
    result('g'),
    call('h', 'call_mcp_tool', { ServerName: 'dev_flow', ToolName: 'inspect' }),
    result('h'),
    call('i', 'write', { file_path: 'D:/private-dir/sample/check.txt' }),
    result('i'),
  ])
  assert.deepEqual(cap.counts, { skill: 2, mcp: 2, command: 2, agent: 2, builtin: 1 })
  assert.equal(cap.calls[1].detail.includes('Get-Date'), true)
  assert.equal(cap.calls[2].detail, 'Review tests')
  assert.deepEqual(
    cap.skills.map((s) => [s.name, s.count, s.turns]),
    [['oil-ui', 2, [3]]],
  )
  assert.deepEqual(
    cap.mcps[0].tools.map((t) => [t.name, t.count]),
    [['inspect', 2]],
  )
  for (const out of [html, md]) {
    assert.match(out, /55ms/)
    assert.doesNotMatch(out, /privateuser|private-dir|PRIVATE_RESULT_BODY/)
  }
})

test('out-of-order tool results, failures without error objects, duplicates and missing results', async () => {
  const { cap, json, html, md } = await share([
    call('x', 'mcp__dbx__query'),
    call('y', 'pwsh', {}, 1010),
    result('y', 1030, false, { code: 'EXIT_1', reason: 'test failure' }),
    result('x', 1200, true),
    result('x', 5000, true),
    call('z', 'read'),
  ])
  assert.equal(cap.totalErrors, 2)
  assert.equal(cap.totalDurationMs, 220)
  assert.equal(cap.mcps[0].errors, 1)
  assert.equal(cap.mcps[0].tools[0].errors, 1)
  assert.equal(json.analysis.errors.length, 2)
  assert.equal(json.analysis.tools.find((t) => t.name === 'mcp__dbx__query').errors, 1)
  assert.deepEqual(
    cap.calls.map((c) => c.status),
    ['error', 'error', 'pending'],
  )
  assert.equal(snapshot(html).analysis.capabilities.totalErrors, 2)
  assert.deepEqual(
    snapshot(html).analysis.capabilities.calls.map((c) => c.status),
    ['error', 'error', 'pending'],
  )
  for (const out of [html, md]) {
    assert.match(out, /未收到结果/)
    assert.doesNotMatch(out, /PRIVATE_RESULT_BODY|次工具重试/)
  }
})

test('long logs retain late MCP, command, write and failed calls in all three outputs', async () => {
  const events = []
  for (let i = 0; i < 260; ++i) {
    events.push(call('m' + i, 'mcp__docs__lookup', { query: 'doc-' + i }), result('m' + i))
    events.push(call('r' + i, 'read', { path: 'read-' + i + '.md' }), result('r' + i))
  }
  events.push(
    call('a', 'pwsh', { command: 'npm test' }),
    result('a'),
    call('b', 'edit', { path: 'late-edit.js' }),
    result('b'),
    call('c', 'read', { path: 'late-error.js' }),
    result('c', 1123, true),
  )
  const { cap, html, md } = await share(events)
  assert.equal(cap.callsTotal, 523)
  assert.equal(cap.callsOmitted, 0)
  assert.equal(snapshot(html).analysis.capabilities.calls.length, 523)
  assert.equal(cap.calls.length, cap.totalCalls - cap.callsOmitted)
  assert.equal(cap.calls.filter((c) => c.category === 'mcp').length, 260)
  assert.equal(cap.calls.at(-1).status, 'error')
  assert.ok(cap.calls.every((c, i) => !i || cap.calls[i - 1].seq < c.seq))
  for (const out of [html, md]) {
    assert.match(out, /doc-259/)
    assert.match(out, /npm test/)
    assert.match(out, /late-edit\.js/)
    assert.match(out, /late-error\.js/)
    assert.match(out, /read-259\.md/)
  }
})

test('credential-bearing arguments and tool output stay out of shared artifacts', async () => {
  const out = await share(
    [
      call('a', 'pwsh', { command: 'curl -H "Authorization: Bearer EXAMPLE_SECRET" https://example.invalid' }),
      result('a', 1200, true, { reason: 'invalid api_key=EXAMPLE_SECRET' }),
      call('b', 'mcp__docs__open', { url: 'https://example.invalid/?token=EXAMPLE_SECRET' }),
      result('b'),
      call('c', 'bash', { command: 'client --password EXAMPLE_SECRET' }),
      result('c'),
    ],
    'en',
  )
  assert.doesNotMatch(JSON.stringify(out), /EXAMPLE_SECRET|PRIVATE_RESULT_BODY/)
})

function snapshot(html) {
  const script = html.match(/<script>([^]*?)<\/script>/)
  assert.ok(script, 'standalone report must contain an executable renderer')
  assert.doesNotThrow(() => new Function(script[1]))
  const block = html.match(/<script type="application\/json" id="share-data">([^]*?)<\/script>/)
  assert.ok(block, 'standalone report must contain its frozen data')
  return JSON.parse(block[1])
}
const start = (turn, time) => ({ type: 'turn/start', time, data: { turn } })
const end = (turn, time) => ({ type: 'turn/end', time, data: { turn, reason: { kind: 'stop' } } })
const reply = (content, usage, time = 1100) => ({
  type: 'assistant/message',
  time,
  data: { message: { content }, usage },
})

test('all turn intervals and actual replies count, including cached usage without prose', async () => {
  const events = []
  for (let i = 1; i <= 45; i++) {
    const t = 2000 + (i - 1) * 65000
    events.push(
      start(i, t),
      reply(' ', { inputTokens: 7, outputTokens: 2, cacheReadTokens: 8 }, t + 1),
      reply('reply', { inputTokens: 1, totalTokens: 4 }, t + 2),
      end(i, t + 60000),
    )
  }
  const {
    json: { analysis: a },
    md,
  } = await share(events)
  assert.equal(a.session.activeDurationMs, 45 * 60000)
  assert.equal(a.session.idleDurationMs, 44 * 5000)
  assert.equal(a.timeline.length, 45)
  assert.equal(a.session.assistantMessages, 45)
  assert.equal(a.session.cacheReadTokens, 360)
  assert.equal(a.session.totalTokens, 945)
  assert.equal(a.timeline[44].totalTokens, 21)
  assert.ok(md.indexOf('每轮工作量') >= 0 && md.indexOf('每轮工作量') < md.indexOf('对话回放'))
  const overlapping = (await share([start(1, 1000), start(2, 1500), end(1, 2500), end(2, 2600)])).json.analysis
  assert.equal(overlapping.session.activeDurationMs, 1600)
  assert.deepEqual(
    overlapping.timeline.map((r) => r.durationMs),
    [1500, 1100],
  )
})

test('file identity is independent of abbreviated paths, reads and unconfirmed writes', async () => {
  const a = 'D:/private-a/src/index.js',
    b = 'D:/private-b/src/index.js'
  const {
    json: { analysis },
    html,
    md,
  } = await share([
    start(1, 1000),
    call('a', 'read', { path: a }),
    result('a'),
    call('b', 'read', { path: a }),
    result('b'),
    call('c', 'edit', { path: a }),
    result('c', 1010, true),
    call('d', 'write', { path: b }),
    result('d'),
    result('d'),
    call('e', 'edit', { path: 'd:\\PRIVATE-B\\src\\index.js' }),
    result('e'),
    call('f', 'edit', { path: a }),
    end(1, 2000),
  ])
  assert.equal(analysis.session.writeFileCount, 1)
  assert.equal(analysis.session.successfulWrites, 2)
  assert.equal(analysis.files.length, 2)
  assert.deepEqual(
    analysis.files.map((f) => [f.writes, f.failedWrites, f.pendingWrites, f.reads]),
    [
      [2, 0, 0, 0],
      [0, 1, 1, 2],
    ],
  )
  assert.equal(analysis.timeline[0].successfulWrites, 2)
  assert.equal(analysis.capabilities.calls[5].fileId, analysis.files[1].id)
  for (const out of [html, md]) assert.doesNotMatch(out, /private-[ab]/i)
})

test('retry requires an earlier failure in the same turn with exactly matching original arguments', async () => {
  const run = (id, key, t) => call(id, 'mcp__docs__lookup', { query: 'token=' + key }, t)
  const { cap, json, md } = await share([
    start(1, 1000),
    run('a', 'secret1', 1010),
    run('b', 'secret1', 1020),
    result('a', 1030, true),
    result('b', 1040),
    run('c', 'secret2', 1050),
    result('c', 1060),
    run('d', 'secret1', 1070),
    result('d', 1080),
    run('e', 'secret2', 1090),
    end(1, 1100),
    start(2, 1200),
    result('e', 1210, true),
    run('f', 'secret2', 1220),
    result('f', 1230),
    end(2, 1240),
  ])
  assert.deepEqual(
    cap.calls.map((c) => c.retrySeq),
    [4, undefined, undefined, undefined, undefined, undefined],
  )
  assert.deepEqual(
    json.analysis.timeline.map((t) => [t.toolCalls, t.mcp, t.errors]),
    [
      [5, 5, 2],
      [1, 1, 0],
    ],
  )
  assert.doesNotMatch(JSON.stringify(json), /secret[12]/)
  assert.match(md, /#4.*重试成功|重试成功.*#4/)
})

test('only acknowledged todo snapshots apply and empty ones clear the list', async () => {
  const update = (id, todos) => call(id, 'todo_write', { todos })
  const events = [
    start(1, 1000),
    update('a', [
      { content: 'A', status: 'completed' },
      { content: 'B', status: 'cancelled' },
    ]),
    result('a'),
    update('b', [{ content: 'C', status: 'pending' }]),
    result('b', 1100, true),
    update('c', []),
  ]
  const {
    json: { analysis: a },
  } = await share(events)
  assert.deepEqual(
    a.todos.map((t) => [t.content, t.turn]),
    [
      ['A', 1],
      ['B', 1],
    ],
  )
  assert.equal(a.session.completedTodos, 1)
  assert.equal(a.session.openTodos, 0)
  assert.deepEqual((await share([...events, result('c', 1200)])).json.analysis.todos, [])
})

test('offline data is escaped, includes the same report and has no active LAN controls', async () => {
  const sample = '</script><img src=x onerror=alert(1)>'
  const { html, md } = await share([start(1, 1000), reply(sample), end(1, 1200)])
  assert.equal(snapshot(html).analysis.transcript[0].text, sample)
  assert.equal(snapshot(html).markdown.split('\n---\n')[0], md.split('\n---\n')[0])
  assert.doesNotMatch(html, /<\/script><img|\/api\/lan\/start|__ModuleLoader__|验收台账与导出权限改造/)
})

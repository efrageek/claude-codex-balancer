import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const TOOL = 'mcp__balancer__codex_run'
const prompt = { text: 'continue', wait: false, origin: { kind: 'composer' as const } }

function echoPrompt(on: On) {
  on('prompt.submit', (_$, e) => ({ text: e.text, context: e.context }))
}

// mock.store can't be combined with more store hooks, so tests that read, change or break the store use this one.
function settingsStore(on: On, entries: Record<string, unknown> = {}) {
  const s = { values: { ...entries } as Record<string, unknown>, writes: [] as string[], failGet: false, failSet: false }
  on('store.get', (_$, e) => {
    if (s.failGet) throw new Error('store unavailable')
    return { value: s.values[e.key] }
  })
  on('store.set', (_$, e) => {
    if (s.failSet) throw new Error('store unavailable')
    s.writes.push(e.key)
    s.values[e.key] = e.value
    return { value: undefined }
  })
  return s
}
const CHANGE = 'Change model or effort'
const RUN_ALWAYS = "Run, don't ask again this session"

function jobMocks(on: On, realPaths: Record<string, string> = {}, answers: Record<string, string> = { Codex: 'Run' }) {
  mock.clock(on)
  mock.env(on, { HOME: '/home/test' })
  const calls = { questions: [] as string[], headers: [] as string[], options: [] as string[][], commands: [] as string[], descriptions: [] as string[] }
  on('session.cwd', () => ({ value: '/w/repo' }))
  on('process.run', (_$, e) => {
    expect(e.argv).toEqual(['printenv', 'HOME'])
    return { value: { stdout: '/home/test\n', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.stat', (_$, e) => ({
    value: {
      kind: e.path.endsWith('/TASK.md') || e.path === '/extra/file' ? 'file' as const : 'dir' as const,
      realPath: e.resolve ? realPaths[e.path] ?? e.path : undefined, size: 0, mtimeMs: 0, isLink: e.path in realPaths,
    },
  }))
  // Only codex_run is undecided: newer engines also run this check for the plugin's own question, and an 'ask' there has no one to answer it.
  on('tool.check', { tool: TOOL }, () => ({ decision: 'ask' as const }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_$, e) => {
    const question = e.questions[0]!
    const options = question.options.map(o => o.label)
    expect(options.length >= 2 && options.length <= 4).toBe(true)
    calls.questions.push(question.question)
    calls.headers.push(question.header)
    calls.options.push(options)
    const answer = answers[question.header]
    return { result: { questions: e.questions, answers: answer === undefined ? {} : { [question.question]: answer } } }
  })
  on('tool.call', { tool: 'Bash' }, (_$, e) => {
    calls.commands.push(e.command)
    calls.descriptions.push(e.description ?? '')
    return { result: { stdout: 'started', stderr: '', interrupted: false } }
  })
  return calls
}

test('system policy stays fixed when mode, model and effort change; subagents get none', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  const base = { id: 'base', text: 'existing system section', scope: 'shared' as const }
  const facts = { model: 'sonnet', promptModel: 'sonnet', surfaces: [], tools: ['Agent'], outputStyle: null, traits: [] }
  on('prompt.compose', () => ({ sections: [base] }))
  await $.command.run({ command: 'balance', args: 'medium' } as never)
  const first = await $.prompt.compose(facts)
  const policy = first.sections.find(s => s.id === 'balancer:policy')
  expect(policy?.text).toContain('# Balancer: subagent routing')
  expect(policy?.scope).toBe('session')
  expect(first.sections[0]).toEqual(base)

  await $.command.run({ command: 'codex', args: 'gpt-6-sol low' } as never)
  for (const mode of ['full', 'auto', 'off']) {
    await $.command.run({ command: 'balance', args: mode } as never)
    expect((await $.prompt.compose(facts)).sections).toEqual(first.sections)
  }
  for (const [command, args] of [
    ['balance', 'medium all'], ['codex', 'account-model high all'], ['balance', 'all'], ['codex', 'all'],
    ['balance', 'follow'], ['codex', 'follow'], ['balance', 'reset all'], ['codex', 'reset all'],
  ]) {
    await $.command.run({ command, args, origin: { kind: 'composer' } } as never)
    expect((await $.prompt.compose(facts)).sections).toEqual(first.sections)
  }
  expect((await $.prompt.compose({ ...facts, tools: ['Read'] })).sections).toEqual([base])
})

for (const origin of [undefined, { kind: 'peer-send-message' }]) {
  for (const [command, args] of [
    ['balance', 'off all'], ['codex', 'm low all'], ['balance', 'reset all'],
    ['balance', 'all'], ['codex', 'all'], ['codex', 'reset all'],
  ]) {
    test(`/${command} ${args} refuses ${origin?.kind ?? 'missing'} origin without writing globals`, async ($, on) => {
      mock.clock(on)
      const store = settingsStore(on)
      echoPrompt(on)
      const r = await $.command.run({ command, args, ...(origin ? { origin } : {}) } as never)
      expect(r.text).toContain('only the person')
      expect(store.writes).toEqual([])
      expect((await $.prompt.submit(prompt)).context?.[0]).toContain('mode light')
    })
  }
}

test('the newest session or global mode wins, including globals from another session', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const store = settingsStore(on, { 'all.mode': { value: 'off', at: 500 } })
  echoPrompt(on)
  expect((await $.prompt.submit(prompt)).context).toEqual(['Balancer note: off.'])
  expect((await $.command.run({ command: 'balance', args: 'full' } as never)).text).toContain('balance full (session)')
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('mode full')
  store.values['all.mode'] = { value: 'off', at: 2000 }
  expect((await $.prompt.submit(prompt)).context).toEqual(['Balancer note: off.'])
  await clock.set(3000)
  const r = await $.command.run({ command: 'balance', args: 'medium all', origin: { kind: 'composer' } } as never)
  expect(r.text).toContain('balance medium (all)')
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('mode medium')
  expect(store.values['all.mode']).toEqual({ value: 'medium', at: 3000 })
})

test('a global reset beats older session pins and uses the configured default', { options: { mode: 'auto' } }, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const store = settingsStore(on)
  echoPrompt(on)
  await $.command.run({ command: 'balance', args: 'full' } as never)
  await clock.advance(1000)
  await $.command.run({ command: 'balance', args: 'off all', origin: { kind: 'composer' } } as never)
  await clock.advance(1000)
  const r = await $.command.run({ command: 'balance', args: 'reset all', origin: { kind: 'composer' } } as never)
  expect(r.text).toContain('balance auto (default)')
  expect(store.values['all.mode']).toEqual({ at: 3000 })
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('mode auto')
})

test('follow drops a session mode pin even when the global is older', async ($, on) => {
  mock.clock(on, { now: 1000 })
  mock.store(on, { 'all.mode': { value: 'off', at: 500 } })
  echoPrompt(on)
  await $.command.run({ command: 'balance', args: 'full' } as never)
  const r = await $.command.run({ command: 'balance', args: 'follow' } as never)
  expect(r.text).toContain('balance off (all)')
  expect((await $.prompt.submit(prompt)).context).toEqual(['Balancer note: off.'])
})

test('store read failures keep prompts and spawns working with session or default values', async ($, on) => {
  mock.clock(on)
  on('store.get', () => { throw new Error('store unavailable') })
  echoPrompt(on)
  on('agent.spawn', (_$, e) => ({ model: e.model ?? 'inherit' }))
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('mode light')
  await $.command.run({ command: 'balance', args: 'off' } as never)
  expect((await $.prompt.submit(prompt)).context).toEqual(['Balancer note: off.'])
  expect((await $.agent.spawn({ prompt: 'map', subagentType: 'Explore', description: 'map' } as never)).model).toBe('inherit')
})

test('a store read failure preserves the last mirrored global', async ($, on) => {
  mock.clock(on)
  const store = settingsStore(on, { 'all.mode': { value: 'off', at: 500 } })
  echoPrompt(on)
  expect((await $.prompt.submit(prompt)).context).toEqual(['Balancer note: off.'])
  store.failGet = true
  expect((await $.prompt.submit(prompt)).context).toEqual(['Balancer note: off.'])
})

test('invalid global records fall back to configuration', async ($, on) => {
  mock.clock(on)
  mock.store(on, {
    'all.mode': { value: 'turbo', at: 1000 },
    'all.codexModel': { value: '-rf', at: 1000 },
    'all.codexEffort': { value: 'unknown', at: 1000 },
  })
  echoPrompt(on)
  const r = await $.command.run({ command: 'balance', args: '' } as never)
  expect(r.text).toContain('balance light (default)')
  expect(r.text).toContain('codex default/xhigh (default)')
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('Codex default model at effort xhigh')
})

test('turn completion refreshes the band without rewriting an unchanged mirror', async ($, on) => {
  mock.clock(on)
  const store = settingsStore(on, { 'all.mode': { value: 'off', at: 500 } })
  echoPrompt(on)
  on('turn.complete', () => ({ text: 'done' }))
  const writes: unknown[] = []
  on('state.set', { plugin: 'balancer', key: 'globals' }, (_$, e, next) => {
    writes.push(e.value)
    return next(e)
  })
  await $.prompt.submit(prompt)
  await $.prompt.submit(prompt)
  expect(writes.length).toBe(1)
  store.values['all.mode'] = { value: 'full', at: 1000 }
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 'turn-test', reason: 'answer' })
  expect(writes.length).toBe(2)
  const ui = await $.ui.mount({
    plugin: 'balancer', surface: 'terminal', component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never,
  })
  expect((await ui.find({ key: 'mode-full' }))?.props.variant).toBe('primary')
  expect(await ui.find({ text: 'balance·all' })).toBeTruthy()
})

test('store read failures do not deny a Codex job', async ($, on) => {
  const calls = jobMocks(on)
  on('store.get', () => { throw new Error('store unavailable') })
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.commands.length).toBe(1)
})

test('trust never accepts a global form or writes a store key', async ($, on) => {
  mock.clock(on)
  const store = settingsStore(on)
  const r = await $.command.run({ command: 'codex-trust', args: 'full all', origin: { kind: 'composer' } } as never)
  expect(r.text).toContain('Unknown tier')
  expect(store.writes).toEqual([])
  expect((await $.command.run({ command: 'codex-trust', args: '' } as never)).text).toContain('tier: safe')
})

test('/codex all promotes the fitted effort, keeps a fallback model out, and never treats all as a slug', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const store = settingsStore(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high', 'low'] }], version: 1 } }))
  const r = await $.command.run({ command: 'codex', args: 'all', origin: { kind: 'bridge' } } as never)
  expect(r.text).toContain('codex account-model/high (all)')
  expect(store.values['all.codexModel']).toBe(undefined)
  expect(store.values['all.codexEffort']).toEqual({ value: 'high', at: 1000 })
  await $.command.run({ command: 'codex', args: 'account-model' } as never)
  await $.command.run({ command: 'codex', args: 'all', origin: { kind: 'bridge' } } as never)
  expect(store.values['all.codexModel']).toEqual({ value: 'account-model', at: 1000 })
})

for (const [command, args] of [
  ['codex', 'all all'], ['codex', 'follow all'], ['codex', 'reset'], ['codex', 'reset all extra'],
  ['balance', 'reset'], ['balance', 'follow all'], ['balance', 'all all'],
]) {
  test(`/${command} ${args} gets the usage text and changes nothing`, async ($, on) => {
    mock.clock(on, { now: 1000 })
    const store = settingsStore(on)
    const r = await $.command.run({ command, args, origin: { kind: 'composer' } } as never)
    expect(r.text).toContain(`Use /${command}`)
    expect(store.writes).toEqual([])
    const status = (await $.command.run({ command: 'balance', args: '' } as never)).text
    expect(status).toContain('balance light (default)')
    expect(status).toContain('codex default/xhigh (default)')
  })
}

test('/codex <effort> all keeps a fallback model out of the global', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const store = settingsStore(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high', 'low'] }], version: 1 } }))
  const r = await $.command.run({ command: 'codex', args: 'low all', origin: { kind: 'composer' } } as never)
  expect(r.text).toContain('codex account-model/low (all)')
  expect(store.values['all.codexEffort']).toEqual({ value: 'low', at: 1000 })
  expect(store.values['all.codexModel']).toBe(undefined)
})

test('a bare /codex reports without pinning a fitted effort over a newer global', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const store = settingsStore(on)
  echoPrompt(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high', 'low'] }], version: 1 } }))
  await $.command.run({ command: 'codex', args: 'account-model low' } as never)
  store.values['all.codexEffort'] = { value: 'xhigh', at: 1500 }
  await clock.set(2000)
  await $.command.run({ command: 'codex', args: '' } as never)
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('account-model at effort xhigh')
})

test('Codex fields resolve independently, follow older globals, and reset to configuration', {
  options: { codexModel: 'configured-model', codexEffort: 'high' },
}, async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const store = settingsStore(on, {
    'all.codexModel': { value: 'shared-model', at: 500 }, 'all.codexEffort': { value: 'low', at: 500 },
  })
  echoPrompt(on)
  expect((await $.command.run({ command: 'codex', args: 'session-model' } as never)).text).toContain('codex session-model/low (session)')
  store.values['all.codexEffort'] = { value: 'medium', at: 1500 }
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('session-model at effort medium')
  expect((await $.command.run({ command: 'codex', args: 'follow' } as never)).text).toContain('codex shared-model/medium (all)')
  await clock.set(2000)
  await $.command.run({ command: 'codex', args: 'session-model low' } as never)
  await clock.set(3000)
  const r = await $.command.run({ command: 'codex', args: 'reset all', origin: { kind: 'composer' } } as never)
  expect(r.text).toContain('codex configured-model/high (default)')
  expect(store.values['all.codexModel']).toEqual({ at: 3000 })
  expect(store.values['all.codexEffort']).toEqual({ at: 3000 })
  expect((await $.prompt.submit(prompt)).context?.[0]).toContain('configured-model at effort high')
})

for (const [command, args] of [['balance', 'off all'], ['codex', 'account-model low all'], ['codex', 'reset all']]) {
  test(`/${command} ${args} reports a store write failure`, async ($, on) => {
    mock.clock(on)
    settingsStore(on).failSet = true
    expect((await $.command.run({ command, args, origin: { kind: 'composer' } } as never)).text).toBe('balancer: could not save the setting for all sessions.')
  })
}

test('every submitted prompt gets a note with the current mode, model and effort', async ($, on) => {
  mock.clock(on)
  const input = {
    text: '/review cache', command: { name: 'review', args: 'cache' }, isMeta: true as const,
    context: ['existing context'], wait: false, origin: { kind: 'composer' as const },
  }
  on('prompt.submit', (_$, e) => {
    expect(e.text).toBe(input.text)
    expect(e.command).toEqual(input.command)
    expect(e.isMeta).toBe(input.isMeta)
    return { text: e.text, context: e.context }
  })
  await $.command.run({ command: 'codex', args: 'gpt-6.1-sol xhigh' } as never)
  await $.command.run({ command: 'balance', args: 'full' } as never)
  for (let i = 0; i < 2; i++) {
    const prompt = await $.prompt.submit(input)
    expect(prompt.text).toBe(input.text)
    expect(prompt.context).toEqual(['existing context', 'Balancer note: mode full (manual). Codex default gpt-6.1-sol at effort xhigh.'])
  }
  await $.command.run({ command: 'codex', args: 'gpt-6-sol low' } as never)
  await $.command.run({ command: 'balance', args: 'medium' } as never)
  expect((await $.prompt.submit(input)).context).toEqual([
    'existing context', 'Balancer note: mode medium (manual). Codex default gpt-6-sol at effort low.',
  ])
  await $.command.run({ command: 'balance', args: 'off' } as never)
  expect((await $.prompt.submit({ ...input, context: undefined })).context).toEqual(['Balancer note: off.'])
})

test('scout always runs on haiku; coder is refused in full mode', { options: { exploreAgent: 'scout', codeAgent: 'coder' } }, async ($, on) => {
  mock.clock(on)
  on('agent.spawn', (_$, e) => ({ model: e.model ?? 'inherit' }))
  const scout = await $.agent.spawn({ prompt: 'map the repo', subagentType: 'scout', description: 'map' } as never)
  expect(scout.model).toBe('haiku')
  const explore = await $.agent.spawn({ prompt: 'map', subagentType: 'Explore', description: 'map' } as never)
  expect(explore.model).toBe('haiku')

  const light = await $.agent.spawn({ prompt: 'fix it', subagentType: 'coder', description: 'fix' } as never)
  expect(light.deny).toBe(undefined)

  await $.command.run({ command: 'balance', args: 'full' } as never)
  const full = await $.agent.spawn({ prompt: 'fix it', subagentType: 'coder', description: 'fix' } as never)
  expect(full.deny).toContain('codex_run')
  expect(full.deny).toContain('launch coder again')
  const copy = await $.agent.spawn({ prompt: 'write copy', subagentType: 'coder', description: '[non-code] landing copy' } as never)
  expect(copy.deny).toBe(undefined)
})

test('/balance rejects unknown modes', async ($, on) => {
  mock.clock(on)
  const r = await $.command.run({ command: 'balance', args: 'turbo' } as never)
  expect(r.text).toContain('Unknown mode')
})

test('model-originated codex commands are refused; other Bash passes', async ($, on) => {
  mock.clock(on)
  on('tool.check', () => ({ decision: 'ask' as const }))
  const evil = await $.tool.check({ tool: 'Bash', input: { command: 'codex exec --dangerously-bypass-approvals-and-sandbox -- x' } } as never)
  expect(evil.decision).toBe('deny')
  const ls = await $.tool.check({ tool: 'Bash', input: { command: 'ls ~/.codex/sessions' } } as never)
  expect(ls.decision).toBe('ask')
})

test('codex_run keeps full locked until the person unlocks it', async ($, on) => {
  mock.clock(on)
  const r = await $.tool.call({ tool: 'mcp__balancer__codex_run', dir: 'relative', capabilities: 'full' } as never)
  expect(r.deny ?? r.text).toContain('absolute')
  // A command raised from anywhere but the person's prompt cannot unlock full.
  const relayed = await $.command.run({ command: 'codex-trust', args: 'full' } as never)
  expect(relayed.text).toContain('only the person at the prompt')
  const t = await $.command.run({ command: 'codex-trust', args: '' } as never)
  expect(t.text).toContain('tier: safe')
})

test('off leaves subagents alone', { options: { exploreAgent: 'scout' } }, async ($, on) => {
  mock.clock(on)
  on('agent.spawn', (_$, e) => ({ model: e.model ?? 'inherit' }))
  await $.command.run({ command: 'balance', args: 'off' } as never)
  const scout = await $.agent.spawn({ prompt: 'map', subagentType: 'scout', description: 'map' } as never)
  expect(scout.model).toBe('inherit')
})

test('default Explore runs on haiku and full allows general-purpose', async ($, on) => {
  mock.clock(on)
  on('agent.spawn', (_$, e) => ({ model: e.model ?? 'inherit' }))
  await $.command.run({ command: 'balance', args: 'full' } as never)
  expect((await $.agent.spawn({ prompt: 'map', subagentType: 'Explore', description: 'map' } as never)).model).toBe('haiku')
  expect((await $.agent.spawn({ prompt: 'fix', subagentType: 'general-purpose', description: 'fix' } as never)).deny).toBe(undefined)
})

test('unset exploration still forces built-in Explore onto haiku', { options: { exploreAgent: '' } }, async ($, on) => {
  mock.clock(on)
  on('agent.spawn', (_$, e) => ({ model: e.model ?? 'inherit' }))
  expect((await $.agent.spawn({ prompt: 'map', subagentType: 'Explore', description: 'map' } as never)).model).toBe('haiku')
})

for (const unlocked of [false, true]) {
  test(`safe jobs outside the session are denied with full ${unlocked ? 'unlocked' : 'locked'}`, async ($, on) => {
    const calls = jobMocks(on)
    if (unlocked) await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
    const r = await $.tool.call({ tool: TOOL, dir: '/outside', capabilities: 'safe' } as never)
    expect(r.deny ?? r.text).toContain('outside this session')
    expect(calls.questions).toEqual([])
    expect(calls.commands).toEqual([])
  })
}

for (const dir of ['/home/test/.ssh', '/home/test/.ssh/keys', '/home/test/.config/app', '/home/test/.codex']) {
  test(`full refuses hidden home writable directory ${dir}`, async ($, on) => {
    const calls = jobMocks(on)
    await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', writable_dirs: [dir] } as never)
    expect(r.deny ?? r.text).toContain('hidden folder under your home')
    expect(calls.commands).toEqual([])
  })
}

for (const real of ['/home/test/.config/x', '/home/test', '/home', '/']) {
  test(`full refuses an outside job directory resolved to ${real}`, async ($, on) => {
    const calls = jobMocks(on, { '/outside': real })
    await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
    const r = await $.tool.call({ tool: TOOL, dir: '/outside' } as never)
    expect(r.deny ?? r.text).toContain(`dir ${real} ${real.includes('/.config/') ? 'is inside a hidden folder under your home' : 'is too broad'}`)
    expect(calls.questions).toEqual([])
    expect(calls.commands).toEqual([])
  })
}

test('full refuses a writable symlink into a hidden home folder', async ($, on) => {
  const calls = jobMocks(on, { '/extra/link': '/home/test/.ssh' })
  await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', writable_dirs: ['/extra/link'] } as never)
  expect(r.deny ?? r.text).toContain('writable dir /home/test/.ssh is inside a hidden folder under your home')
  expect(calls.questions).toEqual([])
  expect(calls.commands).toEqual([])
})

for (const capabilities of ['safe', 'full']) {
  test(`${capabilities} keeps allowing a job inside the session's hidden home folder`, async ($, on) => {
    const calls = jobMocks(on, { '/w/repo': '/home/test/.config/x' })
    await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', capabilities } as never)
    expect(r.deny).toBe(undefined)
    expect(calls.commands[0]).toContain("-C '/home/test/.config/x'")
  })
}

test('full refuses a writable path that is a file', async ($, on) => {
  const calls = jobMocks(on)
  await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', writable_dirs: ['/extra/file'] } as never)
  expect(r.deny ?? r.text).toContain('must be a directory')
  expect(calls.commands).toEqual([])
})

for (const target of ['safe dir', 'full dir', 'writable dir']) {
  test(`${target} refuses resolved control and bidi characters before confirmation`, async ($, on) => {
    const realPaths: Record<string, string> = {}
    const calls = jobMocks(on, realPaths)
    await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
    for (const char of ['\u0000', '\u0009', '\u000a', '\u001b', '\u001f', '\u007f', '\u0085', '\u009f', '\u202a', '\u202e', '\u2066', '\u2069']) {
      const writable = target === 'writable dir'
      realPaths[writable ? '/extra/link' : '/w/repo'] = `/w/repo/unsafe${char}path`
      const r = await $.tool.call({
        tool: TOOL, dir: '/w/repo', capabilities: target === 'safe dir' ? 'safe' : 'full',
        ...(writable ? { writable_dirs: ['/extra/link'] } : {}),
      } as never)
      expect(r.deny ?? r.text).toBe(`balancer: ${writable ? 'writable dir' : 'dir'} must not contain control or bidi characters.`)
    }
    expect(calls.questions).toEqual([])
    expect(calls.commands).toEqual([])
  })
}

test('safe ignores writable dirs in validation, confirmation and the command', async ($, on) => {
  const calls = jobMocks(on)
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', writable_dirs: ['relative', '/extra/file'], network: true } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.questions.length).toBe(1)
  expect(calls.questions[0]).toContain('safe tier, default/xhigh')
  expect(calls.questions[0]!.includes('also writes')).toBe(false)
  expect(calls.questions[0]!.includes('network on')).toBe(false)
  expect(calls.commands.length).toBe(1)
  expect(calls.commands[0]!.includes('--add-dir')).toBe(false)
  expect(calls.commands[0]!.includes(' -m ')).toBe(false)
  expect(r.result).toContain('read REPORT.md and review the change yourself')
  expect(r.result).toContain('writable_dirs and network apply only in the full tier; ignored.')
})

for (const input of [{ writable_dirs: [] }, { network: false }]) {
  test(`safe reports an ignored ${Object.keys(input)[0]} even when empty or false`, async ($, on) => {
    jobMocks(on)
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', ...input } as never)
    expect(r.deny).toBe(undefined)
    expect(r.result).toContain('writable_dirs and network apply only in the full tier; ignored.')
  })
}

test('full allows outside jobs and confirms extra dirs and network', async ($, on) => {
  const calls = jobMocks(on)
  await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
  const r = await $.tool.call({ tool: TOOL, dir: '/outside', writable_dirs: ['/home/test/projects/.cache'], network: true } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.questions[0]).toContain('full tier')
  expect(calls.questions[0]).toContain('also writes /home/test/projects/.cache, network on')
  expect(calls.commands[0]).toContain("--add-dir '/home/test/projects/.cache'")
  expect(r.result).not.toContain('ignored.')
})

test('codex_run fits unsupported effort instead of denying', async ($, on) => {
  const calls = jobMocks(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high', 'low', 'medium'] }], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', codex_effort: 'ultra' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.questions[0]).toContain('account-model/high')
  expect(calls.commands[0]).toContain("-m 'account-model'")
  expect(calls.commands[0]).toContain('model_reasoning_effort="high"')
  expect(r.result).toContain('effort capped at xhigh by the band')
  expect(r.result).toContain('has no xhigh; effort fitted to high')
})

for (const requested of [undefined, 'ultra']) {
  test(`a stored persistent effort falls back to high for ${requested ?? 'default'} jobs`, { options: { codexEffort: 'high' } }, async ($, on) => {
    const calls = jobMocks(on)
    on('state.get', { plugin: 'balancer', key: 'codexEffort' }, () => ({ value: { value: 'persistent', version: 1 } }))
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', codex_effort: requested } as never)
    expect(r.deny).toBe(undefined)
    expect(calls.commands[0]).toContain('model_reasoning_effort="high"')
    if (requested) expect(r.result).toContain('effort capped at high by the band')
  })
}

for (const args of ['persistent', 'm1 persistent']) {
  test(`/codex ${args} explains the mode without changing model or effort`, async ($, on) => {
    mock.clock(on)
    const saved: string[] = []
    on('state.set', { plugin: 'balancer', key: ['codexModel', 'codexEffort'] }, (_$, e, next) => {
      saved.push(e.key)
      return next(e)
    })
    const r = await $.command.run({ command: 'codex', args } as never)
    expect(r.text).toContain('long-running')
    expect(r.text).toContain('codex default/xhigh')
    expect(saved).toEqual([])
  })
}

test('/codex uses the same effort fit', async ($, on) => {
  mock.clock(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high', 'low', 'medium'] }], version: 1 } }))
  const r = await $.command.run({ command: 'codex', args: '' } as never)
  expect(r.text).toContain('account-model has no xhigh; effort set to high')
})

for (const args of ['low', 'account-model low']) {
  test(`/codex ${args} saves only the lowest supported fallback, which a later job can use`, async ($, on) => {
    const calls = jobMocks(on)
    const saved: string[] = []
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high', 'medium'] }], version: 1 } }))
    on('state.set', { plugin: 'balancer', key: 'codexEffort' }, (_$, e, next) => {
      saved.push(e.value)
      return next(e)
    })
    const r = await $.command.run({ command: 'codex', args } as never)
    expect(r.text).toContain('account-model has no low; effort set to medium (lowest supported level)')
    expect(saved).toEqual(['medium'])
    expect((await $.command.run({ command: 'codex', args: '' } as never)).text).toContain('codex account-model/medium')
    const job = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
    expect(job.deny).toBe(undefined)
    expect(calls.commands[0]).toContain('model_reasoning_effort="medium"')
  })
}

test('a declined confirmation starts no job', async ($, on) => {
  const calls = jobMocks(on, {}, { Codex: 'Cancel' })
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny ?? r.text).toContain('not confirmed')
  expect(calls.questions.length).toBe(1)
  expect(calls.commands).toEqual([])
})

test('confirmation picks a listed model and effort above the ceiling for this job only', { options: { codexEffort: 'low' } }, async ($, on) => {
  const answers = { Codex: CHANGE, Model: 'm6', Effort: 'ultra' }
  const calls = jobMocks(on, {}, answers)
  const saved: string[] = []
  on('state.set', { plugin: 'balancer', key: ['codexModel', 'codexEffort'] }, (_$, e, next) => {
    saved.push(String(e.value))
    return next(e)
  })
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map(slug => ({
    slug, efforts: slug === 'm6' ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] : ['low'],
  })), version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', codex_effort: 'ultra' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex', 'Model', 'Effort'])
  expect(calls.options).toEqual([
    ['Run', RUN_ALWAYS, CHANGE, 'Cancel'],
    ['m1', 'm2', 'm3', 'm4'],
    ['low', 'medium', 'high', 'xhigh'],
  ])
  expect(calls.commands.length).toBe(1)
  expect(calls.commands[0]).toContain("-m 'm6'")
  expect(calls.commands[0]).toContain('model_reasoning_effort="ultra"')
  expect(calls.descriptions[0]).toContain('Codex m6/ultra')
  expect(r.result).toContain('Codex m6 at ultra (picked by the person in the confirmation)')
  expect(r.result).not.toContain('capped')
  answers.Codex = 'Run'
  const second = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(second.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex', 'Model', 'Effort', 'Codex'])
  expect(calls.questions[3]).toContain('m1/low')
  expect(calls.commands[1]).toContain("-m 'm1'")
  expect(calls.commands[1]).toContain('model_reasoning_effort="low"')
  expect(saved).toEqual([])
})

for (const model of ['m6', '--yolo']) {
  test(`confirmation refuses typed model ${model} outside the valid model list`, async ($, on) => {
    const calls = jobMocks(on, {}, { Codex: CHANGE, Model: model })
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
      { slug: 'm1', efforts: ['low', 'xhigh'] }, { slug: 'm2', efforts: ['low', 'high'] }, { slug: '--yolo', efforts: ['low'] },
    ], version: 1 } }))
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
    expect(r.deny ?? r.text).toBe('balancer: the model typed in the confirmation is not in your Codex model list. No job started.')
    expect(calls.headers).toEqual(['Codex', 'Model'])
    expect(calls.options[1]).toEqual(['m1', 'm2'])
    expect(calls.commands).toEqual([])
  })
}

test('confirmation never offers or accepts persistent as an effort', async ($, on) => {
  const calls = jobMocks(on, {}, { Codex: CHANGE, Effort: 'persistent' })
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'm1', efforts: ['low', 'high', 'persistent'] }], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', codex_model: 'm1' } as never)
  expect(calls.headers).toEqual(['Codex', 'Effort'])
  expect(calls.options[1]).toEqual(['high', 'low'])
  expect(r.deny ?? r.text).toContain('does not support the effort typed in the confirmation')
  expect(calls.commands).toEqual([])
})

for (const effort of ['ultra', 'unknown', 'minimal']) {
  test(`confirmation refuses unsupported typed effort ${effort}`, async ($, on) => {
    const calls = jobMocks(on, {}, { Codex: CHANGE, Model: 'm2', Effort: effort })
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
      { slug: 'm1', efforts: ['low', 'xhigh'] }, { slug: 'm2', efforts: ['low', 'high', 'minimal'] },
    ], version: 1 } }))
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
    expect(r.deny ?? r.text).toBe('balancer: m2 does not support the effort typed in the confirmation. No job started.')
    expect(calls.headers).toEqual(['Codex', 'Model', 'Effort'])
    expect(calls.options[2]).toEqual(['high', 'low'])
    expect(calls.commands).toEqual([])
  })
}

for (const model of [undefined, 'm2']) {
  test(`dismissing the ${model ? 'effort' : 'model'} confirmation starts no job`, async ($, on) => {
    const answers: Record<string, string> = { Codex: CHANGE }
    if (model) answers.Model = model
    const calls = jobMocks(on, {}, answers)
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
      { slug: 'm1', efforts: ['low', 'xhigh'] }, { slug: 'm2', efforts: ['low', 'high'] },
    ], version: 1 } }))
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
    expect(r.deny ?? r.text).toContain('not confirmed')
    expect(calls.headers).toEqual(model ? ['Codex', 'Model', 'Effort'] : ['Codex', 'Model'])
    expect(calls.commands).toEqual([])
  })
}

test('full confirmation changes model and effort without offering or saving session approval', async ($, on) => {
  const answers = { Codex: CHANGE, Model: 'm2', Effort: 'high' }
  const calls = jobMocks(on, {}, answers)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
    { slug: 'm1', efforts: ['low', 'xhigh'] }, { slug: 'm2', efforts: ['low', 'high'] },
  ], version: 1 } }))
  await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex', 'Model', 'Effort'])
  expect(calls.options).toEqual([['Run', CHANGE, 'Cancel'], ['m1', 'm2'], ['high', 'low']])
  expect(calls.commands[0]).toContain("-m 'm2'")
  expect(calls.commands[0]).toContain('model_reasoning_effort="high"')
  expect(r.result).toContain('Codex m2 at high (picked by the person in the confirmation)')
  answers.Codex = 'Run'
  const second = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(second.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex', 'Model', 'Effort', 'Codex'])
  expect(calls.questions[3]).toContain('full tier, m1/xhigh')
})

test('confirmation offers no change when the only model supports just one effort', async ($, on) => {
  const calls = jobMocks(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'm1', efforts: ['low'] }], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex'])
  expect(calls.options).toEqual([['Run', RUN_ALWAYS, 'Cancel']])
})

test('a change option typed when it was not offered refuses the job', async ($, on) => {
  const calls = jobMocks(on, {}, { Codex: CHANGE })
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'm1', efforts: ['low'] }], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny ?? r.text).toContain('not confirmed')
  expect(calls.commands).toEqual([])
})

test("\"don't ask again\" typed in a full confirmation refuses the job and keeps safe jobs asking", async ($, on) => {
  const answers = { Codex: RUN_ALWAYS }
  const calls = jobMocks(on, {}, answers)
  await $.command.run({ command: 'codex-trust', args: 'full', origin: { kind: 'composer' } } as never)
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny ?? r.text).toContain('not confirmed')
  expect(calls.commands).toEqual([])
  answers.Codex = 'Run'
  const safe = await $.tool.call({ tool: TOOL, dir: '/w/repo', capabilities: 'safe' } as never)
  expect(safe.deny).toBe(undefined)
  expect(calls.questions.length).toBe(2)
  expect(calls.questions[1]).toContain('safe tier')
})

test('without a model list confirmation asks only for effort', async ($, on) => {
  const calls = jobMocks(on, {}, { Codex: CHANGE, Effort: 'low' })
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex', 'Effort'])
  expect(calls.options[1]).toEqual(['xhigh', 'high', 'medium', 'low'])
  expect(calls.commands[0]).toContain('model_reasoning_effort="low"')
  expect(calls.commands[0]!.includes(' -m ')).toBe(false)
  expect(r.result).toContain('Codex default at low (picked by the person in the confirmation)')
})

for (const model of [undefined, 'default']) {
  test(`the default model label ${model ? 'selects the empty model' : 'does not turn dismissal into approval'}`, async ($, on) => {
    const answers: Record<string, string> = { Codex: CHANGE }
    if (model) answers.Model = model
    const calls = jobMocks(on, {}, answers)
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
      { slug: '', efforts: ['low'] }, { slug: 'm2', efforts: ['low'] },
    ], version: 1 } }))
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
    expect(calls.headers).toEqual(['Codex', 'Model'])
    expect(calls.options[1]).toEqual(['default', 'm2'])
    if (model) {
      expect(r.deny).toBe(undefined)
      expect(calls.commands[0]!.includes(' -m ')).toBe(false)
      expect(r.result).toContain('Codex default at low (picked by the person in the confirmation)')
    } else {
      expect(r.deny ?? r.text).toContain('not confirmed')
      expect(calls.commands).toEqual([])
    }
  })
}

test('picking a model with a single known effort skips the effort question', async ($, on) => {
  const calls = jobMocks(on, {}, { Codex: CHANGE, Model: 'm2' })
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
    { slug: 'm1', efforts: ['low', 'xhigh'] }, { slug: 'm2', efforts: ['ultra', 'minimal'] },
  ], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny).toBe(undefined)
  expect(calls.headers).toEqual(['Codex', 'Model'])
  expect(calls.commands[0]).toContain("-m 'm2'")
  expect(calls.commands[0]).toContain('model_reasoning_effort="ultra"')
})

test('picking a model with no known efforts refuses the job', async ($, on) => {
  const calls = jobMocks(on, {}, { Codex: CHANGE, Model: 'm2' })
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [
    { slug: 'm1', efforts: ['low', 'xhigh'] }, { slug: 'm2', efforts: ['minimal'] },
  ], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny ?? r.text).toBe('balancer: m2 has no supported effort. No job started.')
  expect(calls.headers).toEqual(['Codex', 'Model'])
  expect(calls.commands).toEqual([])
})

test('effort fitting never raises a job above the band ceiling', { options: { codexEffort: 'low' } }, async ($, on) => {
  const calls = jobMocks(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['high'] }], version: 1 } }))
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny ?? r.text).toContain('no supported effort at or below low')
  expect(calls.commands).toEqual([])
})

test('session model precedes configuration, which precedes the first listed model', { options: { codexModel: 'configured' } }, async ($, on) => {
  mock.clock(on)
  on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'listed', efforts: ['xhigh'] }], version: 1 } }))
  expect((await $.command.run({ command: 'codex', args: '' } as never)).text).toContain('codex configured/xhigh')
  expect((await $.command.run({ command: 'codex', args: 'picked' } as never)).text).toContain('codex picked/xhigh')
})

for (const instructions of [undefined, 'Follow the custom task.']) {
  test(`extra instructions follow the ${instructions ? 'custom' : 'default'} prompt and name the configured reviewer`, {
    options: { codexInstructions: 'Use the house style.', reviewAgent: 'Reviewer' },
  }, async ($, on) => {
    const calls = jobMocks(on)
    const r = await $.tool.call({ tool: TOOL, dir: '/w/repo', instructions } as never)
    const prompt = instructions ?? 'Read TASK.md and do it. When done, write REPORT.md: what changed, tests run and their result, what you skipped.'
    expect(calls.commands[0]).toContain(`${prompt}\nUse the house style.`)
    expect(r.result).toContain('read REPORT.md and run one `Reviewer` review')
  })
}

test('codex_run fails closed when validation throws', async ($, on) => {
  mock.clock(on)
  on('fs.stat', (_$, e) => ({ value: { kind: 'file', realPath: e.path, size: 0, mtimeMs: 0, isLink: false } }))
  on('session.cwd', () => { throw new Error('cwd unavailable') })
  const r = await $.tool.call({ tool: TOOL, dir: '/w/repo' } as never)
  expect(r.deny ?? r.text).toContain('could not validate or start')
})

test('prompt.submit passes through without a note when reading state fails', async ($, on) => {
  on('state.get', () => { throw new Error('state unavailable') })
  on('prompt.submit', (_$, e) => ({ text: e.text, context: e.context }))
  const r = await $.prompt.submit({ text: 'continue', context: ['existing'], wait: false, origin: { kind: 'composer' } })
  expect(r.text).toBe('continue')
  expect(r.context).toEqual(['existing'])
})

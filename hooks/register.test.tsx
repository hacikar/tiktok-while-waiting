import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'tiktok-while-waiting',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

test('before any prompt, no question is shown', async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('after a prompt, the question shows on every surface', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'hallo', wait: true, origin: { kind: 'composer' } })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect((await ui.find({ type: 'Text', text: /TikTok/ }))?.text).toContain('TikTok öffnen?')
    expect(await ui.find({ type: 'Button', key: 'ja' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'nein' })).toBeDefined()
    await ui.unmount()
  }
})

test('"Ja" opens TikTok as a centered popup window and hides the question', async ($, on) => {
  const ran: (readonly string[])[] = []
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('process.run', (_, e) => {
    ran.push(e.argv)

    return {
      value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    }
  })
  await $.prompt.submit({ text: 'hallo', wait: true, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'ja' })
  expect(ran).toHaveLength(1)
  const argv = ran[0] ?? []
  const script = argv.at(-1) ?? ''
  expect(argv[0]).toBe('powershell')
  expect(script).toContain('msedge')
  expect(script).toContain('--app=https://www.tiktok.com/foryou')
  expect(script).toContain('--window-position=$x,$y')
  await ui.unmount()

  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await after.find({ type: 'Button' })).toBeUndefined()
  await after.unmount()
})

const TURN_END = { answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const

const RUN_OK = {
  value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
}

// Stands for the engine: records the commands the mod runs. Starting the
// watcher answers `watcherStdout` (its PID, or nothing when it failed).
type TestFn = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type On = Parameters<TestFn>[1]

// `popupCount` is how many popup processes the open-check reports.
function stubProcesses(on: On, watcherStdout: string, popupCount = '0') {
  const ran: string[] = []
  const clock = mock.clock(on)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: 'C:\\mods\\tiktok-while-waiting' } }))
  on('process.run', (_, e) => {
    const script = e.argv.at(-1) ?? ''
    ran.push(script)
    const stdout = script.includes('Start-Process node')
      ? watcherStdout
      : script.endsWith('.Count')
        ? popupCount
        : ''

    return { value: { ...RUN_OK.value, stdout } }
  })

  return { ran, clock }
}

test('when Claude finishes, a detached watcher is started for the popup', async ($, on) => {
  const { ran } = stubProcesses(on, '4242\r\n')

  await $.turn.complete(TURN_END)

  expect(ran).toHaveLength(1)
  expect(ran[0]).toContain('Start-Process node')
  expect(ran[0]).toContain('C:\\mods\\tiktok-while-waiting\\hooks\\close-after-video.mjs')
  expect(ran[0]).toContain("TIKTOK_POPUP_PORT = '9333'")
})

test('a new prompt stops the waiting watcher, and only that process', async ($, on) => {
  const { ran } = stubProcesses(on, '4242')

  await $.turn.complete(TURN_END)
  await $.prompt.submit({ text: 'weiter', wait: true, origin: { kind: 'composer' } })

  expect(ran).toHaveLength(2)
  expect(ran[1]).toContain('ProcessId=4242')
  expect(ran[1]).toContain("-match 'close-after-video'")
})

test('if the watcher cannot start, the popup is closed directly, and only the popup', async ($, on) => {
  const { ran } = stubProcesses(on, '')

  await $.turn.complete(TURN_END)

  expect(ran).toHaveLength(2)
  expect(ran[1]).toContain('TikTokPopup')
  expect(ran[1]).toContain('CloseMainWindow')
})

test('a multiple-choice question to the person starts the watcher too', async ($, on) => {
  const { ran } = stubProcesses(on, '4242')
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({
    tool: 'AskUserQuestion',
    questions: [
      {
        question: 'Welche Farbe?',
        header: 'Farbe',
        multiSelect: false,
        options: [
          { label: 'Rot', description: 'Rot' },
          { label: 'Blau', description: 'Blau' },
        ],
      },
    ],
  })

  expect(ran[0]).toContain('close-after-video.mjs')
  // Once answered, Claude works on: the watcher is called off.
  expect(ran[1]).toContain('ProcessId=4242')
})

const QUESTION = {
  tool: 'AskUserQuestion' as const,
  questions: [
    {
      question: 'Welche Farbe?',
      header: 'Farbe',
      multiSelect: false,
      options: [
        { label: 'Rot', description: 'Rot' },
        { label: 'Blau', description: 'Blau' },
      ],
    },
  ],
}

test('after an answer, the TikTok question comes back while TikTok is closed', async ($, on) => {
  stubProcesses(on, '4242', '0')
  on('tool.call', () => ({ result: {} }))

  await $.tool.call(QUESTION)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'ja' })).toBeDefined()
  await ui.unmount()
})

test('after an answer, no TikTok question while TikTok is open', async ($, on) => {
  stubProcesses(on, '4242', '8')
  on('tool.call', () => ({ result: {} }))

  await $.tool.call(QUESTION)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('a plan to approve starts the watcher too', async ($, on) => {
  const { ran } = stubProcesses(on, '4242')
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({ tool: 'ExitPlanMode' } as Parameters<typeof $.tool.call>[0])

  expect(ran[0]).toContain('close-after-video.mjs')
  expect(ran[1]).toContain('ProcessId=4242')
})

test('a "new session or here?" offer starts the watcher, a direct start does not', async ($, on) => {
  const { ran } = stubProcesses(on, '4242')
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({ tool: 'mcp__ccd_session__start_session', initiation: 'user_asked', title: 'x' })
  expect(ran).toHaveLength(0)

  await $.tool.call({ tool: 'mcp__ccd_session__start_session', initiation: 'offer', title: 'x' })
  expect(ran[0]).toContain('close-after-video.mjs')
})

test('any other tool call leaves the popup alone', async ($, on) => {
  const { ran } = stubProcesses(on, '4242')
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({ tool: 'Bash', command: 'ls' })

  expect(ran).toHaveLength(0)
})

test("a subagent's finished run leaves the popup open", async ($, on) => {
  const { ran, clock } = stubProcesses(on, '4242')

  await $.turn.complete({ ...TURN_END, agentId: 'a1' })
  await clock.settle()

  expect(ran).toHaveLength(0)
})

test('the popup is started with its DevTools port on 127.0.0.1 only', async ($, on) => {
  const ran: (readonly string[])[] = []
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('process.run', (_, e) => {
    ran.push(e.argv)

    return RUN_OK
  })
  await $.prompt.submit({ text: 'hallo', wait: true, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'ja' })
  const script = (ran[0] ?? []).at(-1) ?? ''
  expect(script).toContain('--remote-debugging-address=127.0.0.1')
  expect(script).toContain('--remote-debugging-port=9333')
  await ui.unmount()
})

test('"Nein" hides the question until the next prompt', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'eins', wait: true, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'nein' })
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()

  await $.prompt.submit({ text: 'zwei', wait: true, origin: { kind: 'composer' } })
  const again = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await again.find({ type: 'Button', key: 'ja' })).toBeDefined()
  await again.unmount()
})

test('a survey in the band takes precedence', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'hallo', wait: true, origin: { kind: 'composer' } })

  const ui = await $.ui.mount({
    ...BAND,
    surface: 'desktop',
    props: { ...BAND.props, hasSurvey: true },
  })
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

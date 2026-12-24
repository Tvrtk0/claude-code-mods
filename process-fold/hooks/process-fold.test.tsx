import { expect, test } from 'claude-code/testing'

import { blocks, gist, sections, splitAnswer } from './answer'

const ANSWER = [
  '✓ Obje grane su rebaseane, gate se vrti.',
  '',
  '- #478 bez konflikata',
  '- #479 dva konflikta, riješena',
  '',
  '#### Detalji',
  'HEAD ba0f555e',
  'HEAD a0d84509',
  '',
  '→ Napiši „pushaj” kad gate prođe.',
].join('\n')

const DONE = {
  id: 't1',
  done: true,
  interim: ['Reading the file first.', 'Now checking the tests.'],
  final: ANSWER.replace(/\s+/g, ' ').trim(),
  tools: ['call-1', 'call-2'],
}
const RUNNING = { id: 't2', done: false, interim: ['Looking around.'], final: '', tools: ['call-3'] }

type Seed = { turns?: unknown[]; mode?: 'fold' | 'show'; plan?: unknown; doing?: string; open?: string[] }

function seed(on: any, s: Seed = {}) {
  // What the hooks stored while the turns ran, each under its shape tag.
  const stored: Record<string, unknown> = {
    turns: { shape: 'turns-1', value: s.turns ?? [DONE, RUNNING] },
    mode: { shape: 'mode-1', value: s.mode ?? 'fold' },
    plan: { shape: 'plan-1', value: s.plan ?? null },
    doing: { shape: 'doing-1', value: s.doing ?? '' },
    open: { shape: 'open-1', value: s.open ?? [] },
  }
  const versions: Record<string, number> = {}
  on('state.get', (_: unknown, e: { key: string }) => ({ value: { value: stored[e.key], version: versions[e.key] ?? 1 } }))
  on('state.set', (_: unknown, e: { key: string; value: unknown }) => {
    stored[e.key] = e.value
    versions[e.key] = (versions[e.key] ?? 1) + 1
    return { value: { isSet: true, version: versions[e.key] } }
  })
  // The engine's own row, wherever the mod lets it draw: it shows the text it was handed.
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{`engine: ${e.props?.text ?? e.props?.word ?? e.component}`}</Text>
  })
  return stored
}

const reply = (text: string) => ({
  plugin: 'process-fold',
  component: 'AssistantMessage',
  surface: 'terminal',
  props: { text, isFirstOfReply: true },
}) as const

const toolRow = (id: string) => ({
  plugin: 'process-fold',
  component: 'ToolUse',
  surface: 'terminal',
  props: { tool_use_id: id, tool: 'Bash', input: {}, isRunning: false, isErrored: false, isInterrupted: false },
}) as const

// The band's sizing and scroll props don't matter to it; only `hasSurvey` is read.
const band = { plugin: 'process-fold', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false } } as never

test('an answer splits into status, body, details and the moves left to you', () => {
  const a = splitAnswer(ANSWER)
  expect(a.status).toBe('✓')
  expect(a.headline).toBe('Obje grane su rebaseane, gate se vrti.')
  expect(a.body).toBe('- #478 bez konflikata\n- #479 dva konflikta, riješena')
  expect(a.details).toEqual(['HEAD ba0f555e', 'HEAD a0d84509'])
  expect(a.moves).toEqual(['Napiši „pushaj” kad gate prođe.'])
})

test('an answer in no particular shape stays whole', () => {
  // Calm mode reads the shape; it never asks for it. Any answer still draws.
  const a = splitAnswer('Samo jedna rečenica.\n\n- i točka')
  expect(a.status).toBeNull()
  expect(a.body).toBe('Samo jedna rečenica.\n\n- i točka')
  expect(a.moves).toEqual([])
})

test("the band's line is the first sentence, cut to one line", () => {
  expect(gist('Sad rebaseam i email granu na novi template. Pa gate.')).toBe('Sad rebaseam i email granu na novi template.')
  expect(gist('x'.repeat(200)).length).toBe(90)
})

test("a finished turn's answer: status, body, folded details, the card", async ($, on) => {
  seed(on)
  const ui = await $.ui.mount(reply(ANSWER))
  // The work behind it leaves no line: only the answer stays.
  expect(await ui.find({ type: 'Text', text: /Process/ })).toBeFalsy()
  expect((await ui.find({ type: 'Text', text: /^✓/ }))?.text).toBe('✓ Obje grane su rebaseane, gate se vrti.')
  expect((await ui.find({ type: 'Markdown', text: /#478/ }))?.text).toBe('- #478 bez konflikata\n- #479 dva konflikta, riješena')
  expect((await ui.find({ type: 'Text', text: /Detalji/ }))?.text).toBe('▸ Detalji · 2 lines · /process show')
  expect(await ui.find({ type: 'Text', text: 'FOR YOU' })).toBeTruthy()
  expect((await ui.find({ type: 'Markdown', text: /pushaj/ }))?.text).toBe('Napiši „pushaj” kad gate prođe.')
  // The engine draws none of it: the answer is the mod's own.
  expect(await ui.find({ type: 'Text', text: /^engine/ })).toBeFalsy()
  await ui.unmount()
})

test('wrap_up fills the tested mark and the card', async ($, on) => {
  const wrap = { done: ['Rebase'], tested: 'yes', forYou: 'Odobri push', next: ['pushaj', 'pokaži diff'] }
  const plain = '⚠ Rebase gotov lokalno, nije pushan\n\n- testovi prolaze'
  seed(on, { turns: [{ ...DONE, final: plain.replace(/\s+/g, ' '), wrap }] })
  const ui = await $.ui.mount(reply(plain))
  expect(await ui.find({ type: 'Text', text: '● Tested' })).toBeTruthy()
  expect((await ui.find({ type: 'Markdown', text: /Odobri/ }))?.text).toBe('Odobri push')
  // The next steps are the plan-steps picker's to show, under the prompt; not a second time here.
  expect(await ui.find({ type: 'Text', text: /NEXT/ })).toBeFalsy()
  await ui.unmount()
})

test('an answer without a status line still gets its FOR YOU card, and no headline', async ($, on) => {
  const plain = 'Samo odgovor.\n\n→ Odaberi A ili B.'
  seed(on, { turns: [{ ...DONE, final: plain.replace(/\s+/g, ' ') }] })
  const ui = await $.ui.mount(reply(plain))
  expect(await ui.find({ type: 'Text', text: /^engine/ })).toBeFalsy()
  expect((await ui.find({ type: 'Markdown', text: /Odaberi/ }))?.text).toBe('Odaberi A ili B.')
  expect(await ui.find({ type: 'Text', text: 'FOR YOU' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^[✓⚠✗] / })).toBeFalsy()
  await ui.unmount()
})

test('headings become labels, code fences keep theirs', () => {
  const s = sections('uvod\n\n#### Stanje PR-ova\n| a |\n\n```\n## nije naslov\n```')
  expect(s.map(x => x.label)).toEqual([null, 'Stanje PR-ova'])
  expect(s[1]?.text).toBe('| a |\n\n```\n## nije naslov\n```')
})

test('a list with a long item draws each item as a block, a short one stays whole', () => {
  const long = `uvod\n- ${'x'.repeat(100)}\n  nastavak\n- kratko`
  expect(blocks(long)).toEqual(['uvod', `- ${'x'.repeat(100)}\n  nastavak`, '- kratko'])
  expect(blocks('- a\n- b')).toEqual(['- a\n- b'])
})

test('the headline drops markdown marks it cannot draw', () => {
  expect(splitAnswer('✓ Prijedlog je u `process-fold`.').headline).toBe('Prijedlog je u process-fold.')
})

test("a finished turn's lines between tools and its tool rows draw nothing", async ($, on) => {
  seed(on)
  const line = await $.ui.mount(reply('Now checking the tests.'))
  expect(await line.find({ type: 'Text' })).toBeFalsy()
  await line.unmount()
  const row = await $.ui.mount(toolRow('call-2'))
  expect(await row.find({ type: 'Text' })).toBeFalsy()
  await row.unmount()
})

test("the running turn's work stays out of the chat: the band shows its plan", async ($, on) => {
  seed(on, {
    plan: { turn: 't2', steps: [{ title: 'Rebase', status: 'done' }, { title: 'Gate', status: 'active' }, { title: 'Javiti', status: 'pending' }] },
  })
  const line = await $.ui.mount(reply('Looking around.'))
  expect(await line.find({ type: 'Text' })).toBeFalsy()
  await line.unmount()
  // A line or row the mod has not heard of yet waits too, while a turn runs.
  const fresh = await $.ui.mount(reply('Reading how the input is typed'))
  expect(await fresh.find({ type: 'Text' })).toBeFalsy()
  await fresh.unmount()
  const row = await $.ui.mount(toolRow('call-new'))
  expect(await row.find({ type: 'Text' })).toBeFalsy()
  await row.unmount()
  const top = await $.ui.mount(band)
  expect((await top.find({ type: 'Text', text: /Gate/ }))?.text).toBe('Gate')
  expect(await top.find({ type: 'Text', text: /tool/ })).toBeFalsy()
  await top.unmount()
})

test('with no turn running, rows the mod never tracked draw as the engine draws them', async ($, on) => {
  seed(on, { turns: [DONE] })
  const row = await $.ui.mount(toolRow('call-old'))
  expect((await row.find({ type: 'Text' }))?.text).toBe('engine: ToolUse')
  await row.unmount()
})

test("the engine's working line is gone: Working, its time and the stop key head the card over the prompt", async ($, on) => {
  seed(on, { plan: { turn: 't2', steps: [{ title: 'Rebase', status: 'done' }, { title: 'Gate', status: 'active' }] } })
  const ui = await $.ui.mount({ plugin: 'process-fold', component: 'Spinner', surface: 'terminal', props: { word: 'Twisting', message: null, suffix: '…', mode: 'thinking' } } as never)
  expect(await ui.find({ type: 'Text' })).toBeFalsy()
  await ui.unmount()
  const top = await $.ui.mount(band)
  expect(await top.find({ type: 'Text', text: ' Working' })).toBeTruthy()
  expect(await top.find({ type: 'Text', text: 'Esc to stop' })).toBeTruthy()
  expect((await top.find({ type: 'Text', text: /Gate/ }))?.text).toBe('Gate')
  expect(await top.find({ type: 'Text', text: /Twisting|thinking/ })).toBeFalsy()
  await top.unmount()
})

test('with nothing waiting and nothing running, the band is left to the engine', async ($, on) => {
  seed(on, { turns: [DONE] })
  const top = await $.ui.mount(band)
  expect((await top.find({ type: 'Text' }))?.text).toBe('engine: AbovePrompt')
  await top.unmount()
})

test('/process show draws every turn whole', async ($, on) => {
  seed(on, { mode: 'show' })
  const line = await $.ui.mount(reply('Now checking the tests.'))
  expect((await line.find({ type: 'Text' }))?.text).toBe('engine: Now checking the tests.')
  await line.unmount()
  const answer = await $.ui.mount(reply(ANSWER))
  expect(await answer.find({ type: 'Text', text: /Process/ })).toBeFalsy()
  await answer.unmount()
})

test("your prompt draws as a block of its own", async ($, on) => {
  seed(on)
  const ui = await $.ui.mount({
    plugin: 'process-fold',
    component: 'UserMessage',
    surface: 'terminal',
    props: { text: 'pushaj', origin: { kind: 'composer' }, isExpanded: true },
  } as const)
  expect(await ui.find({ type: 'Text', text: 'YOU' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'pushaj' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^engine/ })).toBeFalsy()
  await ui.unmount()
})

test('the wrap_up call is read from its own arguments', async ($, on) => {
  const stored = seed(on, { turns: [RUNNING] })
  on('tool.call', () => ({ result: 'ok' }))
  await $.tool.call({ tool: 'mcp__plan-steps__wrap_up', done: ['x'], tested: 'yes', for_you: 'Odobri', next: ['pushaj'] } as never)
  const turns = (stored.turns as { value: { id: string; wrap?: unknown }[] }).value
  expect(turns.find(t => t.id === 't2')?.wrap).toEqual({ done: ['x'], tested: 'yes', forYou: 'Odobri', next: ['pushaj'] })
})

test('a finished turn with no tools keeps its answer while another turn runs', async ($, on) => {
  // A quick answer (no tools, no lines between them) is still a finished answer: the running
  // turn hides only what is its own or unknown.
  const quick = { id: 't0', done: true, interim: [], final: 'Prečac je Ctrl+O.', tools: [] }
  seed(on, { turns: [quick, RUNNING] })
  const ui = await $.ui.mount(reply('Prečac je Ctrl+O.'))
  expect((await ui.find({ type: 'Markdown' }))?.text).toBe('Prečac je Ctrl+O.')
  await ui.unmount()
})

test('the line closing a turn leaves only an empty row', async ($, on) => {
  seed(on)
  const ui = await $.ui.mount({ plugin: 'process-fold', component: 'TurnDuration', surface: 'terminal', props: { word: 'Baked', durationMs: 12000 } } as never)
  expect(await ui.find({ type: 'Text' })).toBeFalsy()
  await ui.unmount()
})

const PLANNED = [
  { title: 'Rebase', status: 'done', result: 'bez konflikata' },
  { title: 'Gate', status: 'done', result: '445 testova prolazi' },
]

test("a finished answer folds its plan into one row, and unfolds it on a press", async ($, on) => {
  seed(on, { turns: [{ ...DONE, plan: PLANNED }] })
  const ui = await $.ui.mount(reply(ANSWER))
  expect(await ui.find({ type: 'Button', key: 'plan-t1' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /bez konflikata/ })).toBeFalsy()
  await ui.press({ key: 'plan-t1' })
  await ui.unmount()
  // The seed stands in for the engine's state, so the press is read back on a fresh drawing.
  const again = await $.ui.mount(reply(ANSWER))
  expect((await again.find({ type: 'Text', text: /bez konflikata/ }))?.text).toBe('  ✓ Rebase · bez konflikata')
  await again.unmount()
})

test('the band counts the plan and shows what each done step produced', async ($, on) => {
  seed(on, { plan: { turn: 't2', steps: [...PLANNED, { title: 'Javiti', status: 'active' }] } })
  const top = await $.ui.mount(band)
  expect((await top.find({ type: 'Text', text: /\/3/ }))?.text).toBe('2/3  ')
  expect((await top.find({ type: 'Text', text: /445/ }))?.text).toBe('  445 testova prolazi')
  await top.unmount()
})

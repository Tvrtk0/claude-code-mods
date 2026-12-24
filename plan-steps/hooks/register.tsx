import type { EngineInterface, Register } from 'claude-code'

// Claude keeps the request's plan in plain words (steps) and closes finished work with a
// wrap-up; both go to ~/.claude/state/plan/<Herdr terminal>.json, which Herdr's steps pane
// draws. Outside Herdr (no HC_TERMINAL_ID) nothing is registered.

let terminal: string | null = null
let home: string | null = null
let state: Record<string, unknown> = {}
// This request's tool calls so far, whether it has a plan, and whether it was reminded.
let calls = 0
let planned = false
let nudged = false
// The wrap-up whose next list you dismissed (0): hidden until the next one.
let hiddenAt = 0
const readerSeen = { open: false, at: 0 }

// Herdr's reader marks itself open: while it is, it shows the next steps and the band does not.
async function readerOpen($: EngineInterface) {
  const now = Date.now()
  if (now - readerSeen.at < 3000) return readerSeen.open
  readerSeen.at = now
  try {
    const r = await $.process.run(['stat', '-f', '%m', `${home}/.claude/state/reader/${terminal}`], { timeoutMs: 2000 })
    readerSeen.open = r.exitCode === 0 && now - Number(r.stdout.trim()) * 1000 < 45_000
  } catch { readerSeen.open = false }
  return readerSeen.open
}

const NUDGE = 'This request has no plan yet and is already past one tool call: call mcp__plan-steps__steps now with 2 to 8 short steps (the person watches them to see what is happening), then go on.'

// Read once, in the system prompt (prompt.compose, cached), not beside every prompt.
const BRIEF = `Herdr shows the person a side panel for each request.
- Any request you work on with two or more tool calls, small ones too (a push, a quick lookup and fix): before the first other tool, call mcp__plan-steps__steps with 2 to 8 short steps in the person's language, named as outcomes, exactly one "active". The person watches these to see what is happening; a short task gets two or three steps. When a step ends, call it again: that step "done" or "failed" with a one-line "result", the next one "active".
- Just before the final reply of finished work, or of an answer that leaves the person something to decide or do, call mcp__plan-steps__wrap_up once: 1 to 5 short lines of what was done, whether it was tested, "for_you" if something is theirs, and "next": 1 to 3 real next moves worth a click (try it on a case, fix what you flagged, the natural follow-up), never filler. Housekeeping (reload, commit, push) only once the work is finished and tested, at most one. A step only the person can take in the prompt is the exact command ("/reload-plugins"). Never start an option yourself.
- A reply of just a number ("2", "ajd 2") picks that option from your last "next".
- A plain answer with nothing left for the person: call neither.
- Something left unresolved past this answer (work not verified end to end, a deploy or merge not confirmed, something you owe the person, a decision they still have to make): add it with mcp__plan-steps__open_items, one short line each. Close it with the same tool, by id, the moment it is resolved. The list lives across requests, so keep it true: never leave a resolved item open.`

async function save($: EngineInterface, patch: Record<string, unknown>) {
  state = { ...state, ...patch }
  await $.fs.write(`${home}/.claude/state/plan/${terminal}.json`, JSON.stringify(state))
}

const STEP = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'The step as an outcome, a few words' },
    status: { type: 'string', enum: ['pending', 'active', 'done', 'failed'] },
    result: { type: 'string', description: 'For a done or failed step: one short line of what it found or changed' },
  },
  required: ['title', 'status'],
}

// What stays open across requests, until Claude closes it: { id, text, at }.
type OpenItem = { id: string; text: string; at: number }
// A closed item, the last few: who closed it (Claude, or you from Herdr's side panel) and when.
type DoneItem = OpenItem & { closedAt: number; by: 'claude' | 'you' }
const MAX_OPEN = 12
const MAX_DONE = 10

// Moves the given ids from open to done, newest done first.
function closeItems(ids: Set<string>, by: DoneItem['by']) {
  const open = (state.open as OpenItem[] | undefined) ?? []
  const shut = open.filter(x => ids.has(x.id)).map(x => ({ ...x, closedAt: Date.now(), by }))
  if (!shut.length) return false
  state = {
    ...state,
    open: open.filter(x => !ids.has(x.id)),
    done: [...shut, ...((state.done as DoneItem[] | undefined) ?? [])].slice(0, MAX_DONE),
  }
  return true
}

const ours = (tool: unknown) => typeof tool === 'string' && tool.startsWith('mcp__plan-steps__')

export const register: Register = on => {
  // The plan and the wrap-up are for Herdr's pane: the terminal draws neither the call nor
  // its result, nor a group made only of them.
  for (const component of ['ToolUse', 'ToolResult'] as const) {
    on('ui.render', { component }, ($, e, next) => {
      if (!ours((e.props as { tool?: unknown }).tool)) return next(e)
      const { Box } = $.ui.resolve(e)
      return <Box />
    })
  }
  on('ui.render', { component: 'ToolGroup' }, ($, e, next) => {
    const calls = (e.props as { calls?: ReadonlyArray<{ tool?: unknown }> }).calls ?? []
    if (!calls.length || !calls.every(c => ours(c.tool))) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      terminal = (await $.env.get('HC_TERMINAL_ID')) ?? null
      home = (await $.env.get('HOME')) ?? null
    } catch {}
    if (!terminal || !home) return started
    // A reload keeps what Herdr shows: the plan file is where the state lives between loads.
    try { state = JSON.parse(await $.fs.read(`${home}/.claude/state/plan/${terminal}.json`) as unknown as string) ?? {} } catch { state = {} }
    // A next step clicked in Herdr's session pane: Herdr writes it to its data folder, this puts
    // it in the prompt (never sends). Looked at twice a second.
    let pickedAt = Date.now()
    let doneAt = Date.now()
    $.clock.every(500, async () => {
      try {
        const raw = await $.fs.read(`${home}/.config/herdr-app/data/next/${terminal}.json`) as unknown as string
        const pick = JSON.parse(raw) as { text?: string, at?: number }
        if (!pick?.text || !pick.at || pick.at <= pickedAt) return
        pickedAt = pick.at
        await $.prompt.fill({ text: pick.text })
      } catch {}
      // An open item you marked Done in Herdr's side panel: Herdr writes the ids, this closes them.
      try {
        const raw = await $.fs.read(`${home}/.config/herdr-app/data/open-done/${terminal}.json`) as unknown as string
        const mark = JSON.parse(raw) as { ids?: string[], at?: number }
        if (!mark?.ids?.length || !mark.at || mark.at <= doneAt) return
        doneAt = mark.at
        if (closeItems(new Set(mark.ids.map(String)), 'you')) await save($, {})
      } catch {}
    })
    await $.tool.register({
      name: 'steps',
      description: 'Shows the person the plan of the current request and where you are in it. Send the whole list every time.',
      inputSchema: { type: 'object', properties: { steps: { type: 'array', items: STEP, minItems: 1, maxItems: 10 } }, required: ['steps'] },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'open_items',
      description: 'Keeps the list of what stays unresolved across requests (shown in Herdr\'s side panel): add items, close them by id. Answers the list as it stands, with ids.',
      inputSchema: {
        type: 'object',
        properties: {
          add: { type: 'array', items: { type: 'string' }, maxItems: 6, description: 'New open items, one short line each, in the person\'s language' },
          close: { type: 'array', items: { type: 'string' }, description: 'Ids of items now resolved' },
        },
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'wrap_up',
      description: 'Shows the person a summary card of the finished work. Call once, just before the final reply.',
      inputSchema: {
        type: 'object',
        properties: {
          done: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6, description: 'What was done, one short line each' },
          tested: { type: 'string', enum: ['yes', 'no', 'failed', 'n/a'], description: 'Whether the result was verified (tests, a screenshot, a run)' },
          tested_how: { type: 'string', description: 'How it was verified, a few words' },
          for_you: { type: 'string', description: 'What the person must do or decide next, if anything' },
          next: { type: 'array', items: { type: 'string' }, maxItems: 3, description: '1 to 3 likely next steps, most likely first: short, imperative, in the person\'s language' },
        },
        required: ['done', 'tested'],
      },
      isDeferred: false,
    })
    return started
  })

  // The wrap-up's next steps, above the prompt once the turn ends: a click or its number fills
  // the prompt (never sends), 0 hides the list.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    if (e.surface !== 'terminal' || e.props.hasSurvey || e.props.isWorking || !terminal || !home) return below
    const options = (state.wrap as { next?: string[] } | undefined)?.next ?? []
    const wrapAt = Number(state.wrapAt ?? 0)
    if (!options.length || hiddenAt === wrapAt || (await readerOpen($))) return below
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Box key="next" flexDirection="column" marginTop={1}>
          <Text dimColor>next:</Text>
          {options.map((o, i) => (
            <Box key={`next-${i}`} marginLeft={2}>
              <Button key={`next-btn-${i}`} plain hotkey={String(i + 1)} onPress={async () => { await $.prompt.fill({ text: o }) }}>
                <Text>{o}</Text>
              </Button>
            </Box>
          ))}
          <Box key="next-hide" marginLeft={2}>
            <Button key="next-btn-0" plain hotkey="0" onPress={() => { hiddenAt = wrapAt; $.ui.invalidate('ui.render') }}>
              <Text dimColor>dismiss</Text>
            </Button>
          </Box>
        </Box>
        {below}
      </Box>
    )
  })

  // The brief, once, at the end of the system prompt: only where the panel is (Herdr) and only
  // for the conversation that has the tools (not a subagent's).
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!terminal || !e.tools.includes('mcp__plan-steps__steps')) return composed
    return { sections: [...composed.sections, { id: 'plan-steps:brief', text: BRIEF, scope: 'session' as const }] }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!terminal) return next(e)
    calls = 0
    planned = false
    nudged = false
    // A new request: the last plan with its wrap-up becomes the previous one, which Herdr
    // shows folded to a line; a request without a plan keeps the one before it.
    // A message sent mid-turn submits too: only a finished plan (wrapped up) moves aside.
    // A wrap-up without a plan (a plain answer that left you a decision) does not become the
    // previous request: it shows for its own answer and goes when the next one starts.
    const hadSteps = Array.isArray(state.steps) && (state.steps as unknown[]).length > 0
    // What is still open stays: it outlives the request that opened it.
    const { open, done, openSeq } = state
    if (state.wrap && hadSteps) state = { prev: { steps: state.steps, wrap: state.wrap, at: state.wrapAt ?? state.stepsAt } }
    else if (state.wrap) state = state.prev ? { prev: state.prev } : {}
    if (open) state = { ...state, open }
    if (done) state = { ...state, done }
    if (openSeq) state = { ...state, openSeq }
    state = { ...state, askedAt: Date.now() }
    try { await $.fs.write(`${home}/.claude/state/plan/${terminal}.json`, JSON.stringify(state)) } catch {}
    return next(e)
  })

  // A request that works on with tools and no plan gets one reminder the person never sees,
  // after its second call: the side panel and the terminal band stay empty without a plan.
  on('tool.call', async ($, e, next) => {
    if (!terminal || e.agentId !== undefined || e.tool.startsWith('mcp__plan-steps__')) return next(e)
    calls += 1
    const r = await next(e)
    if (planned || nudged || calls < 2 || !('result' in r) || r.result === undefined) return r
    nudged = true
    return { ...r, context: [...(r.context ?? []), NUDGE] }
  })

  on('tool.call', { tool: 'mcp__plan-steps__steps' }, async ($, e) => {
    planned = true
    const input = e as unknown as { steps?: unknown[] }
    await save($, { steps: input.steps ?? [], stepsAt: Date.now() })
    return { result: 'Shown.' }
  })

  on('tool.call', { tool: 'mcp__plan-steps__open_items' }, async ($, e) => {
    const { add, close } = e as unknown as { add?: unknown[]; close?: unknown[] }
    closeItems(new Set((close ?? []).map(String)), 'claude')
    let list = (state.open as OpenItem[] | undefined) ?? []
    // Ids only count up, so a closed item's id never comes back on a new one (Herdr hides the
    // ids you marked Done).
    let seq = (state.openSeq as number | undefined) ?? 0
    for (const text of (add ?? []).map(String).map(x => x.trim()).filter(Boolean)) {
      seq++
      list = [...list, { id: `o${seq}`, text, at: Date.now() }]
    }
    state = { ...state, openSeq: seq }
    list = list.slice(-MAX_OPEN)
    if (terminal && home) await save($, { open: list })
    else state = { ...state, open: list }
    // What the person closed in Herdr since: so a closed item is not added again.
    const theirs = ((state.done as DoneItem[] | undefined) ?? []).filter(x => x.by === 'you').map(x => `${x.id}: ${x.text}`)
    const now = list.length ? list.map(x => `${x.id}: ${x.text}`).join('\n') : 'Nothing open.'
    return { result: theirs.length ? `${now}\n\nClosed by the person (do not add again):\n${theirs.join('\n')}` : now }
  })

  on('tool.call', { tool: 'mcp__plan-steps__wrap_up' }, async ($, e) => {
    const { done, tested, tested_how, for_you, next } = e as unknown as Record<string, unknown>
    // Finished work leaves no step hanging: an active or pending one counts as done.
    // Only this request's plan: a wrap-up for a plain answer has none.
    const current = (state.stepsAt as number ?? 0) >= (state.askedAt as number ?? 0)
    const steps = ((current ? state.steps as Array<Record<string, unknown>> | undefined : undefined) ?? []).map(s =>
      s.status === 'active' || s.status === 'pending' ? { ...s, status: 'done' } : s)
    const options = Array.isArray(next) ? (next as unknown[]).map(String).map(x => x.trim()).filter(Boolean).slice(0, 3) : []
    await save($, { steps, wrap: { done, tested, testedHow: tested_how, forYou: for_you, next: options }, wrapAt: Date.now(), nextHidden: false })
    return { result: 'Shown.' }
  })
}

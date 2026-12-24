import type { EngineInterface, Register } from 'claude-code'

// One file per Herdr terminal, ~/.claude/state/session/<terminal>.json: which Claude session
// runs there and its facts (folder, transcript, model, context). Herdr's mods read it instead
// of walking the terminal's processes to find the session, which fails while a tool runs.
// Written at start, after each turn and when the session changes under the same process
// (/clear, a resume); removed when the session ends. Outside Herdr nothing is written.

let terminal: string | null = null
let home: string | null = null
let launchCwd: string | null = null
let last = ''
let lastId = ''
let claudePid: number | null = null
let renamedTo = ''

// Claude's own name for the session (auto, derived or given with /rename): Claude keeps it in
// ~/.claude/sessions/<its pid>.json. The pid is a child's parent.
async function claudeName($: EngineInterface): Promise<{ name: string | null, source: string | null }> {
  try {
    if (!claudePid) claudePid = Number((await $.process.run(['sh', '-c', 'echo $PPID']))?.stdout?.trim()) || null
    if (!claudePid) return { name: null, source: null }
    const s = JSON.parse(await $.fs.read(`${home}/.claude/sessions/${claudePid}.json`) as unknown as string)
    return { name: s?.name ?? null, source: s?.nameSource ?? null }
  } catch { return { name: null, source: null } }
}

// Where Claude keeps a session's transcript: the launch folder, every other character a dash.
export const transcriptOf = (home: string, cwd: string, id: string) =>
  `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/${id}.jsonl`

const path = () => `${home}/.claude/state/session/${terminal}.json`

async function write($: EngineInterface) {
  if (!terminal || !home || !launchCwd) return
  const [sessionId, cwd, model, usage, named] = await Promise.all([
    $.session.id(),
    $.session.cwd().catch(() => launchCwd!),
    $.session.model().catch(() => null),
    $.session.usage().catch(() => null),
    claudeName($),
  ])
  lastId = sessionId
  const facts = {
    terminal,
    sessionId,
    name: named.name,
    nameSource: named.source,
    cwd,
    launchCwd,
    transcript: transcriptOf(home, launchCwd, sessionId),
    model,
    context: usage?.context
      ? { percent: usage.context.percent ?? null, tokens: usage.context.tokens ?? null, window: usage.context.window ?? null }
      : null,
    plan: `${home}/.claude/state/plan/${terminal}.json`,
    queue: `${home}/.claude/state/queue/${terminal}.json`,
  }
  const text = JSON.stringify(facts)
  if (text === last) return
  last = text
  await $.fs.write(path(), JSON.stringify({ ...facts, at: Date.now() }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      terminal = (await $.env.get('HC_TERMINAL_ID')) ?? null
      home = (await $.env.get('HOME')) ?? null
    } catch {}
    if (!terminal || !home) return started
    launchCwd = e.cwd
    last = ''
    try { await write($) } catch {}
    // The session can change under the same process without a start (/clear), and its name
    // with it: look now and then. A name Herdr asks for (you renamed the tab or the session
    // there) becomes Claude's own with /rename, once the session is idle and the prompt empty.
    $.clock.every(3000, async () => {
      try { await write($) } catch {}
      try {
        const want = JSON.parse(await $.fs.read(`${home}/.config/herdr-app/data/name/${terminal}.json`) as unknown as string) as { name?: string }
        const name = String(want?.name ?? '').trim()
        if (!name || name === renamedTo) return
        const now = await claudeName($)
        if (now.name === name) { renamedTo = name; return }
        if ((await $.prompt.read()).text.trim()) return
        renamedTo = name
        await $.prompt.submit({ text: `/rename ${name}` })
      } catch {}
    })
    // Per-terminal state nobody has touched for two weeks belongs to terminals long gone.
    void $.process.run(['find', `${home}/.claude/state/plan`, `${home}/.claude/state/queue`, `${home}/.claude/state/session`,
      `${home}/.claude/state/ask-mode`, `${home}/.claude/state/changes`,
      '-maxdepth', '1', '-type', 'f', '-mtime', '+14', '-delete']).catch(() => {})
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    try { await write($) } catch {}
    return done
  })

  on('session.end', async ($, e, next) => {
    // A /clear goes on in this process under a new id: the next look writes it.
    if (terminal && home && e.reason !== 'clear') {
      try { await $.process.run(['rm', '-f', path()], { timeoutMs: 800 }) } catch {}
    }
    return next(e)
  })
}

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput } from 'claude-code'

import type { FoldMode, FoldTurn, Plan, PlanStep, Wrap } from '../types'
import { blocks, gist, sections, splitAnswer } from './answer'

// Calm mode for the terminal. A turn's work (the lines Claude writes between tool calls and
// the tool rows) is never drawn in the chat: while the turn runs, the spinner says Working
// and the band above the prompt shows its plan; once it ends, only the answer stays. An
// answer that opens with a status line draws its status in that status's colour, its
// headings as small labels, "Detalji" folded, then what is yours to do in the one card.
// `/process show` draws everything as before.

const turns = atom({ plugin: 'process-fold', key: 'turns' } as const, [] as FoldTurn[], { shape: 'turns-1' })
const mode = atom({ plugin: 'process-fold', key: 'mode' } as const, 'fold' as FoldMode, { shape: 'mode-1' })
const plan = atom({ plugin: 'process-fold', key: 'plan' } as const, null as Plan | null, { shape: 'plan-1' })
const doing = atom({ plugin: 'process-fold', key: 'doing' } as const, '', { shape: 'doing-1' })
const open = atom({ plugin: 'process-fold', key: 'open' } as const, [] as string[], { shape: 'open-1' })

const KEEP_TURNS = 300
const KEEP_CHARS = 8000
const PLAN_TOOL = 'mcp__plan-steps__steps'
const WRAP_TOOL = 'mcp__plan-steps__wrap_up'
const PINK = '#e88aa8'
const PINK_FILL = '#2a1a20'
const YOU_FILL = '#24201c'
const RECAP = '#7fb3c8'
const RECAP_FILL = '#18232a'

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const head = (s: string) => flat(s).slice(0, 120)
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const busy = (list: FoldTurn[]) => list.some(t => !t.done)

async function folding($: EngineInterface, e: RenderInput) {
  if (e.surface !== 'terminal') return null
  if ((await read($, mode)) === 'show') return null
  return read($, turns)
}

const STATUS_COLOR = { '✓': 'success', '⚠': 'warning', '✗': 'error' } as const
const TESTED: Record<string, { mark: string; color?: string }> = {
  yes: { mark: '● Tested', color: 'success' },
  failed: { mark: '✗ Tests failed', color: 'error' },
  no: { mark: '○ No tests' },
}
const STEP_MARK: Record<PlanStep['status'], string> = { done: '✓', failed: '✗', active: '◐', pending: '○' }
const STEP_COLOR: Record<PlanStep['status'], string | undefined> = { done: 'success', failed: 'error', active: 'warning', pending: undefined }

// How a final answer is written so this mod can draw it: read once, in the system prompt.
const SHAPE = `The terminal draws your final answer in a calm shape (process-fold). Write it so:
- Open with a status line only when this turn did or tried work that has an outcome: "✓ <outcome>" done and verified; "⚠ <outcome>" done, but something is unverified, partial or has a caveat; "✗ <outcome>" failed or blocked. An answer to a question, an explanation, a proposal or an opinion opens with the answer itself, with no mark.
- Use "##" or "####" headings only when the answer has three or more parts; they draw as small labels.
- When the next move is truly the person's (a decision, a command only they can run, a check only they can make), end with one line that starts with "→ " and names it; it draws as a FOR YOU card. Not for optional offers (those are next steps, not theirs to do), and not when nothing waits on them.
- A "⚠" always leaves something: in the "→" line when they check it now, else in the open items list when one is available.`

export const register: Register = on => {
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    return { sections: [...composed.sections, { id: 'process-fold:shape', text: SHAPE, scope: 'session' as const }] }
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'process',
      description: "Calm mode: fold each turn's work (fold), or draw everything (show)",
      argumentHint: 'fold | show | recap',
    })
    return started
  })

  on('command.run', { command: 'process' }, async ($, e) => {
    const asked = e.args.trim()
    // A sample of the recap card, to see how one looks without waiting for the engine's.
    if (asked === 'recap') {
      await $.session.append({ message: { type: 'system', name: 'process-fold.recap', content: [{ type: 'text', text: 'Sređujemo Session panel u Herdru i mirni prikaz u terminalu; zadnje je recap dobio svoju karticu. Sljedeće: pogledaj kako izgleda i reci odgovara li boja.' }] } })
      return { text: 'A sample recap card is below.' }
    }
    const now = await read($, mode)
    const want: FoldMode = asked === 'fold' || asked === 'show' ? asked : now === 'fold' ? 'show' : 'fold'
    await update($, mode, () => want)
    $.ui.invalidate('ui.render')
    return { text: want === 'fold' ? 'Calm mode on: work folds, answers lead with their status.' : 'Calm mode off: every turn draws all its work.' }
  })

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (e.agentId === undefined) {
      const turn: FoldTurn = { id: started.turnId, done: false, interim: [], final: '', tools: [] }
      // A turn whose end was never heard (a reload mid-turn) ends here, so nothing stays running.
      await update($, turns, list => [...list.map(t => (t.done ? t : { ...t, done: true })), turn].slice(-KEEP_TURNS))
      await update($, doing, () => '')
    }
    return started
  })

  on('turn.step', async function* ($, e, next) {
    const step = yield* next(e)
    if (e.agentId === undefined && step) {
      const text = flat(step.answer).slice(0, KEEP_CHARS)
      const more = step.toolUses.length > 0
      if (text) {
        await update($, turns, list => list.map(t => {
          if (t.id !== step.turnId) return t
          return more ? { ...t, interim: [...t.interim, text] } : { ...t, final: text }
        }))
        if (more) await update($, doing, () => gist(step.answer))
      }
    }
    return step
  })

  // A step names its calls without their ids; the call itself carries one.
  on('tool.call', async ($, e, next) => {
    const id = e.tool_use_id
    if (e.agentId === undefined && id) {
      let running = ''
      await update($, turns, list => {
        const k = list.findLastIndex(t => !t.done)
        if (k >= 0) running = list[k]?.id ?? ''
        return k < 0 ? list : list.map((t, i) => (i === k ? { ...t, tools: [...t.tools, id] } : t))
      })
      // With no plan, the band says what the turn does now: a shell command's own description
      // ("Push the branch and open the PR"), else the last line Claude wrote between tools.
      const described = e.tool === 'Bash' ? (e as { description?: unknown }).description : undefined
      if (running && typeof described === 'string' && described.trim()) {
        const said = flat(described)
        await update($, doing, () => said)
      }
      if (e.tool === WRAP_TOOL && running) {
        // An MCP tool's arguments sit on the call itself, beside its name.
        const wrap: Wrap = {
          done: (e.done ?? []).map(String),
          tested: String(e.tested ?? ''),
          forYou: String(e.for_you ?? ''),
          next: (e.next ?? []).map(String),
        }
        await update($, turns, list => list.map(t => (t.id === running ? { ...t, wrap } : t)))
      }
      if (e.tool === PLAN_TOOL && running) {
        const steps: PlanStep[] = (e.steps ?? []).map(s => ({
          title: String(s.title),
          status: s.status,
          ...(s.result ? { result: String(s.result) } : {}),
        }))
        await update($, plan, () => ({ turn: running, steps }))
        await update($, turns, list => list.map(t => (t.id === running ? { ...t, plan: steps } : t)))
      }
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      await update($, turns, list => list.map(t => (t.id === e.turnId ? { ...t, done: true } : t)))
      $.ui.invalidate('ui.render')
    }
    return done
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const list = await folding($, e)
    if (!list) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    if (e.props.isSummary) return <Box />
    const key = head(e.props.text)
    if (!key) return next(e)

    const turn = list.find(t => t.done && t.final.includes(key))
    // While a turn runs, every line it writes waits: the band says it is working, and the
    // answer draws once the turn ends.
    if (!turn) return busy(list) || list.some(t => t.interim.some(s => s.includes(key))) ? <Box /> : next(e)
    // A later block of a long answer draws as it is.
    if (!turn.final.startsWith(key)) return next(e)

    const a = splitAnswer(e.props.text)
    // The turn's plan, folded into one row above the answer; a press unfolds it.
    const steps = turn.plan ?? []
    const isOpen = (await read($, open)).includes(turn.id)
    const { Button } = $.ui.resolve(e)
    const planRow = steps.length > 0 && (
      <Box flexDirection="column" marginBottom={1}>
        <Button
          key={`plan-${turn.id}`}
          label={`${isOpen ? '▾' : '▸'} Plan · ${steps.filter(s => s.status === 'done').length}/${steps.length}`}
          onPress={() => update($, open, ids => (ids.includes(turn.id) ? ids.filter(x => x !== turn.id) : [...ids, turn.id].slice(-50)))}
        />
        {isOpen && steps.map(s => <Text dimColor={s.status !== 'failed'} color={STEP_COLOR[s.status]}>{`  ${STEP_MARK[s.status]} ${s.title}${s.result ? ` · ${s.result}` : ''}`}</Text>)}
      </Box>
    )
    // An answer with no status line (a reply to a question, a proposal) draws the same way,
    // without the headline: its labels and its FOR YOU card do not depend on a status.
    const { Markdown } = $.ui.resolve(e)
    const color = a.status ? STATUS_COLOR[a.status] : undefined
    const tested = TESTED[turn.wrap?.tested ?? '']
    const yours = a.moves.length ? a.moves : turn.wrap?.forYou ? [turn.wrap.forYou] : []
    // A section's heading: a short bar and the words in Claude's colour, a line of air above.
    const label = (text: string) => (
      <Box marginTop={1}><Text bold color="claude">{`▍ ${text.toUpperCase()}`}</Text></Box>
    )
    return (
      <Box flexDirection="column" marginTop={1}>
        {planRow}
        <Box flexDirection="column">
          {a.status && (
            <Box flexDirection="row" justifyContent="space-between" columnGap={2}>
              <Box flexShrink={1}><Text bold color={color}>{`${a.status} ${a.headline}`}</Text></Box>
              {tested && <Box flexShrink={0}><Text color={tested.color} dimColor={!tested.color}>{tested.mark}</Text></Box>}
            </Box>
          )}
          {sections(a.body).map((s, i) => (
            <Box flexDirection="column" marginTop={s.label || (i === 0 && !a.status) ? 0 : 1}>
              {s.label && label(s.label)}
              <Box flexDirection="column" paddingLeft={s.label ? 2 : 0}>
                {blocks(s.text).map((b, i) => <Box marginTop={i > 0 ? 1 : 0}><Markdown text={b} /></Box>)}
              </Box>
            </Box>
          ))}
          {a.details.length > 0 && <Box marginTop={1}><Text dimColor>{`▸ Detalji · ${count(a.details.length, 'line', 'lines')} · /process show`}</Text></Box>}
          {yours.length > 0 && (
            <Box flexDirection="column" marginTop={1} borderStyle="round" borderColor={PINK} backgroundColor={PINK_FILL} paddingX={1}>
              <Text bold color={PINK}>FOR YOU</Text>
              {yours.map(m => <Markdown text={m} />)}
            </Box>
          )}
        </Box>
      </Box>
    )
  })

  // Claude Code's recap ("※ recap: …", written when you come back) moves into a card of its
  // own: the engine's row keeps only an arrow, and the same text joins as this mod's row,
  // drawn below. When and what it says stays the engine's.
  on('session.append', async ($, e, next) => {
    const m = e.message
    if (e.agentId || m.type !== 'system' || m.name !== 'away_summary' || (await read($, mode)) === 'show') return next(e)
    const text = m.content.map(b => (b.type === 'text' ? b.text : '')).join('\n')
      .replace(/^\s*recap:\s*/i, '').replace(/\s*\(turn off recaps in \/config\)\s*$/i, '').trim()
    if (!text) return next(e)
    // The engine still draws its row's "※ recap:" (it cannot be dropped, only its text
    // changed); an arrow there points at the card instead of an empty "(no content)".
    const kept = await next({ ...e, message: { ...m, content: m.content.map(b => (b.type === 'text' ? { ...b, text: '↓' } : b)) } })
    await $.session.append({ message: { type: 'system', name: 'process-fold.recap', content: [{ type: 'text', text }] } })
    return kept
  })

  on('ui.render', { plugin: 'process-fold', component: 'recap' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      // Right under the engine's leftover "※ recap: ↓" row, which then reads as its heading.
      <Box flexDirection="column" borderStyle="round" borderColor={RECAP} backgroundColor={RECAP_FILL} paddingX={1}>
        <Text bold color={RECAP}>RECAP</Text>
        <Text>{String(e.props.text ?? '')}</Text>
      </Box>
    )
  })

  // The person's prompt in a card of its own, the same kind FOR YOU sits in, in Claude's
  // colour: the two things in the chat that are about you.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.origin.kind !== 'composer' || (await read($, mode)) === 'show') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" marginTop={1} borderStyle="round" borderColor="claude" backgroundColor={YOU_FILL} paddingX={1}>
        <Text bold color="claude">YOU</Text>
        <Text>{e.props.text}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const list = await folding($, e)
    // Ctrl+O's transcript keeps the calm view too: it is for scrolling, and /process show is
    // where the work is drawn.
    if (!list) return next(e)
    const { Box } = $.ui.resolve(e)
    return busy(list) || list.some(t => t.tools.includes(e.props.tool_use_id)) ? <Box /> : next(e)
  })

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const list = await folding($, e)
    // Ctrl+O's transcript keeps the calm view too: it is for scrolling, and /process show is
    // where the work is drawn.
    if (!list) return next(e)
    const { Box } = $.ui.resolve(e)
    return busy(list) || list.some(t => t.tools.includes(e.props.tool_use_id)) ? <Box /> : next(e)
  })

  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const list = await folding($, e)
    // Ctrl+O's transcript keeps the calm view too: it is for scrolling, and /process show is
    // where the work is drawn.
    if (!list) return next(e)
    const ids = e.props.calls.map(c => c.tool_use_id).filter((id): id is string => Boolean(id))
    if (!ids.length && !busy(list)) return next(e)
    const { Box } = $.ui.resolve(e)
    return busy(list) || ids.every(id => list.some(t => t.tools.includes(id))) ? <Box /> : next(e)
  })

  // One word for a turn at work, the same every time.
  // A running tool's progress hint ("ctrl+b to run in background") is tool noise too.
  on('ui.render', { component: 'ToolProgress' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || (await read($, mode)) === 'show') return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || (await read($, mode)) === 'show') return next(e)
    // A line of air above and below, so it stands apart from the chat and the controls.
    const { Box } = $.ui.resolve(e)
    // Told it is responding, the line leaves out the thinking part ("thinking", "thought for
    // 2s") and keeps the time and the tokens.
    return <Box flexDirection="column" marginY={1}>{await next({ ...e, props: { ...e.props, word: 'Working', mode: e.props.mode === 'thinking' ? 'responding' : e.props.mode } })}</Box>
  })

  // The line closing a turn ("Worked for 12s · done 2:01 PM") is left out; one empty row
  // stays in its place, so the chat's end stands clear of the controls above the prompt. A
  // line that waits on background agents still draws: it says something is still going.
  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isExpanded || (await read($, mode)) === 'show') return next(e)
    const { Box } = $.ui.resolve(e)
    if (e.props.waitingFor) return <Box flexDirection="column" marginBottom={1}>{await next(e)}</Box>
    return <Box height={1} />
  })

  // The band: the running turn's plan, when it has one. Once it ends, what is yours to do
  // sits in the answer's card.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey || (await read($, mode)) === 'show') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const running = (await read($, turns)).findLast(t => !t.done)
    const p = await read($, plan)
    const steps = running && p && p.turn === running.id ? p.steps : []
    if (!steps.length) {
      // No plan for this turn: one quiet line with what it does now and how far it got.
      const now = running ? await read($, doing) : ''
      const n = running?.tools.length ?? 0
      if (!running || (!now && n < 2)) return next(e)
      return (
        <Box flexDirection="row" paddingX={1} columnGap={1}>
          {now && <Box flexShrink={1}><Text dimColor wrap="truncate-end">{`▸ ${now}`}</Text></Box>}
          {n > 0 && <Box flexShrink={0}><Text dimColor>{`· ${count(n, 'step', 'steps')}`}</Text></Box>}
        </Box>
      )
    }
    const done = steps.filter(s => s.status === 'done').length
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text dimColor>{`Plan · ${done}/${steps.length}`}</Text>
        {steps.map(s => (
          <Box flexDirection="row">
            <Text color={STEP_COLOR[s.status]} bold={s.status === 'active'} dimColor={s.status === 'pending'}>{`${STEP_MARK[s.status]} ${s.title}`}</Text>
            {s.result && <Text dimColor wrap="truncate-end">{`  ${s.result}`}</Text>}
          </Box>
        ))}
      </Box>
    )
  })
}

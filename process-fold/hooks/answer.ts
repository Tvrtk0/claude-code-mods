// The parts of a final answer written in the calm shape: a status line first (✓, ⚠ or ✗),
// the body, an optional "Detalji" section, and "→" lines naming the person's move.

export type Status = '✓' | '⚠' | '✗'

export type Answer = {
  status: Status | null
  headline: string
  body: string
  details: string[]
  moves: string[]
}

const STATUS = /^\s*(?:\*\*)?\s*([✓⚠✗])️?\s+(.+?)\s*(?:\*\*)?\s*$/
const DETAILS = /^\s*#{2,4}\s*(?:\*\*)?\s*(Detalji|Details)\s*(?:\*\*)?\s*$/i
const MOVE = /^\s*(?:\*\*)?→\s*(?:\*\*)?\s*(.+?)\s*$/

export function splitAnswer(text: string): Answer {
  const lines = text.split('\n')
  let status: Status | null = null
  let headline = ''
  const first = lines.findIndex(l => l.trim() !== '')
  if (first >= 0) {
    const m = STATUS.exec(lines[first] ?? '')
    if (m) {
      status = m[1] as Status
      headline = (m[2] ?? '').replace(/\*\*|`/g, '')
      lines.splice(first, 1)
    }
  }
  const moves: string[] = []
  const kept: string[] = []
  const details: string[] = []
  let inDetails = false
  for (const line of lines) {
    const move = MOVE.exec(line)
    if (move) { moves.push((move[1] ?? '').replace(/\*\*/g, '')); continue }
    if (DETAILS.test(line)) { inDetails = true; continue }
    if (inDetails && /^\s*#{1,4}\s/.test(line)) inDetails = false
    if (inDetails) { if (line.trim()) details.push(line); continue }
    kept.push(line)
  }
  return { status, headline, body: kept.join('\n').trim(), details, moves }
}

// What the band says the turn is doing: the first sentence, cut to fit one line.
export function gist(text: string, max = 90): string {
  const flat = text.replace(/[*`_]/g, '').replace(/\s+/g, ' ').trim()
  const sentence = /^(.+?[.!?:])(\s|$)/.exec(flat)?.[1] ?? flat
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence
}

export type Section = { label: string | null; text: string }

const HEADING = /^\s{0,3}#{2,4}\s+(.+?)\s*#*\s*$/
const FENCE = /^\s*(```|~~~)/

// The body cut at its "##" to "####" headings, outside code fences: each heading becomes a
// small label over the text it heads.
export function sections(body: string): Section[] {
  const out: Section[] = [{ label: null, text: '' }]
  let fenced = false
  for (const line of body.split('\n')) {
    if (FENCE.test(line)) fenced = !fenced
    const m = fenced ? null : HEADING.exec(line)
    if (m) { out.push({ label: (m[1] ?? '').replace(/[*_`]/g, ''), text: '' }); continue }
    const last = out[out.length - 1]!
    last.text = last.text ? `${last.text}\n${line}` : line
  }
  return out.map(s => ({ ...s, text: s.text.trim() })).filter(s => s.label !== null || s.text !== '')
}

const ITEM = /^(?:[-*+]|\d+[.)])\s+/
const LONG = 90

// The text cut into the blocks drawn one under another with a blank line between. A list
// with an item that runs past one line gives each item a block of its own, since the
// renderer draws a list tight however it is written. Short lists stay one block.
export function blocks(text: string): string[] {
  const out: string[] = []
  let rest: string[] = []
  let list: string[][] = []
  let fenced = false
  const keep = () => {
    const t = rest.join('\n').trim()
    if (t) out.push(t)
    rest = []
  }
  const flush = () => {
    if (!list.length) return
    if (list.some(item => item.join(' ').length > LONG)) {
      keep()
      for (const item of list) out.push(item.join('\n'))
    } else {
      for (const item of list) rest.push(...item)
    }
    list = []
  }
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) { flush(); fenced = !fenced; rest.push(line); continue }
    if (!fenced && ITEM.test(line)) { list.push([line]); continue }
    if (!fenced && list.length && /^\s+\S/.test(line)) { list[list.length - 1]!.push(line); continue }
    flush()
    rest.push(line)
  }
  flush()
  keep()
  return out
}

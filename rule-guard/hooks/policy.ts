// What rule-guard decides, as plain functions: what the person's words allow, what a Bash
// command would publish, and which text of it would go out. No engine here, so tests and
// replays can call it directly.

// ---------- What the person allowed ----------

export type Kind = 'push' | 'pr' | 'merge' | 'reply' | 'edit'
export type Need = Kind | 'write'

const ALL: Kind[] = ['push', 'pr', 'merge', 'reply', 'edit']
const PR = String.raw`(pr(-?(ove|ova|ovi|a|u|om|s))?|#\d+)\b`
const OPEN = String.raw`(?<!\bza\s)otvor(?!en|i(o|la|li)\b)\w*`

// The person's words for each kind of action, Croatian and English.
const OK: Record<Kind, RegExp[]> = {
  push: [
    /\b(push\w*|gurn\w*)/i,
    // A push that follows from the order: "dodaj X na #66", "makni X s githuba".
    /\b(dodaj|stavi|makni|obri[sš]i)\b[^\n]{0,40}(\bna\s+#\d+|\bs\s+github\w*|\bna\s+github\w*)/i,
  ],
  pr: [
    // "otvoren" and "otvorio" describe a PR and "za otvorit" plans one: none asks to open it.
    new RegExp(String.raw`\b(${OPEN}|napravi|kreiraj|open|create)\b[^.?\n]{0,40}\b${PR}|\b${PR}[^.?\n]{0,40}\b${OPEN}`, 'i'),
    /\bpush\w*\s+(i|pa)\s+otvori\b/i,
  ],
  // A bare "spojit" is left out on purpose: the person says it about merging by hand
  // ("mogu spojit to?"). "mozes spojit" is said to Claude.
  merge: [/\b(merg\w*|spoji(te)?\b|squash)/i, /\bmo[zž]e[sš]\b[^.?\n]{0,60}\bspojiti?\b/i],
  reply: [/\b(objavi\w*|odgovori(ti?)?\b(?!\s+(mi|nam)\b)|reply\b(?!\s+(with|done)\b)|post(aj\w*)?\b|komentiraj\w*|resol(v|ev)\w*|po[sš]alji\w*|approv\w*|odobri\w*|request changes)/i],
  edit: [/\b(edit(?!or)\w*|uredi\w*|ispravi\w*|a[zž]uriraj\w*|updatea?j\w*|makni|promijeni|dodaj)\b[^\n]{0,40}(\bbody|\bopis\w*|\bnaslov\w*|\bnotes|\btitle|#\d+)/i],
}
const EVERYTHING = /\b(send it|go ahead)\b/i
// Picking drafted comments by number ("1 3 5", "2, 4 i 6") is the person's say-so for those.
const NUMBERS = /^\s*(\d+\s*(,|i|and)?\s*)+(sve|all)?\s*$/i

// Claude's own verbs in "Da otvorim PR?", beside the words above.
const ASKED: Partial<Record<Kind, RegExp>> = {
  merge: /\bspojim\b/i,
  reply: /\b(odgovorim|po[sš]aljem|komentiram)\b/i,
  edit: /\b(uredim|ispravim|a[zž]uriram|updateam|promijenim|maknem|dodam)\b[^\n]{0,40}(\bbody|\bopis\w*|\bnaslov\w*|\bnotes|\btitle|#\d+)/i,
}

// A refusal takes away its own kind only: "pushaj al nemoj jos PR" still allows the push.
const NO = String.raw`(?<!\p{L})(?:ne(?:\s+(?:jo[sš]|ni[sš]ta))?|(?:nemoj(?:te|mo)?|bez|[cč]ekaj|do not|don['’]?t|not|without)(?!\s+(?:zaboravi|forget))(?:\s+[\p{L}\d]+){0,2})\s+`
const NOT: Record<Kind, RegExp> = {
  push: new RegExp(`${NO}(force-?)?(push|gurn|gurat)`, 'iu'),
  pr: new RegExp(`${NO}(otvar\\p{L}*\\s+)?(pr(-?(ove|ova|ovi|a|u|om|s))?)(?!\\p{L})`, 'iu'),
  merge: new RegExp(`${NO}(merg|spaj|spoji|squash)`, 'iu'),
  reply: new RegExp(`${NO}(objav|odgov|repl|post|komentir|resol|[sš]alji|po[sš]alji|approv|odobr)`, 'iu'),
  edit: new RegExp(`${NO}(edit|ure[dđ]|isprav|a[zž]urir|update)`, 'iu'),
}
const NOT_ALL = new RegExp(`${NO}(send it|go ahead)`, 'iu')
// These take back an earlier say-so.
const STOP = /^\s*(ne|no)(?![\p{L}])|(?<!\p{L})(stani|stop|wait|hold on|nemoj(te)?|(pri|sa)?[cč]ekaj(te)?)(?!\p{L})/iu

// Herdr's reader mode wraps what the person typed in <hc from="...">.
const plain = (text: string) => text.replace(/<\/?hc\b[^>]*>/g, '').trim()

function sentences(text: string): { text: string; isQuestion: boolean }[] {
  return (text.match(/[^\n]*?(?:[.!?]+[)\]"'”*_`]*(?=\s|$)|\n|$)/g) ?? [])
    .map(s => ({ text: s, isQuestion: /\?[)\]"'”*_`]*\s*$/.test(s) }))
    .filter(s => s.text.trim())
}

const matching = (text: string, isAsked = false) =>
  ALL.filter(k => OK[k].some(re => re.test(text)) || (isAsked && ASKED[k]?.test(text)))

function without(kinds: Iterable<Kind>, text: string): Set<Kind> {
  const left = new Set([...kinds].filter(k => !NOT[k].test(text)))
  // Opening a PR pushes its branch first.
  if (left.has('pr') && !NOT.push.test(text)) left.add('push')
  return left
}

/** The kinds a message allows by itself. A question allows nothing. */
export function kindsOf(message: string): Set<Kind> {
  const text = plain(message)
  if (NUMBERS.test(text)) return new Set(ALL)
  const said = sentences(text).filter(s => !s.isQuestion)
  if (said.some(s => EVERYTHING.test(s.text)) && !NOT_ALL.test(text)) return without(ALL, text)
  return without(said.flatMap(s => matching(s.text)), text)
}

const AFFIRM = String.raw`(da|mo[zž]e|mo[zž]e[sš]|ajde|aj|kreni|napravi|ok|oke|okej|okay|yes|yep|yeah|sure|go|slobodno|svakako|naravno|to|tako|sve|oboje|sa?\s+sv(e|im|ima)|please)`
// "da", "da, kreni sa svima", "da napravi to"; not "da vidim prvo" or "napravi task".
const YES = new RegExp(String.raw`^\s*${AFFIRM}(\s+${AFFIRM})*\s*($|[,.!:;\n])`, 'i')
const BUT = /\b(prvo|ali|al|first|but)\b/i

export function isYes(message: string): boolean {
  const text = plain(message)
  return text.length <= 80 && YES.test(text) && !BUT.test(text) && !STOP.test(text) && !sentences(text)[0]?.isQuestion
}

/** The kinds Claude's closing question asks for, which a short "da" then allows. */
export function kindsAsked(answer: string): Set<Kind> {
  const text = answer.trim()
  const asked = sentences(text.split(/\n\s*\n/).pop() ?? '')
  const last = asked[asked.length - 1]
  // A question with two options is not answered by "da".
  if (!last?.isQuestion || asked.some(s => /\b(ili|or)\b/i.test(s.text) && s.isQuestion)) return new Set()
  const named = matching(last.text, true)
  if (named.length) return without(named, last.text)
  // "Da krenem?" points at the plan just above it.
  if (!/\b(krenem|kre[cć]em|nastavim|proceed|go ahead|start)\b/i.test(last.text)) return new Set()
  const plan = text.slice(-600)
  return without(matching(plan, true), plan)
}

export type Grant = { kinds: Set<Kind>; at: number }
export const NOTHING: Grant = { kinds: new Set(), at: 0 }
const FRESH_MS = 5 * 60_000

/** The say-so after a new message from the person. */
export function heard(prev: Grant, message: string, lastAnswer: string, now: number): Grant {
  const text = plain(message)
  const own = kindsOf(text)
  const kinds = isYes(text) ? without([...own, ...kindsAsked(lastAnswer)], text) : own
  if (kinds.size) return { kinds, at: now }
  // A message about something else leaves a fresh say-so standing, with its first time. One
  // that names an action without allowing it (a refusal, a question) or says stop ends it.
  const isNeutral = !matching(text).length && !ALL.some(k => NOT[k].test(text)) && !STOP.test(text)
  return isNeutral && now - prev.at < FRESH_MS ? prev : NOTHING
}

export type DialogAnswer = {
  answers?: Record<string, unknown>
  annotations?: Record<string, unknown>
  response?: string
  afkTimeoutMs?: number
  followUp?: boolean
}

/** The say-so after an AskUserQuestion dialog: what was picked, never what was only offered. */
export function heardDialog(prev: Grant, dialog: DialogAnswer, now: number): Grant {
  // Closed by its idle timer, or sent back for other questions: the person decided nothing.
  if (dialog.afkTimeoutMs !== undefined || dialog.followUp) return prev
  const kinds = new Set<Kind>()
  const said: string[] = []
  for (const [question, value] of Object.entries(dialog.answers ?? {})) {
    const notes = (dialog.annotations?.[question] as { notes?: unknown } | undefined)?.notes
    const answer = String(value).replace(/\s*\(Recommended\)/gi, '')
    said.push(answer)
    if (typeof notes === 'string') said.push(notes)
    for (const k of kindsOf(answer)) kinds.add(k)
    if (isYes(answer)) for (const k of kindsAsked(question)) kinds.add(k)
  }
  if (dialog.response) {
    said.push(dialog.response)
    for (const k of kindsOf(dialog.response)) kinds.add(k)
  }
  const text = said.join('\n')
  const left = new Set([...kinds].filter(k => !NOT[k].test(text)))
  if (left.size) return { kinds: left, at: now }
  return said.some(s => STOP.test(s)) || ALL.some(k => NOT[k].test(text)) ? NOTHING : prev
}

const ENOUGH: Record<Need, Kind[]> = {
  push: ['push'],
  pr: ['pr'],
  merge: ['merge'],
  reply: ['reply'],
  edit: ['edit', 'reply'],
  write: ['push', 'pr', 'merge', 'reply'],
}
export const isAllowed = (grant: Grant, need: Need) => ENOUGH[need].some(k => grant.kinds.has(k))

const NAMES: Record<Need, [does: string, words: string]> = {
  push: ['pushes', '"pushaj", "push"'],
  pr: ['opens a PR', '"otvori PR", "open the PR"'],
  merge: ['merges a PR', '"mergaj", "spoji", "merge"'],
  reply: ['posts a comment, review or thread change on GitHub', '"objavi", "odgovori", "resolveaj", "post"'],
  edit: ['edits a PR or issue', '"uredi opis", "ažuriraj body", "edit the title"'],
  write: ['writes to GitHub', '"objavi", "go ahead"'],
}

export function denial(held: Action[]): string {
  const needs = [...new Set(held.map(a => a.need))]
  return [
    `Held by rule-guard: this ${needs.map(n => NAMES[n][0]).join(' and ')}, and the person has not said to.`,
    `Words that release it: ${needs.map(n => NAMES[n][1]).join('; and ')}.`,
    'Show them what it would send and ask, naming the action in the question, so a plain "da" is enough.',
    'Do not try again, reword it or put it in a script until they answer.',
    `(${held[0]!.text.slice(0, 120)})`,
  ].join(' ')
}

// ---------- What a command does ----------

type Word = { text: string; isQuoted: boolean }
type Written = { file: string; text: string; isAppend: boolean }
type Seg = {
  words: Word[]
  /** Heredoc bodies and here-strings on its stdin. */
  stdin: string[]
  outs: { file: string; isAppend: boolean }[]
  /** The segment whose output it reads. */
  from?: Seg
  /** The folder a `cd` before it moved to; undefined where the command started. */
  cwd?: string
}

/** Splits a shell command into simple commands. Null when a quote or bracket never closes. */
export function split(src: string): Seg[] | null {
  const segs: Seg[] = []
  let i = 0
  const pending: { end: string; isRaw: boolean; isIndented: boolean; seg: Seg }[] = []

  const bodies = () => {
    for (const h of pending.splice(0)) {
      const lines: string[] = []
      while (i < src.length) {
        const nl = src.indexOf('\n', i)
        const line = src.slice(i, nl < 0 ? src.length : nl)
        i = nl < 0 ? src.length : nl + 1
        if ((h.isIndented ? line.replace(/^\t+/, '') : line) === h.end) break
        lines.push(line)
      }
      const body = lines.join('\n')
      h.seg.stdin.push(body)
      // An unquoted heredoc runs its $(...) as it is read.
      if (!h.isRaw) for (const m of body.matchAll(/\$\(((?:[^()]|\([^()]*\))*)\)/g)) segs.push(...(split(m[1]!) ?? []))
    }
  }

  const until = (close: string) => {
    const at = src.indexOf(close, i)
    if (at < 0) throw new Error('open')
    const text = src.slice(i, at)
    i = at + close.length
    return text
  }

  // At `$` or a backtick: reads the expansion, whose commands become segments of their own.
  const expansion = (): string => {
    const start = i
    if (src.startsWith('$((', i)) {
      until('))')
    } else if (src.startsWith('$(', i)) {
      i += 2
      list(true)
    } else if (src.startsWith('${', i)) {
      until('}')
    } else if (src[i] === '`') {
      i++
      segs.push(...(split(until('`')) ?? []))
    } else {
      i++
    }
    return src.slice(start, i)
  }

  const word = (): Word => {
    let text = ''
    let isQuoted = false
    while (i < src.length) {
      const c = src[i]!
      if (c === '\\') {
        if (src[i + 1] !== '\n') text += src[i + 1] ?? ''
        i += 2
      } else if (c === "'") {
        isQuoted = true
        i++
        text += until("'")
      } else if (c === '$' && src[i + 1] === "'") {
        isQuoted = true
        i += 2
        while (src[i] !== "'") {
          if (i >= src.length) throw new Error('open')
          if (src[i] === '\\') text += src[i++]
          text += src[i++] ?? ''
        }
        i++
      } else if (c === '"') {
        isQuoted = true
        i++
        while (src[i] !== '"') {
          if (i >= src.length) throw new Error('open')
          if (src[i] === '\\') {
            text += src[i + 1] ?? ''
            i += 2
          } else if (src[i] === '$' || src[i] === '`') {
            text += expansion()
          } else {
            text += src[i++]
          }
        }
        i++
      } else if (c === '$' || c === '`') {
        text += expansion()
      } else if (/[\s;&|()<>]/.test(c)) {
        break
      } else {
        text += c
        i++
      }
    }
    return { text, isQuoted }
  }

  const blanks = () => {
    while (src[i] === ' ' || src[i] === '\t' || (src[i] === '\\' && src[i + 1] === '\n')) i += src[i] === '\\' ? 2 : 1
  }

  function list(isNested: boolean) {
    const fresh = (): Seg => ({ words: [], stdin: [], outs: [] })
    let seg = fresh()
    const close = (isPipe = false) => {
      const done = seg
      if (done.words.length || done.stdin.length) segs.push(done)
      seg = fresh()
      if (isPipe) seg.from = done
    }
    while (i < src.length) {
      blanks()
      const c = src[i]
      if (c === undefined) break
      if (c === '\n') {
        i++
        bodies()
        // A pipe may end its line: the next one still reads from it.
        if (seg.words.length || !seg.from) close()
      } else if (c === '#') {
        const nl = src.indexOf('\n', i)
        i = nl < 0 ? src.length : nl
      } else if (c === ')') {
        i++
        close()
        if (isNested) return
      } else if (src.startsWith('((', i) && !seg.words.length) {
        until('))')
      } else if (c === '(') {
        i++
        // `name()` starts a function; anything else starts a group.
        close()
        list(true)
      } else if (c === ';') {
        i++
        close()
      } else if (src.startsWith('&>', i)) {
        i += 1
      } else if (c === '&' || c === '|') {
        const isPipe = c === '|' && src[i + 1] !== '|'
        i += src[i + 1] === c || src.startsWith('|&', i) ? 2 : 1
        close(isPipe)
      } else if (src.startsWith('<<<', i)) {
        i += 3
        blanks()
        seg.stdin.push(word().text)
      } else if (src.startsWith('<<', i)) {
        i += 2
        const isIndented = src[i] === '-'
        if (isIndented) i++
        blanks()
        const end = word()
        pending.push({ end: end.text, isRaw: end.isQuoted, isIndented, seg })
      } else if (src.startsWith('<(', i) || src.startsWith('>(', i)) {
        i += 2
        const outer = seg
        list(true)
        seg = outer
      } else if (c === '<') {
        i++
        blanks()
        word()
      } else if (c === '>') {
        const isAppend = src[i + 1] === '>'
        i += isAppend ? 2 : 1
        if (src[i] === '|') i++
        // `2>&1` names a descriptor, not a file.
        const isDescriptor = src[i] === '&'
        if (isDescriptor) i++
        blanks()
        const file = word().text
        if (!isDescriptor) seg.outs.push({ file, isAppend })
      } else {
        const before = i
        const w = word()
        if (i === before) i++
        else if (!(/^\d$/.test(w.text) && /[<>]/.test(src[i] ?? ''))) seg.words.push(w)
      }
    }
    if (isNested) throw new Error('open')
    close()
  }

  try {
    list(false)
  } catch {
    return null
  }
  return segs
}

const base = (word: string | undefined) => (word ?? '').replace(/^.*\//, '')
const ASSIGN = /^([A-Za-z_]\w*)\+?=([\s\S]*)$/
const LEADS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'command', 'exec', 'nohup', 'sudo', 'env', 'rtk', 'proxy', 'export', 'local'])
// These only print or search their words.
const TEXTUAL = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'man', 'which', 'type'])
const PRINTS = new Set(['echo', 'printf', 'cat', 'tee'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])

/** Its words from the program's name on. */
function program(seg: Seg): Word[] {
  let k = 0
  while (k < seg.words.length && (LEADS.has(seg.words[k]!.text) || ASSIGN.test(seg.words[k]!.text))) k++
  return seg.words.slice(k)
}

/** The words after `name` and its global options: its subcommand and arguments. */
function calls(seg: Seg, name: 'gh' | 'git'): Word[] | undefined {
  const words = program(seg)
  if (TEXTUAL.has(base(words[0]?.text))) return undefined
  const at = words.findIndex(w => base(w.text) === name)
  if (at < 0) return undefined
  let k = at + 1
  while (words[k]?.text.startsWith('-')) k += /^(-C|-c|-R|--repo|--git-dir|--work-tree|--hostname)$/.test(words[k]!.text) ? 2 : 1
  return words.slice(k)
}

function apiNeed(args: Word[], seg: Seg, all: string): Need | undefined {
  const words = args.map(w => w.text)
  if (words.includes('graphql')) {
    // Reads go through `gh api graphql -f query=...` too: only a mutation writes. The query
    // may sit in a variable or a file written beside it, so the whole command counts.
    if (!/\bmutation\b/.test(all)) return undefined
    const text = `${words.join(' ')}\n${seg.stdin.join('\n')}`
    if (/\b(mergePullRequest|enablePullRequestAutoMerge|mergeBranch)\b/.test(text)) return 'merge'
    if (/\bcreatePullRequest\b/.test(text)) return 'pr'
    if (/\b(createCommitOnBranch|updateRefs?|createRef|deleteRef)\b/.test(text)) return 'push'
    return 'reply'
  }
  let method: string | undefined
  let hasFields = false
  words.forEach((w, k) => {
    const m = /^(?:-X|--method)(?:=?(\w+))?$/.exec(w)
    if (m) method = (m[1] ?? words[k + 1] ?? '').toUpperCase()
    if (/^(-f|-F|--field|--raw-field|--input)/.test(w)) hasFields = true
  })
  if (method ? method === 'GET' : !hasFields) return undefined
  const path = words.find(w => /^\/?repos\//.test(w)) ?? ''
  if (/\/(comments|replies|reviews|dismissals|reactions)\b/.test(path)) return 'reply'
  if (/\/merges?$/.test(path)) return 'merge'
  if (/\/pulls$/.test(path)) return 'pr'
  if (/\/(pulls|issues)\/[^/]+$/.test(path) && method === 'PATCH') return 'edit'
  return 'write'
}

function needOf(seg: Seg, all: string): Need | undefined {
  const git = calls(seg, 'git')
  if (git?.[0]?.text === 'push') return git.some(w => /^(--help|-h)$/.test(w.text)) ? undefined : 'push'
  const gh = calls(seg, 'gh')
  if (!gh || gh.some(w => !w.isQuoted && /^(--help|-h)$/.test(w.text))) return undefined
  const [noun, verb] = [gh[0]?.text, gh[1]?.text ?? '']
  if (noun === 'api') return apiNeed(gh.slice(1), seg, all)
  if (noun === 'release') return /^(create|edit|delete)$/.test(verb) ? 'write' : undefined
  if (noun !== 'pr' && noun !== 'issue') return undefined
  if (/^(comment|review)$/.test(verb)) return 'reply'
  if (verb === 'edit') return 'edit'
  if (noun === 'pr' && verb === 'create') return 'pr'
  if (noun === 'pr' && verb === 'merge') return 'merge'
  return /^(create|close|reopen|ready)$/.test(verb) ? 'write' : undefined
}

/** One thing a command would publish, or a commit it would make. */
export type Action = { need: Need; text: string }
export type Reading = {
  actions: Action[]
  /** Text that would be posted or committed. */
  outgoing: string[]
  /** Files whose text would be, with the folder a relative one starts from. */
  files: { file: string; cwd?: string }[]
}

const join = (dir: string | undefined, path: string) => (/^[/~]/.test(path) || dir === undefined ? path : `${dir}/${path}`)
const isSameFile = (a: string, b: string) => base(a) === base(b)

function written(segs: Seg[]): Written[] {
  return segs.flatMap(s => {
    const words = program(s)
    const name = base(words[0]?.text)
    if (!PRINTS.has(name)) return []
    const text = [...s.stdin, ...(name === 'echo' || name === 'printf' ? words.slice(1).map(w => w.text) : [])].join('\n')
    const outs = name === 'tee'
      ? words.slice(1).filter(w => !w.text.startsWith('-')).map(w => ({ file: w.text, isAppend: words.some(x => x.text === '-a') }))
      : s.outs
    return outs.map(o => ({ ...o, text: name === 'tee' && s.from ? [text, ...s.from.stdin].join('\n') : text }))
  })
}

/** Every simple command in it, those handed to a shell as text included. */
function flatten(cmd: string, depth = 0): Seg[] {
  // A command it cannot read is taken as bare words, so what it might publish still shows.
  const segs: Seg[] = split(cmd) ?? cmd.split(/[\n;|&()]+/).map(line => ({
    words: line.trim().split(/\s+/).filter(Boolean).map(text => ({ text, isQuoted: false })), stdin: [], outs: [],
  }))
  if (depth > 4) return segs
  const files = written(segs)
  return segs.flatMap(seg => {
    const words = seg.words.map(w => w.text)
    const scripts: string[] = []
    const head = program(seg)[0]?.text ?? ''
    words.forEach((w, k) => {
      if (!SHELLS.has(base(w)) || TEXTUAL.has(base(head))) return
      const flag = words.findIndex((x, n) => n > k && /^-[a-z]*c$/.test(x))
      if (flag > 0) scripts.push(words[flag + 1] ?? '')
      else if (base(head) === base(w)) {
        scripts.push(...seg.stdin)
        if (seg.from && PRINTS.has(base(program(seg.from)[0]?.text))) scripts.push(...seg.from.stdin, ...program(seg.from).slice(1).map(x => x.text))
      }
    })
    if (head === 'eval') scripts.push(program(seg).slice(1).map(w => w.text).join(' '))
    // A script this same command writes and then runs.
    const run = SHELLS.has(base(head)) || head === 'source' || head === '.' ? program(seg).slice(1).find(w => !w.text.startsWith('-'))?.text : head.includes('/') ? head : undefined
    if (run) scripts.push(...files.filter(f => isSameFile(f.file, run)).map(f => f.text))
    return [seg, ...scripts.flatMap(s => flatten(s, depth + 1))]
  })
}

export function read(cmd: string): Reading {
  const segs = flatten(cmd)
  const files = written(segs)
  const out: Reading = { actions: [], outgoing: [], files: [] }

  // Values the outgoing words may name: assignments, loop lists, what functions are called with.
  const vars = new Map<string, string>()
  const functions = new Set([...cmd.matchAll(/(?:^|[\s;])([\w-]+)\s*\(\)/g)].map(m => m[1]!))
  const passed: string[] = []
  let cwd: string | undefined
  for (const seg of segs) {
    const words = seg.words.map(w => w.text)
    for (const w of words) {
      const m = ASSIGN.exec(w)
      if (!m) {
        if (LEADS.has(w)) continue
        break
      }
      vars.set(m[1]!, `${vars.get(m[1]!) ?? ''}\n${m[2]!}`)
    }
    const loop = words.indexOf('for')
    if (loop >= 0 && words[loop + 2] === 'in') vars.set(words[loop + 1]!, words.slice(loop + 3).join('\n'))
    const p = program(seg).map(w => w.text)
    if (functions.has(p[0] ?? '')) passed.push(...p.slice(1))
    if (p[0] === 'cd' && p[1]) cwd = join(cwd, p[1])
    if (cwd !== undefined) seg.cwd = cwd
  }
  const expand = (text: string, depth = 0): string => {
    if (depth > 3) return text
    const more = [...text.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map(m => vars.get(m[1]!)).filter(v => v !== undefined)
    const args = /\$\{?[\d@*]/.test(text) ? passed : []
    return [text, ...more.map(v => expand(v, depth + 1)), ...args].join('\n')
  }

  const sendFile = (file: string, seg: Seg) => {
    if (file === '-') {
      for (let s = seg.from; s; s = s.from) {
        const p = program(s)
        if (!PRINTS.has(base(p[0]?.text))) continue
        out.outgoing.push(...s.stdin, ...p.slice(1).map(w => expand(w.text)))
        if (base(p[0]?.text) === 'cat') for (const w of p.slice(1)) if (!w.text.startsWith('-')) sendFile(w.text, s)
      }
      return
    }
    const here = files.filter(f => isSameFile(f.file, file))
    out.outgoing.push(...here.map(f => expand(f.text)))
    // A file this command writes anew is not the one on disk now.
    if (!here.some(f => !f.isAppend)) out.files.push({ file, cwd: seg.cwd })
  }

  for (const seg of segs) {
    const need = needOf(seg, cmd)
    if (need) out.actions.push({ need, text: seg.words.map(w => w.text).join(' ') })
    const commit = calls(seg, 'git')?.[0]?.text === 'commit'
    if (!commit && (!need || need === 'push')) continue
    const words = seg.words.map(w => w.text)
    const isApi = calls(seg, 'gh')?.[0]?.text === 'api'
    out.outgoing.push(...seg.stdin.map(s => expand(s)))
    words.forEach((w, k) => {
      // A filter for what comes back is not sent.
      if (/^(-q|--jq)$/.test(words[k - 1] ?? '') && !commit) return
      out.outgoing.push(expand(w))
      const value = words[k + 1] ?? ''
      const inline = /^(?:--body-file|--notes-file|--file|--input)=(.+)$/.exec(w)?.[1]
      if (inline) sendFile(inline, seg)
      else if (/^(--body-file|--notes-file|--file|--input)$/.test(w)) sendFile(value, seg)
      else if (!isApi && /^-[a-zA-Z]*F$/.test(w)) sendFile(value, seg)
      else if (!isApi && /^-F./.test(w)) sendFile(w.slice(2), seg)
      else if (isApi && /^[\w[\]]+=@/.test(w)) sendFile(w.slice(w.indexOf('@') + 1), seg)
    })
  }
  return out
}

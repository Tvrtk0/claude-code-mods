import type { EngineInterface, Register } from 'claude-code'

import { type DialogAnswer, denial, type Grant, heard, heardDialog, isAllowed, NOTHING, read } from './policy'

// Holds a Bash call that breaks one of the person's standing rules, with the reason as the
// tool's answer, so Claude stops and asks instead:
// - posting to GitHub (comments, reviews, PR create/edit/merge, API writes) or pushing,
//   unless the person said to do that kind of thing: in a message, with a short "da" to
//   Claude's question, or in a dialog (see policy.ts);
// - an em dash in what would be posted or committed;
// - a commit in a repo with i18n catalogs that changes en.json without all nine catalogs.
// It reads the command as a shell would, but not the scripts or aliases it runs: a net, not a lock.

let grant: Grant = NOTHING
let lastAnswer = ''

const CATALOGS = ['en', 'el', 'es', 'fr', 'hr', 'it', 'pt', 'pt-BR', 'tr']

async function stagedFiles($: EngineInterface, cmd: string): Promise<string[] | null> {
  const cd = /^\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*&&/.exec(cmd)?.[1]?.replace(/^["']|["']$/g, '')
  const base = await $.session.cwd()
  const cwd = cd ? (cd.startsWith('/') ? cd : cd.startsWith('~') ? cd : `${base}/${cd}`) : base
  try {
    const all = /\bcommit\b[^\n]*\s-[a-zA-Z]*a/.test(cmd)
    const r = await $.process.run(['git', 'diff', '--name-only', ...(all ? ['HEAD'] : ['--cached'])], { cwd, timeoutMs: 5000 })
    return r.exitCode === 0 ? r.stdout.split('\n').filter(Boolean) : null
  } catch {
    return null
  }
}

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'composer' || e.origin?.kind === 'bridge') {
      grant = heard(grant, e.text ?? '', lastAnswer, Date.now())
      // A question is answered once.
      lastAnswer = ''
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) lastAnswer = e.reason === 'answer' ? e.answer : ''
    return next(e)
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && !ran.isError && ran.result) grant = heardDialog(grant, ran.result as DialogAnswer, Date.now())
    return ran
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const cmd = String((e as unknown as { command?: string }).command ?? '')
    const { actions, outgoing, files } = read(cmd)

    const held = actions.filter(a => !isAllowed(grant, a.need))
    if (held.length) return { deny: denial(held) }

    // Only what would be posted or committed, not a check or another file beside it.
    for (const { file, cwd } of files) {
      const path = /^[/~]/.test(file) || cwd === undefined ? file : `${cwd}/${file}`
      try {
        outgoing.push(String(await $.fs.read(path.startsWith('~/') ? `${await $.env.get('HOME')}${path.slice(1)}` : path)))
      } catch {}
    }
    if (outgoing.some(text => text.includes('\u2014'))) {
      return { deny: 'Held by rule-guard: the text to be posted or committed has an em dash (U+2014). The person bans them everywhere; rewrite it with a comma, colon, parentheses or a new sentence.' }
    }

    // A commit touching the English catalog takes all nine with it.
    if (/\bgit\s+commit\b/.test(cmd)) {
      const files = await stagedFiles($, cmd)
      const msgs = (files ?? []).filter(f => /packages\/i18n\/src\/messages\/[\w-]+\.json$/.test(f))
      if (msgs.some(f => f.endsWith('/en.json'))) {
        const have = new Set(msgs.map(f => f.split('/').pop()!.replace('.json', '')))
        const missing = CATALOGS.filter(c => !have.has(c))
        if (missing.length) {
          return { deny: `Held by rule-guard: en.json changed without ${missing.map(c => `${c}.json`).join(', ')}. This repo has no translation pipeline: write those translations in this same commit.` }
        }
      }
    }
    return next(e)
  }).catch(($, e, next) => {
    // A guard that broke must not let a push or a post by.
    const cmd = String((e as unknown as { command?: string }).command ?? '')
    if (next.called || !/\b(git\s[^\n]*\bpush|gh\s+(pr|issue|api|release))\b/.test(cmd)) return next(e)
    return { deny: 'Held by rule-guard: the guard itself failed on this command, which may push or post to GitHub. Tell the person, and do not try again until they answer.' }
  })
}

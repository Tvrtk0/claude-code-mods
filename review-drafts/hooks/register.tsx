import type { Register } from 'claude-code'

// The review skills (comment-pr, comment-pr-frontend) write their drafts as prose. Herdr's
// PR view needs them as data: this adds a short paragraph to those skills' prompt on this
// machine only (the skill files, and everyone else's runs, stay as they are), asking the
// model to also pass the drafts to `review_drafts`, which writes them to
// ~/.claude/state/review/<owner>-<repo>-<number>.json. The prose stays for the person.

const SKILLS = new Set(['comment-pr', 'comment-pr-frontend'])
let home: string | null = null

const ADD = `

## Also hand the drafts to Herdr

Whenever you show or redo the numbered drafts, also call the tool mcp__review-drafts__review_drafts once with all of them as data (the same numbers, file paths, lines and text you wrote; "body" is the comment exactly as it would be posted). Call it again after any change to a draft. It only shows them in the person's PR view; it posts nothing.`

const DRAFT = {
  type: 'object',
  properties: {
    n: { type: 'integer', description: 'The draft number as written' },
    path: { type: 'string', description: 'Repository path of the file, or empty for a PR-level comment' },
    line: { type: 'integer', description: 'The line in the new file the comment sits on (the last one of a range)' },
    start_line: { type: 'integer', description: 'First line of a range, if any' },
    side: { type: 'string', enum: ['RIGHT', 'LEFT'], description: 'LEFT only for a removed line' },
    body: { type: 'string', description: 'The comment exactly as it would be posted' },
    why: { type: 'string' },
    if_stays: { type: 'string', description: 'What happens if it is left as is' },
    note: { type: 'string', description: 'Anything about placement (outside the diff)' },
  },
  required: ['n', 'body'],
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try { home = (await $.env.get('HOME')) ?? null } catch {}
    await $.tool.register({
      name: 'review_drafts',
      description: 'Shows the numbered review drafts of a PR in the person\'s PR view, as data. Posts nothing.',
      inputSchema: {
        type: 'object',
        properties: {
          pr_url: { type: 'string', description: 'https://github.com/<owner>/<repo>/pull/<number>' },
          drafts: { type: 'array', items: DRAFT },
          dropped: { type: 'string', description: 'What was checked and left out, if anything' },
        },
        required: ['pr_url', 'drafts'],
      },
      isDeferred: false,
    })
    return started
  })

  on('skill.prompt', async ($, e, next) => {
    const out = await next(e)
    if (!SKILLS.has(e.skill)) return out
    return { text: out.text + ADD }
  })

  on('tool.call', { tool: 'mcp__review-drafts__review_drafts' }, async ($, e) => {
    const input = e as unknown as { pr_url?: string, drafts?: unknown[], dropped?: string }
    const m = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(input.pr_url ?? '')
    if (!m || !home) return { result: 'Not shown: pr_url must be a GitHub PR link.' }
    const file = `${home}/.claude/state/review/${m[1]}-${m[2]}-${m[3]}.json`
    await $.fs.write(file, JSON.stringify({ repo: `${m[1]}/${m[2]}`, number: Number(m[3]), drafts: input.drafts ?? [], dropped: input.dropped ?? null, at: Date.now() }))
    return { result: `Shown in the PR view (${(input.drafts ?? []).length} drafts).` }
  })
}

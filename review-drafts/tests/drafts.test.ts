import { expect, test } from 'claude-code/testing'

test('adds the hand-off to the review skills only', async ($, on) => {
  on('env.get', () => ({ value: '/h' }))
  on('tool.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('skill.prompt', (_, e) => ({ text: (e as { text: string }).text }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const base = { text: 'BODY', frontmatter: {}, source: 'projectSettings' } as never
  const review = await $.skill.prompt({ ...(base as object), skill: 'comment-pr' } as never)
  expect(review.text).toContain('mcp__review-drafts__review_drafts')
  const other = await $.skill.prompt({ ...(base as object), skill: 'commit' } as never)
  expect(other.text).toBe('BODY')
})

test('writes the drafts for the PR', async ($, on) => {
  let wrote = ''
  on('env.get', () => ({ value: '/h' }))
  on('tool.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.write', (_, e) => { wrote = (e as { path: string }).path; return { value: undefined } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const r = await $.tool.call({ tool: 'mcp__review-drafts__review_drafts', pr_url: 'https://github.com/o/r/pull/7', drafts: [{ n: 1, path: 'a.ts', line: 3, body: 'x' }] } as never)
  expect(JSON.stringify(r)).toContain('1 drafts')
  expect(wrote).toBe('/h/.claude/state/review/o-r-7.json')
})

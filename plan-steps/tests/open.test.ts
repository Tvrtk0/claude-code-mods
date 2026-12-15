import { expect, test } from 'claude-code/testing'

// The open items outlive the request: a new prompt moves the plan aside, not them.
test('open items are added with ids, closed by id, and stay across requests', async ($, on) => {
  let file = '{}'
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/h' : 't9' }))
  on('fs.read', () => ({ value: file }))
  // Whatever field the write carries its text in.
  on('fs.write', (_, e) => { const v = Object.values(e as Record<string, unknown>).find(x => typeof x === 'string' && x.startsWith('{')); if (v) file = v as string; return { value: undefined } })
  on('tool.register', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: (e as { text: string }).text, context: [] }) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const first = await $.tool.call({ tool: 'mcp__plan-steps__open_items', add: ['Import not tested end to end', 'YouTrack summary owed'] } as never)
  expect((first as { text?: string }).text ?? JSON.stringify(first)).toContain('o2: YouTrack summary owed')
  await $.prompt.submit({ text: 'next request' } as never)
  const second = await $.tool.call({ tool: 'mcp__plan-steps__open_items', close: ['o1'] } as never)
  const said = (second as { text?: string }).text ?? JSON.stringify(second)
  expect(said).toContain('o2: YouTrack summary owed')
  expect(said).not.toContain('o1:')
  // A closed item moves to done, with who closed it.
  expect(JSON.parse(file).done[0]).toMatchObject({ id: 'o1', by: 'claude' })
})

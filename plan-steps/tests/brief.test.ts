import { expect, test } from 'claude-code/testing'

const ARGS = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], outputStyle: null, traits: [] } as const

test('the brief goes into the system prompt once, not beside the prompt', async ($, on) => {
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/h' : 't9' }))
  on('fs.read', () => ({ value: '{}' }))
  on('fs.write', () => ({ value: undefined }))
  on('tool.register', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'engine', scope: 'shared' }] }))
  on('prompt.submit', (_, e) => ({ text: (e as { text: string }).text, context: (e as { context?: string[] }).context ?? [] }) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const withTools = await $.prompt.compose({ ...ARGS, tools: ['mcp__plan-steps__steps', 'Bash'] })
  expect(withTools.sections.map(s => s.id)).toEqual(['intro', 'plan-steps:brief'])
  const subagent = await $.prompt.compose({ ...ARGS, tools: ['Bash'] })
  expect(subagent.sections.map(s => s.id)).toEqual(['intro'])
})

import { expect, test } from 'claude-code/testing'

const BAND = (isWorking: boolean) => ({ plugin: 'plan-steps', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false, isWorking } }) as never

test("the wrap-up's next steps show above the prompt, only between turns", async ($, on) => {
  on('ui.render', () => ({ type: 'Box', props: {}, children: [] }) as never)
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/h' : 't9' }))
  on('fs.read', () => ({ value: JSON.stringify({ wrap: { next: ['Commit and push', 'Test it'] }, wrapAt: 5 }) }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }))
  on('tool.register', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const idle = await $.ui.mount(BAND(false))
  expect(await idle.find({ type: 'Text', text: 'next:' })).toBeTruthy()
  expect((await idle.find({ type: 'Text', text: /Commit and push/ }))?.text).toBe('Commit and push')
  await idle.unmount()

  const working = await $.ui.mount(BAND(true))
  expect(await working.find({ type: 'Text', text: 'next:' })).toBeFalsy()
  await working.unmount()
})

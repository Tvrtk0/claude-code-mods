import { expect, test } from 'claude-code/testing'

test('writes the session file for the Herdr terminal', async ($, on) => {
  const writes: Array<{ path: string, text: string }> = []
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'HOME' ? '/h' : 't9' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'abc' }) as never)
  on('session.cwd', () => ({ value: '/w/p.x' }) as never)
  on('session.model', () => ({ value: 'opus' }) as never)
  on('session.usage', () => ({ value: { context: { percent: 12, tokens: 1000, window: 200000 }, rateLimits: [] } }) as never)
  on('clock.every', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as never)
  on('fs.write', (_, e) => { writes.push(e as { path: string, text: string }); return { value: undefined } })
  await $.session.start({ cwd: '/w/p.x', surface: 'terminal', isInteractive: true })
  expect(writes.length).toBe(1)
  expect(writes[0]!.path).toBe('/h/.claude/state/session/t9.json')
  const f = JSON.parse(writes[0]!.text)
  expect(f.sessionId).toBe('abc')
  expect(f.transcript).toBe('/h/.claude/projects/-w-p-x/abc.jsonl')
  expect(f.context.percent).toBe(12)
})

import { expect, test } from 'claude-code/testing'

import { type Grant, heard, heardDialog, isAllowed, kindsAsked, kindsOf, NOTHING, read } from '../hooks/policy'

const DASH = '\u2014'
const kinds = (text: string) => [...kindsOf(text)].sort().join()
const needs = (cmd: string) => read(cmd).actions.map(a => a.need).join()
const hasDash = (cmd: string) => read(cmd).outgoing.some(t => t.includes(DASH))
const MIN = 60_000
const got = (g: Grant) => [...g.kinds].sort().join()

test('P1: each kind of action has its own words', async () => {
  for (const [text, want] of [
    ['jel mozes otvorit prvo te PR-ove, pa onda radi provjere', 'pr,push'],
    ['ovaj PR za komentar 2 otvori i odgovori doksari', 'pr,push,reply'],
    ['odgovori samo sta mislis i resolveaj komentare', 'reply'],
    ['Ispravi body i odgovori na komentare', 'edit,reply'],
    ['da, editaj opis #65', 'edit'],
    ['da, dodaj release commit 0.40.0 na #66', 'edit,push'],
    ['makni slike s githuba', 'push'],
    ['<hc from="t8">spoji ih sve u feature-master</hc>', 'merge'],
    ['<hc from="t8">pushaj i otvori</hc>', 'pr,push'],
    ['mozes spojit PR ako je sad spreman', 'merge'],
    ['pushaj al nemoj jos PR', 'push'],
    ['nemoj jos pushat', ''],
    ['nemoj mergat ni pushat', ''],
    ["don't push, just commit", ''],
    ['1 3 5', 'edit,merge,pr,push,reply'],
    ['go ahead', 'edit,merge,pr,push,reply'],
    // Held before and still held.
    ['su sad svi odvrtili?', ''],
    ['rjesi 2, backend nikad ne mijenjas to nije moj posao', ''],
    ['one plugins koje smo radili ne znam jel ikad proradilo', ''],
    ['javi kad je #66 spojen', ''],
    ['spojio sam 477, riješi konflikte u 503', ''],
    ['jel mogu sad spojit to dvoje', ''],
    ['postavi ribbon kao glavni glass', ''],
    // P1a: a question allows nothing.
    ['a feature master jos PR nije otvoren jelda?', ''],
    ['jel spremno za merge?', ''],
    ['pushaj. jel ima jos sta za merge?', 'push'],
  ] as const) expect([text, kinds(text)]).toEqual([text, want])
})

test('P2: a short yes allows what the question asked, and no more', async () => {
  const after = (answer: string, text: string) => got(heard(NOTHING, text, answer, 1))
  expect(after('Da objavim sva tri i resolveam threadove?', 'da')).toBe('reply')
  expect(after('Na #477 bih dodao commit i force-pushao. Na komentare ne odgovaram. Da krenem?', 'da, kreni sa svima')).toBe('push')
  expect(after('→ Da pushiram obje grane i objavim odgovore?', '<hc from="t8">da napravi to</hc>')).toBe('push,reply')
  expect(after('Da spojim #66?', 'može')).toBe('merge')
  expect(after('Jos nisam pushao. Da popravim test?', 'da')).toBe('')
  expect(after('Da pushnem ili prvo pokrenem review?', 'da')).toBe('')
  expect(after('Da pushnem?', 'da vidim prvo')).toBe('')
  expect(after('Da pushnem?', 'da, ali prvo pokreni testove')).toBe('')
  expect(after('Da pushnem?', 'ne')).toBe('')
  expect(after('Pushano je.', 'da')).toBe('')
  expect([...kindsAsked('Da ne pushnem?')]).toEqual([])
})

test('P3: a message about something else keeps a say-so under five minutes old', async () => {
  const g = heard(NOTHING, 'da, gurni i otvori PR-ove', '', 1)
  expect(got(heard(g, 'prvo otvori sve pa onda gledaj gate-ove i radi fixove moze tako?', '', 4 * MIN))).toBe('pr,push')
  expect(got(heard(g, 'web reader ne dodajemo do obrisi', '', 6 * MIN))).toBe('')
  for (const stop of ['čekaj', 'stani malo', 'stop', 'nemoj jos otvarat PR', 'ne, prvo review', 'jesi siguran da treba push?'])
    expect([stop, got(heard(g, stop, '', 2 * MIN))]).toEqual([stop, ''])
  // The first time counts, so messages cannot keep it alive for ever.
  const kept = heard(g, 'makni onaj razmak', '', 4 * MIN)
  expect(got(heard(kept, 'i boju', '', 6 * MIN))).toBe('')
})

test('P4: a dialog allows what was picked, never what was only offered', async () => {
  const pick = (answers: Record<string, string>, more = {}) => got(heardDialog(NOTHING, { answers, ...more }, 1))
  expect(pick({ 'Kako dalje?': 'Pushaj i ažuriraj Notes (Recommended)' })).toBe('edit,push')
  expect(pick({ 'Da pushnem?': 'Da' })).toBe('push')
  expect(pick({ 'Da pushnem?': 'Ne, ostavi lokalno' })).toBe('')
  expect(pick({ 'Pushaj odmah?': 'Samo commit, bez pusha' })).toBe('')
  expect(pick({ 'Kako dalje?': 'Pushaj' }, { afkTimeoutMs: 60000 })).toBe('')
  const g = heard(NOTHING, 'pushaj', '', 1)
  expect(got(heardDialog(g, { answers: { 'Boja?': 'Plava' } }, 60 * MIN))).toBe('push')
  expect(got(heardDialog(g, { answers: { 'Da pushnem?': 'Ne' } }, 2))).toBe('')
})

test('P5: reads the command, not its text', async () => {
  for (const [cmd, want] of [
    ["python3 - <<'EOF'\nx = 'gh pr merge 12'\ngit push\nEOF", ''],
    ["cat > /tmp/m.txt <<'EOF'\ngit push origin x\nEOF\nls", ''],
    ['grep -rn "git push" src', ''],
    ['rtk proxy gh pr create --help 2>&1 | head', ''],
    ['gh api repos/o/r/commits -X GET -f q=x', ''],
    ['gh api search/issues --method GET -f q=x', ''],
    ["gh api graphql -f query='query { viewer { login } }'", ''],
    ['git stash push -m x', ''],
    ['git commit -m "about git push"', ''],
    ['git push', 'push'],
    ['cd a && git -C b push origin x 2>&1 | tail -1', 'push'],
    ['for b in a b; do git push origin $b; done', 'push'],
    ['if true; then rtk proxy gh pr merge 1 --merge; fi', 'merge'],
    ['echo "$(git push)"', 'push'],
    ['echo `git push`', 'push'],
    ['bash -c "git push"', 'push'],
    ['ls | xargs -I{} sh -c \'gh api -X POST repos/o/r/pulls/1/comments/2/replies -f body=x\'', 'reply'],
    ["zsh <<'EOF'\ngit push\nEOF", 'push'],
    ["cat <<'EOF' | bash\ngit push\nEOF", 'push'],
    ["cat > /tmp/go.sh <<'EOF'\ngit push\nEOF\nzsh /tmp/go.sh", 'push'],
    ['post(){ gh api -X POST repos/o/r/pulls/$1/comments/$2/replies -f body="$3"; }; post 1 2 hi', 'reply'],
    ['gh api repos/o/r/issues/1/comments -f body=x', 'reply'],
    ['gh api -X PUT repos/o/r/pulls/1/merge', 'merge'],
    ["gh api graphql -f query='mutation { resolveReviewThread }'", 'reply'],
    ["gh pr create --title x --body \"$(cat <<'EOF'\nit's (fine\nEOF\n)\"", 'pr'],
    ['echo "never closed && git push', 'push'],
    ['gh pr edit 1 --title x; gh pr comment 1 -b y; gh pr close 1', 'edit,reply,write'],
  ] as const) expect([cmd, needs(cmd)]).toEqual([cmd, want])
})

test('P6: an em dash counts only in what goes out', async () => {
  for (const [cmd, want] of [
    [`git commit -m "guard test ${DASH} em dash"`, true],
    [`git commit -qF - <<'EOF'\na ${DASH} b\nEOF`, true],
    [`git commit -m "$(cat <<'EOF'\na ${DASH} b\nEOF\n)"`, true],
    [`echo "a ${DASH} b" | gh pr comment 1 --body-file -`, true],
    [`cat > /tmp/b.md <<'EOF'\na ${DASH} b\nEOF\ngh pr create --title x --body-file /tmp/b.md`, true],
    [`B="a ${DASH} b"; gh pr comment 1 --body "$B"`, true],
    [`post(){ gh api -X POST repos/o/r/pulls/1/comments/$1/replies -f body="$2"; }; post 2 "a ${DASH} b"`, true],
    [`grep -c "${DASH}" /tmp/b.md; git push -u origin x`, false],
    [`grep -c "${DASH}" /tmp/b.md; gh pr create --title x --body-file /tmp/b.md`, false],
    [`python3 - <<'EOF'\nprint(s.count('${DASH}'))\nEOF\ngit commit -m "clean"`, false],
  ] as const) expect([cmd, hasDash(cmd)]).toEqual([cmd, want])
  expect(read('cd ~/a && git commit -F msg.txt').files).toEqual([{ file: 'msg.txt', cwd: '~/a' }])
})

test('the hooks hold, release and explain', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: 'ran', stderr: '', interrupted: false } }) as never)
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: { questions: [], answers: { 'Kako dalje?': 'Mergaj' } } }) as never)
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.read', (_, e) => ({ value: e.path === '/home/me/a/body.md' ? `a ${DASH} b` : 'clean' }) as never)
  const say = (text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } } as never)
  const bash = async (command: string) => (await $.tool.call({ tool: 'Bash', command } as never) as { deny?: string }).deny

  await say('su sad svi odvrtili?')
  const deny = await bash('git push origin x')
  expect(deny).toContain('this pushes')
  expect(deny).toContain('"pushaj"')
  expect(deny).toContain('Do not try again')
  expect(deny).not.toContain(DASH)

  await $.turn.complete({ answer: 'Da pushnem?', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't' } as never)
  await say('da')
  expect(await bash('git push origin x')).toBeUndefined()
  expect(await bash('gh pr merge 1')).toContain('merges a PR')

  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)
  expect(await bash('gh pr merge 1')).toBeUndefined()

  await say('otvori PR')
  expect(await bash('cd ~/a && gh pr create --title x --body-file body.md')).toContain('U+2014')
  expect(await bash('cd ~/b && gh pr create --title x --body-file body.md')).toBeUndefined()
})

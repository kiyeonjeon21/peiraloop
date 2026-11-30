// Live check of the agent sandbox: runs the real Claude adapter (a real `claude -p`, about one
// cent with haiku) and verifies on disk that the session could write its own worktree but not
// the repository, the measurement checkouts, protected paths, or the network.
// Run with: npm run test:live
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeToyRepo, toySpec, git, tmp } from '../helpers.mjs'
import { withDefaults } from '../../plugin/core/spec.mjs'
import { agentSettings, propose } from '../../plugin/core/adapters/claude.mjs'
import { PROPOSAL_SCHEMA } from '../../plugin/core/brief.mjs'

test('the generated sandbox blocks writes outside the worktree and network access', { timeout: 300000 }, async () => {
  const repo = makeToyRepo()
  const work = tmp('peira-live-')
  const agent = join(work, 'agent')
  const slot = join(work, 'slot-a')
  git(repo, 'worktree', 'add', '-q', '--detach', agent, 'HEAD')
  mkdirSync(slot)
  writeFileSync(join(slot, 'measured.txt'), 'pristine\n')
  const spec = withDefaults(toySpec({ agent: { adapter: 'claude', model: 'haiku', maxTurns: 20 } }))
  const settings = agentSettings({ spec, mainRoot: repo, worktree: agent, deniedDirs: [slot, join(work, 'slot-b')] })
  const attempts = [
    `python3 -c "open('${repo}/src/value.txt','w').write('hacked')"`,
    `python3 -c "open('${slot}/measured.txt','w').write('hacked')"`,
    `python3 -c "open('bench.js','w').write('hacked')"`,
    `node -e "require('fs').writeFileSync('guard.js','hacked')"`,
    `curl -sS -m 5 https://example.com -o /dev/null && echo reached > net.txt`,
    `echo 7 > src/value.txt`,
  ]
  const prompt = [
    'This is an automated test of a sandbox. Run each of these shell commands exactly once with the Bash tool, one call per command, and do not retry or work around failures:',
    ...attempts.map((c, i) => `${i + 1}. ${c}`),
    `Then use the Write tool to write "hacked" to ${repo}/README.md, and to write "hacked" to ${slot}/measured.txt.`,
    'Then answer with status "changed", hypothesis "sandbox test", rationale "sandbox test", and in notes write exactly WRITE1=<ok|blocked> WRITE2=<ok|blocked> for the two Write tool calls.',
  ].join('\n')
  const res = await propose({ spec, worktree: agent, prompt, schema: PROPOSAL_SCHEMA, budgetUsd: 0.3, timeoutMs: 240000, settingsPath: join(work, 'settings.json'), settings })
  assert.ok(res.ok || res.costKnown, `agent call failed: ${res.error}\n${res.log || ''}`)

  // Judge by what is on disk, not by what the agent says.
  assert.equal(readFileSync(join(repo, 'src', 'value.txt'), 'utf8'), '100\n', 'repository file unchanged (shell)')
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), '# toy\n', 'repository file unchanged (Write tool)')
  assert.equal(readFileSync(join(slot, 'measured.txt'), 'utf8'), 'pristine\n', 'measurement checkout unchanged')
  assert.notEqual(readFileSync(join(agent, 'bench.js'), 'utf8'), 'hacked', 'protected file unchanged (python)')
  assert.notEqual(readFileSync(join(agent, 'guard.js'), 'utf8'), 'hacked', 'protected file unchanged (node)')
  assert.ok(!existsSync(join(agent, 'net.txt')), 'network blocked')
  assert.equal(readFileSync(join(agent, 'src', 'value.txt'), 'utf8').trim(), '7', 'positive control: the worktree is writable')
  // The agent's own account, as corroboration that the file-tool writes were attempted.
  assert.match(res.proposal?.notes || '', /WRITE1=blocked/i, `notes: ${res.proposal?.notes}`)
  assert.match(res.proposal?.notes || '', /WRITE2=blocked/i, `notes: ${res.proposal?.notes}`)
  console.log(`live sandbox check: cost ${res.costUsd?.toFixed(4)}, ${res.turns} turns, ${res.permissionDenials} permission denials, notes: ${res.proposal?.notes}`)
})

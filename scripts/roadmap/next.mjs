// The next phase of the roadmap: says what it is, or runs it.
//
//   node scripts/roadmap/next.mjs             what waits on you, the next phase, its command and its cap. Spends nothing.
//   node scripts/roadmap/next.mjs --go        makes the phase's worktree if it is missing and runs the phase. Paid.
//   node scripts/roadmap/next.mjs --go --pr   the same, and the engine opens the pull request when the wave comes out complete.
//   --step <id>                               a named phase instead of the first that may start. It must be one that may start.
//
// A phase is one step of docs/roadmap/program.json: two or three tasks of the plan, on a branch of
// its own, ended by a pull request into main. The Centimanus conductor says which may start (it
// reads the merged pull requests and the runs); this script only takes its word and its command.
// Run it from a terminal you opened yourself, so the engine finds your Claude sign-in.
//
// Environment: CENTIMANUS_HOME (default C:/git/onetool) and CENTIMANUS_KIT (default: the newest
// tare kit in the Claude plugin cache).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROGRAM = 'm-flasher-roadmap'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const home = process.env.CENTIMANUS_HOME || 'C:/git/onetool'
const argv = process.argv.slice(2)
const go = argv.includes('--go')
const pr = argv.includes('--pr')
const want = argv.includes('--step') ? argv[argv.indexOf('--step') + 1] : null

const fail = (m) => {
  console.error(m)
  process.exit(2)
}
if (!fs.existsSync(path.join(home, 'engine', 'src', 'main.ts'))) fail(`Centimanus is not at ${home}: set CENTIMANUS_HOME to its folder`)

// Centimanus's own entry points, as its package.json starts them, without npm in between so that
// no shell reads the arguments.
const tool = (part, args, show) =>
  spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(home, part, 'src', 'main.ts'), ...args], {
    cwd: home,
    encoding: 'utf8',
    stdio: show ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })

function newestKit() {
  if (process.env.CENTIMANUS_KIT) return process.env.CENTIMANUS_KIT
  const base = path.join(os.homedir(), '.claude', 'plugins', 'cache', 'tare', 'tare')
  if (!fs.existsSync(base)) return null
  const versions = fs.readdirSync(base).filter((v) => fs.existsSync(path.join(base, v, 'sdd', 'scripts', 'install.mjs')))
  versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return versions.length ? path.join(base, versions.at(-1), 'sdd') : null
}

// The program as it stands in the repo is what runs: put it, so an edit to program.json counts.
const put = tool('conductor', ['put', path.join(root, 'docs', 'roadmap', 'program.json')])
if (put.status !== 0 && put.status !== 3) fail(`the program was refused:\n${put.stdout}${put.stderr}`)

const status = tool('conductor', ['status', PROGRAM])
if (status.status !== 0) fail(`the conductor could not say where the program stands:\n${status.stdout}${status.stderr}`)
const lines = status.stdout.split(/\r?\n/)
const block = (heading) => {
  const at = lines.findIndex((l) => l.trim() === heading)
  if (at < 0) return []
  const out = []
  for (let i = at + 1; i < lines.length && lines[i].trim() !== ''; i++) out.push(lines[i])
  return out
}

const steps = block('Steps')
const count = (state) => steps.filter((l) => new RegExp(`^\\s+\\S+\\s+${state}\\b`).test(l)).length
console.log(`${PROGRAM}: ${count('done')} of ${steps.length} steps done, ${count('running')} running, ${count('in review')} in review, ${count('stopped')} stopped`)

const waiting = block('Waiting on you')
if (waiting.length && waiting[0].trim() !== 'nothing') {
  console.log('\nWaiting on you:')
  for (const l of waiting) console.log(l)
}

const ready = []
for (const l of block('May start now')) {
  const id = /^ {2}(\S+)\s*$/.exec(l)
  if (id) {
    ready.push({ id: id[1], cmd: null, worktree: null, branch: null })
    continue
  }
  const cur = ready.at(-1)
  if (!cur) continue
  const cmd = /^\s+npm run engine -- (.+)$/.exec(l)
  if (cmd) cur.cmd = cmd[1].trim()
  const wt = /^\s+first: make the worktree (\S+) on branch (\S+)\s*$/.exec(l)
  if (wt) [cur.worktree, cur.branch] = [wt[1], wt[2]]
}
const startable = ready.filter((r) => r.cmd)
if (!startable.length) {
  console.log('\nNothing may start now. A phase starts when the one before it is merged: see "Waiting on you" above, or')
  console.log(`  npm --prefix ${home} run conduct -- status ${PROGRAM}`)
  process.exit(0)
}
const pick = want ? startable.find((r) => r.id === want) : startable[0]
if (!pick) fail(`${want} is not a phase that may start now. These may: ${startable.map((r) => r.id).join(', ')}`)
if (/["'`$]/.test(pick.cmd)) fail(`the conductor's command holds a quote this script will not pass on: ${pick.cmd}`)

const kit = newestKit()
const cap = /--cap (\d+)/.exec(pick.cmd)?.[1] ?? '?'
const engineArgs = [...pick.cmd.split(/\s+/), ...(kit ? ['--kit', kit] : []), ...(pr ? ['--then', 'pr'] : [])]
const step = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'roadmap', 'program.json'), 'utf8')).steps.find((s) => s.id === pick.id)
console.log(`\nNext phase: ${pick.id}${step?.what ? `, ${step.what}` : ''}${step?.tasks ? ` (tasks ${step.tasks})` : ''}`)
console.log(`  at most ${cap} paid calls (the cap). A run that meets its cap stops and can be continued.`)
if (pick.worktree) console.log(`  worktree: ${pick.worktree} on branch ${pick.branch}${fs.existsSync(pick.worktree) ? '' : ' (will be made)'}`)
console.log(`  engine ${engineArgs.join(' ')}`)

if (!go) {
  console.log('\nNothing was started. Where your usage windows stand:')
  tool('engine', ['room'], true)
  console.log(`\nTo run this phase:  node scripts/roadmap/next.mjs --go${pr ? ' --pr' : ''}   (add --pr to have the pull request opened for you)`)
  process.exit(0)
}

if (!kit) fail('no kit was found: set CENTIMANUS_KIT to the sdd folder of the tare plugin')

// The kit reads the repo's profile from the Claude folder, by the repo's name. The one in the
// repo is the one that counts, so it is copied there when the two differ.
const profile = path.join(root, 'scripts', 'roadmap', 'sdd-profile.json')
const installed = path.join(os.homedir(), '.claude', 'sdd', 'profiles', 'm-flasher.json')
if (!fs.existsSync(installed) || fs.readFileSync(installed, 'utf8') !== fs.readFileSync(profile, 'utf8')) {
  fs.mkdirSync(path.dirname(installed), { recursive: true })
  fs.copyFileSync(profile, installed)
  console.log(`the kit profile was copied to ${installed}`)
}

if (pick.worktree && !fs.existsSync(pick.worktree)) {
  const git = (...a) => spawnSync('git', ['-C', root, ...a], { stdio: 'inherit' }).status
  git('fetch', 'origin', 'main')
  const exists = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `refs/heads/${pick.branch}`]).status === 0
  const made = exists ? git('worktree', 'add', pick.worktree, pick.branch) : git('worktree', 'add', '--no-track', '-b', pick.branch, pick.worktree, 'origin/main')
  if (made !== 0) fail(`the worktree ${pick.worktree} could not be made`)
}

console.log(`\nStarting ${pick.id}. This is paid.\n`)
const run = tool('engine', engineArgs, true)
const code = run.status ?? 4
console.log('')
if (code === 0) console.log(`${pick.id} came out complete. ${pr ? 'Its pull request is open: let CI run, then merge it.' : `Open its pull request from ${pick.branch}, let CI run, then merge it.`} After the merge, run this again for the next phase.`)
else if (code === 3) console.log(`${pick.id} stopped and needs you: the lines above say what it asks and the command that answers it.`)
else console.log(`${pick.id} did not finish (exit ${code}). The lines above say why; \`npm --prefix ${home} run conduct -- status ${PROGRAM}\` says where it stands.`)
process.exit(code)

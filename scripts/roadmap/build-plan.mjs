// Joins the lane files of docs/roadmap/tasks/ into docs/roadmap/plan.md, the one plan the
// Centimanus wave command reads (`engine wave --plan docs/roadmap/plan.md --task F1,F2`).
//
//   node scripts/roadmap/build-plan.mjs           writes plan.md and prints the tasks
//   node scripts/roadmap/build-plan.mjs --check   exits 1 when plan.md is not what would be written
//
// A lane file holds task sections (`## Task T2: title`) in build order and may end with notes
// under other level-two headings (Crates, Questions, Needs from the foundation). The notes stay
// in the lane file and are left out of the plan: a brief is cut at the next level-two heading,
// so nothing after a lane's last task could leak into it, but a plan with only tasks reads better.
// A task id is its lane's letter and a number; an id that is not, or is used twice, stops the build.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LANES = ['F', 'T', 'C', 'H', 'V', 'E', 'L', 'P', 'K']
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dir = path.join(root, 'docs', 'roadmap', 'tasks')
const out = path.join(root, 'docs', 'roadmap', 'plan.md')

const problems = []
const seen = new Set()
const listed = []
let plan = '# Plan\n\nBuilt by scripts/roadmap/build-plan.mjs from docs/roadmap/tasks/. Edit the lane files, not this one.\nThe rules every task keeps are in docs/roadmap/SPEC.md.\n'

for (const lane of LANES) {
  const file = path.join(dir, `${lane}.md`)
  if (!fs.existsSync(file)) {
    problems.push(`${lane}.md is missing`)
    continue
  }
  const lines = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n')
  let keep = false
  let fence = null
  const kept = []
  for (const line of lines) {
    // A heading inside a fenced block is text, as the kit reads it.
    const f = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence === null && f) fence = f[1]
    else if (fence !== null && f && f[1][0] === fence[0] && f[1].length >= fence.length && f[2].trim() === '') fence = null
    else if (fence === null) {
      const h = /^(#{1,2})\s+(.*)$/.exec(line)
      if (h) {
        const task = /^Task\s+([A-Za-z0-9._-]+?)[:.]?(?:\s+(.*))?$/.exec(h[2])
        if (h[1] === '##' && task) {
          const id = task[1]
          if (!new RegExp(`^${lane}[1-9][0-9]?$`).test(id)) problems.push(`${lane}.md: task id "${id}" is not ${lane} and a number`)
          if (seen.has(id)) problems.push(`${lane}.md: task ${id} is there twice`)
          seen.add(id)
          listed.push(`${id}  ${task[2] ?? ''}`.trimEnd())
          keep = true
        } else keep = false
      }
    }
    if (keep) kept.push(line)
  }
  if (fence !== null) problems.push(`${lane}.md: a fenced block is never closed`)
  if (!kept.length) problems.push(`${lane}.md holds no task`)
  plan += `\n# Lane ${lane}\n\n${kept.join('\n').trimEnd()}\n`
}

if (problems.length) {
  for (const p of problems) console.error(p)
  process.exit(1)
}
if (process.argv.includes('--check')) {
  const now = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : null
  if (now !== plan) {
    console.error('docs/roadmap/plan.md is not what the lane files give: run node scripts/roadmap/build-plan.mjs')
    process.exit(1)
  }
  console.log(`plan.md is current: ${listed.length} tasks`)
} else {
  fs.writeFileSync(out, plan)
  for (const l of listed) console.log(l)
  console.log(`${listed.length} tasks written to ${path.relative(root, out)}`)
}

# Handoff: where the roadmap stands (2026-12-22)

## What exists

| what | where | state |
| --- | --- | --- |
| The fork | https://github.com/BirchDesignLab/m-flasher | `main` equals upstream 0.13.0. THobbs23 can push. Actions are on. |
| This work | local branch `roadmap-plan` in `C:\git\m-flasher` | committed locally, **not pushed** |
| The spec | `docs/roadmap/SPEC.md` | nine lanes and the rules every task keeps |
| The briefs | `docs/roadmap/tasks/*.md` | 53 tasks: F foundation, T history, C cartridges, H hub, V pre-flight, E twin, L lab, P paper, K kiosk |
| The plan | `docs/roadmap/plan.md` | built from the briefs by `node scripts/roadmap/build-plan.mjs`; never edited by hand |
| The program | `docs/roadmap/program.json` | passes `conduct check`: 12 steps, F first. Not yet `put` into the records |
| The kit profile | `scripts/roadmap/sdd-profile.json` | not yet copied to where the kit reads it |
| Crates to add | `docs/roadmap/crates.md` | F6 adds them; none was built |
| The review | `docs/roadmap/review-notes.md` | 21 mismatches between lanes, each marked `Applied` or `Not applied`; 13 questions for you |
| Research | `docs/roadmap/research/` | the hub's catalogue format and rules; fm1-emu, the RAM toolchain, attestations |

## What was and was not checked

- Checked: every lane file has its tasks and closing sections; the plan builds; the kit's own
  extractor cuts a task out of it; the program passes the conductor's check; a Sonnet session
  compared each lane's needs with the foundation's briefs.
- Not checked: no line of code is written or built. No crate in `crates.md` was compiled.
  fm1-emu was read, not built or run. The briefs were not read end to end by a person. The twin
  lane (E) was written after the review and is not covered by it. Nothing was tried on a unit.

## To go on, in order

1. Read `docs/roadmap/review-notes.md`: the items marked `Not applied`, and the questions.
   Each question has a default the briefs already took, so none blocks a start.
2. Push the branch and merge it into the fork's `main` (the waves read the plan from `main`):

   ```powershell
   git -C C:\git\m-flasher push -u origin roadmap-plan
   gh pr create --repo BirchDesignLab/m-flasher --base main --head roadmap-plan --fill
   ```

3. Give the kit its profile (the kit reads it from your Claude folder, by the repo's name):

   ```powershell
   Copy-Item C:\git\m-flasher\scripts\roadmap\sdd-profile.json $HOME\.claude\sdd\profiles\m-flasher.json
   ```

4. From a **new terminal** in `C:\git\onetool` (the session that wrote this saw Claude as signed
   out: the token was set for the user but not in that process):

   ```powershell
   $env:CENTIMANUS_KIT = "$HOME\.claude\plugins\cache\tare\tare\1.7.26\sdd"
   npm run engine -- room
   npm run conduct -- put C:/git/m-flasher/docs/roadmap/program.json
   npm run conduct -- dry m-flasher-roadmap
   npm run conduct -- status m-flasher-roadmap
   ```

   `dry` forecasts calls, minutes and window points for what is left. `status` prints the exact
   `engine wave` command for the foundation and the worktree to make first. Nothing starts
   until you run that command.
5. Run the foundation alone. Open its pull request, let CI run on the three systems, merge.
   Then `status` again: T, V, H, L and P become ready.

## Spend

- Every wave is paid. The program sets `"builds": "claude-only"` on every wave and
  `"atOnce": 1`. To give Codex the review seats use `"builds": "claude"`, the build seats too
  `"codex"`, all seats `"codex-only"`; then `conduct put` again.
- The profile's budget is `lean`: at most 12 agent calls a task and one fix round. A wave's cap
  in the program is about ten calls a task. A capped run stops and can be continued.
- Each wave builds in its own worktree, so its first `cargo test --release` compiles every
  dependency: allow for that in `timeoutMin` (60 in the program).
- Tasks that change the write path (V3, C2, P5, T4, and F3's hook) deserve the profile's
  `write-path` tier, which is stricter and costs more. The conductor has no field for a tier, so
  those are run by hand with `engine wave ... --tier write-path`, or left at `lean`.

## Yours to decide

- The 13 questions in `review-notes.md`. The ones that change the most: whether the store may
  sit in Documents (it holds factory data, and Documents is often synced to a cloud), whether a
  tool that never went online may now do so for the hub, and whether a failed emulator boot may
  ever refuse a write (built as a warning).
- H6 (attestations checked in the app) waits on `conduct rule m-flasher-roadmap provenance
  --text "..."`. Its crate was never compiled.
- The self-test ("doctor") is not planned: it is a program for the chip, built outside cargo.
- What goes upstream to jvitkauskas as pull requests, and when to tell the hub's maker about a
  client that reads his list.

## Only on a real FM-1

Each lane's briefs end with lines for `docs/roadmap/hardware-checklist.md`. The `hardware` step
of the program is yours, and the showcase step waits on it. Nothing is released before it.

## After the review's fixes were applied

A Sonnet session applied 19 of the review's 21 fixes to the briefs; `review-notes.md` marks each.
Left for you: foundation item 9 (it needs a ruling on dead code in empty rooms and on the
checklist's headings) and disagreement 4 (the review named no fix). Three calls it made that are
worth a look: `ask_plan` returns `Result<bool, Error>` so `--json` can carry a refusal;
`Outcome.json` was fixed in V1, where it is declared; and through the K5 fix, planning a
cartridge saves a backup on a dry run too. The edits were not read back by a second reviewer.

## Update: the program now runs in phases

Steps 2 to 4 of "To go on" are done (the roadmap is merged into `main`, the kit profile is
installed, the program is in the records). The program is cut into 20 small phases, and one
command says what is next or runs it: see `docs/roadmap/PHASES.md`. The single commands printed
above for the foundation are replaced by `node scripts/roadmap/next.mjs`.

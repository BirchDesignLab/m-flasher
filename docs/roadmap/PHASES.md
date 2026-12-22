# Chipping away: one phase at a time

The roadmap is cut into 20 small phases. A phase is two or three tasks of the plan on a branch
of its own, ended by a pull request into `main`. Run one whenever nothing else is using your
windows; leave it for a week and nothing is lost.

## The one command

From a terminal you opened yourself (so the engine finds your Claude sign-in), in `C:\git\m-flasher`:

```powershell
node scripts/roadmap/next.mjs
```

It spends nothing. It says how many steps are done, what waits on you (a pull request to merge,
a stop to answer), which phase is next, the most that phase can spend, and where your windows
stand. To run that phase:

```powershell
node scripts/roadmap/next.mjs --go --pr
```

It makes the phase's worktree beside the repo, runs the wave, and opens the pull request when
the wave comes out complete (leave `--pr` off to open it yourself). Then: let CI run, merge, and
the next phase may start. `--step <id>` picks a phase other than the first that may start.

## What one phase can cost

A phase's cap is the most paid calls it may make: 22 for two tasks, 32 for three. The kit's
`lean` budget holds a task to 12 calls. A run that meets its cap, or a window's limit, stops
where it is and can be continued (the engine prints the command); `--wait` is set, so a run
that meets the five-hour limit holds until the reset instead of failing.

The conductor's forecast for the whole program was 265 to 530 calls, from other projects' waves.
The first phase gives the first real figure for this repo: after it, `npm --prefix C:\git\onetool
run engine -- room` shows what it took.

Every phase is set to Claude seats only (`"builds": "claude-only"`). To give Codex the review
seats set `"claude"`, the build seats too `"codex"`, in `docs/roadmap/program.json`; the script
loads the file as it stands each time it runs.

## The phases, in the order they are offered

A phase may start when the ones it needs are merged. After the foundation, five lanes are open
at once and the script offers the first in this order.

| phase | tasks | what | needs | cap |
| --- | --- | --- | --- | --- |
| Fa | F1, F2 | foundation: data folder, rooms, sector store | | 22 |
| Fb | F3, F4 | foundation: pruning, snapshot hook, command table | Fa | 22 |
| Fc | F5, F6 | foundation: pages seam, seams.md, crates | Fb | 22 |
| Ta | T1 to T3 | history: model, keeping images, `history` and `diff` | Fc | 32 |
| Tb | T4 to T6 | history: rollback, the history page | Ta | 32 |
| Ha | H1 to H3 | hub: catalogue, reading it once a day, packages | Fc | 32 |
| Hb | H4, H5 | hub: commands and install, the hub page | Ha | 22 |
| Va | V1 to V3 | pre-flight: report, checks, the guard in the write path | Fc | 32 |
| Vb | V4 to V6 | pre-flight: against a backup, in the confirmation, the page | Va | 32 |
| Ca | C1 to C3 | cartridges: the type, `plan_cartridge`, the file | Tb | 32 |
| Cb | C4 to C6 | cartridges: eject and swap, `cart`, the shelf | Ca | 32 |
| Ea | E1, E2 | twin: the emulator as a dependency, `boot_check` | Vb | 22 |
| Eb | E3 to E5 | twin: the check in pre-flight, `twin`, the picture | Ea | 32 |
| Pa | P1 to P3 | paper: container, codes with spares, the page | Fc | 32 |
| Pb | P4 to P6 | paper: reading back, the restore planner, the window | Pa | 32 |
| La | L1 to L3 | lab: `watch` | Fc | 32 |
| Lb | L4 to L6 | lab: the MCP server | La | 32 |
| Ka | K1 to K3 | kiosk: state machine, bounds, worker | Cb | 32 |
| Kb | K4 to K6 | kiosk: the loop, `kiosk`, the Raspberry Pi page | Ka | 32 |
| provenance | H6 | hub: built-from-source checked here | Hb, and your ruling | 12 |

Then two steps that are not waves: `hardware` (you walk `docs/roadmap/hardware-checklist.md` on
a real FM-1, then `npm --prefix C:\git\onetool run conduct -- done m-flasher-roadmap hardware`)
and `showcase` (one brief that writes the fork's front page).

A useful stopping point comes early: after Fa to Fc and Ta to Tb (five phases) the program has
its history, with rollback, and every later phase adds one feature on its own.

## Between phases

- Merge the phase's pull request once CI is green on the three systems. The first run of CI on
  the fork is the first phase's: look at the macOS job, whose signing steps come from upstream.
- If a phase stopped with a question, answer it with the command the engine printed.
- Lines a phase adds to `docs/roadmap/hardware-checklist.md` can be walked on your FM-1 at any
  time; they do not hold the next phase up.

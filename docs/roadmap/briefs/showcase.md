# Brief: the fork's front page

Every lane of `docs/roadmap/SPEC.md` has merged and `docs/roadmap/hardware-checklist.md` has
been walked on a real FM-1. Write what a newcomer reads first.

1. `README.md`: keep everything upstream says. Add, above "What it does", a short section
   "What this fork adds" with one line per feature (history, cartridges, the hub, pre-flight and
   the twin, the lab, paper, the kiosk), each linked to its page under `docs/`. Say plainly that
   this is a fork of jvitkauskas/m-flasher and link it.
2. `docs/features.md`: for each feature, three short parts: what it does for a player, how it
   works (the module, the one write path it goes through, the tests that hold it), and what was
   and was not checked on a real unit, taken from the hardware checklist as it stands. No claim
   that is not in the code, the tests or the checklist.
3. `docs/how-it-was-built.md`: the program in `docs/roadmap/program.json`, the lanes, how each
   task was implemented, reviewed and gated by Centimanus (https://github.com/BirchDesignLab/centimanus),
   and the counts that can be read from git (tasks, pull requests, tests added). No figure that
   cannot be reproduced with a command, and the command beside each.

Rules: read `docs/roadmap/SPEC.md` first. Change no source file. No em dashes. Do not run the
program's device commands. Commit nothing yourself: the engine commits what you leave.

End your answer with `LEFT: nothing`, or `LEFT: <what you did not do and why>`.

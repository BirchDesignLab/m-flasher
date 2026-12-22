# Task briefs

One file per lane (`F.md`, `T.md`, ...). `scripts/roadmap/build-plan.mjs` joins them into
`docs/roadmap/plan.md`, which the Centimanus wave command reads. A brief is everything one
implementer is given, so it must stand on its own.

## Form

A lane file holds only task sections, in the order they are built. Each starts at a level-two
heading and uses level-three headings inside:

```markdown
## Task T2: The history, diff and rollback commands

### Goal
Two or three sentences: what exists when this is done, and who it is for.

### Read first
The files and functions this builds on, by path and name (line numbers go stale, names do not),
and `docs/roadmap/SPEC.md` (the rules) and `docs/roadmap/seams.md` (how a lane fills its room).

### Behaviour
What it does, exactly: inputs, outputs, every refusal and its words, what is written where.
Decisions are made here, not left to the implementer. Name types and functions where the next
task leans on them.

### Files
Added and changed, by path. And the files this task must not touch.

### Tests first
The named tests that are written before the code, each one sentence on what it proves. Units
are `FakeFlash` (and `MockRom` for the ROM protocol) from `src/tests.rs`; folders are temporary
ones. No test needs a unit, the network or `FLASHER_TEST_DATA`.

### Done when
What can be checked: the tests above pass, `cargo test --release` is green, and anything else
that is observable without a unit.

### Not in this task
What a reader might expect here and is in another task or not built at all.

### Hardware check
The lines for `docs/roadmap/hardware-checklist.md`: what the developer tries on a real FM-1 and
what they should see. "None" when the task cannot change what a unit does.
```

## Rules for a brief

- A task is one sitting: about 400 changed lines or fewer, tests included. Split what is larger.
- After every task `cargo test --release` passes. No task leans on a later one.
- A lane touches only its own files and the room the foundation made for it. If it must change a
  shared file (`ops.rs`, `controller.rs`, `ui.rs`, `cli.rs`), the brief says which function and
  why, and keeps the change as small as it can be.
- Every rule of `SPEC.md` holds. A brief never asks for a write outside `Plan::new` and
  `Session::apply`, and never loosens a check.
- A crate is named with its version, its licence, what it is for and what it costs in size or
  build time. Prefer none. The foundation adds them all, so list them at the end of the lane
  file under `## Crates` (a level-two heading that is not a task).
- Open questions for the developer go under `## Questions` at the end, each with the default
  the brief took, so the work does not wait on the answer.
- No em dashes.

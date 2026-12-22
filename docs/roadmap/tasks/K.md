## Task K1: The kiosk's state machine: the path of one unit

### Goal
The kiosk (`m-flasher kiosk`) flashes units one after another with no window: it waits for a unit
in download mode, reads it, plans a chosen firmware or cartridge onto it, writes it through
`Session::apply`, says the result on the unit's own screen and waits for the unit to be unplugged.
This task builds the decisions of that loop as a pure function over events, `Bench::step`, so
every rule (what is refused and why, what is skipped, what is said) is tested with no unit and no
thread. K2 adds the run's bounds, K3 the code that touches a unit, K4 the loop, K5 the command.

### Read first
- `docs/roadmap/SPEC.md` (the rules) and `docs/roadmap/seams.md` (where the kiosk room is).
- `src/controller.rs`: `Controller::scan_loop` (how the window notices a unit arriving and
  leaving: it compares `find_devices()` with the path it holds), `connect` and `connect_now`
  (open, start the loader, read, show on the unit), `drop_unit`, and `confirm` (how a failed
  write is told apart: `erase_started`).
- `src/ops.rs`: `Session::open`, `Session::plan_firmware` (its refusals and the four warnings
  it can give), `Session::apply`, `Plan`, `Error`.
- `src/boards.rs`: `Board::key`, `Analysis::certain`, `Analysis::model_text`.

### Behaviour
All of it is in `src/kiosk/machine.rs`. It uses `serde_json::{Value, json}` and nothing from the
device code: no `Session`, no `Flash`, no clock, no file.

```rust
/// What a run allows.
pub struct Rules {
    /// Board keys this run takes ("fm1", "smk37"); never empty.
    pub models: Vec<String>,
    /// Names of the warnings this run writes past.
    pub allow: Vec<String>,
    pub dry_run: bool,
    /// K2: a unit already done in this run is written again.
    pub again: bool,
    /// K2: stop when this many units are done.
    pub count: Option<u32>,
    /// K2: stop when this many units have failed (0: never).
    pub max_failures: u32,
    /// Units worked on at once.
    pub parallel: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct UnitFacts {
    /// The flash chip's unique ID (`Session::unit_id`).
    pub unit: Option<String>,
    /// `Board::key` of `Session::board()`.
    pub board: Option<String>,
    /// `Analysis::model_text()`.
    pub model: String,
    pub certain: bool,
    pub firmware: String,
    /// The unit's own screen shows our lines (`Session::display`).
    pub screen: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Warning { pub code: String, pub text: String }

#[derive(Clone, Debug, PartialEq)]
pub struct Planned { pub title: String, pub sectors: usize, pub warnings: Vec<Warning> }

#[derive(Clone, Debug, PartialEq)]
pub enum Input {
    /// The paths of the units in download mode now.
    Present(Vec<String>),
    Opened { path: String, unit: UnitFacts },
    /// `rights`: the system refused access (`ScsiError::NeedsAdmin`).
    OpenFailed { path: String, text: String, rights: bool },
    Planned { path: String, plan: Planned },
    PlanRefused { path: String, text: String },
    /// The recovery backup could not be saved: nothing was erased.
    BackupFailed { path: String, text: String },
    Written { path: String, sectors: usize, backup: String, sha256: String },
    /// A write began and did not end verified. `usb`: the transfer failed (the unit is
    /// probably gone), not the comparison.
    WriteFailed { path: String, usb: bool, text: String, backup: String, sha256: String },
    /// K2: a request to stop.
    Interrupt,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Screen { Checking, Refused(&'static str), Skipped(&'static str, usize), Done, Failed }

#[derive(Clone, Debug, PartialEq)]
pub enum Effect {
    Open(String), Plan(String), Write(String),
    Show(String, Screen),
    /// Let go of the unit (drop its `Session`).
    Close(String),
    /// One line for standard output and the log, without its time and number.
    Say(Value),
    /// K2: end the run with this exit code.
    Exit(i32),
}

pub struct Bench { /* private */ }
impl Bench {
    pub fn new(rules: Rules) -> Bench;
    pub fn step(&mut self, input: Input) -> Vec<Effect>;
}
```

A unit is known by its path and is in one stage: `Queued`, `Opening`, `Planning`, `Writing`
(these three are "at work") or `Leaving`. An input that does not fit the unit's stage (an
`Opened` for a path that is not `Opening`, anything for an unknown path) does nothing: `step`
returns no effect and changes nothing.

**Arriving and leaving** (`Present`):
- A path not known: `Say(arrived)`, stage `Queued`, in arrival order (the order of the list for
  paths first seen together).
- A known path that is absent: `Queued` or `Leaving`: `Say(left)`, forgotten. At work: only
  marked gone; its worker will fail and report, and the ending that follows leaves out its
  `Show` (there is no unit to show it to), still gives `Close`, then `Say(left)`, and the unit
  is forgotten, so the same path seen again is a new arrival.
- A `Leaving` path that is still present does nothing, however long: a unit is handled once
  per time it is plugged in. A unit that could not be opened is not tried again until it is
  reconnected (as `Controller::connect` leaves one alone).
- After every input: while fewer than `rules.parallel` units are at work, the oldest `Queued`
  one gets `Open(path)` and becomes `Opening`.

**Opened**, checked in this order, the first that holds ends the unit:
1. `Say(read)`.
2. `board` is `None`: refused, reason `unknown-model`.
3. `certain` is false: refused, reason `model-uncertain`. The kiosk never sets
   `Session::board_override`: nobody is there to check the model.
4. `board` is not in `rules.models`: refused, reason `wrong-model`.
5. Otherwise `Plan(path)`, stage `Planning`.

**Planned**, in this order:
1. `Say(planned)`.
2. `sectors == 0`: skipped, reason `nothing-to-do`.
3. A warning whose `code` is `"unknown"`, or is not in `rules.allow`: refused, reason
   `warning`. A kiosk never writes past a warning unless a flag names that warning, and a
   warning with no name can not be named.
4. `rules.dry_run`: skipped, reason `dry-run`, with `Screen::Skipped("dry-run", sectors)`.
5. Otherwise `Say(writing)`, `Write(path)`, stage `Writing`.

**The other inputs:**
- `OpenFailed`: refused, reason `not-read`, with no `Show` (there is no session).
- `PlanRefused`: refused, reason `plan-refused`, the planner's own words kept.
- `BackupFailed`: refused, reason `backup-not-saved`.
- `Written`: `Say(done)`, `Show(path, Screen::Done)`, `Close(path)`, stage `Leaving`.
- `WriteFailed`: `Say(failed)`, then `Show(path, Screen::Failed)` unless `usb`, `Close(path)`,
  stage `Leaving`.

An ending is always, in this order: `Say(line)`, `Show(path, screen)` (left out where said
above), `Close(path)`, and the stage becomes `Leaving`. Refused gives
`Screen::Refused(reason)`, skipped gives `Screen::Skipped(reason, sectors)`.

**The lines.** Every line is a JSON object with `"event"`. Lines about a unit carry `"path"`
and, once it was opened, `"unit"` (the ID, or null). Key order is not part of the format.

| event | more fields |
| --- | --- |
| `arrived` | |
| `read` | `model` (board key or null), `model_name`, `certain`, `firmware` |
| `planned` | `title`, `sectors`, `warnings` (array of `{code, text}`) |
| `refused` | `reason`, `text`, `changed`: false, `shown`; with reason `warning` also `warnings` |
| `skipped` | `reason`, `changed`: false, `shown`; with reason `dry-run` also `sectors` |
| `writing` | `sectors` |
| `done` | `sectors`, `backup`, `backup_sha256`, `shown` |
| `failed` | `text`, `changed`: true, `backup`, `backup_sha256`, `restore`, `shown` |
| `left` | |

`shown` is whether a `Show` was emitted and `UnitFacts::screen` is true: whether the unit's own
screen could say it. `restore` is the command that puts the backup back:
`m-flasher restore "<backup>"`.

**The words of a refusal** (`text`). `<t>` is the input's text with trailing full stops cut.

| reason | text |
| --- | --- |
| `unknown-model` | `the model could not be identified, and the kiosk writes only to a unit whose model is certain. Nothing was written.` |
| `model-uncertain` | `the model is not certain (<model>), and the kiosk writes only to a unit whose model is certain. Nothing was written. Use the window or the command line for this unit.` |
| `wrong-model` | `this unit is a <model>, and this run takes only: <rules.models joined with ", ">. Nothing was written.` |
| `not-read` | `<t>. Nothing was written.` |
| `plan-refused` | `<t>. Nothing was written.` |
| `warning` | `the plan carries a warning this run does not write past (<the codes not allowed, joined with ", ">). Nothing was written. To write past it, name it: --allow-warning <first such code>` and, when the only codes not allowed are `unknown`: `the plan carries a warning the kiosk has no name for, which it never writes past. Nothing was written.` |
| `backup-not-saved` | `<t>. The recovery backup could not be saved, so nothing was written.` |

The `failed` text is `<t>. The unit was being written and is not verified. Its backup from
before the write: <backup>`.

`Interrupt`, `Exit`, `again`, `count` and `max_failures` exist in the types and are not acted on
yet: `step(Input::Interrupt)` returns nothing in this task.

In the kiosk room file declare the module as `#[cfg(test)] mod machine;`. Nothing outside the
tests calls it until K5, and a module nothing calls brings dead-code warnings; K5 takes the
`#[cfg(test)]` off. Do not use `#[allow(dead_code)]`.

### Files
- Added: `src/kiosk/machine.rs` (with its tests in a `#[cfg(test)] mod tests` at the end).
- Changed: the kiosk room file (`src/kiosk.rs`, with the lane's files under `src/kiosk/`): the one `mod`
  line and a `//!` comment saying what the kiosk is.
- Not touched: everything else. No device code, `ops.rs`, `controller.rs`, `cli`, `Cargo.toml`.

### Tests first
Write a small helper that renders effects as short strings (`"open /dev/a"`, `"say refused
wrong-model"`, `"show /dev/a Refused(wrong-model)"`, `"close /dev/a"`) so each test is a list of
inputs and the strings expected.
- `a_unit_that_arrives_is_opened_and_then_planned`: `Present`, `Opened` of a certain FM-1 give
  `arrived`, `Open`, `read`, `Plan`.
- `a_plan_with_sectors_and_no_warning_is_written_then_shown_done_and_let_go`: `Planned` gives
  `planned`, `writing`, `Write`; `Written` gives `done`, `Show Done`, `Close`.
- `a_unit_stays_out_of_the_way_until_it_is_unplugged`: after an ending, `Present` with the path
  does nothing; without it says `left`; with it again it arrives anew.
- `an_unknown_or_uncertain_model_is_refused_before_any_plan`: no `Plan` effect is ever emitted.
- `a_model_this_run_does_not_take_is_refused`: an `smk37` unit in a run for `fm1`.
- `a_planners_refusal_is_passed_on_in_its_own_words`.
- `a_warning_is_a_refusal_unless_its_name_is_allowed`: refused with the code in the text and
  in `warnings`; allowed, it is written; `unknown` is refused even when `rules.allow` holds
  `"unknown"`.
- `nothing_to_write_is_skipped` and `a_dry_run_never_writes`: no `Write` effect.
- `a_backup_that_could_not_be_saved_is_a_refusal_that_says_unchanged`.
- `a_failed_write_names_its_backup_and_how_to_restore_it`: `usb` gives no `Show`, a failed
  comparison gives `Show Failed`; both carry `backup` and `restore`.
- `a_unit_that_could_not_be_opened_is_left_alone_until_reconnected`.
- `only_as_many_units_as_the_run_allows_are_open_at_once`: with `parallel` 1 and two present,
  the second `Open` comes only after the first `Close`; with 2, both at once.
- `a_unit_pulled_out_while_worked_on_waits_for_its_worker_then_is_forgotten`.
- `inputs_that_do_not_fit_the_units_stage_do_nothing`.
- `every_refusal_and_skip_says_the_unit_was_not_changed`: over all reasons, `changed` is false.

### Done when
The tests above pass, `cargo check --all-targets` gives no new warning, `cargo test --release`
is green, and `machine.rs` names nothing from `ops`, `jl`, `scsi` or `std::fs`.

### Not in this task
The run's bounds and its end (K2). What the screens say (K2). Classifying a warning's text into
a code (K2). Anything that opens, reads or writes a unit (K3). Threads and scanning (K4).

### Hardware check
None.

## Task K2: The kiosk's bounds and stops, its screens, and names for warnings

### Goal
The state machine of K1 learns when a run ends: a unit done once is not written twice, a count
is reached, a failed write stops the run, a backup folder that can not be written stops it, a
stop request lets a write finish. And two small pure tables are added: what each `Screen` puts
on the unit's own display, and the name of each warning a plan can carry, so a flag can name it.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`.
- `src/kiosk/machine.rs` (K1): `Bench`, `Rules`, `Input`, `Effect`, `Screen`.
- `src/ops.rs`: `Session::plan_firmware` (every `warnings.push`: these are the texts to name),
  `Session::show_on_unit`, `Session::screen` and the end of `Session::apply` (the rows and
  colours already used on the unit: rows 1, 3, 5, 6, 12, 13; `MINT`, `LAV`, `AMBER`, `WHITE`;
  the font has A-Z, 0-9, space and `- . / : < > + ?`), and `jl::Show::Text` (20 characters).
- `src/tests.rs`: `image_016`, `image_016_vm`, `image_016_with`, `fm1_016_image`, `package`,
  `package_with`, `own`, and the tests `minifm_and_fm1_cross_flash_both_ways`,
  `package_resource_over_data_warns`, `package_resources_go_only_where_the_firmware_declares`
  (how each warning is made from synthetic images).

### Behaviour
**Bounds, in `Bench` (`src/kiosk/machine.rs`).** The bench keeps totals (done, skipped,
refused, failed), the unit IDs done in this run, and whether it is stopping and why.

- *Done once.* At `Opened`, after the model checks and before `Plan`: a unit whose ID is in the
  done set, when `rules.again` is false, is skipped with reason `already-done`. `Written` puts
  the unit's ID in the set. A unit without an ID is never remembered: each visit is its first.
- *Stopping.* Once stopping, no `Queued` unit is opened, and a unit that reaches `Opened` or
  `Planned` is skipped with reason `stopping`, right after its `read` or `planned` line and
  before any other check. A unit that is `Writing` is never cut short: it ends as it ends.
  The reasons, the first that happens gives `why`:

| why | when |
| --- | --- |
| `count` | `rules.count` is `Some(n)` and `n` units are done (in a dry run: `n` units skipped with `dry-run`) |
| `failures` | `rules.max_failures` is not 0 and that many units have failed |
| `backup` | a `BackupFailed`: every next unit would meet the same folder |
| `rights` | an `OpenFailed` with `rights`: the system does not let this run reach units |
| `signal` | `Input::Interrupt` |

- On becoming stopping: `Say({"event":"stopping","why":...})`.
- *The end.* Checked after every input: when stopping and no unit is at work (`Opening`,
  `Planning`, `Writing`):
  `Say({"event":"finished","why","done","skipped","refused","failed","exit"})` then
  `Exit(code)`, once. After it `step` returns nothing. The code: 2 if any unit failed, else 3
  if a `backup` stop happened, else 4 if a `rights` stop happened, else 0. `refused` counts
  every refusal, `not-read` too.
- *Waiting.* When a step leaves the bench with no unit at all, not stopping, and it has not
  said so since it last had one: `Say({"event":"waiting"})`. The first `Present(vec![])` says it.

**Screens, in `src/kiosk/screen.rs`.**
`pub fn lines(screen: &Screen) -> Vec<(u8, String, u16)>` gives (row, text, colour) for
`jl::Show::Text`. Colours are this file's own constants with the values `ops.rs` uses
(`MINT` 0x7F57, `AMBER` 0xFDA0, `WHITE` 0xFFFF). An empty text clears a row, as `apply` does.

| screen | row 3 | row 5 | row 6 | row 12 | row 13 |
| --- | --- | --- | --- | --- | --- |
| `Checking` | ` KIOSK: CHECKING` white | | | empty | |
| `Refused(r)` | ` KIOSK: REFUSED` amber | by reason, white | empty | ` NOT CHANGED` mint | ` UNPLUG` white |
| `Skipped(r, n)` | ` KIOSK` white | by reason, mint | ` WOULD WRITE <n>` white for `dry-run`, else empty | ` NOT CHANGED` mint | ` UNPLUG` white |
| `Done` | ` KIOSK: DONE` mint | | | ` UNPLUG THEN OFF/ON` white | |
| `Failed` | ` KIOSK: FAILED` amber | ` NOT VERIFIED` amber | empty | ` DO NOT SWITCH OFF` amber | ` CALL THE OPERATOR` white |

A cell left blank is a row not sent (what `apply` or `show_on_unit` put there stays: after a
write that is ` DONE - VERIFIED` on row 5 and the sector count on row 13). Row 5 by reason:
`wrong-model` ` WRONG MODEL`, `plan-refused` ` DOES NOT FIT`, `warning` ` PLAN HAS A WARNING`,
`backup-not-saved` ` BACKUP NOT SAVED`, `already-done` ` ALREADY DONE`, `nothing-to-do`
` ALREADY HOLDS THIS`, `dry-run` ` DRY RUN`, `stopping` ` KIOSK HAS STOPPED`, any other
` REFUSED`. Every text starts with a space, as the existing screens do.

**Names for warnings, in `src/kiosk/warnings.rs`.**
`pub const WARNING_CODES: [&str; 4]` and `pub fn warning_code(text: &str) -> &'static str`:

| code | a text that |
| --- | --- |
| `model-name` | contains `This package targets` |
| `data-layout` | contains `keeps its data in other places than` |
| `resource-skipped` | starts with `The package's ` and contains ` is not written: ` |
| `resource-replaces` | starts with `The package's ` and contains ` replaces what this unit holds at ` |
| `unknown` | anything else |

`unknown` is not in `WARNING_CODES`. A warning another lane adds, or one whose words change,
becomes `unknown` and so a refusal (K1): it fails closed, and the tests below say which name
broke.

Declare the two new modules in the room file as `#[cfg(test)] mod screen;` and
`#[cfg(test)] mod warnings;`, as K1 did, until K5.

### Files
- Changed: `src/kiosk/machine.rs` (the bounds and their tests), the kiosk room file (two lines).
- Added: `src/kiosk/screen.rs`, `src/kiosk/warnings.rs`, each with its tests.
- `src/tests.rs`: only if `seams.md` does not already give the fixtures to other modules, make
  `image_016`, `image_016_vm`, `image_016_with`, `fm1_016_image`, `package`, `package_with`,
  `own` and `fm1_session` `pub(crate)`. Nothing else in that file.
- Not touched: `ops.rs` (its warning texts are read, not changed), device code, `Cargo.toml`.

### Tests first
Machine:
- `a_unit_done_in_this_run_is_not_written_again`, `unless_the_run_says_again`,
  `a_unit_without_an_id_is_never_remembered`.
- `the_run_ends_when_the_count_is_reached`: exit 0, and a second unit present is never opened.
- `a_failed_write_ends_the_run_by_default`: `max_failures` 1 gives `stopping` (`failures`),
  `finished`, `Exit(2)`.
- `with_no_limit_on_failures_the_run_goes_on_and_still_exits_2`: `max_failures` 0, then an
  `Interrupt`.
- `a_backup_that_can_not_be_saved_ends_the_run_with_3` and
  `no_rights_to_reach_units_ends_the_run_with_4`.
- `a_stop_request_lets_a_write_finish_and_starts_none`: `Interrupt` while `Writing` gives no
  `Exit`; the `Written` that follows gives `done` and then `finished`, `Exit(0)`.
- `stopping_skips_a_unit_that_was_only_read_or_planned`: no `Write` effect.
- `the_bench_says_once_that_it_is_waiting` and `the_last_line_counts_what_happened`.
- `nothing_follows_the_exit`.

Screens:
- `every_screen_line_fits_the_units_display`: over every `Screen` and every reason, each text
  is at most 20 characters, starts with a space or is empty, and uses only the font's
  characters.

Warnings, each made by the real planner on a `Session<FakeFlash>` (an FM-1 as `fm1_session` in
`src/tests.rs` makes one), never by copying the text:
- `the_changed_model_name_is_named`: `image_016(b"MiniFM_016\0")` and a package of
  `fm1_016_image()`.
- `the_other_data_layout_is_named`: `fm1_016_image()` and a package of
  `image_016_vm(b"FM-1_016\0", 0xA8000)`.
- `a_resource_left_out_is_named`: a resource with no address (the word at 0x14 is 0).
- `a_resource_over_the_units_data_is_named`: as `package_resource_over_data_warns` sets it up.
- `a_warning_without_a_name_is_unknown`, and `WARNING_CODES` does not hold `unknown`.

### Done when
The tests pass, `cargo check --all-targets` gives no new warning, `cargo test --release` is
green.

### Not in this task
The flags that set `Rules` (K5). Showing the lines on a unit (K3). Names for warnings of the
cartridge planner (K5). `plan_restore`'s and `plan_bootloader`'s warnings: the kiosk runs
neither.

### Hardware check
None.

## Task K3: The kiosk worker: what is done to one unit

### Goal
One type, `Worker`, holds a unit's `Session` and does to it what the state machine asks: plan,
write (with the recovery backup that `Session::apply` saves first, in a folder named for the
unit), and show a screen. It is generic over `Flash`, so every path is tested against
`FakeFlash`: a backup folder that can not be written, a unit pulled out in the middle of a
write, a write that does not verify.

### Read first
- `docs/roadmap/SPEC.md` (rules 1 to 3 are this task's whole point), `docs/roadmap/seams.md`
  (how a session is opened after the foundation, and the test fixtures).
- `src/ops.rs`: `Session` (its public fields `dev`, `flash`, `analysis`, `backup_dir`,
  `unit_id`, `display`, `board_override`), `Session::board`, `show_on_unit`, `apply`,
  `ensure_backup` (private: `apply` calls it before the first erase, and it fails with
  `Error::Io` before anything is erased), `recovery_path`, `Event`, `Plan`.
- `src/cli.rs` (or `src/cli/` after the foundation): `confirm_and_apply` (how the share
  written is worked out from `Event::Write`, and two closures sharing a flag through a `Cell`).
- `src/controller.rs`: `Controller::confirm` (`erase_started`: a failure before the first
  `Event::Erase` means the backup could not be saved and nothing was erased), `log_retries`.
- `src/jl.rs`: `Flash`, `Show`.
- `src/tests.rs`: `FakeFlash` (`fail_writes`, `disconnect_on_program`, `own`, `mem`,
  `programmed`) and `manual_export_cannot_be_the_only_backup_when_the_session_is_lost`.
- `src/kiosk/machine.rs`, `src/kiosk/screen.rs`, `src/kiosk/warnings.rs` (K1, K2).

### Behaviour
In `src/kiosk/worker.rs`:

```rust
/// Plans this run's job onto a unit: `plan_firmware`, or the cartridge planner.
pub type Planner<F> = dyn Fn(&Session<F>) -> Result<Plan, Error> + Send + Sync;

/// What a worker says while it writes, besides its result.
pub enum Tell {
    Log(String),
    /// The recovery backup is saved and synced: sent at the first `Event::Erase`.
    BackedUp { folder: String, sha256: String },
    /// The share of the plan written, at each new ten.
    Progress(u8),
}

pub struct Worker<F: Flash> { /* path, session, the plan it made */ }

impl<F: Flash> Worker<F> {
    pub fn new(path: &str, session: Session<F>, root: &Path) -> Worker<F>;
    pub fn facts(&self) -> UnitFacts;
    pub fn plan(&mut self, planner: &Planner<F>) -> Input;
    pub fn write(&mut self, tell: &mut dyn FnMut(Tell)) -> Input;
    pub fn show(&mut self, screen: &Screen);
}

/// `<root>/kiosk/<unit id>`, or for a unit without an ID
/// `<root>/kiosk/no-id-<first 16 hex digits of the image's SHA-256>`.
pub fn unit_folder(root: &Path, unit: Option<&str>, image: &[u8]) -> PathBuf;
```

- `new`: sets `session.backup_dir = unit_folder(root, session.unit_id, &session.flash)`, calls
  `session.show_on_unit()`, then `show(&Screen::Checking)`. It never sets `board_override`.
  The folder is what lets a backup be matched to its unit afterwards: the file's own name is
  still `Session::backup_stem`'s, and the `.json` beside it still holds the unit ID.
- `facts`: `unit` from `session.unit_id`, `board` from `session.board()` (its `key`), `model`
  from `analysis.model_text()`, `certain` from `analysis.certain`, `firmware` from
  `analysis.firmware_text`, `screen` from `session.display`.
- `plan`: calls the planner. `Ok(plan)`: keeps it and returns `Input::Planned` with the title,
  `plan.sectors.len()` and each warning with `warnings::warning_code` of its text.
  `Err(e)`: `Input::PlanRefused` with `e.to_string()`.
- `write`: applies the kept plan with `Session::apply`, and only with it. Before the call it
  works out the SHA-256 of `session.flash` (hex, with `sha2`, as `ops.rs` does). During it:
  every log line of `apply` goes out as `Tell::Log`; the first `Event::Erase` sends
  `Tell::BackedUp` (by then `ensure_backup` has returned, so the pair is on disk in the unit's
  folder); `Event::Write` sends `Tell::Progress` when the share crosses a ten. After it:
  - `Ok`: `Input::Written` with the sector count, `recovery_path()` and the SHA-256.
  - `Err` and no `Event::Erase` was seen: `Input::BackupFailed` with the error's text. Nothing
    was erased: the only step of `apply` before the first erase is the backup.
  - `Err` after an `Event::Erase`: `Input::WriteFailed`, `usb` true for `Error::Usb`, with
    `recovery_path()` and the SHA-256.
  Then, if `session.dev.retries()` counts any, one more `Tell::Log` in the words of
  `Controller::log_retries`. A `write` with no kept plan returns
  `Input::PlanRefused` with `internal error: no plan to write`.
- `show`: nothing when `session.display` is false. Otherwise each line of
  `screen::lines(screen)` goes to `session.dev.show(Show::Text(row, &text, colour))`.
  This is the display only: `Flash::show` writes no flash.

The worker never calls `Flash::erase` or `Flash::program`, never builds a `Plan` itself, and
never retries a failed write: what failed is reported, with its backup.

If lane V is built when this task is (`src/preflight.rs` has `Report::for_plan`), `write` calls
`preflight::Report::for_plan(&session, &plan).allow()?` before `Session::apply`; a refusal is
`Input::PlanRefused` with its words and nothing is written. If it is not, lane V adds the call.

For the tests add `src/kiosk/fake.rs` (`#[cfg(test)]` only): `FakeUnit`, a `Flash` that wraps a
`FakeFlash`, passes every method on, keeps the `Show::Text` lines it was sent (row and text)
behind an `Arc<Mutex<..>>` the test holds, and sets a shared flag when it is dropped (K4 uses
that as "unplugged"). Declare `worker` and `fake` in the room file as `#[cfg(test)]` modules.

### Files
- Added: `src/kiosk/worker.rs`, `src/kiosk/fake.rs`.
- Changed: the kiosk room file (two `mod` lines).
- Not touched: `src/ops.rs`, `src/jl.rs`, `src/tests.rs` beyond what K2 allowed, `Cargo.toml`.

### Tests first
All on synthetic images (`image_016`, `package` from `src/tests.rs`), in temporary folders.
- `a_unit_gets_a_backup_folder_of_its_own`: with an ID, and the `no-id-` form without.
- `the_backup_is_in_the_units_folder_before_the_first_erase`: when `Tell::BackedUp` arrives,
  the folder holds one `.bin` equal to the image as read and its `.json`, and the SHA-256 told
  is that image's.
- `a_backup_folder_that_can_not_be_written_leaves_the_unit_untouched`: the unit's folder path
  is taken by a file; `write` returns `BackupFailed`, `FakeFlash::programmed` is 0 and `mem`
  is the image as read.
- `a_write_ends_written_with_its_backup_and_its_count`: the unit then holds the package, and
  the backup restores (`check_backup_file` passes on it).
- `a_unit_pulled_out_mid_write_is_a_failed_write_that_names_its_backup`:
  `disconnect_on_program`; `WriteFailed` with `usb` true and a backup file that exists.
- `a_write_that_does_not_verify_is_a_failed_write`: `fail_writes = usize::MAX`; `usb` false.
- `a_plan_carries_the_names_of_its_warnings` and
  `a_package_for_another_model_is_the_planners_refusal`.
- `a_unit_that_is_only_planned_gets_no_file`: after `new` and `plan`, with `write` not
  called, the unit's folder does not exist.
- `screens_reach_only_a_unit_whose_display_is_known`: a certain FM-1 records the `Checking`
  lines and then the `Done` lines; a unit whose model is not certain (the FM-1 image on
  `FakeFlash`'s default flash chip) records none.
- `the_kiosk_never_overrides_the_model`.

### Done when
The tests pass, `cargo check --all-targets` gives no new warning, `cargo test --release` is
green, and a search of `src/kiosk/` finds no `.erase(` and no `.program(` outside `fake.rs`.

### Not in this task
Opening a real unit (K5). Threads (K4). A backup for a unit that is not written: such a unit
keeps what it has, and the foundation's snapshot hook has recorded its image as first read.
Trying a failed write again, or restoring the backup by itself: the operator does that, with
the path the `failed` line gives.

### Hardware check
None here: nothing reaches a unit until K5 wires the command. K5's list covers what this task
built.

## Task K4: The kiosk loop: a worker thread per unit, the lines and the log file

### Goal
`kiosk::run` joins the pieces: it scans for units, feeds the state machine, runs each unit's
worker on a thread of its own, and writes every line to standard output and to a log file. It
works over a `Dock` (where units come from), so the whole loop is tested start to finish with
`FakeFlash` units: one unit, a refused one then a good one, two at once, a unit pulled out
mid-write, a stop request during a write.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`.
- `src/kiosk/machine.rs`, `src/kiosk/worker.rs`, `src/kiosk/fake.rs` (K1 to K3).
- `src/windows_helper.rs` and `src/macos.rs`: the `HELPER` static, `open`, `execute`, `close`,
  and the helper's own loop (`scsi_helper`, `usb_helper`): it holds one unit, and `OPEN` drops
  the one it had. `Device::Helper` (in `src/scsi.rs` and `src/macos.rs`) has no identity: its
  commands go to whatever the helper has open. This is why `Close` below is done at once.
- `src/controller.rs`: `Controller::scan_loop` (the scan) and `check_sg_driver`.
- `src/ops.rs`: `create_dirs`.

### Behaviour
In `src/kiosk/run.rs`:

```rust
/// Where units come from.
pub trait Dock: Send + Sync + 'static {
    type Flash: Flash + 'static;
    /// The paths of the units in download mode now.
    fn present(&self) -> Vec<String>;
    /// Opens the unit: starts the loader and reads the flash.
    fn open(&self, path: &str, backup_dir: &Path, log: &mut dyn FnMut(String))
        -> Result<Session<Self::Flash>, Error>;
    /// Units this system can have open at once.
    fn limit(&self) -> usize;
    /// What keeps units from being seen, if anything.
    fn problem(&self) -> Option<String> { None }
}

pub struct Setup<D: Dock> {
    pub dock: Arc<D>,
    pub planner: Arc<Planner<D::Flash>>,
    pub rules: Rules,
    pub backup_root: PathBuf,
    pub scan: Duration,
    pub stop: Arc<AtomicBool>,
}

/// Runs until the bench says `Exit`; returns its code.
pub fn run<D: Dock>(setup: Setup<D>, sink: &mut Sink) -> i32;
```

- `rules.parallel` is cut to `dock.limit()` before the bench is made, whatever was asked.
- The loop owns the `Bench` and a channel that workers send to. Each turn it waits on the
  channel until the next scan is due (a deadline, so a stream of progress messages can not
  starve the scan), then: if `stop` is set and not yet passed on, `step(Input::Interrupt)`,
  once; if a scan is due, `step(Input::Present(dock.present()))` and the next is due `scan`
  later; a message from a worker is either an `Input` for `step` or a line for the sink.
- Effects, in the order `step` gives them:
  - `Open(path)`: starts that unit's thread. It calls `dock.open` (its log lines go out as
    `{"event":"log","path","text"}`), sends `Input::OpenFailed` (`rights` true for
    `Error::Usb(ScsiError::NeedsAdmin(_))`) and ends, or makes a `Worker` with
    `setup.backup_root`, sends `Input::Opened` with its facts, and then serves tasks.
  - `Plan`, `Write`, `Show`: sent to that unit's thread as tasks; the results of `plan` and
    `write` come back as inputs. While writing, `Tell::Log` becomes a `log` line,
    `Tell::BackedUp` becomes `{"event":"backed_up","path","folder","sha256"}`, and
    `Tell::Progress` becomes `{"event":"progress","path","percent"}`.
  - `Close(path)`: the thread is told to end and the loop joins it before it does anything
    else, so the `Session` is dropped before any later `Open`. Where the system reaches
    units through one helper, opening the next unit before the last is closed would have the
    helper close the wrong one.
  - `Say(line)`: to the sink. `Exit(code)`: join every thread and return the code.
- `dock.problem()`: when it turns from `None` to `Some(text)`, one line
  `{"event":"blocked","text"}`.
- A plan is only ever applied by the worker that holds the `Session` it was made from. The
  loop never opens a path again for a plan made before, so a plan made from one unit's image
  can not reach another unit, also when a path is used again by the next unit plugged in.

In `src/kiosk/sink.rs`:

```rust
pub struct Sink { /* the output, the log file, the line number */ }
impl Sink {
    /// `log`: appended to, made with its folders (`ops::create_dirs`) if missing.
    pub fn new(out: Box<dyn Write + Send>, log: Option<&Path>) -> Result<Sink, Error>;
    pub fn say(&mut self, line: Value);
}
```

`say` adds `"seq"` (from 1) and `"time"` (local, `%Y-%m-%dT%H:%M:%S%:z`, with `chrono` as
elsewhere), writes the object as one line of JSON to the output and flushes it, then appends the
same line to the log file and syncs it (`sync_data`), every line: a line about a backup is on
disk before the erase that follows it. A failure to write the output is ignored: a reader of
the lines going away must never end the kiosk in the middle of a write, which is why nothing
in the kiosk uses `println!` or `eprintln!` once the run has started (they panic when the pipe
is closed, and a release build aborts on a panic). A failure to write the log: one line
`{"event":"log_failed","text"}` to the output, and the log is written no more; the run goes on.
A log that can not be opened is `Error::Io("cannot open the log <file>: <e>")` from `new`.

For the tests add to `src/kiosk/fake.rs` a `FakeDock`: units added with a path, a `FakeFlash`
and "appears once this many units have been closed"; a unit is present from then until its
`FakeUnit` is dropped; it counts how many are open at once and keeps the most; `limit` is set
by the test. So tests sequence units with no sleeps. `FakeUnit` gains a hook the test can set,
run at its first `program`. A unit of another model that is certain, for the tests: any image
with `b"trimdat\0"` at 0xC1224 on `FakeFlash`'s default flash chip is an SMK-37 (see
`factory_data_is_kept_whatever_the_model` in `src/tests.rs`). Declare `run` and `sink` as
`#[cfg(test)]` modules in the room file, until K5.

### Files
- Added: `src/kiosk/run.rs`, `src/kiosk/sink.rs`.
- Changed: `src/kiosk/fake.rs` (`FakeDock`), the kiosk room file (two `mod` lines).
- Not touched: `src/scsi.rs`, `src/windows_helper.rs`, `src/macos.rs`, `src/ops.rs`,
  `src/controller.rs`, `Cargo.toml`.

### Tests first
Each runs `run` with a `FakeDock`, a planner that is `plan_firmware` on a synthetic package, a
scan of a few milliseconds, and a sink whose output the test reads back as JSON lines.
- `one_unit_start_to_finish`: `count` 1; the lines for the unit come in the order `arrived`,
  `read`, `planned`, `writing`, `backed_up`, `done`; the last line is `finished` with exit 0;
  the unit holds the package; its backup is in its own folder.
- `a_refused_unit_is_untouched_and_the_next_is_taken`: a unit of the wrong model, then a good
  one: the first's memory is as it was and it was sent the `Refused` screen.
- `two_units_at_once_each_get_their_own_plan`: `limit` 2, `parallel` 2, two FM-1 units with
  different images and IDs: each ends holding its own target, each backup is in its own
  folder, and the most open at once was 2.
- `a_dock_that_holds_one_unit_never_has_two_open`: `limit` 1 and `parallel` 2 asked, two
  units present: both are done and the most open at once was 1.
- `a_unit_pulled_out_mid_write_fails_and_ends_the_run`: `max_failures` 1: a `failed` line
  whose `backup` is a file that exists, then `finished` with exit 2.
- `a_stop_request_waits_for_the_write`: `stop` is set from the fake unit's first `program`;
  `done` still comes, then `stopping` with `signal`, and the unit holds the package.
- `every_line_has_its_number_and_time_and_is_in_the_log_too`.
- `an_output_that_is_gone_does_not_end_the_run` and `a_log_that_can_not_be_opened_is_said`.

### Done when
The tests pass, `cargo check --all-targets` gives no new warning, `cargo test --release` is
green, and no test waits on a fixed sleep longer than the scan.

### Not in this task
The real dock, the flags, the signals (K5). Sending the soft key or restarting a unit: not in
this lane. A unit swapped for another between two scans is not noticed (both would have to
happen within one scan): nothing can be written wrongly by that (see the last point of the
loop), the new unit is only left waiting until it is plugged in again; `docs/kiosk.md` says so.

### Hardware check
None here: nothing reaches a unit until K5 wires the command. K5's list covers what this task
built.

## Task K5: The `kiosk` command: its flags, its two jobs, the real units, a clean stop

### Goal
`m-flasher kiosk --firmware PACKAGE.fwsc` and `m-flasher kiosk --cartridge NAME` exist: the
flags are checked before any unit is touched, the run is started on real units through
`find_devices` and `Session::open`, a stop request (Ctrl-C, `systemctl stop`) lets the unit
being written finish, and the exit code says how the run ended. Several units at once are
allowed where that is safe today, on Linux, and refused elsewhere with the reason.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`: how a command is added to the table, how it
  gets its arguments and the options the table already parses, how it returns an exit code,
  how a unit is opened into a `Session` with the snapshot hook, and lane C's planner.
- `src/kiosk/` (K1 to K4), all of it.
- `src/cli.rs` (or `src/cli/`): `main` (the option loop and its refusal texts), `run` (exit 0
  or 1, `Refused: ` on standard error), `default_backup_dir`, `pick_device`.
- `src/scsi.rs`: `find_devices` on each system, `Device::open`, `needs_sg_driver`,
  `SG_DRIVER`. `src/jl.rs`: `Connection::start`. `src/ops.rs`: `Session::open`,
  `plan_firmware`, `create_dirs`. `src/formats.rs`: `Package::parse`, `Package::model`.
  `src/boards.rs`: `BOARDS`, `Board::models`.
- `src/windows_helper.rs`, `src/macos.rs`: `Helper::start` (when the system asks for rights:
  at the first `Device::open`, not at start) and the comment at the top of `macos.rs` (a root
  process may use the unit only when it descends from a process of the user's: not a
  background job, not over SSH).
- Lane C's module: how a cartridge is loaded by name and planned onto a session.

### Behaviour
**Flags** (`src/kiosk/options.rs`, `pub fn parse(args: &[String]) -> Result<Options, Error>`):

```text
m-flasher kiosk (--firmware PACKAGE.fwsc | --cartridge NAME) (--yes | --dry-run)
                [--model fm1|smk37]... [--allow-warning NAME]... [--count N]
                [--max-failures N] [--again] [--parallel N] [--backup-dir DIR] [--log FILE]
```

Where the command table already parses a flag of the same name (`--backup-dir`, `--yes`,
`--json`), take its value from the table as `seams.md` says and do not parse it twice. The
kiosk's standard output is always JSON lines: `--json` changes nothing. Refusals, each an
`Error::Refused` before anything else happens:

| when | text |
| --- | --- |
| neither or both jobs | `kiosk needs one of --firmware PACKAGE.fwsc or --cartridge NAME` |
| neither `--yes` nor `--dry-run` | `the kiosk writes every unit that arrives without asking: pass --yes to say so, or --dry-run to see what it would do` |
| `--model X` not a board key | `unknown model X: fm1 or smk37` |
| `--allow-warning unknown` | `--allow-warning unknown: a warning the kiosk has no name for is never written past` |
| `--allow-warning X` not in `WARNING_CODES` | `--allow-warning X: not a warning's name; the names: <WARNING_CODES joined with ", ">` |
| `--count` not a number from 1 | `--count: a number from 1` |
| `--max-failures` not a number | `--max-failures: a number, 0 for no limit` |
| `--parallel` not 1 to 4 | `--parallel: 1 to 4` |
| `--parallel` above 1 off Linux | `--parallel is for Linux: on this system M-Flasher reaches a unit through one administrator helper, which holds one unit at a time` |
| an option not listed | `unknown option X` and the usage |

Defaults: `--max-failures 1`, `--parallel 1`, no count, `--backup-dir` `default_backup_dir()`,
no log file. With both `--yes` and `--dry-run` it is a dry run. The flags fill `Rules` one for
one (`--model` gives `models`, `--allow-warning` gives `allow`). The system test is a function
of the system's name (`std::env::consts::OS`), so it is tested on any system.

**Jobs** (`src/kiosk/job.rs`):

```rust
pub enum Job { Firmware { name: String, raw: Vec<u8> }, Cartridge { /* name, lane C's cartridge */ } }
impl Job {
    pub fn firmware(path: &Path) -> Result<Job, Error>;
    pub fn cartridge(name: &str) -> Result<Job, Error>;
    pub fn kind(&self) -> &'static str;        // "firmware" | "cartridge"
    pub fn name(&self) -> &str;                // the package identity, or the cartridge's name
    pub fn fits(&self) -> Vec<&'static str>;   // board keys
    pub fn plan<F: Flash>(&self, s: &Session<F>) -> Result<Plan, Error>;
}
```

- `firmware`: reads the file (`Error::Io("cannot read <path>: <e>")`), parses it once with
  `Package::parse` (its error refused as is), `name` is the identity, `fits` the boards whose
  `models` hold `Package::model()`; none: refused, `the package is for the <model>, a model
  this M-Flasher does not know`. `plan` is `s.plan_firmware(&raw)`.
- `cartridge`: loads the cartridge by name through lane C's module, with lane C's refusal
  when there is none. `plan` is lane C's planner for putting a cartridge on a unit, and
  nothing else of lane C: the kiosk never ejects, so a stranger's unit never changes the
  shelf (the unit's old data is in its recovery backup). If lane C offers the insert only
  together with an eject, do not call it: stop and report. The planner is
  `Session::plan_cartridge(&cart, &kept)` (C2): `plan` calls `s.save_backup(None)`, then
  `cart::plan::kept_in_backup(s, &path)`, then `plan_cartridge`. For each warning lane C's planner
  can give (read it), add a name to `warnings::warning_code` and `WARNING_CODES`, with a test
  that makes the warning with that planner.
- `--model` can only narrow: one not in `fits` is refused, `--model X: <job name> is for
  <fits joined with ", ">`. Without `--model`, `Rules::models` is `fits`.

**Start**, in this order, each failure a refusal with exit 1 and no unit touched. Steps 1 to 3
are one function, `kiosk::prepare`, that returns the job, the rules, the backup folder and the
sink, and never names `find_devices`, `UsbDock` or a `Device`: the dock is made only after it
has returned `Ok`, so a refused start can not have looked for a unit, and the tests call it.
1. Parse the flags, load the job, check the models.
2. The backup folder: `create_dirs(<backup-dir>/kiosk)`, then make and remove a file in it.
   Failure: `cannot write to the backup folder <dir>: <e>. The kiosk saves a unit's backup
   there before it writes to it, so it does not start`.
3. The sink, with the log file.
4. Signals (below), before any thread is started.
5. The first line: `{"event":"started","version","job":{"kind","name"},"models","allow",
   "dry_run","again","count","max_failures","parallel","backup_dir","log","system"}`. On
   Windows and macOS one more, `{"event":"note","text"}`: Windows: `Windows asks for
   administrator rights when the first unit arrives, unless M-Flasher was started from an
   administrator prompt. The kiosk stops if that is refused.` macOS: `macOS asks for an
   administrator's password when the first unit arrives, unless M-Flasher runs under sudo
   from Terminal, and once whether M-Flasher may use the removable volume. It can not ask
   over SSH or as a background job. The kiosk stops if that is refused.`
6. `kiosk::run` with a scan of 500 ms. Its code is the command's exit code:

| code | the run |
| --- | --- |
| 0 | ended as asked (the count, or a stop request) and no unit failed |
| 1 | did not start |
| 2 | a unit was left partly written (a `failed` line names its backup) |
| 3 | stopped because a unit's backup could not be saved; that unit was not written |
| 4 | stopped because the system gave no rights to reach units |

If the table can only return 0 or 1, the command flushes the sink and calls
`std::process::exit(code)` itself for 2 to 4.

**The real dock** (`src/kiosk/usb_dock.rs`, `UsbDock`): `present` is the paths of
`find_devices()`; `open` is what the other commands do (`Device::open`, `Connection::start`,
`Session::open`), then `cli::unit::attach(&mut s, None, Recorder::standard(|m| eprintln!("{m}")))`,
without which `Session::open` leaves no recorder and nothing is recorded as first read; `limit` is 4 on Linux and 1 everywhere else; `problem` is `SG_DRIVER` when
`needs_sg_driver()`. Nothing in it can be tested without a unit: keep it to those calls.

Why `limit` is 1 off Linux, to be kept as the comment on it: on Windows without administrator
rights and on macOS without root, every `Device` is `Device::Helper`, which has no identity:
the one helper process holds one unit, `OPEN` makes it drop that unit for the next, and every
command goes to the unit it has. Two such devices alive at once would both write to the unit
opened last. Nothing does that today (`Controller::scan_loop` connects only when exactly one
unit is present; the command line opens one). On Linux each unit is its own `/dev/sgN`, opened
by its own `Device`, and neither `Connection` nor `Session` shares anything.

**A clean stop** (`src/kiosk/signals.rs`, `pub fn install(stop: Arc<AtomicBool>)`):
- Linux and macOS (`#[cfg(any(target_os = "linux", target_os = "macos"))]`, where `libc` is a
  dependency): block SIGINT, SIGTERM and SIGHUP in this thread with `pthread_sigmask` before
  any other thread exists (threads started later inherit it), then start a thread that waits
  with `sigwait` and sets `stop` each time. No signal handler runs and no transfer to a unit
  is ever interrupted by a signal. This code is not compiled on a Windows machine: keep it
  to those few calls, and say in your report that CI's Linux and macOS jobs are its first
  compile.
- Windows: `SetConsoleCtrlHandler` (`windows_sys::Win32::System::Console`, already a feature
  of the dependency) with a handler that sets `stop` and returns 1.
- Other systems: nothing.
A second request changes nothing: a write is never cut short by the kiosk.

**Wiring.** Fill the `kiosk` command in the foundation's table with the usage above. In the
kiosk room file take `#[cfg(test)]` off every `mod` line except `fake`. Anything then used by
tests only moves under `#[cfg(test)]`; no `#[allow(` is added.

Append the lines under "Hardware check" to `docs/roadmap/hardware-checklist.md`, under a
heading `## K: kiosk` (make the heading, or the file, if it is not there).

### Files
- Added: `src/kiosk/options.rs`, `src/kiosk/job.rs`, `src/kiosk/usb_dock.rs`,
  `src/kiosk/signals.rs`.
- Changed: the `kiosk` command file of the foundation's table (`src/cli/kiosk.rs`, or as
  `seams.md` names it), the kiosk room file, `src/kiosk/warnings.rs` (names for lane C's
  warnings, if it has any), `docs/roadmap/hardware-checklist.md`.
- Not touched: `src/scsi.rs`, `src/windows_helper.rs`, `src/macos.rs`, `src/ops.rs`,
  `src/controller.rs`, `src/main.rs`, the command table itself, lane C's files, `Cargo.toml`.

### Tests first
- `the_kiosk_needs_one_job_and_a_yes_or_a_dry_run`.
- `flags_are_bounded`: the count, the failures, `--parallel` 0 and 5, an unknown model, an
  unknown option.
- `only_a_named_warning_can_be_allowed`: `unknown` and a made-up name are refused, each of
  `WARNING_CODES` is taken.
- `several_at_once_is_refused_where_one_helper_holds_one_unit`: the check with `"windows"`
  and `"macos"` refuses 2, with `"linux"` takes 4.
- `a_firmware_job_plans_with_plan_firmware`: a synthetic package in a temporary file; `fits`
  is `["fm1"]`; `plan` on a `Session<FakeFlash>` gives the sectors `plan_firmware` gives.
- `a_file_that_is_no_package_stops_the_start` and
  `models_can_only_narrow_what_the_job_fits`, both through `prepare`.
- `a_cartridge_job_plans_with_lane_cs_planner_and_changes_no_shelf`: a cartridge made as lane
  C's own tests make one, in a temporary shelf: the plan is lane C's, and the shelf's files
  are byte for byte as before.
- `a_cartridge_that_is_not_there_stops_the_start`.
- `a_backup_folder_that_can_not_be_written_stops_the_start`.
- `the_first_line_says_the_job_and_the_rules`.

### Done when
The tests pass; `cargo check --all-targets` gives no new warning with every kiosk module now
compiled outside tests; `cargo test --release` is green; and reading the command's function
shows three steps (`prepare`, the dock and the signals, `run`) with nothing that reaches a
unit before `prepare` has returned `Ok`. The built program's `kiosk` command is not run by any
seat, not even with no job: only the developer runs it.

### Not in this task
Sending the soft key to a running unit, and restarting a unit when it is done (see Questions).
Several at once on Windows and macOS: it needs the helper's protocol to name the unit in
every request (`windows_helper.rs`, `macos.rs`, `Device::Helper`), administrator code only a
machine with units can prove; it is the developer's ruling. A `kiosk` page in the window (K6).
Asking for rights at start instead of at the first unit: the helper is started only by a
`Device::open` of a unit that is there.

### Hardware check
For `docs/roadmap/hardware-checklist.md`. On Linux, with one FM-1 and its own firmware's
package unless said otherwise:
- `m-flasher kiosk --firmware <the firmware it runs>.fwsc --dry-run`, the unit put in
  download mode: lines `arrived`, `read`, `planned`, `skipped` (`nothing-to-do`); the unit
  shows KIOSK, ALREADY HOLDS THIS, NOT CHANGED, UNPLUG. Unplug it: `left`, then `waiting`.
- The same with another firmware's package: `skipped` (`dry-run`); the unit shows DRY RUN and
  WOULD WRITE with a number; `m-flasher info` afterwards shows the firmware unchanged.
- `--yes --count 1` with that package: the unit shows the write and its bar, then
  DONE - VERIFIED, KIOSK: DONE, UNPLUG THEN OFF/ON; the command exits 0; the backup is in
  `<backups>/kiosk/<unit id>/`; switched off and on, the unit starts the new firmware.
  `m-flasher restore` of that backup brings the old one back.
- Without `--count`: after DONE, plug the same unit in again: `skipped` (`already-done`),
  the unit shows ALREADY DONE.
- Pull the cable in the middle of a write: a `failed` line with the backup's path, exit 2.
  Put the unit back in download mode: `m-flasher restore <that backup>` repairs it.
- Ctrl-C in the middle of a write: the write finishes, `done` comes, exit 0.
- A unit that brings a warning (a MiniFM package on an FM-1 gives `model-name`): `refused`
  (`warning`), the unit shows PLAN HAS A WARNING and NOT CHANGED; with
  `--allow-warning model-name` it is written.
- With an SMK-37 at hand, in a run for the FM-1: `refused` (`wrong-model`), WRONG MODEL.
- `--backup-dir` on a folder made read-only: the kiosk does not start. Made read-only after
  the start: `refused` (`backup-not-saved`), the unit unchanged (`m-flasher info`), exit 3.
- Unplug a finished unit and plug another in as fast as you can: the second is noticed.
- With two units and `--parallel 2`: both are written; each backup is in its own folder;
  `m-flasher info` on each shows the new firmware and its own unit ID as before. Until this
  line is walked, `docs/kiosk.md` says several at once has not been tried on units.
- `--cartridge NAME` with a cartridge of the unit's own: the firmware and its data are on
  the unit after, the bootloader and factory data as before (compare two backups).
- Windows, from a normal prompt (`start /wait M-Flasher.exe kiosk ...`): one question for
  administrator rights when the first unit arrives, none for the second unit. Answer no:
  exit 4. From an administrator prompt: no question. Ctrl-C during a write: note whether the
  write finishes (not known: the program has no console of its own). `--parallel 2`: refused.
- macOS, from Terminal: the password dialog at the first unit, none at the second; refused:
  exit 4. Under `sudo` from Terminal: no dialog.

## Task K6: The kiosk on a Raspberry Pi: the page, the service file, the packages

### Goal
`docs/kiosk.md` tells an operator how to run the kiosk, what they will see and what it will
never do, and walks through setting it up on a Raspberry Pi as a service that starts with the
Pi. The service file and the udev rule it needs are in `linux/` and travel in the `.deb` and
`.rpm` as examples. The kiosk is Linux-first, and the page says so.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md` (the data folder; whether the kiosk has a
  page in the window).
- `src/kiosk/` (K1 to K5): the flags and refusals in `options.rs`, the lines in `machine.rs`
  and `run.rs`, the screens in `screen.rs`, the names in `warnings.rs`, the exit codes.
- `docs/usage.md` (its tone, "Installing", "Download mode", "Command line"), `docs/safety.md`.
- `linux/70-m-flasher.rules` (its `uaccess` tag gives the unit to the user logged in at the
  computer: a service has no such user), `linux/README.txt`, `linux/package/nfpm.yaml` (how
  `README.md` is listed twice, plainly for the deb and as `type: doc` for the rpm),
  `linux/package/test-install.sh`, `linux/package/m-flasher.1`, `linux/package/modules-load.conf`.
- `.github/workflows/build.yml`: the `linux` job builds `m-flasher_<version>_arm64.deb` on
  `ubuntu-22.04-arm` (glibc 2.35 and newer). It is read, never changed.
- `src/macos.rs` (the comment at its top) and `src/windows_helper.rs` (its top) for what the
  page says of those systems.

### Behaviour
**`linux/71-m-flasher-kiosk.rules`** (new; `70-m-flasher.rules` is not changed):

```text
# The M-Flasher kiosk as a service (docs/kiosk.md). 70-m-flasher.rules gives a unit in
# download mode to the user logged in at the computer; a service has none, so this gives it
# to the group the service runs in. Make the user first (docs/kiosk.md), then:
#   sudo cp 71-m-flasher-kiosk.rules /etc/udev/rules.d/ && sudo udevadm control --reload
SUBSYSTEM=="scsi_generic", ATTRS{idVendor}=="4c4a", ATTRS{idProduct}=="8057", GROUP="m-flasher", MODE="0660"
```

**`linux/m-flasher-kiosk.service`** (new):

```ini
# The M-Flasher kiosk: writes one firmware package to every unit that arrives in download
# mode. Read docs/kiosk.md first. Copy to /etc/systemd/system/ and edit ExecStart.
[Unit]
Description=M-Flasher kiosk (writes a firmware package to every FM-1 or SMK-37 connected)
Documentation=man:m-flasher(1)

[Service]
User=m-flasher
Group=m-flasher
StateDirectory=m-flasher
Environment=HOME=/var/lib/m-flasher
ExecStart=/usr/bin/m-flasher kiosk --firmware /etc/m-flasher/kiosk.fwsc --yes --backup-dir /var/lib/m-flasher/backups --log /var/lib/m-flasher/kiosk.jsonl
# a stop asks, and the kiosk finishes the unit it is writing: give it the time
KillSignal=SIGTERM
TimeoutStopSec=120
# every exit code of its own wants a person (docs/kiosk.md): only a crash starts it again
Restart=on-abnormal
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

Both files are written from the documentation of udev and systemd and have not been tried:
the hardware check below is their first run. Do not write that into the files; say it in
your report.

**Packages.** In `linux/package/nfpm.yaml`, list `linux/m-flasher-kiosk.service` and
`linux/71-m-flasher-kiosk.rules` under `/usr/share/doc/m-flasher/examples/`, and
`docs/kiosk.md` as `/usr/share/doc/m-flasher/kiosk.md`, each twice as `README.md` is (plain
for the deb, `type: doc` for the rpm), mode 0644. They are examples: nothing is put in
`/etc` or enabled by installing the package. In `linux/package/test-install.sh` add the two
example files to the list of files that must be in place. The workflow file is not changed,
so the tarball does not carry them: `linux/README.txt` gets one sentence saying the kiosk's
page and its two files are in the repository's `docs/kiosk.md` and `linux/` folder.

**`docs/kiosk.md`**, in the voice of `docs/usage.md`, with these sections and these facts:
1. *What it is.* One paragraph, and the warning in bold: every unit that arrives in download
   mode while the kiosk runs is written, without a question. Do not run the window or another
   M-Flasher command on units of the same computer while it runs, other than `find` and
   `download-mode`.
2. *What it will not do.* It writes only through the same plan and the same checks as the
   window. It refuses, and leaves untouched: a model that is not certain, a model the run
   does not take, a plan the planner refuses, a plan with a warning the run did not name. It
   saves the unit's recovery backup before the first erase; if that can not be saved the
   unit is not written and the run stops. It never writes a bootloader. It writes a unit once
   per run unless `--again`.
3. *Running it.* The usage; a table of the flags with their defaults; the names of the
   warnings with a line each on what they mean (from `plan_firmware`'s own words); the exit
   codes; `--dry-run` first, always.
4. *What you see.* The unit's screen for each ending (the table of `screen.rs`, as the unit
   shows it), with the note that a unit whose model is not certain can not be told on its
   screen (M-Flasher does not know where its display is wired); and the lines: one example
   of each event, and that every line has `seq` and `time`.
5. *Backups and getting a unit back.* `<backup-dir>/kiosk/<unit id>/`, the `.bin` and its
   `.json` kept together; a unit without an ID gets `no-id-<digits>` and is treated as new
   every time; `m-flasher restore FILE` with the unit in download mode; what the `failed`
   line holds; that a unit that failed and is plugged in again is taken as a new arrival, so
   the oldest backup in its folder is the one from before anything was written.
6. *Getting a unit into download mode.* As `docs/usage.md` has it. A unit with the stock
   bootloader and stock firmware can not get there from its keys: run
   `m-flasher download-mode` in another terminal (over SSH on a Pi, as a user in the `audio`
   group) while the kiosk waits; it only sends the MIDI message and looks, and opens no unit.
7. *Several at once.* Linux only, `--parallel` up to 4, each unit on a port of the computer
   itself and not through a hub (as `docs/usage.md` asks for one unit). Say plainly whether
   the hardware checklist's line for two units has been walked; until it has, the words are
   "not yet tried with more than one unit". On Windows and macOS the kiosk takes one unit at
   a time and why (one helper, one unit).
8. *Windows and macOS.* The kiosk runs there from a terminal with a person at the screen for
   the first unit. Windows: the question for administrator rights comes when the first unit
   arrives, not at start, unless started from an administrator prompt; refused, the kiosk
   stops with exit 4; start it with `start /wait` so the prompt waits for it; give `--log`.
   macOS: the password dialog and the removable-volume question at the first unit; not over
   SSH and not as a background job, as macOS lets a root process use the unit only when a
   person's own process started it; plug in one unit at a time, as a unit left waiting with
   macOS's disk driver may leave download mode after about half a minute. Neither is a
   system to leave a kiosk alone on: for that, Linux.
9. *On a Raspberry Pi.* Raspberry Pi OS 64-bit (Debian 12 or newer), a Pi 3, 4, 5 or Zero 2 W.
   The steps, each with its command:
   `sudo apt install ./m-flasher_<version>_arm64.deb` (the program, the SCSI generic driver
   at every start, the rule for a logged-in user);
   `sudo useradd --system --user-group --home-dir /var/lib/m-flasher --shell /usr/sbin/nologin m-flasher`;
   the rule from `/usr/share/doc/m-flasher/examples/` to `/etc/udev/rules.d/` and
   `sudo udevadm control --reload`;
   `sudo install -D -m 0644 YOUR.fwsc /etc/m-flasher/kiosk.fwsc`;
   a dry run by hand first:
   `sudo install -d -o m-flasher -g m-flasher /var/lib/m-flasher` and
   `sudo -u m-flasher m-flasher kiosk --firmware /etc/m-flasher/kiosk.fwsc --dry-run --backup-dir /var/lib/m-flasher/backups`
   with one unit;
   the service file to `/etc/systemd/system/`, `sudo systemctl daemon-reload`,
   `sudo systemctl enable --now m-flasher-kiosk`;
   watching: `journalctl -u m-flasher-kiosk -f -o cat`; stopping:
   `sudo systemctl stop m-flasher-kiosk` (it waits for the unit being written);
   where the backups and the log are, and to copy them off the card;
   what the operator sees with no monitor: only the unit's own screen, so the table of
   section 4 is what to print and pin up;
   after exit 2, 3 or 4 the service stays stopped until a person has looked:
   `systemctl status m-flasher-kiosk`, then `sudo systemctl start m-flasher-kiosk`.
   One line on power: how many units a Pi's ports can feed has not been measured.
10. *Limits.* A unit swapped for another within half a second may go unnoticed: plug it in
    again. The kiosk does not send the soft key and does not restart a unit when done.

**Elsewhere.** `docs/usage.md`: a short `## Kiosk` section after "Command line" (three
sentences and a link to `kiosk.md`). `linux/package/m-flasher.1`: `kiosk` in the synopsis and
under COMMANDS with its flags and exit codes. If `seams.md` lists a `kiosk` page for the
window, fill it with static text and no control: the heading `KIOSK`, the lines `The kiosk
has no window: it runs from the command line.`, `m-flasher kiosk --firmware PACKAGE.fwsc
--dry-run`, and `See docs/kiosk.md.`; if it lists none, add none.

Append the lines under "Hardware check" to `docs/roadmap/hardware-checklist.md` under
`## K: kiosk`.

### Files
- Added: `docs/kiosk.md`, `linux/m-flasher-kiosk.service`, `linux/71-m-flasher-kiosk.rules`.
- Changed: `linux/package/nfpm.yaml`, `linux/package/test-install.sh`, `linux/README.txt`,
  `linux/package/m-flasher.1`, `docs/usage.md`, `docs/roadmap/hardware-checklist.md`,
  `src/kiosk/options.rs` (the one test below, nothing else), and the kiosk page file if the
  room has one.
- Not touched: `linux/70-m-flasher.rules`, `.github/workflows/build.yml`,
  `linux/package/postinstall.sh` (the package enables nothing), any other `src/` file.

### Tests first
There is no Rust to test first, so the checks are written first as one test in
`src/kiosk/options.rs`'s tests and kept:
- `the_kiosk_page_and_service_file_say_what_the_code_does`: reads `docs/kiosk.md` and
  `linux/m-flasher-kiosk.service` from `env!("CARGO_MANIFEST_DIR")` and checks that the page
  names every flag the kiosk takes, every name in `WARNING_CODES` and every exit code 0 to 4,
  that the arguments after `kiosk` on the service file's `ExecStart` line are taken the way
  the command takes them (the table's own options, then `options::parse`) with no refusal,
  and that neither file holds an em dash.

### Done when
That test passes, `cargo test --release` is green, `sh -n linux/package/test-install.sh`
finds no syntax error, every file `nfpm.yaml` now lists exists at the path it gives, and
every command in the page's Raspberry Pi section is one a reader can paste.

### Not in this task
Enabling the service from the package, or a package of its own. A 32-bit package. A light or
a buzzer on the Pi. Changing the workflow so the tarball carries the files. A launchd or
Windows service: the page says why there is none.

### Hardware check
For `docs/roadmap/hardware-checklist.md`, on a Raspberry Pi with Raspberry Pi OS 64-bit:
- Install the arm64 `.deb` from a CI run: `m-flasher --version` answers, `/dev/sg*` appears
  when a unit in download mode is connected, and the two examples are in
  `/usr/share/doc/m-flasher/examples/`.
- Follow section 9 of `docs/kiosk.md` to the letter. After the rule and a reconnect,
  `ls -l /dev/sg*` shows the unit's node with group `m-flasher`. The dry run by hand as
  `m-flasher` reads the unit (no "no permission to open").
- Start the service: `journalctl` shows `started` and `waiting`. A unit in download mode is
  written and shows KIOSK: DONE; its backup is under `/var/lib/m-flasher/backups/kiosk/`.
- `sudo systemctl stop m-flasher-kiosk` in the middle of a write: the stop waits, the unit
  ends DONE, the journal ends with `finished`.
- Pull a unit mid-write: the service ends with exit 2 and is not started again by systemd.
- Reboot the Pi: the service is running and waiting, with nobody logged in.
- From an SSH session, `m-flasher download-mode` switches a running stock unit while the
  service waits, and the service then takes it.
- If any line of the service file or the rule had to be changed to get here, write down
  which: they were written without a Pi.

## Crates

- `serde_json` 1 (MIT OR Apache-2.0), default features, no `preserve_order`: builds the
  kiosk's JSON lines (`json!`, `Value`) and reads them back in its tests. It brings `serde`
  without derive, `itoa`, `memchr` and a float formatter: a few seconds of build and, as an
  estimate not measured here, around 100 KiB in the program. If the foundation already adds
  it for the store or the `--json` form, nothing more is asked.

No other crate: signals use `libc` (already there on Linux and macOS) and `windows-sys`
(`Win32_System_Console`, already a feature), hashing uses `sha2`, time uses `chrono`.

## Questions

1. **The soft key in the kiosk.** A unit with the stock bootloader and stock firmware reaches
   download mode only by the MIDI message, so a headless kiosk can not take it by itself.
   A `--soft-key` flag could send it to the one unit on USB MIDI when nothing is in download
   mode, once per time a unit appears on MIDI, and only with `--parallel 1`. It makes the
   kiosk write any running FM-1 that is merely plugged in. Default taken: not built; the page
   tells the operator to run `m-flasher download-mode` beside the kiosk.
2. **Restarting a unit when it is done** (`Connection::restart`). A restarted unit comes back
   on USB MIDI; with a soft key that is a bounce (download mode, "already done", restart,
   again) that only timing could break. Default taken: not built; DONE stays on the screen
   until the unit is unplugged.
3. **Several at once on Windows and macOS.** It needs the helper protocol to name a unit in
   every request (`OPEN` answering a handle, `EXECUTE` and `CLOSE` carrying it,
   `Device::Helper(handle)`), in `windows_helper.rs`, `macos.rs` and `scsi.rs`: administrator
   code no seat can run. Default taken: not changed; `--parallel` above 1 is refused there.
4. **Several at once on Linux before it was tried.** The code keeps units apart, but USB
   behaviour with two to four units on one controller is unknown, and it needs two units to
   check. Default taken: built, off unless `--parallel` is given, capped at 4, and described
   as not yet tried until the checklist line is walked. Say if it should be held back instead.
5. **Stop at the first failed write.** Default taken: `--max-failures 1`, since a failed
   write most often means a bad cable or port, which the next unit would meet too.
6. **A backup for units that are not written.** Default taken: none; the recovery backup is
   saved only ahead of a write, as today, and the snapshot hook holds every unit's image as
   first read. A flag to save a backup of every unit read would be a small addition.
7. **The service's user.** Default taken: a system user `m-flasher` and a second udev rule
   giving the unit to its group, not root, and not the `disk` group (which is every disk).
8. **Names for warnings.** The kiosk names warnings by their words, and anything it does not
   know is refused. If the pre-flight lane gives every check a stable id, the kiosk should
   use those instead: say so and K2's table becomes a mapping from ids.
9. **A unit without an ID and a cartridge job.** Such a unit can not be remembered, and a
   cartridge's data differs from what the unit saved since, so each visit writes it again.
   Default taken: allowed and said in the page.

## Needs from the foundation

- **The room.** A module `kiosk` (`src/kiosk.rs`, its files under `src/kiosk/`) that the lane adds files
  to, and a `kiosk` command in the table. The lane declares its modules `#[cfg(test)]` until
  K5 wires the command, since a module nothing calls brings dead-code warnings and
  `#[allow(` is a guarded suppression: `seams.md` should say this is the way, or give
  another.
- **The command's arguments and exit code.** The command gets its own arguments as given
  (`&[String]`), is told which options the table has already parsed (`--backup-dir`, `--yes`,
  `--json`), and can return any exit code (the kiosk uses 0 to 4). Without the last, K5 calls
  `std::process::exit` itself.
- **No page.** The kiosk has no window. If every room gets a page, K6 fills it with four
  lines of static text; better that the list of pages can do without one.
- **Opening a unit.** One function that opens the unit at a path into a `Session` with the
  snapshot hook attached (today `Device::open`, `Connection::start`, `Session::open`, written
  out in both `cli.rs` and `controller.rs`), and the same for a `Session<FakeFlash>` in tests.
- **The store from several threads.** With `--parallel`, several sessions in one process
  record snapshots at once. The store and the hook must be safe for that, and a store that
  can not be written must stay a log line and never an error from `Session::open` or `apply`.
- **The data folder under a service.** It should follow `HOME` (the service sets
  `HOME=/var/lib/m-flasher`) or take a flag or variable that `seams.md` names, so the store
  lands in the service's state folder.
- **Test fixtures.** `image_016`, `image_016_vm`, `image_016_with`, `fm1_016_image`,
  `package`, `package_with`, `own` and `fm1_session` of `src/tests.rs` made `pub(crate)`:
  every lane needs a synthetic image and package. Otherwise K2 makes exactly those visible.
- **`serde_json`** (see Crates).
- **`default_backup_dir`** stays callable from the lane after `cli.rs` is split.

### From lane C (cartridges)

- A way to load a cartridge by name with no unit connected, refusing in words when there is
  none of that name, giving a type that is `Send + Sync`, with its name and the package
  identity of its firmware (for the models the run takes).
- A planner `fn(&Session<F>, &Cartridge) -> Result<Plan, Error>` for any `F: Flash` that
  only plans: no eject, no write to the shelf, nothing kept between calls.
- The words of every warning that planner can give, kept stable, so K5 can name them.
- A title for that plan that `Session::apply` shows rightly on the unit: `apply` puts
  ` BOOTLOADER` on the unit's screen for any plan whose title starts with neither
  `Install firmware` nor `Restore`.

## Task L1: One watch round: plan, guard, write

### Goal
The middle of `watch`, with no loop and no device code: given an open `Session` and the bytes of
a package, do one round (plan it, check it, write only what differs) and say exactly what state
the unit is left in. With it, the small state machine that says when a file has stopped
changing. The loop (L2) and the MCP server's write (L6) both call these, so the lane has one
guarded way to write.

### Read first
- `docs/roadmap/SPEC.md` (the rules) and `docs/roadmap/seams.md` (where lane L's rooms are).
- `src/ops.rs`: `Session::plan_firmware` (what it refuses and warns about; it keeps
  `0..BOOT_AREA` and refuses a package that reaches `factory_ranges`), `Session::apply` (the
  recovery backup from `ensure_backup` before the first erase, `Event`, `mark_partial`,
  `refresh_after_write`, the "does not read back as written" refusal), `Plan` (`sectors`,
  `warnings`), `Session::recovery_path`, `Session::board`, `Error`.
- `src/boards.rs`: `Analysis` (`certain`, `app_status`, `model_text`), `factory_ranges`,
  `FLASH_SIZE`. `src/formats.rs`: `AppStatus`, `BOOT_AREA`, `SECTOR`.
- `src/controller.rs`, `Controller::confirm`: how it tells "no sector was erased" from a part
  write, with `erase_started` set on `Event::Erase`.
- `src/tests.rs`: `FakeFlash` (`fail_writes`, `own`, `programmed`, `mem`), and the helpers
  `fm1_016_image`, `image_016`, `package`, `own`, `session_with`, `fm1_session`.

### Behaviour
Paths: this lane's two module rooms are `src/watch.rs` and `src/mcp.rs`, with their files under
`src/watch/` and `src/mcp/`.

`src/watch/settle.rs`:

```rust
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Stamp { pub modified: std::time::SystemTime, pub len: u64 }

pub struct Settle { /* the stamp last seen, since when, the stamp last reported */ }
impl Settle {
    pub fn new(first: Option<Stamp>, fire_first: bool) -> Settle;
    pub fn poll(&mut self, stamp: Option<Stamp>, now: Duration, quiet: Duration) -> bool;
}
```

- `poll` is given the file's stamp now (`None`: no file) and the time since the watch began. It
  returns true once per new state of the file: the file is there, its stamp is not the one last
  reported, and the stamp has been the same for at least `quiet`.
- A stamp that differs from the one given on the previous call (changed, appeared, gone)
  restarts the wait and returns false. `None` never reports.
- `new(first, false)` counts `first` as reported: the file as it is when watching begins causes
  nothing. `new(first, true)` reports it once it has been quiet (for `--now`).

`src/watch/round.rs`:

```rust
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Outcome { Written, Unchanged, Held, Refused, Failed }
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum State { Untouched, Verified, Partial }

pub struct Round {
    pub outcome: Outcome,
    pub state: State,
    pub sectors: usize,            // written and verified; 0 unless Written
    pub warnings: Vec<String>,     // the plan's, whenever a plan was made
    pub reason: Option<String>,    // Refused and Failed: why
    pub backup: Option<PathBuf>,   // Session::recovery_path() after the round
    pub can_start: bool,           // analysis.app_status == AppStatus::Ok after the round
}

pub fn model_settled<F: Flash>(s: &Session<F>) -> Result<(), Error>;
pub fn firmware_only(plan: &Plan, flash: &[u8], board: Option<&'static Board>) -> Result<(), Error>;
pub fn write<F: Flash>(s: &mut Session<F>, plan: &Plan, event: &mut dyn FnMut(Event),
                       log: &mut dyn FnMut(String)) -> Result<(), (State, Error)>;
pub fn round<F: Flash>(s: &mut Session<F>, raw: &[u8], accept_warnings: bool,
                       event: &mut dyn FnMut(Event), log: &mut dyn FnMut(String)) -> Round;
```

- `model_settled`: `Ok` when `s.board_override.is_some() || s.analysis.certain` (the condition
  `Session::show_on_unit` uses). Otherwise `Error::Refused("the unit's model is not certain
  ({model}): say which with --board fm1 or --board smk37")`, `{model}` from
  `Analysis::model_text`. A write nobody is watching does not go ahead on a guessed model.
- `firmware_only`: a second look at a plan before an unattended write. It refuses, with
  `Error::Refused`, a plan with any address in `plan.sectors` below `BOOT_AREA` ("internal
  error: the plan reaches the boot area (0x{a:05X}): not written") or whose sector overlaps
  `factory_ranges(flash, board)`, or `(0xFF000, FLASH_SIZE)` when the board is `None`
  ("internal error: the plan reaches the factory data (0x{a:05X}): not written").
  `plan_firmware` already keeps both out; this adds a check and removes none.
- `write`: calls `s.apply(plan, ..)`, passing every `Event` on to `event` and noting whether an
  `Event::Erase` was seen. `Ok` when it verified. On an error the state is: `Untouched` when no
  erase was seen (the backup could not be saved, or the write never began); `Partial` when an
  erase was seen and `s.analysis.app_status == AppStatus::Unverified`; `Untouched` when an erase
  was seen and the status is not `Unverified` (`refresh_after_write` found the flash reading
  back as it was). It never calls `Flash::erase` or `Flash::program` itself.
- `round`, in this order, stopping at the first that applies:
  1. `model_settled(s)` fails: `Refused`, reason its text.
  2. `s.plan_firmware(raw)` fails: `Refused`, reason the error's `to_string()`.
  3. `firmware_only(&plan, &s.flash, s.board())` fails: `Refused`.
  4. `plan.sectors` is empty: `Unchanged`.
  5. `plan.warnings` is not empty and `accept_warnings` is false: `Held`.
  6. `write(s, &plan, event, log)`: `Written` with `State::Verified` and
     `sectors = plan.sectors.len()`, or `Failed` with the state and the error's `to_string()`.
  Every outcome but `Written` and `Failed` has `State::Untouched`. `warnings` is the plan's from
  step 4 on. `backup` and `can_start` are read from the session after the last step.

If lane V is built when this task is (`src/preflight.rs` has `Report::for_plan`), `write` calls
`preflight::Report::for_plan(s, plan).allow()` before `apply`; a refusal is the error, with the
state `Untouched`. If it is not, lane V adds the call.

`can_start` is what later tasks use to decide whether a unit may leave download mode: a unit
whose firmware does not check out (part-written now, or already when the session opened) is
never started.

### Files
- Add `src/watch/settle.rs`, `src/watch/round.rs`.
- Change `src/watch.rs` (the room): declare the two modules.
- Change `src/tests.rs` only if `seams.md` does not say it is done: the helper functions
  `image_016`, `image_016_with`, `fm1_016_image`, `package`, `package_with`, `own`,
  `session_with`, `fm1_session` become `pub(crate)`. Nothing else in that file.
- Do not touch `src/ops.rs`, `src/jl.rs`, `src/main.rs`, `Cargo.toml`, anything under
  `src/cli/` or `src/ui/`, or another lane's files.

### Tests first
In the two new files, against `FakeFlash`, with the synthetic images of `src/tests.rs`
(`fm1_session(fm1_016_image(), ..)` is a certain FM-1; a package is
`package("FM-1_901", &image_016(b"FM-1_901\0")[..0xA9000])`).
- `a_changed_file_reports_only_after_it_stops_changing`: stamps that keep changing report
  nothing, then one report once the stamp has stood for `quiet`, and none after.
- `the_file_as_found_reports_only_with_fire_first`: `new(first, false)` is silent on an
  unchanged file, `new(first, true)` reports it once.
- `a_file_that_goes_and_comes_back_settles_again`: `None`, then a new stamp, reports after
  `quiet`.
- `a_round_writes_only_what_differs_and_verifies`: `Written`, `Verified`, `sectors` equals the
  plan's; the unit's `mem` holds the package from `BOOT_AREA` to its end; the boot area and all
  past the package are byte for byte as before; `backup` holds the image as it was.
- `the_same_package_again_is_unchanged`: `Unchanged`, `programmed == 0`, no backup saved.
- `a_package_for_another_model_is_refused`: `Refused` with `plan_firmware`'s words, nothing
  programmed.
- `warnings_hold_the_round_unless_accepted`: a `MiniFM_016` image with an FM-1 package is
  `Held` with the warning and nothing programmed; with `accept_warnings` it is `Written`.
- `an_uncertain_model_is_refused_until_it_is_set`: flash chip `0xEF4014` gives `Refused` naming
  `--board`; with `board_override` set the round is `Written`.
- `a_write_that_does_not_verify_is_partial_and_keeps_the_backup`: `fail_writes = usize::MAX`
  gives `Failed`, `Partial`, `can_start == false`, and `backup` holds the original image.
- `a_backup_that_cannot_be_saved_leaves_the_unit_untouched`: a file where the backup folder
  should be gives `Failed`, `Untouched`, `programmed == 0`, `can_start == true`.
- `firmware_only_refuses_the_boot_area_and_factory_data`: plans made with `Plan::new` that
  change `0x1000`, and `0xFF000`, are refused; one that changes `0x8000` passes.

### Done when
The tests above pass, `cargo test --release` is green, and no command or page behaves
differently (nothing calls these yet).

### Not in this task
The loop, the soft key, starting the unit (L2). The command, Ctrl+C and the words printed (L3).
Any change to `plan_firmware` or `apply`.

### Hardware check
None.

## Task L2: The watch loop, against a bench

### Goal
The whole of `watch` as a loop that can be tested with no unit: wait for the package to change,
get the unit into download mode, run a round (L1), start the unit and see whether it comes
back, and go on. Everything outside the loop (the clock, the file, USB, MIDI) is behind one
trait, `Bench`, which L3 fills with the real thing and L5 and L6 use again for the MCP server.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`, and Task L1's two files.
- `src/cli.rs`: `download_mode` (one unit on USB MIDI or `--port`, the soft key, 40 looks half a
  second apart), `restart` (wait for the path to leave `find_devices`, then for USB MIDI, and a
  unit back in download mode means its application did not start), `pick_device`.
- `src/controller.rs`: `Controller::soft_key`, and `declined` in `connect_now` (rights refused
  are not asked for again every scan).
- `src/midi.rs`: `find_units`, `port_named`, `MidiUnit::soft_key`. `src/scsi.rs`:
  `find_devices`, `ScsiError::NeedsAdmin`, `needs_sg_driver`, `SG_DRIVER`.
- `src/jl.rs`: `Connection::restart`. `src/formats.rs`: `Package::parse`.

### Behaviour
`src/watch/bench.rs`:

```rust
pub struct Seen {
    pub download: Vec<String>,     // paths of the units in download mode
    pub midi: Vec<String>,         // names of the units running, on USB MIDI
    pub problem: Option<String>,   // why a unit cannot be seen (SG_DRIVER), if so
}

pub trait Bench {
    type Flash: Flash;
    fn now(&self) -> Duration;                 // since the bench was made
    fn sleep(&mut self, d: Duration);
    fn stop(&self) -> bool;                    // Ctrl+C was pressed
    fn stamp(&mut self, path: &Path) -> Option<Stamp>;
    fn read(&mut self, path: &Path) -> Result<Vec<u8>, Error>;
    fn seen(&mut self) -> Seen;                // opens nothing
    fn soft_key(&mut self, port: Option<&str>) -> Result<String, Error>;   // the unit's name
    fn open(&mut self, path: &str, log: &mut dyn FnMut(String)) -> Result<Session<Self::Flash>, Error>;
    fn close(&mut self, s: Session<Self::Flash>, start: bool) -> Result<(), Error>;
}
```

`close` ends a session; with `start` it first tells the unit to leave download mode.

`src/watch/run.rs`:

```rust
pub struct Options { pub package: PathBuf, pub accept_warnings: bool, pub now: bool,
                     pub port: Option<String>, pub settle: Duration }

pub enum Start { Running(String), Unseen, DownloadMode, Stuck, Failed(String), Left, NotTouched }

pub enum Report {
    Notice(String),
    Round { n: u32, identity: Option<String>, sha256: String, round: Round, start: Start, took: Duration },
    Stopped(Option<String>),
}

pub const TICK: Duration;           // 250 ms
pub const UNIT_POLL: Duration;      // 500 ms
pub const SOFT_KEY_WAIT: Duration;  // 20 s
pub const RESET_WAIT: Duration;     // 5 s
pub const START_WAIT: Duration;     // 10 s
pub const RETRY_AFTER: Duration;    // 2 s
pub const ATTEMPTS: u32;            // 3

pub fn start_and_wait<B: Bench>(bench: &mut B, s: Session<B::Flash>, path: &str) -> Start;
pub fn run<B: Bench>(o: &Options, bench: &mut B, out: &mut dyn FnMut(Report),
                     log: &mut dyn FnMut(String)) -> Result<(), Error>;
```

`start_and_wait`: `bench.close(s, true)`; an error is `Start::Failed(text)`. Then it looks at
`bench.seen()` every `TICK`. For up to `RESET_WAIT` it waits for `path` to leave
`seen.download`; if it never does, `Stuck`. Then for up to `START_WAIT`: a name in `seen.midi`
is `Running(name)`; a path in `seen.download` is `DownloadMode` (the unit reset and its
application did not start); neither in time is `Unseen`. Both waits end at once with `Unseen`
when `bench.stop()` is true.

`run` first sends `Notice("watching {package}: each change is written to the unit")`, then
repeats until stopped. It keeps: a `Settle` (made with `bench.stamp` and `o.now`), the SHA-256
of the last bytes given a round, the build that waits (bytes, SHA-256, identity, attempts so
far, soft key state, earliest time for its round), the unit id the watch is bound to, the round
count, and `restore_from: Option<PathBuf>`.

1. `bench.stop()` is true: stop (see below).
2. `settle.poll(bench.stamp(..), bench.now(), o.settle)` is true: read the file with
   `bench.read`. A read error is a `Notice` ("cannot read ..." as the error says) and nothing
   more. Bytes with the same SHA-256 as the last bytes given a round: nothing. Otherwise
   remember the SHA-256 and `Package::parse` the bytes. An error is a round at once, without
   looking for a unit: `Outcome::Refused`, the parse error as reason, `Start::NotTouched`, and
   no build waits. A package that parses becomes the build that waits, replacing an older one.
3. A build waits, its earliest time has come, and `UNIT_POLL` has passed since the last look:
   `bench.seen()`. While no build waits, `seen` is never called.
   - `problem` is set: `Notice` with it.
   - one path in `download`: run the round (step 4).
   - more than one: `Notice("more than one unit in download mode: connect only one")`.
   - none, and the soft key was not tried for this build: with `o.port` set, or exactly one
     name in `midi`, call `bench.soft_key(o.port.as_deref())`. On success `Notice("sent the
     {name} the download-mode message over USB MIDI; waiting for it")`. On an error
     `Notice("{error}; put the unit in download mode with its keys")`, and the key is not sent
     again for this build. With more than one name and no port: `Notice("more than one unit on
     USB MIDI: connect only one, or name the port with --port")`. With none: `Notice("waiting
     for a unit in download mode: none is running on USB MIDI to switch. Use the unit's keys
     (m-bootloader: hold REC, or SEQ REC on the SMK-37, while switching on)")`. In these last
     two cases the key still counts as not tried: it is sent once a single unit is there.
   - none, the soft key was sent, and `SOFT_KEY_WAIT` has passed: `Notice("the {name} did not
     come back in download mode within 20 s: its firmware may not know the message. Put it in
     download mode with its keys")`, once. The build goes on waiting, without a time limit.
4. The round, for the path `p`. Count it. `bench.open(p, log)`:
   - `Error::Usb(ScsiError::NeedsAdmin(text))`: `Stopped(Some(text))` and return that error.
     Rights that were refused are not asked for again on every look.
   - any other error: a round with `Failed`, `State::Untouched`, the error as reason,
     `Start::NotTouched`. No build waits.
   - the session's `unit_id` and the id the watch is bound to are both known and differ: a
     round with `Refused`, reason "another unit is connected (unit id {b}; this watch began
     with {a}): nothing written. Connect the first unit, or start watch again for this one",
     `bench.close(s, false)`, `Start::Left`. No build waits. The first session opened binds the
     watch to its id.
   - otherwise `round(&mut s, &raw, o.accept_warnings, event, log)`. The `event` closure sends
     `Notice("stopping after this write: do not unplug the unit")` once when `bench.stop()`
     turns true during the write; nothing else looks at `stop` until the round is reported.
     Then, with `round.can_start`, `start_and_wait(bench, s, p)`; without, `bench.close(s,
     false)` and `Start::Left`. Send `Report::Round`, `took` measured with `bench.now()`.
   - after `State::Partial`: `restore_from` takes the round's `backup` if it is empty. With
     fewer than `ATTEMPTS` rounds for these bytes so far, the build waits again, not before
     `RETRY_AFTER` from now: `Notice("writing again in 2 s (attempt {k} of 3)")`. Otherwise no
     build waits: `Notice("not tried again until the package changes: the unit is part-written
     and in download mode, do not switch it off")`.
   - after any other state no build waits; `Written` and `Unchanged` empty `restore_from`.
5. `bench.sleep(TICK)`.

A `Notice` with the same text as the `Notice` before it is not sent again.

Stopping: with `restore_from` set, the text is "the unit is part-written and in download mode:
do not switch it off. Write it again with `m-flasher firmware PACKAGE.fwsc`, or put back what
it held with `m-flasher restore {restore_from}`"; send `Stopped(Some(text))` and return
`Err(Error::Io(text))`. Otherwise send `Stopped(None)` and return `Ok(())`.

`src/watch/fake.rs`, under `#[cfg(test)]` and `pub(crate)`: `FakeBench`, a `Bench` with
`type Flash = FakeFlash`. It has a clock that only `sleep` (and `open`, by one second) moves;
`files` (path to stamp and bytes); `mem`, the unit's flash, which `open` copies into a
`FakeFlash` with `own = Some(unit_id)` and `close` takes back; `mode` (in download mode at a
path, running under a MIDI name, or gone); a script of changes that `sleep` applies when their
time comes (a file's new bytes, a new `mode`, another unit in place of this one: its id and
flash); `knows_soft_key` (the unit is in download mode two seconds after the key); `boots`
(after a start the unit is running one second later, or back in download mode when false);
`fail_writes` for the next session; `open_fails`, an error the next opens return; `stop_at`;
and counters of soft keys, opens, starts and calls of `seen`. Its sessions use a temporary
backup folder. L5 and L6 drive the MCP server with the same fake, so keep these names.

### Files
- Add `src/watch/bench.rs` (the trait and `Seen` only), `src/watch/run.rs`,
  `src/watch/fake.rs`.
- Change `src/watch.rs`: declare them.
- Do not touch `src/cli.rs` or anything under `src/cli/`, `src/ops.rs`, `src/midi.rs`,
  `src/scsi.rs`, `Cargo.toml`.

### Tests first
In `src/watch/run.rs`, each with a `FakeBench` and the reports collected in a `Vec`.
- `nothing_happens_until_the_file_changes`: no round, no soft key, no open, and `seen` was
  never called.
- `a_change_is_written_and_the_unit_started`: a running unit that knows the soft key, a new
  package after one second: one soft key, one round `Written` with `Start::Running`, and `mem`
  holds the package.
- `now_writes_the_file_as_it_is`: with `o.now` the round comes with no change of the file.
- `the_same_bytes_saved_again_get_no_round`: a new stamp with the same bytes: one round in all.
- `a_package_that_does_not_parse_never_reaches_the_unit`: `Refused`, `NotTouched`, no soft key
  and no open.
- `a_unit_already_in_download_mode_gets_no_soft_key`.
- `a_unit_that_does_not_know_the_soft_key_is_waited_for`: the 20 s notice comes once; when the
  script puts the unit in download mode a minute later, the round runs.
- `a_newer_build_replaces_the_one_waiting`: two changes while no unit is there: one round, with
  the later bytes.
- `a_refused_package_leaves_the_unit_started_and_unwritten`: a package for the other model:
  `Refused`, `mem` unchanged, one start.
- `a_build_that_does_not_boot_is_said_and_the_next_needs_no_soft_key`: `boots = false` gives
  `Start::DownloadMode`; the next change is written with no further soft key.
- `a_part_written_unit_is_not_started_and_is_written_again`: the first session fails its
  writes: `Failed`, `Partial`, `Start::Left`, no start; two seconds on a second round is
  `Written` and the unit starts.
- `three_failures_wait_for_the_next_build`: writes always fail: three rounds, then none until
  the file changes.
- `another_unit_is_refused`: the unit id changes between two rounds: the second is `Refused`
  and `mem` is unchanged.
- `stop_lets_a_round_finish_and_says_when_the_unit_is_part_written`: `stop_at` inside a round:
  the round is reported, then `Stopped`; and after a `Partial` round `run` returns the error
  that names the backup.
- `refused_rights_end_the_watch`: `open` failing with `NeedsAdmin` returns that error.

### Done when
The tests above pass, `cargo test --release` is green, and no command behaves differently.

### Not in this task
The real bench, the command, the words of a round's line and its JSON, Ctrl+C (L3). A choice of
how often to try again: it is three times, two seconds apart. Watching more than one file or
more than one unit.

### Hardware check
None.

## Task L3: The `watch` command

### Goal
`m-flasher watch PACKAGE.fwsc` works for a firmware author: each build is on the unit and
running a few seconds after the file is written, with one line per round (or one JSON object
with `--json`), and Ctrl+C never cuts a write short. `docs/lab.md` begins with its page.

### Read first
- `docs/roadmap/SPEC.md`; `docs/roadmap/seams.md` for how a command gets its arguments and the
  options every command shares, how it opens a session with the snapshot hook, and the `--json`
  form; Tasks L1 and L2.
- `src/cli.rs`: `main` (the options, `--yes`, how `--board` becomes `board_override`, the
  retries line, `show_on_unit`), `confirm_and_apply` (the typed "yes"), `download_mode`,
  `restart`, `run` (how an `Error` is printed).
- `src/main.rs`: `main` attaches to the console the program was started from, on Windows.
- `src/windows_helper.rs` (`HELPER`: one helper for the life of the process, so Windows asks
  once) and `src/macos.rs` (`usb_helper`, `Helper::start`).
- `src/jl.rs`: `Connection::start`, `Connection::restart`, `Flash::retries`.
- `docs/usage.md`, for the voice of the documentation.

### Behaviour
The command, as the table lists it:

```text
m-flasher watch PACKAGE.fwsc [--accept-warnings] [--now] [--port NAME] [--settle MS]
  shared options: --yes  --json  --backup-dir DIR  --board fm1|smk37
```

`src/watch/words.rs`:
- `impl Options { pub fn parse(args: &[String]) -> Result<Options, Error> }`, for the words
  after `watch` that are not shared options. Refusals, all `Error::Refused`: no file ("watch
  needs a package file: m-flasher watch PACKAGE.fwsc"), a second file ("watch takes one package
  file"), `--settle` not a whole number from 100 to 10000 ("--settle: \"{v}\" is not a number
  of milliseconds from 100 to 10000"), `--port` or `--settle` without a value ("{name} needs a
  value"), anything else beginning with `--` ("unknown option {s} for watch"). The default
  settle time is 500 ms.
- `impl Report { pub fn line(&self) -> String; pub fn json(&self) -> serde_json::Value }`.

A round's line is `#{n} {result}: {what}; {end}`:

```text
#1 written: FM-1_901, 12 sectors (48 KiB) in 6.2 s, verified; started: on USB MIDI as "FM-1"
#2 unchanged: the flash already holds FM-1_901; started: on USB MIDI as "FM-1"
#3 held: FM-1_901 has 1 warning and was not written (--accept-warnings writes all the same): {warnings}; started: ...
#4 refused: {reason}; nothing written; started: ...
#5 refused: {reason}; the unit was not touched
#6 failed: {reason}; nothing written; left in download mode
#7 failed: {reason}; the unit is part-written and will not start: left in download mode, do not switch it off; backup: {path}
```

`{warnings}` are joined with " | ". "; nothing written" follows `Refused`, and `Failed` with
`State::Untouched`, unless the start is `NotTouched`. The end is the start, except after
`State::Partial`, which has the sentence of line 7. The starts: `Running(name)` is `started:
on USB MIDI as "{name}"`; `Unseen` is `started: not seen on USB MIDI within 10 s (not every
firmware has USB: look at the unit)`; `DownloadMode` is `did not start: the unit reset and came
back in download mode`; `Stuck` is `did not reset: still in download mode`; `Failed(e)` is
`could not be started: {e}`; `Left` is `left in download mode`; `NotTouched` is `the unit was
not touched`. `Notice(text).line()` is the text; `Stopped(None)` is "Stopped."; `Stopped(Some(
text))` is the text.

JSON, one object per report:

```json
{"event":"round","n":1,"result":"written","state":"verified","identity":"FM-1_901","sha256":"...","sectors":12,"bytes":49152,"ms":6200,"warnings":[],"reason":null,"backup":"...","start":"running","midi":"FM-1"}
{"event":"notice","text":"..."}
{"event":"stopped","error":null}
```

`result` is one of `written`, `unchanged`, `held`, `refused`, `failed`; `state` one of
`untouched`, `verified`, `partial`; `start` one of `running`, `unseen`, `download_mode`,
`stuck`, `failed`, `left`, `not_touched`. No test compares JSON text, only parsed values.

`src/watch/stop.rs`, with no crate (`libc` and `windows-sys` are there already):

```rust
pub enum Mode { Loop, Server }
pub fn install(mode: Mode);
pub fn requested() -> bool;
pub(crate) fn request();           // what the handlers call; tests call it too
pub struct Writing;                // counted: a write is running while any lives
impl Writing { pub fn begin() -> Writing }
pub fn writing() -> bool;
```

- Linux and macOS (`libc::signal`, a handler that only touches atomics and `libc::_exit`):
  SIGINT in `Loop` mode calls `request`; in `Server` mode it is ignored. SIGTERM and SIGHUP in
  both modes call `request`, and end the process at once with `_exit(143)` unless a `Writing`
  lives. Other systems: `install` does nothing.
- Windows (`SetConsoleCtrlHandler`): `CTRL_C_EVENT` in `Loop` mode calls `request` and returns
  1; in `Server` mode it returns 1 and does nothing. Every other event calls `request`, waits
  in steps of 10 ms while a `Writing` lives, and returns 0.
- `round::write` (L1) gains one line: it holds a `Writing` around `Session::apply`.

So Ctrl+C never ends the program inside a write: the loop of L2 sees it only between rounds.

`RealBench` in `src/watch/bench.rs`, `type Flash = Connection<Device>`, made with the backup
folder, the `--board` choice and the `--port` name:
- `now`, `sleep`: the system's. `stop`: `stop::requested()`. `stamp`: `std::fs::metadata`
  (modified time and length; `None` on any error or for a folder). `read`: as `cli`'s `read`.
- `seen`: `find_devices()` paths; `midi::find_units()` names, and the `--port` port's name when
  `midi::port_named(port, false)` finds it; `problem` is `SG_DRIVER` when `needs_sg_driver()`.
- `soft_key`: with a port, `midi::port_named(port, false)` (its error as `Error::Refused`);
  without, the one unit of `midi::find_units()` (none or several: `Error::Refused` with
  `download_mode`'s words). Then `MidiUnit::soft_key` (its error as `Error::Io`).
- `open`: `Device::open`, `Connection::start`, `Session::open` with the `log` it was given and
  no progress, the retries line of `cli`'s `main` into `log`, `board_override` from `--board`
  (an unknown key is refused as `main` does), then `show_on_unit()`. The foundation's snapshot
  hook is attached exactly as `seams.md` says a command does it, so a round leaves snapshots
  like any other write. If `seams.md` gives one function that opens a session for a command,
  takes a log callback and prints nothing itself, call it here in place of the calls above.
- `close`: with `start`, `s.dev.restart()` (`Connection::restart`), then the session is dropped.

`src/cli/watch.rs`, the command. Steps 1 and 2 are one function that looks at nothing but its
arguments and the file system, `pub fn prepare(words: &[String], device: Option<&str>, json:
bool, yes: bool) -> Result<Options, Error>`, so that they can be tested; the command hands it
what the table gave it.
1. `--device` given: refused, "--device is not for watch: a unit's path changes each time it
   restarts. Connect only one unit". `--json` without `--yes`: refused, "watch --json cannot
   ask: add --yes".
2. `Options::parse`. The package's folder must exist ("cannot watch {path}: its folder does not
   exist"); a folder in place of the file is refused ("{path} is a folder, not a package
   file"); with `--now` the file must exist ("--now: {path} does not exist"). A file that is
   not there yet is waited for: a notice says "{path} does not exist yet: waiting for it".
3. Without `--yes`, print this and read a line, as `confirm_and_apply` does; anything but `yes`
   prints "Nothing started." and ends with success:

```text
watch installs PACKAGE on the unit each time the file changes, without asking again.
It keeps the unit's bootloader and factory data, and saves a recovery backup before each write.
Type "yes" to start:
```

4. `stop::install(Mode::Loop)`, then `run` with a `RealBench`. Without `--json`: a round's
   `line()` goes to standard output; notices, "Stopped." and each `log` line (indented by two
   spaces) go to standard error; `Stopped(Some(..))` is not printed here, as the error `run`
   returns is printed the way every command's error is. With `--json`: every report's `json()`
   is one line on standard output, and `log` lines go to standard error.

`src/macos.rs`, `usb_helper`, one statement at its start: SIGINT is set to `SIG_IGN`. Why: the
helper is a child of the program in the same terminal, so Ctrl+C reaches it too and would end
it in the middle of a write that `watch` is finishing. It still ends when its pipe closes.

`docs/lab.md` is new: a short opening (the lab is for people who write firmware: `watch` and
`mcp`), then a section "watch: each build on the unit as it is made" that says, in the voice of
`docs/usage.md`: what a round does (download mode by the soft key when the firmware knows it,
the plan, only the sectors that differ, verify, start); the command and each option; an example
of the lines; a table of the five results and what each leaves on the unit; that it never
writes the boot area or the factory data, never writes on a model that is only guessed, and
holds a plan with warnings unless `--accept-warnings`, which covers every warning of every
round; that every round that writes saves a 1 MiB recovery backup first (`--backup-dir`
chooses where); what happens when the unit does not come back (after the soft key: use the
keys; after a start: the three start lines); Ctrl+C (the write finishes first); what to do
after `failed ... part-written` (leave it connected: it is written again; `m-flasher firmware`
or `m-flasher restore` by hand); closing the terminal window or pulling the cable during a
write leaves the unit part-written and in need of the same; Windows (it asks for administrator
rights once per watch; the prompt of cmd and PowerShell returns at once, as with every
M-Flasher command, since the program is built for the window, and `start /wait` in cmd keeps
it: this is from how Windows treats such programs and is confirmed in the hardware check); the
`--json` lines.

### Files
- Add `src/watch/words.rs`, `src/watch/stop.rs`, `docs/lab.md`.
- Change `src/watch/bench.rs` (`RealBench`), `src/watch/round.rs` (the one line in `write`),
  `src/watch.rs`, `src/cli/watch.rs` (the room), `src/macos.rs` (`usb_helper`, as above),
  and the usage text where `seams.md` says a command adds its line.
- Do not touch `Cargo.toml`, `src/main.rs`, the command table beyond that usage line,
  `src/ops.rs`, `src/midi.rs`, `docs/usage.md`.

### Tests first
- `options_take_one_package_and_watchs_own_flags`: every flag and the defaults.
- `options_refuse_what_is_not_for_watch`: no file, two files, a bad `--settle`, an unknown
  option, each with its words.
- `a_rounds_line_says_result_state_and_start`: one report for each of the seven lines above
  gives that line.
- `a_rounds_json_has_the_same_facts`: the parsed object of a written, a held and a part-written
  round.
- `notices_and_stops_have_both_forms`.
- `a_request_to_stop_is_seen_and_a_write_is_counted`: `request()` makes `requested()` true;
  while a `Writing` lives `writing()` is true. Nothing is claimed after it is dropped: tests
  run side by side, and another may be writing.
- `the_command_refuses_before_it_looks_for_a_unit`, in `src/cli/watch.rs`: `prepare` with
  `--device`, with `--json` and no `--yes`, with a folder that is not there, with a folder as
  the file, and with `--now` on a missing file, each refused with its words; a file not yet
  there, without `--now`, is accepted.

`RealBench`, the handlers and the rest of the command are not run by tests: they open devices
and signals. Do not run the built program to try them: a unit may be connected.

### Done when
The tests above pass and `cargo test --release` is green; `watch` is in the usage text;
`prepare` is called before `RealBench` is made, so every refusal above comes before anything
looks for a unit; `docs/lab.md` reads as one page.

### Not in this task
`--once`, running a build command, watching a folder, pruning the backups a long session
leaves, a page in the window. The MCP half of `docs/lab.md` (L5, L6).

### Hardware check
- An FM-1 running a firmware that knows the soft key, `m-flasher watch build.fwsc --yes`: with
  nothing saved, nothing is written. Save a changed package: the unit shows M-Flasher's
  screens, `#1 written: ...; started: on USB MIDI as "FM-1"` appears, the unit runs the new
  build, and the backups folder has one new pair.
- Copy the same file over itself: no round.
- A package for the SMK-37: `refused: this package is for ...`, and the unit starts again with
  what it had.
- A firmware whose MIDI port has another name: `--port NAME` switches it.
- A firmware that does not know the soft key: after 20 s the notice asks for the keys; put the
  unit in download mode with them and the round runs.
- A build that does not start: `did not start: the unit reset and came back in download mode`,
  and the next save is written with no soft key.
- Ctrl+C while the `Writing 0x...` lines pass: "stopping after this write" appears, the write
  completes, the round's line is printed, then "Stopped.". On Linux, macOS (not under sudo, so
  through the helper) and Windows (cmd, PowerShell, Windows Terminal).
- Pull the cable during a write: `failed: ...; the unit is part-written ...`. Connect it again
  without switching it off: it is written again and started.
- Windows asks for administrator rights once for the whole watch, macOS for the password once.
- Windows: note whether the prompt returns while watch runs, in cmd and in PowerShell, and
  whether `start /wait M-Flasher.exe watch ...` keeps it. Correct `docs/lab.md` to what is seen.
- A second FM-1 in place of the first: `refused: another unit is connected ...`.

## Task L4: MCP: the protocol on standard input and output

### Goal
The Model Context Protocol side of the server, as a library with no unit behind it: lines of
JSON-RPC in, lines out, for the current revision (2026-07-28, which has no handshake) and for
clients that still open with `initialize`. Tools come from a `Toolbox` the next tasks fill, and
every tool call is written to a log file before and after it runs.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`.
- The specification at modelcontextprotocol.io, revision 2026-07-28: Base Protocol overview
  (messages, error codes, `_meta`), Versioning and Compatibility, the stdio transport,
  `server/discover`, Tools, Caching, Subscriptions; and the Lifecycle page of 2025-11-25 for
  `initialize`.
- `src/ops.rs`: `Error`, `create_dirs`. `src/cli.rs`: `run` (how an `Error` becomes words).

### Behaviour
No crate for the protocol itself: lines are parsed and built with `serde_json` (`Value`, the
`json!` macro; no derive).

`src/mcp/proto.rs`:

```rust
pub const MODERN: &str = "2026-07-28";
pub const LEGACY: [&str; 2] = ["2025-11-25", "2025-06-18"];

pub struct ToolDef { pub name: &'static str, pub title: &'static str, pub description: &'static str,
                     pub input: serde_json::Value, pub read_only: bool, pub destructive: bool }
pub struct ToolReply { pub text: String, pub is_error: bool }
impl ToolReply {
    pub fn json(v: serde_json::Value) -> ToolReply;   // the value's compact text, not an error
    pub fn failed(e: &Error) -> ToolReply;             // "Refused: {text}" for Error::Refused, else the error's words
    pub fn invalid(text: String) -> ToolReply;         // a bad argument: an error the caller can mend
}
pub trait Toolbox {
    fn tools(&self) -> Vec<ToolDef>;                   // in a fixed order
    fn call(&mut self, name: &str, args: &serde_json::Map<String, serde_json::Value>) -> Option<ToolReply>;
    fn unknown(&self, name: &str) -> String { format!("Unknown tool: {name}") }
}
pub struct Server<T: Toolbox> { pub tools: T, /* the legacy version agreed, the log */ }
impl<T: Toolbox> Server<T> {
    pub fn new(tools: T, log: CallLog) -> Server<T>;
    pub fn handle(&mut self, line: &[u8]) -> Option<String>;
    pub fn serve(&mut self, input: impl BufRead, output: impl Write, stop: &dyn Fn() -> bool) -> std::io::Result<()>;
}
```

`serve` reads with `read_until(b'\n')`, skips empty lines, writes each answer as one line and
flushes it, and returns at the end of input, or after an answer when `stop()` is true. A
serialized message never holds a raw newline, as `serde_json` escapes them.

`handle`, in this order:
1. Not UTF-8 or not JSON: error -32700, "Parse error". An array: -32600, "batches are not
   supported". Not an object with `"jsonrpc": "2.0"`: -32600. These three carry no `id`.
2. A `method` and no `id`: a notification (`notifications/initialized`,
   `notifications/cancelled`, any other). No answer, ever: a call cannot be cancelled, the
   server reads its next line only when the call has ended. No `method`: ignored.
3. An `id` that is not a string or a whole number: -32600, without `id`.
4. `initialize`: the handshake of the older revisions. `params.protocolVersion` must be a
   string (-32602 otherwise). The answer names that version when it is in `LEGACY`, else
   `LEGACY[0]`; the server serves that version for the rest of its life.
5. `ping`: `{}` when `params._meta` carries no protocol version; -32601 when it does (the
   current revision has no ping).
6. Any other method. It is a request of the current revision when
   `params._meta["io.modelcontextprotocol/protocolVersion"]` is a string: a version other than
   `MODERN` is -32022 "Unsupported protocol version" with `data` `{"supported": [MODERN,
   LEGACY...], "requested": ...}`; then
   `params._meta["io.modelcontextprotocol/clientCapabilities"]` must be an object, else -32602
   "missing io.modelcontextprotocol/clientCapabilities in params._meta". Without a version it
   is a legacy request when `initialize` was answered; else -32602, "this request names no
   protocol version: send io.modelcontextprotocol/protocolVersion in params._meta
   (2026-07-28), or begin with initialize (2025-11-25, 2025-06-18)".
7. The methods: `server/discover` (current revision only), `tools/list`, `tools/call`,
   `subscriptions/listen` (current revision only). Anything else is -32601, "Method not found:
   {method}".

The answers (`version` is `CARGO_PKG_VERSION`):

```json
{"jsonrpc":"2.0","id":1,"result":{"resultType":"complete","supportedVersions":["2026-07-28","2025-11-25","2025-06-18"],"capabilities":{"tools":{}},"instructions":"...","ttlMs":300000,"cacheScope":"public","_meta":{"io.modelcontextprotocol/serverInfo":{"name":"m-flasher","title":"M-Flasher","version":"0.13.0"}}}}
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{"tools":{}},"serverInfo":{"name":"m-flasher","title":"M-Flasher","version":"0.13.0"},"instructions":"..."}}
{"jsonrpc":"2.0","id":2,"result":{"resultType":"complete","tools":[{"name":"...","title":"...","description":"...","inputSchema":{"type":"object"},"annotations":{"readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}}],"ttlMs":300000,"cacheScope":"public","_meta":{}}}
{"jsonrpc":"2.0","id":3,"result":{"resultType":"complete","content":[{"type":"text","text":"..."}],"isError":false,"_meta":{}}}
{"jsonrpc":"2.0","method":"notifications/subscriptions/acknowledged","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":4},"notifications":{}}}
```

- Line 1 is `server/discover`, line 2 `initialize`, line 3 `tools/list`, line 4 `tools/call`,
  line 5 the only answer to `subscriptions/listen`: the server has nothing to notify, so the
  stream is acknowledged with nothing in it and never ends.
- A result of the current revision always has `resultType: "complete"` and `_meta` with the
  `serverInfo` of line 1 (shortened to `{}` above); `server/discover` and `tools/list` also
  have `ttlMs` and `cacheScope`. A legacy result has none of these four.
- `instructions`, on lines 1 and 2: "M-Flasher reaches an M-VAVE FM-1 or SMK-37 through its
  chip's USB download mode. Tools that read need the unit in download mode and read the image
  taken when it was connected. Writing tools exist only when the server was started with
  --allow-writes: plan_firmware gives a plan id, apply_plan writes that plan. The bootloader
  and the factory data cannot be written through this server. Every call is logged to a file
  on the user's computer."
- `tools/list`: every `ToolDef` of `tools()`, in its order. A `cursor` in the params is -32602,
  "unknown cursor": there is one page.
- `tools/call`: `params.name` must be a string and `params.arguments`, when there, an object
  (-32602 otherwise; none is an empty object). `call` returning `None` is -32602 with
  `unknown(name)`. A `ToolReply` becomes line 4, `isError` from it. A tool that refuses is a
  result with `isError: true` and the reason as its text, never a protocol error, so that the
  model on the other end reads why.

`src/mcp/log.rs`:

```rust
pub struct CallLog { /* the file, its path */ }
impl CallLog {
    pub fn open(path: &Path) -> Result<CallLog, Error>;      // folders by ops::create_dirs, opened to append
    pub fn note(&mut self, text: &str) -> std::io::Result<()>;
    pub fn path(&self) -> &Path;
}
```

A line is `YYYY-MM-DD HH:MM:SS  {text}` in local time, the text's newlines turned to spaces,
written, flushed and synced before `note` returns. `open` failing is `Error::Io("cannot write
the call log {path}: {e}")`. The server writes:
- `hello: {version}, client {name} {version}` for each `initialize` and `server/discover`
  (the client's name from `clientInfo`, "unknown" without one);
- before a tool runs, `call {name} {arguments}`, the arguments as compact JSON cut to 300
  characters; if this line cannot be written the tool is not run, and the reply is an error:
  "the call log could not be written ({e}): nothing was done. Every call is logged: start the
  server again with --log FILE";
- after it, `done {name}: ok {text}` or `done {name}: error: {text}`, the reply's text cut to
  300 characters. A failure to write this line goes to standard error and changes nothing.

### Files
- Add `src/mcp/proto.rs`, `src/mcp/log.rs`.
- Change `src/mcp.rs` (the room): declare them.
- Do not touch `src/cli/mcp.rs` (the command stays as the foundation left it until L5),
  `Cargo.toml`, `src/main.rs`.

### Tests first
In `src/mcp/proto.rs`, with a `Toolbox` of the test's own (an `echo` tool that returns its
argument, a `fail` tool that refuses) and a log in a temporary folder. Answers are parsed
before they are compared.
- `discover_names_the_versions_and_the_tools_capability`.
- `a_request_without_a_version_is_told_how_to_begin`: -32602 with both ways named.
- `a_request_without_client_capabilities_is_invalid`.
- `an_unknown_version_gets_the_supported_list`: -32022, `data.supported` and `data.requested`.
- `initialize_agrees_a_legacy_version`: a version of `LEGACY` comes back as sent, any other as
  `LEGACY[0]`, and `tools/list` without `_meta` then works.
- `legacy_results_carry_no_modern_fields_and_modern_ones_do`: `resultType`, `ttlMs`,
  `cacheScope` and `_meta` on one and not the other.
- `ping_is_answered_only_without_a_version`.
- `notifications_get_no_answer`: `notifications/initialized` and `notifications/cancelled`.
- `a_line_that_is_not_json_is_a_parse_error`, `a_batch_is_refused`,
  `an_id_that_is_null_is_an_invalid_request`.
- `an_unknown_method_is_method_not_found`.
- `an_unknown_tool_is_invalid_params_in_the_toolboxs_words`.
- `tools_are_listed_in_the_toolboxs_order_with_their_hints`.
- `a_refusal_is_a_result_with_is_error_and_the_reason`.
- `a_reply_with_newlines_is_still_one_line`.
- `subscriptions_listen_is_acknowledged_with_nothing`.
- `a_call_is_logged_before_and_after`: the file holds `call echo ...` then `done echo: ok ...`.
- `a_call_is_not_run_when_the_log_cannot_be_written`: with the log's file gone bad (a test-only
  constructor whose `note` fails), the tool does not run and the reply says so.
- `serve_answers_each_line_and_ends_with_the_input`.

### Done when
The tests above pass, `cargo test --release` is green, and `src/cli/mcp.rs` is unchanged:
nothing calls the server yet.

### Not in this task
Any real tool, the unit, the command (L5), writing (L6). Resources, prompts, progress
notifications, structured content, asking the user through the client (elicitation), the HTTP
transport, the revisions before 2025-06-18 (a client that offers one is answered 2025-11-25, as
the handshake rule says, and decides).

### Hardware check
None.

## Task L5: MCP: reading a unit, and the `mcp` command

### Goal
`m-flasher mcp` is a working, read-only MCP server: a coding agent can ask what unit is
connected, see its flash map, read ranges of its flash, list backups and history, and learn
what a package would do, without being able to change anything. `docs/lab.md` gains its page,
with a configuration ready to paste.

### Read first
- `docs/roadmap/SPEC.md`; `docs/roadmap/seams.md` for the data folder, the store's call that
  lists a unit's snapshots (`src/store.rs`), and how a command gets its options; Tasks L2 to L4.
- `src/ops.rs`: `Session` (`info`, `flash`, `analysis`, `unit_id`, `board`, `plan_firmware`),
  `Session::snapshot` for the keys of a backup's `.json`, `ranges_text`.
- `src/sectormap.rs`: `sector_map`, `Region::name`. `src/boards.rs`: `factory_ranges`,
  `flash_text`.
- `src/controller.rs`: `recent_backups` (how the window lists the backups folder) and
  `declined` in `connect_now`.
- `src/cli.rs`: `pick_device`, for the words when no unit is found.

### Behaviour
`src/mcp/tools.rs`:

```rust
pub struct Units<B: Bench> { pub bench: B, pub epoch: u64, /* the session held, the path refused */ }
impl<B: Bench> Units<B> {
    pub fn session(&mut self, log: &mut dyn FnMut(String)) -> Result<&mut Session<B::Flash>, Error>;
    pub fn drop_session(&mut self);
}
pub struct Lab<B: Bench> { pub units: Units<B>, pub backup_dir: PathBuf, pub writes: bool, /* the store, as seams.md has it */ }
impl<B: Bench> Toolbox for Lab<B> { /* the six tools below */ }
```

`Units::session`: the unit is opened at the first call that needs it, and kept.
- A session is held: `bench.seen()`; if its path is no longer in `download`, it is dropped.
- None is held: with one path in `download`, `bench.open`; `epoch` goes up by one each time a
  session is opened. No path: `Error::Refused`, with `problem` when set; else with a name in
  `midi`, "the unit is running, not in download mode (\"{name}\" is on USB MIDI): `m-flasher
  download-mode` switches it"; else "no unit in download mode found (a USB disk \"WL82
  UBOOT1.00\")". More than one: "more than one unit in download mode: connect only one".
- `open` failing with `ScsiError::NeedsAdmin`: the path is remembered, and until it has left
  `download` once, every call is refused with that same text without opening again. An agent
  that tries five times does not make the system ask five times.
- `drop_session` drops the session and raises `epoch`. Any tool that gets `Error::Usb` from the
  session calls it, and its reply ends "; the connection was dropped: call again to reconnect".

Session log lines go to standard error. Tools read the image the session took when it opened
(`Session::flash`), which `Session::open` checked against the chip; they send the unit nothing.

The tools, in this order. All are `read_only`. Every schema is `"type": "object"` with
`"additionalProperties": false`; a missing, mistyped or unknown argument is `ToolReply::invalid`
naming it. Addresses in answers are text like `0x04000`, as `ranges_text` writes them.

| Tool | Arguments | The answer's JSON |
| --- | --- | --- |
| `unit_info` | none | the pairs of `Session::info()`, spaces in a label as `_` (`chip_key`, `unit_id`: null when the unit has none), and `model_certain`, `evidence` (the texts), `flash_chip` (`flash_text`), `path`, `writes_allowed`, `backup_dir` |
| `flash_map` | none | `sectors` 256, `sector_bytes` 4096, `regions`: the runs of `sector_map`, each `name`, `from`, `to`, `sectors`; `boot_area` (`from`, `to`); `factory`: the ranges of `factory_ranges`; `writable_here`: "only by installing a firmware package: its image from 0x04000 and the data regions its firmware declares; never the boot area or the factory data" |
| `read_flash` | `addr` (whole number), `len` (1 to 4096) | `addr`, `len`, `hex` (lower case), `regions` (names the range touches). `addr + len` past `FLASH_SIZE`, or `len` out of range: invalid, "read_flash: addr and len must stay within 0x00000-0xFFFFF, len from 1 to 4096" |
| `list_backups` | none | `dir`, and `backups`, newest first, at most 50: `file`, `bytes`, `saved`, `model`, `firmware`, `unit_id`, from each `.bin` and the `.json` beside it (null where the `.json` has none). Needs no unit and opens none |
| `list_history` | `unit_id` (text, optional), `limit` (1 to 200, default 50) | `unit_id`, and `snapshots`, newest first: for each what the store's manifest holds of id, time, why, firmware, model, label, pinned, SHA-256. Without `unit_id` it is the held session's; with no session held either, invalid: "list_history: give unit_id, or call unit_info first". Opens no unit |
| `preflight_package` | `path` (text) | `verdict`: `would_write`, `nothing_to_write` or `refused`; `reason` (when refused); `title`, `sectors`, `kib`, `ranges`, `notes`, `warnings` (when planned); `package`: `identity`, `sha256` |

`preflight_package` reads the file with `bench.read` (a file over 16 MiB by `bench.stamp` is
refused unread: "{path} is larger than any firmware package"), then runs `model_settled`,
`Session::plan_firmware` and `firmware_only` (L1) on the session. A refusal by any of the three
is the answer, `verdict: "refused"` with its words, not an error: saying what would happen is
this tool's work. It keeps nothing: no plan can be applied from it.

`list_history` uses only the store's own listing call from `seams.md`. If there is none, stop
and say so when handing back; do not read the store's files directly.

`Lab::unknown` for a name among `plan_firmware`, `apply_plan`, `restart_unit`,
`enter_download_mode`: "Unknown tool: {name} (the server was started without --allow-writes:
it has no writing tools)".

`src/cli/mcp.rs`, the command:

```text
m-flasher mcp [--log FILE]
  shared options: --backup-dir DIR  --board fm1|smk37
```

- The words are checked by `pub fn prepare(words: &[String], device: Option<&str>, json: bool,
  yes: bool) -> Result<McpOptions, Error>` (`McpOptions { pub log: Option<PathBuf> }`), which
  looks at nothing but its arguments: a file argument is refused ("mcp takes no file: m-flasher
  mcp [--log FILE]"); `--device`, `--yes` and `--json` are refused ("{option} is not for mcp");
  `--log` without a value ("--log needs a value"); any other option ("unknown option {s} for
  mcp").
- The log is `--log FILE`, or `mcp.log` in the data folder of `seams.md` (without one there:
  beside the backups folder, in the parent of `default_backup_dir()`). `CallLog::open` failing
  ends the command with its error before a line is read.
- Standard error gets one line: "M-Flasher {version}: MCP server on standard input and output,
  read only. Calls are logged to {path}". The log gets `server started: m-flasher {version},
  read only`.
- `stop::install(Mode::Server)`, then `Server::new(Lab { .. RealBench .. }, log)
  .serve(stdin, stdout, &stop::requested)`. The server ends when its input ends.
- Nothing this command runs may print to standard output but the server's own lines. Use no
  helper that prints; if the session opener of `seams.md` prints, open with `RealBench::open`.

`docs/lab.md` gains "mcp: a unit for a coding agent": what it is, in two sentences; that the
unit must be in download mode and only one connected; the configuration, with the full path of
the program on Windows (`M-Flasher.exe`) and macOS
(`/Applications/M-Flasher.app/Contents/MacOS/M-Flasher`):

```json
{
  "mcpServers": {
    "m-flasher": {
      "command": "m-flasher",
      "args": ["mcp"]
    }
  }
}
```

and then: a table of the six tools; that the first call that reaches the unit is when Windows
asks for administrator rights and macOS for the password, once per run of the server; that an
agent can read all of the flash, the factory data with the unit's Bluetooth address and keys
included, and that what it reads goes wherever the agent's model runs; where the call log is
and what a line looks like; the protocol revisions spoken (2026-07-28, and the `initialize`
handshake of 2025-11-25 and 2025-06-18).

### Files
- Add `src/mcp/tools.rs`.
- Change `src/mcp.rs`, `src/cli/mcp.rs` (the room), `docs/lab.md`.
- Do not touch `src/watch/` except to make an item `pub`, `Cargo.toml`, `src/main.rs`,
  `src/store.rs`, `docs/usage.md`.

### Tests first
In `src/mcp/tools.rs`: a `Server` over `Lab<FakeBench>`, driven with lines of JSON; the unit is
`fm1_016_image()` in download mode unless said.
- `unit_info_says_what_is_on_the_unit`: model, firmware, `model_certain`, the fake's `unit_id`,
  `writes_allowed` false.
- `the_unit_is_opened_once_and_kept`: two calls, one open.
- `no_unit_is_an_error_that_says_what_is_seen`: a running unit's name and `download-mode`; and
  the plain words when nothing is there.
- `a_unit_that_left_is_opened_again`: after the fake leaves and returns, the next call opens a
  new session and `epoch` has gone up.
- `refused_rights_are_not_asked_for_again`: `open` failing with `NeedsAdmin` twice gives the
  text twice and one open.
- `the_flash_map_names_the_regions_and_what_cannot_be_written`: BOOT first, MAC last, the
  factory range.
- `read_flash_returns_the_bytes_as_read`: the hex equals the image; a length of 4097 and a
  range past the end are invalid.
- `a_bad_argument_is_named`: an unknown key and a missing one.
- `backups_are_listed_newest_first_with_what_their_json_says`: two pairs in a temporary folder,
  one `.bin` without a `.json`; no unit is opened.
- `history_lists_the_units_snapshots`: a temporary store with two snapshots, made through the
  store's own calls.
- `preflight_says_what_a_package_would_write`: `would_write` with sectors and ranges;
  `nothing_to_write` for the installed firmware; `refused` with `plan_firmware`'s words for the
  other model; and the unit's `mem` is unchanged after all three.
- `the_writing_tools_do_not_exist`: `tools/list` has six tools; `tools/call apply_plan` is
  -32602 and names `--allow-writes`.
- `the_command_refuses_what_is_not_for_mcp`, in `src/cli/mcp.rs`: `prepare` with a file, with
  `--device`, `--yes`, `--json`, and with an unknown option, each refused with its words;
  `--log FILE` is taken.

The command itself is not run by tests, and is not to be run by hand: a unit may be connected.

### Done when
The tests above pass and `cargo test --release` is green; `mcp` is in the usage text (where
`seams.md` says a command adds its line); no `println!` or `print!` is reachable from the
command but the one in `Server::serve`; `docs/lab.md` has both sections.

### Not in this task
Any tool that changes the unit or its mode (L6). Saving a backup through the server. Reading
RAM (`run-ram`). The pre-flight report of lane V: this tool is `plan_firmware`'s own verdict,
and lane V may add its lines to the answer later. Rotating the log.

### Hardware check
- Put the configuration in an MCP client, a unit in download mode. Ask what is connected: the
  model, firmware and bootloader are the ones `m-flasher info` gives. Windows asks for
  administrator rights once, at the first call that reaches the unit, not again for later calls.
- macOS: the password is asked once; note whether macOS asks to let the client program (not
  M-Flasher) reach a removable volume, and whether the unit is then reached. This has not been
  tried and `docs/lab.md` must be corrected to what is seen.
- Have the agent read 256 bytes at 0x04000: they equal the bytes at that offset of a backup.
- With the unit running normally: the answer names it on USB MIDI and `download-mode`.
- Unplug the unit between two calls: the next call says no unit is found; plugged in again in
  download mode, the call after that works.
- The log file holds a `call` and a `done` line for each tool call, and nothing was written to
  the unit (its backup before and after is the same).

## Task L6: MCP: writing, behind `--allow-writes`

### Goal
Started with `--allow-writes`, the server lets an agent install a firmware package, start the
unit and bring it back to download mode: the loop a firmware author would otherwise drive by
hand. A write is always two calls, a plan and then that plan's id; the bootloader and the
factory data cannot be reached; and the page says in plain words what allowing writes means.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`, Tasks L1 to L5.
- `src/ops.rs`: `Session::plan_firmware`, `Session::apply`, `Plan`, `Session::recovery_path`.
- `src/jl.rs`: `Flash::crc32` (the chip's own CRC32 of a range), `Flash::read`.
  `src/formats.rs`: `crc32`, `AppStatus`.
- `src/windows_helper.rs`: `Helper::start`, for the nonce made from `RandomState`.
- The Tools page of the specification, "Stateful Tools": a handle with a bounded life, and an
  error that says when it is unknown or expired.

### Behaviour
`m-flasher mcp --allow-writes` sets `Lab::writes`. Then, and only then, `tools()` ends with four
more tools and `call` knows them. Without the flag nothing of this task can be reached.
Standard error's line ends "... WRITES ALLOWED: a program on the other end can install firmware
on the unit. Calls are logged to {path}", and the log's first line says `writes allowed`.

`src/mcp/write.rs` holds the four tools and:

```rust
pub const PLAN_LIFE: Duration;     // 300 s
pub(crate) struct Pending { id: String, plan: Plan, made: Duration, epoch: u64, base: u32, sha256: String }
```

One plan waits at a time, in `Lab`. `id` is `plan-` and 16 hex digits from
`RandomState::new().build_hasher().finish()`. `made` is `bench.now()`, `epoch` the
`Units::epoch` it was planned in, `base` the `crc32` of `Session::flash` when it was planned.

| Tool | Arguments | Hints |
| --- | --- | --- |
| `plan_firmware` | `path` (text) | read only (it changes nothing on the unit or the disk) |
| `apply_plan` | `plan_id` (text), `accept_warnings` (true or false, optional) | not read only, destructive |
| `restart_unit` | none | not read only, not destructive |
| `enter_download_mode` | `port` (text, optional) | not read only, not destructive |

`plan_firmware`: the file as `preflight_package` reads it, then `model_settled`,
`Session::plan_firmware` and `firmware_only`; any refusal is an error reply with its words.
With no sector to write the answer is `{"nothing_to_write": true, ...}` and no plan waits.
Otherwise the plan replaces the one that waited, and the answer is `plan_id`, `expires_in_s`
(300), `title`, `sectors`, `kib`, `ranges`, `notes`, `warnings`, `needs_accept_warnings`,
`package` (`identity`, `sha256`), `unit_id`.

`apply_plan`, in this order; each refusal is an error reply:
1. No plan waits, or its id is another: "no such plan: {id}. A plan is used once, lasts 5
   minutes and is replaced by a newer one: call plan_firmware again".
2. `bench.now() - made` is over `PLAN_LIFE`: the plan is dropped; "plan {id} has expired (a
   plan lasts 5 minutes): call plan_firmware again".
3. `Units::session` (an error is the reply); then `epoch` is not the plan's: the plan is
   dropped; "the unit was reconnected after plan {id} was made, so the plan no longer stands
   for what is on it: call plan_firmware again".
4. The image is no longer the one planned against: `crc32(&s.flash) != base`, or the chip's own
   `s.dev.crc32(0, FLASH_SIZE)` gives a value that is not `base` (a loader without it: the
   whole flash read with `s.dev.read` differs from `s.flash`). The plan and the session are
   dropped; "the unit's flash is no longer what was read when plan {id} was made: nothing
   written. Call plan_firmware again".
5. The plan has warnings and `accept_warnings` is not true: the plan stays; "plan {id} has
   {n} warning(s) and was not written. Read them, and call apply_plan again with
   accept_warnings: true if they are acceptable: {warnings}".
6. `model_settled` and `firmware_only` once more, then `round::write` (L1), which holds the
   `Writing` guard. The plan is dropped whatever the result. A write of this tool goes through
   `round::write` and nowhere else, so pre-flight's `Report::for_plan(..).allow()` (L1, when lane V
   is built) holds here too; if `round::write` does not have it and lane V is built, add it there.
   - written: `{"written": true, "sectors", "kib", "verified": true, "backup", "firmware",
     "app"}`, the last two from the session's analysis after the write.
   - `State::Partial`: "{error}; the unit is part-written and will not start: it stays in
     download mode, do not switch it off. Call plan_firmware and apply_plan again to write the
     rest, or have the user restore {backup} with `m-flasher restore`".
   - `State::Untouched`: "{error}; nothing was written".
   An `Error::Usb` also drops the session, as in L5.

`restart_unit`: `Units::session`; unless `analysis.app_status == AppStatus::Ok`, refused: "the
unit's firmware does not check out ({status text}): it would not start. Write a firmware first,
or have the user restore a backup". Else the session is taken out of `Units` (a new
`Units::take_session`, which raises `epoch`), any waiting plan is dropped, and `start_and_wait`
(L2) runs; the answer is `start` (as the `--json` of `watch` names it), `midi` and `text` (the
start's words from L3).

`enter_download_mode`: with a unit already in `seen.download`, `{"download_mode": true,
"already": true}`. Else `bench.soft_key(port)` and a look every half second for 20 s (with
`bench.sleep`): `{"download_mode": true, "path"}`, or the refusal "the {name} did not come back
in download mode within 20 s: its firmware may not know the soft key; the user can use its keys
instead". With writes allowed, the L5 text for a running unit ends "the enter_download_mode
tool switches it" in place of the `m-flasher download-mode` words.

`docs/lab.md` gains, under the mcp section, "Allowing writes": the four tools; the two calls
and why (the agent, and whoever approves its calls, sees what will be written before it is); a
second configuration with `"args": ["mcp", "--allow-writes"]`; and a warning set apart, which
says in these or plainer words:
- With `--allow-writes`, a program you did not write can install firmware on your unit while
  you are not looking. A language model can be wrong, and can be led by text it reads on a web
  page or in a file.
- What holds it back: it can only install a firmware package that is a file on this computer;
  it cannot write the bootloader or the factory data; a recovery backup is saved before every
  write, every write is verified, and every call is in the log.
- What does not: it chooses the package. A firmware that does not start leaves the unit to be
  put back in download mode by you, which with the stock bootloader can need the USB_KEY
  dongle; the backup brings back what was there.
- Keep your client's own approval of `apply_plan` switched on. If the client is closed or the
  server is ended by force while a write runs, the unit is part-written: leave it on, start
  again, and write or restore.
- Leave writes off unless you are developing firmware.

### Files
- Add `src/mcp/write.rs`.
- Change `src/mcp/tools.rs` (`Lab` holds the waiting plan, lists and calls the four tools;
  `Units::take_session`; the one changed text), `src/mcp.rs`, `src/cli/mcp.rs` (`prepare`
  takes `--allow-writes` into `McpOptions { pub writes: bool, .. }`; the two lines; the usage
  line), `docs/lab.md`.
- Do not touch `src/ops.rs`, `src/jl.rs`, `src/watch/` except to make an item `pub`,
  `Cargo.toml`, `src/main.rs`.

### Tests first
In `src/mcp/write.rs`: a `Server` over `Lab<FakeBench>` with `writes` true unless said, driven
with lines of JSON. A test reaches the fake's clock and the held session through
`#[cfg(test)]` accessors.
- `without_allow_writes_nothing_can_be_planned_or_written`: six tools listed, each of the four
  names is -32602, `mem` unchanged.
- `a_write_is_a_plan_and_then_its_id`: `plan_firmware` writes nothing; `apply_plan` with its id
  writes the package from `BOOT_AREA`, leaves the boot area and the factory range byte for byte,
  and names a backup that holds the image as it was.
- `a_plan_is_used_once`: the same id again is "no such plan".
- `a_newer_plan_replaces_the_older`: the first id is refused, the second applies.
- `a_plan_expires_after_five_minutes`: 301 s on the fake's clock.
- `a_plan_does_not_outlive_its_session`: the unit leaves and returns between the two calls.
- `a_plan_is_refused_when_the_flash_changed_under_it`: one byte of the held session's
  `dev.mem` changed behind it: refused, nothing programmed, the session dropped.
- `warnings_need_accept_warnings_and_are_listed`: refused with the warning's text and the plan
  kept; the same id with `accept_warnings: true` writes.
- `a_package_that_is_refused_makes_no_plan`: the other model's package: an error reply with
  `plan_firmware`'s words.
- `a_guessed_model_cannot_be_written`: flash chip `0xEF4014`: `plan_firmware` is refused and
  names `--board`.
- `a_write_that_fails_says_the_state_and_the_backup`: `fail_writes` set: the reply says
  part-written and names the backup; the plan is gone.
- `restart_is_refused_while_the_firmware_does_not_check_out`, and
  `restart_starts_the_unit_and_says_what_was_seen`: `running` with the MIDI name; with
  `boots = false`, `download_mode`.
- `enter_download_mode_sends_the_soft_key_and_waits`: a running unit that knows it comes back;
  one that does not is refused after 20 s; a unit already there gets no key.
- `every_writing_call_is_in_the_log`: `call apply_plan` stands in the file before `done`.

### Done when
The tests above pass and `cargo test --release` is green; the usage text shows `mcp
[--allow-writes] [--log FILE]`; `docs/lab.md` has the warning; without the flag the server
answers exactly as after L5.

### Not in this task
Restoring a backup, installing a bootloader, rolling back or inserting a cartridge through the
server: none has a tool. Asking the user through the client before a write (elicitation):
the client's own approval is what stands between the agent and `apply_plan`. Progress
notifications during a write. More than one waiting plan. A flag that accepts warnings for the
whole run.

### Hardware check
- Start the server with `--allow-writes` from a client, a unit in download mode. Have the agent
  plan a package: the answer lists sectors and ranges and nothing is written. Have it apply the
  plan: the unit's screen shows the write, the answer names a backup, and that backup is in the
  backups folder.
- `restart_unit`: the unit starts and the answer says it is on USB MIDI. `enter_download_mode`:
  it comes back, and `unit_info` works again.
- Wait six minutes between plan and apply: refused as expired. Plan, unplug and replug the
  unit in download mode, apply: refused as reconnected.
- A package for the other model: the agent is shown `plan_firmware`'s refusal.
- In a client that runs in a terminal, press Ctrl+C while `apply_plan` runs: the write
  completes and verifies (the unit shows DONE), whatever the client then does.
- Close the client while `apply_plan` runs, and note what the unit holds afterwards (`m-flasher
  info`): if it is part-written, `m-flasher firmware` or `m-flasher restore` puts it right, and
  `docs/lab.md` says what was seen.
- Without `--allow-writes`, the client lists six tools and the agent cannot write.

## Crates

- `serde_json` 1 (MIT OR Apache-2.0), default features, no `serde` derive: reading and writing
  JSON for the MCP server (it must parse whatever a client sends), the `--json` lines of
  `watch`, and the backups' `.json` in `list_backups`. It brings `serde`, `itoa`, `memchr` and
  a float formatter: a few seconds of a clean build and, as a guess not measured, 100 to 200
  KiB of the release binary. If the foundation has chosen another JSON crate for the command
  table, lane L uses that one instead: it needs a value type, a parser and a writer.
- None other. The file is polled, so no `notify`. Ctrl+C is `libc::signal` and
  `SetConsoleCtrlHandler`, both already in `Cargo.toml` (`libc`; `windows-sys` with
  `Win32_System_Console`), so no `ctrlc`. No MCP library: the ones there are bring an async
  runtime for what is here a loop over lines.

## Questions

- Every `watch` round that writes saves a full recovery backup, as every session does: a day of
  work can leave hundreds of 1 MiB pairs. Default taken: yes, none is pruned, `--backup-dir`
  chooses where, and the page says so.
- `apply_plan` writes a plan with warnings when the agent passes `accept_warnings: true`.
  Default taken: the agent may acknowledge them, having been shown them. The other way is a
  flag at the server's start, so that only the person can.
- `enter_download_mode` is a tool the SPEC does not list. Default taken: it is there with
  `--allow-writes`, as without it an agent that has started the unit can never write again.
- `read_flash` reads the factory data too (the Bluetooth address and the keys). Default taken:
  allowed, and the page says where what an agent reads can go.
- `watch` and the MCP server refuse to write when the model is only guessed (`Analysis::certain`
  false and no `--board`). The command line's `firmware` does not. Default taken: refuse.
- Legacy clients: the handshake is answered for 2025-11-25 and 2025-06-18 only. Default taken:
  those two.
- Asking the person through the client before `apply_plan` (elicitation, which in 2026-07-28 is
  an `input_required` result) is not built. Default taken: two calls and the client's own
  approval.

## Needs from the foundation

`docs/roadmap/seams.md` should say each of these. The briefs name a fallback where there is one.

- The rooms: two modules the lane may add files to, `src/watch.rs` and `src/mcp.rs` with their
  folders `src/watch/` and `src/mcp/`, and the commands `watch` and `mcp` in the table (`src/cli/watch.rs`,
  `src/cli/mcp.rs`). Lane L uses no page of the window.
- A command gets the words after its name, and can have flags of its own that the table does
  not refuse as unknown: `watch` has `--accept-warnings`, `--now`, `--port NAME`, `--settle MS`;
  `mcp` has `--allow-writes`, `--log FILE`. It is told the shared options: `--yes`, `--json`,
  `--backup-dir`, `--board`, and `--device` (both commands refuse it).
- Nothing is printed to standard output around a command: no banner, no "Connecting to". The
  `mcp` command's standard output is the protocol and one stray line breaks the client.
- One way to open a session for a command with the snapshot hook attached, that takes a log
  callback and prints nothing itself, so `RealBench::open` can call it. And the hook must not
  need a real store when a test opens a `Session` on a `FakeFlash`.
- The data folder as a function, for the default call log (`mcp.log`).
- The store's call that lists a unit's snapshots (id, time, why, firmware, model, label,
  pinned, SHA-256 of the image), for `list_history`, and how a test makes a store in a
  temporary folder.
- The JSON crate (see Crates) and, for a command that keeps running, that `--json` means one
  object per line on standard output.
- In `src/tests.rs`, `pub(crate)` on `image_016`, `image_016_with`, `fm1_016_image`, `package`,
  `package_with`, `own`, `session_with`, `fm1_session`, so that lanes' tests can build the same
  synthetic units. L1 does it if the foundation has not.
- Who writes each lane's lines into `docs/roadmap/hardware-checklist.md`, and who links
  `docs/lab.md` from `docs/usage.md`: the briefs touch neither file.

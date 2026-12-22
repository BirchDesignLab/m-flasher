## Task E1: The emulator as an optional dependency

### Goal
fm1-emu's machine can be linked into M-Flasher behind a cargo feature named `twin`, off by
default, and a test shows a machine can be made and stepped. Nothing a person sees changes.

### Read first
`docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`, the "Emulators" part of
`docs/roadmap/research/emulator-and-toolchain.md`, `Cargo.toml`, `data/NOTICE.md`, and at tag
`v0.6.1` of github.com/joakimeriksson/fm1-emu: `crates/fm1-soc/src/lib.rs` and
`crates/fm1-soc/src/machine.rs` (`Machine`, `Options`).

### Behaviour
- Lane E is the one stated exception to "lanes do not edit `Cargo.toml`": this task edits
  `Cargo.toml` and `Cargo.lock`, for the `twin` feature only. No other line of either changes.
- `fm1-soc = { git = "https://github.com/joakimeriksson/fm1-emu", rev =
  "c782d1ea02d02b65b957e5b54378220f407d2886", optional = true }` (tag `v0.6.1`), and
  `twin = ["dep:fm1-soc"]` under `[features]` (replace an empty `twin` entry if the foundation
  left one). Only `fm1-soc` is named; it brings `fm1-core` and `fm1-isa`. These three are
  library crates.
- `data/NOTICE.md` gains an entry: fm1-emu by Joakim Eriksson, MIT License,
  "Copyright (c) 2026 Joakim Eriksson", the commit, the full text of its `LICENSE` file, and that
  it is in builds made with `--features twin`.
- If the crates cannot be used as libraries from this program (they do not compile on Windows,
  the git dependency cannot be resolved, or `Machine` cannot be reached from outside), the task
  ends its report with `STOP: <what was found>` and changes nothing.

### Files
`Cargo.toml`, `Cargo.lock`, `data/NOTICE.md`, the test in `src/twin.rs`. Nothing else.

### Tests first
`a_machine_is_made_and_stepped` (under `#[cfg(feature = "twin")]`): `Machine::from_image(vec![0;
0x10000], fm1_soc::XIP_BASE, &Options::default())`, then `run(3000)` returns `Ok` and
`halted()` is `None`.

### Done when
`cargo test --release` is green without the feature and with `--features twin`. The report says
how long the first build with the feature took and how much the release binary grew
(`fm1-isa` holds about 6.5 MB of generated source).

### Not in this task
Loading a firmware, any report, any command.

### Hardware check
None.

## Task E2: `twin::boot_check`

### Goal
One function runs a flash image in the emulator for a few emulated seconds and says what was
seen, in words that never claim more than that. The program runs it in a child process, so a
crash in the emulator cannot take the program down.

### Read first
`docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`, `src/formats.rs` (`app_read`, `app_table`,
`enc`, `BOOT_AREA`, `Package::parse`), the `[profile.release]` part of `Cargo.toml`
(`panic = "abort"`). In fm1-emu at the pinned commit: `machine.rs` (`Machine::from_stock`,
`run`, `halted`, `Options`), `lib.rs` (`Stock`, `stock_from_package`, `Board`, `Soc`),
`fwsc.rs` (`unpack`, `flash_key`, `full_flash`, `usr_fill_defaults`,
`smk_trim_fill_defaults`, `UsrLayout::of`), `lcd.rs` (`Lcd`), `periph.rs` (`Periph::ms`,
`audio`, `audio_halves`), and `crates/fm1-emu/src/main.rs` (the batch runner).

### Behaviour
In `src/twin.rs`:

- `pub enum Model { Fm1, Smk37, Unknown }`, with `Model::from_board(Option<&boards::Board>)` by
  `Board::key` (`"fm1"`, `"smk37"`). The emulator models both boards (`fm1_soc::Board`).
- `pub struct Limits { ms: u64, wall: Duration, strict: bool }`, `Default`: 3000, 20 s, false.
- `pub enum Verdict { Started, Halted(String), TimedOut, NotChecked(String) }`,
  `pub enum Sound { None, Started, Heard }`, `pub struct Screen` (240 by 240 RGB565, with
  `rgb() -> Vec<u8>`), `pub struct TwinReport { verdict, lcd_writes: u64, sound, screen:
  Option<Screen> }`.
- `pub fn boot_check(image: &[u8], key: u16, model: Model, limit: Limits) -> TwinReport`, in this
  process.
- `pub fn boot_check_package(raw: &[u8], limit: Limits) -> TwinReport`: the same through
  `fm1_soc::stock_from_package`, which lays resources and picks the board itself. The model is
  still checked first from `Package::model()`.
- Loading an image (there is no raw-dump loader in the library, so `fm1_soc::Stock` is filled in,
  all its fields are public): the image must be at most 1 MiB and is padded with 0xFF.
  `app_table(image, key)` gives the area: its first entry is the area's head (`len` is the area's
  size); an entry `PRCT` whose `addr` is 0 gives the protected end as `len` when larger and in
  the image, else the end is `BOOT_AREA + size`. `xip` is `app_read(image, BOOT_AREA, 0, end -
  BOOT_AREA, key)` followed by `image[end..]`. `entry` is `XIP_BASE` plus `app.bin`'s `addr`.
  `flash` is the image, after `usr_fill_defaults` when there is a `USR` entry and
  `smk_trim_fill_defaults` for the SMK-37. No head or no `app.bin` gives `NotChecked("no
  application in the image that this program can read")`.
- Confirm first: that this matches `unpack_n` in `fwsc.rs` (a test compares `xip` and `entry`
  with `stock_from_package` when a real package is there), and that `app_table` lists `PRCT` and
  `USR` (if it stops before them, read the area's table in `twin.rs` until the entry whose last
  flag is set, as `unpack_n` does).
- `Options { strict: limit.strict, lcd_timed: limit.strict, sfc: true, ..Default::default() }`,
  `jit` stays off. `sfc: true` gives the window the chip's decryption, as `fm1-live` boots; the
  batch runner does not, so confirm a stock image starts this way. Strict is the `Options` field:
  the library does not read `FM1_STRICT` for it. Strict adds instruction costs, a flash cache,
  timed screen writes and faults on misaligned access; lenient hides those. If `flash_id` is
  known to be `0xB36014` set `Options::flash_part` to that part (confirm the variant's name in
  `FlashPart`; only `P25q80` was seen), through an extra field of `Limits`.
- Stepping: `Machine::run(n)` takes instructions, not time. Call it with 1,000,000 at a time until
  `machine.soc.periph.ms() >= limit.ms`, `halted()` is some, or `limit.wall` has passed.
- Verdict, first that holds: `run` returned an error: `Halted(reason)`, the reason being the
  string as given (an emulator error and `at pc 0x........`, with `cpu1: ` before it for the
  second core). The wall clock ran out, or the emulated time passed with the screen never drawn
  (no pixel of `soc.lcd.fb` other than 0): `TimedOut`. Otherwise `Started`. `lcd_writes` is
  `soc.lcd.frames`. `Sound::Heard` if any of `soc.periph.audio` is not 0, `Started` if
  `audio_halves > 0`, else `None`. Sound never changes the verdict.
- The batch runner also stops on a jump outside all code and on a run of zero `nop`s;
  `Machine::run` was not seen to do either. Such a run ends as `TimedOut` when nothing was drawn.
- `NotChecked` reasons: without the feature, "this build of M-Flasher has no emulator";
  `Model::Unknown`, "the emulator does not know this model"; the load errors above. Never a pass.
- Words, from `TwinReport::lines() -> Vec<String>`:
  - `Started`: "In the emulator the firmware ran for {s} seconds without a fault and drew its
    screen." then "Sound was heard.", "Sound output started, silent." or "No sound output started."
  - `Halted`: "In the emulator the firmware stopped with a fault: {reason}"
  - `TimedOut`: "In the emulator the firmware did not draw its screen in the time given."
  - `NotChecked`: "Not tried in the emulator: {reason}."
  - Always last: "The ROM, the bootloader, the flash chip and the analogue parts are not
    emulated: this is a hint, not proof that a unit starts."
- `pub fn boot_check_apart(image, key, model, limit)` and `boot_check_package_apart(raw, limit)`:
  spawn `std::env::current_exe()` with a hidden command `twin worker` (in `src/cli/twin.rs`),
  the file on standard input, the answer on standard output as one JSON line then the screen's
  bytes. The child gets no `FM1_*` environment variable (the library reads several) and on
  Windows no console window. It is killed after `limit.wall` plus 5 s: `TimedOut`. A child that
  dies otherwise: `Halted("the emulator itself crashed")`. A child that cannot be spawned:
  `NotChecked`. Under `cfg(test)` both call in process, so no test starts a program.
  Reason: release builds abort on panic, so `catch_unwind` cannot help, and a crash in the window
  during a write must not be possible.
- Keep the last report in memory by SHA-256 of the input, key, model and limits, so E3 and E5 run
  one image once.

### Files
`src/twin.rs`; `src/cli/twin.rs` (the hidden command only). Not `formats.rs`, not `Cargo.toml`.

### Tests first
`without_the_feature_nothing_passes`, `an_unknown_model_is_not_checked`,
`an_image_with_no_application_is_not_checked`,
`the_verdict_follows_halt_then_time_then_screen` (on a pure `judge` of observed values),
`every_report_ends_with_the_hint_sentence`, `the_worker_answer_round_trips`,
`the_app_area_is_decrypted_as_packaged` (a hand-made image scrambled with `enc` in the test),
with the feature `a_tiny_image_with_a_blank_screen_times_out` (that hand-made image with a zeroed
`app.bin`, `ms` 1). No halting program is promised: no pi32v2 encoding was checked. If an
all-0xFF `app.bin` halts, add that test. With `FLASHER_TEST_DATA` holding a package:
`a_real_package_starts`, skipped otherwise, which also prints the wall time.

### Done when
The tests pass and `cargo test --release` is green without the feature and with it. The report
says how long 3000 ms took on a real package, if one was there.

### Not in this task
The pre-flight line, the `check` and `snap` commands, anything in the window.

### Hardware check
None.

## Task E3: The check in the pre-flight report

### Goal
Every pre-flight report carries one more line, saying what the emulator saw of the image that
would result.

### Read first
`docs/roadmap/seams.md` (where lane V's table of extra checks is), lane V's `Extra`, `Subject`,
`Check`, `State` and its table, `src/boards.rs` (`Analysis::new`, `Analysis::board`), `src/twin.rs`.

### Behaviour
- `pub fn preflight_extra(subject: &Subject, report: &Report) -> Option<Check>` in `src/twin.rs`,
  added to lane V's table by one line. It is the only line of a file outside the lane.
- The model is `Model::from_board(Analysis::new(&subject.image, subject.flash_id,
  subject.key).board)` (match the real field types in `Subject`).
- It calls `boot_check_apart` with `Limits::default()` and maps the report: id `twin.boot`,
  short "Emulator", the line the first of `TwinReport::lines()`, the reason the other lines
  joined, so the hint sentence is always there. `Started` is `State::Passed`; `Halted` and
  `TimedOut` are `State::Warned`; `NotChecked` is `State::NotChecked`. It is never
  `State::Refused`.
- Without the feature it returns the `NotChecked` check, so a report says the image was not tried.
- Confirm first where lane V calls the extras. The call blocks up to 25 s: it must not be on the
  window's thread. If it is, this task returns `None` from the window's path, says so in its
  report, and E5 shows the line itself.

### Files
`src/twin.rs`, one line in lane V's table. Not lane V's types, not `controller.rs`, not `ui.rs`.

### Tests first
`started_passes`, `a_halt_warns`, `no_screen_in_time_warns`, `not_checked_is_not_a_pass`,
`the_emulator_never_refuses` (each verdict through the mapping), and
`an_unknown_model_gives_a_not_checked_line` through `preflight_extra`.

### Done when
The tests pass, lane V's tests still pass, and `cargo test --release` is green without the
feature and with it.

### Not in this task
The picture, any refusal of a write, a setting to turn the check off.

### Hardware check
- Plan an install of stock firmware: the pre-flight report has an "Emulator" line that passed (in
  a `--features twin` build). Install it: the unit starts and its first screen looks like the
  emulator's.
- Note any firmware that starts on the unit and warns here, or warns not and does not start.

## Task E4: The `twin check` and `twin snap` commands

### Goal
A firmware author or a careful owner checks a package or a flash image from the terminal, with no
unit connected, and saves what the screen showed.

### Read first
`docs/roadmap/seams.md` (the command table and `--json`), `src/cli/twin.rs`, `src/twin.rs`,
`src/formats.rs` (`Package::parse`), `src/boards.rs` (`Analysis::new`), `fwsc::flash_key` in
fm1-emu.

### Behaviour
- `twin check FILE [--ms N] [--strict] [--json]` and `twin snap FILE -o OUT.png [--ms N]
  [--strict]`. No command here opens a unit.
- `FILE` that `Package::parse` takes is checked with `boot_check_package_apart`. A file of exactly
  1 MiB is a flash image: the key is `fm1_soc::fwsc::flash_key` (none: not checked, "no chip key
  in the image"), the model from `Analysis::new(image, None, key).board`. Anything else: exit 2,
  "not a firmware package or a 1 MiB flash image".
- `--ms` from 1 to 60000 (default 3000), else exit 2. The wall-clock limit is 20 s, or 7 s per
  1000 ms asked when that is more.
- `check` prints `TwinReport::lines()`, then "Screen writes: {n}". `--json` prints one object:
  `verdict` (`started`, `halted`, `timed_out`, `not_checked`), `reason` or null, `lcd_writes`,
  `sound` (`none`, `started`, `heard`), `ms`, `strict`, `hint` (the sentence).
- `snap` writes a 240 by 240 RGB PNG with the `image` crate (the emulator has only a BMP writer,
  `fm1_soc::write_bmp`), then prints the lines and "Screen saved to {path}". With no screen it
  writes no file and says "No screen to save." An existing `OUT.png` is refused, exit 2, "that
  file exists".
- Exit codes: 0 `Started`; 1 `Halted` or `TimedOut`; 2 usage, unreadable file or `NotChecked`.

### Files
`src/cli/twin.rs`, small helpers in `src/twin.rs`. Not the command table's own file beyond what
seams.md says a room fills.

### Tests first
`exit_codes_follow_the_verdict`, `the_json_names_every_field`, `a_wrong_file_is_exit_2`,
`ms_out_of_range_is_exit_2`, `snap_writes_a_png_of_240_by_240` (from a made-up `Screen`),
`snap_keeps_an_existing_file`, and without the feature `check_without_the_emulator_is_exit_2`.

### Done when
The tests pass and `cargo test --release` is green without the feature and with it.

### Not in this task
Key presses, sound files, checking what a plan would give from a backup plus a package (lane V's
`preflight` command carries the `twin.boot` line for that).

### Hardware check
None. (The command cannot change a unit.)

## Task E5: The picture in the window

### Goal
The confirmation of a write shows what the emulator's screen showed, beside the pre-flight report,
and a room page checks a dropped package or backup.

### Read first
`docs/roadmap/seams.md` (pages), `src/ui/twin.rs`, `src/controller.rs` (`work`, `work_if`,
`Shared`), how lane V shows the report in `src/ui.rs`, `src/twin.rs`.

### Behaviour
- In the confirmation of a write: the screen's picture at 240 by 240 logical pixels beside the
  report, captioned "What the emulator's screen showed", and under it the hint sentence. With no
  screen: no picture and no caption; the report's line says why. While the run is going:
  "Trying the firmware in the emulator..."
- The run is off the window's thread, through `Controller::work`. `work` is private to
  `controller.rs`, so add one method there, `pub fn twin_check(...)`, which calls `work` with the
  name "the emulator check" and stores the `TwinReport` in `Shared` with the SHA-256 of the image
  it is for. A report for another image is never shown.
- `work` runs one thing at a time and sets `busy`: a write cannot start during a check, for 25 s
  at most. Disable the write button for that time with "Waiting for the emulator check." so a
  click is not silently lost. If E3 already ran the image, E2's kept report is used and nothing
  waits.
- `src/ui/twin.rs`: a page "Emulator". Drop a `.fwsc` or a 1 MiB backup (or a "Choose file"
  button), see the lines and the picture. Same file rules and words as E4. A checkbox "Strict (as
  the unit is timed)". It never offers to write. Without the feature the page says "This build of
  M-Flasher has no emulator."

### Files
`src/ui/twin.rs`; one method and one `Shared` field in `src/controller.rs`; in `src/ui.rs` only
the function where lane V draws the report, one call into `src/ui/twin.rs`.

### Tests first
`a_report_for_another_image_is_not_shown`, `no_screen_no_caption`,
`the_write_button_waits_while_checking`, `the_page_without_the_emulator_says_so`, in the manner of
the window tests already in `src/ui.rs`. No test opens a window.

### Done when
The tests pass, `cargo test --release` is green without the feature and with it, and the drawing
code is reached only through the existing headless tests.

### Not in this task
An animated or playable screen, sound playback, keys, refusing a write on a fail.

### Hardware check
- In a `--features twin` build, start an install: the picture appears in the confirmation with its
  caption, the window stays responsive meanwhile, and the write button works after.
- Drop a backup of the unit on the Emulator page: the picture resembles the unit's screen at start.

## Crates

- `fm1-soc` from https://github.com/joakimeriksson/fm1-emu, commit
  `c782d1ea02d02b65b957e5b54378220f407d2886` (tag `v0.6.1`), MIT, optional, feature `twin`. It
  runs the emulated machine. It pulls in `fm1-core` and `fm1-isa` from the same repository; the
  manifests of the three name no outside crate. `fm1-core` has a build script that only sets the
  `native_jit` cfg. `fm1-isa` carries about 6.5 MB of generated Rust; build time and binary size
  were not measured.
- `image` 0.25 (the foundation adds it, see `docs/roadmap/crates.md`): the PNG of the screen.

## Questions

- May a failed boot check refuse a write? Default: no, it warns. It is a hint from an emulator
  that skips the ROM, the bootloader and the analogue parts.
- Should release builds have `twin` on? Default: off, as the spec says; turning it on is a release
  decision once the hardware checks pass.
- The emulator runs in a child process because release builds abort on panic. Default: keep that
  rather than change `panic` for the whole program.
- SMK-37: the emulator's README says M-VAVE's own SMK-37 firmware runs, so it is checked like the
  FM-1. Nothing was run by us. Default: check it, with the same hint sentence.
- Lenient mode is the default, so a pass can miss faults a unit would have (misaligned access,
  timing). Default: lenient, `--strict` for those who want it; revisit after timing both.

## Needs from the foundation

- The rooms `src/twin.rs`, `src/cli/twin.rs`, `src/ui/twin.rs`, and a way in the command table
  for a hidden command (`twin worker`) that is not listed in help and is reached before any
  window or unit is opened.
- `serde_json` and `image` (with `png`) named in `Cargo.toml`.
- From lane V: `Subject` and `Report` reachable from `src/twin.rs`, and extras called off the
  window's thread.

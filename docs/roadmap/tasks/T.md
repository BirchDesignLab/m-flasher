## Task T1: The history model, with units, timelines, points and the diff by region

### Goal
The store holds snapshots; this task says what they mean. `src/history.rs` files every snapshot
under a unit, orders a unit's snapshots into a timeline of points, and says what differs between
two images region by region, in the words of the flash map. Nothing here writes to a unit or to
the store. The commands, the page and lane C build on it.

### Read first
- `docs/roadmap/SPEC.md` (the rules; lanes F and T) and `docs/roadmap/seams.md`: the sector
  store's snapshot record and calls, how a lane fills its room, where a test gets a unit and an
  image.
- `src/ops.rs`: `Session::plan_restore` (the `same_unit` match: two known unit IDs are compared;
  otherwise the factory ranges are compared, and a unit whose own are blank takes any backup),
  `Session::unit_id`, `backup_unit_id`, `board_from_key`, `Error`.
- `src/boards.rs`: `KEY_MAC`, `Board::factory`, `factory_ranges`, `Analysis::new`, `CHIP_KEY`,
  `FLASH_SIZE`.
- `src/sectormap.rs`: `Region`, `Region::LEGEND`, `Region::name`, `sector_map` (and its `stock`
  fallback when no firmware table is readable), `region_ranges`.
- `src/formats.rs`: `SECTOR`.
- `src/tests.rs`: `FakeFlash`, `unit_id_decides_same_unit`,
  `restore_same_unit_other_unit_other_model`.

### Behaviour
**The store, as this brief writes it.** `seams.md` has the real names. Where it differs, its
names win and the meaning below stays.
- `Store`: the open sector store. `Store::list()` gives every snapshot, `Store::image(id)` an
  image with every sector checked, `Store::put(image, unit_id, model, firmware, why, time)` keeps
  one.
- `Snapshot`: one manifest. This lane reads `id` (text), `unit_id` (`Option`, the 16 hex digits
  `Session::unit_id` holds), `model` (a `Board::key`, or other text when the model was not known),
  `firmware` (the session's `analysis.firmware_text` at the time, so `partial` after an
  interrupted write), `why`, `time` (seconds since 1970, UTC), `sectors` (256 SHA-256 hashes,
  sector 0 first), `sha256` (of the whole image), `pinned`, `label`.
- `why` has four kinds: the hook's first read, the hook's write that verified (with the plan's
  title), a backup file taken in (with its file name), and an image another lane keeps (with
  that lane's text). If the store's `why` is plain text, the hook's two texts are the ones
  `seams.md` gives, a taken-in backup's begins `backup ` and a kept image's begins `kept `.

**Kinds.** In `src/history.rs`:
- `pub enum Kind { Read, Written, Import, Kept }` and `pub fn kind_of(s: &Snapshot) -> Kind`, the
  one function that reads the store's `why`.
- `pub fn is_state(s) -> bool`: `Read`, `Written` or `Import`. Only a state is a point of a
  unit's history. A kept image never is: another lane may keep an image that no unit ever held
  (boot area blank, say), and it must not become something to roll back to.
- `pub fn is_automatic(s) -> bool`: `Read` or `Written`.
- `pub fn is_partial(s) -> bool`: `s.firmware == "partial"`, the word `Session::mark_partial`
  sets and a backup's `.json` then carries.
- `pub fn why_text(s) -> String`: `as read`, `after: {plan title}`, `backup {file name}`, or the
  kept image's own text.
- `pub fn short(id: &str) -> &str`: its first 8 characters (all of it when shorter).
- `pub fn secs(s: &Snapshot) -> u64`: the one place that turns the store's time into seconds.
  `pub fn when(secs) -> String` is local time as `%Y-%m-%d %H:%M`, `pub fn stamp(secs)` local
  time as `%Y%m%d-%H%M%S` (a backup's own stamp), `pub fn rfc3339(secs)` UTC with a `Z`.

**Which unit.** A unit with a unique ID is that ID. Without one the lane goes by factory data, as
`plan_restore` does.
- `pub enum UnitKey { Id(String), Factory(String) }`, with `Clone, Debug, PartialEq, Eq, Hash`.
  `UnitKey::text()` is the 16 hex digits, or `factory-` and the first 12 hex digits of the print.
- `pub fn factory_print(s: &Snapshot) -> String`: the store's hash of sector `KEY_MAC.0 / SECTOR`
  (0xFF), in hex. `pub fn print_of(image: &[u8]) -> String` is the SHA-256 of
  `image[KEY_MAC.0..KEY_MAC.1]` in hex, so the two agree for a snapshot and its image.
  `pub fn blank_print() -> String` is the print of an erased sector (`SECTOR` bytes of 0xFF).
- Only the key and MAC sector is used: every model has it as factory data, and it is what
  `plan_restore` falls back to when the model is unknown. The SMK-37's calibration sector is left
  out so that a history does not split when the model was not identified at one read. A rollback
  still goes through `plan_restore`, which compares every factory range of the board.

Rules, in this order:
1. A state with a unit ID belongs to `UnitKey::Id` of it.
2. A state without one, whose print is not blank, belongs to the one ID unit that has a state
   with the same print, when exactly one has.
3. Otherwise it belongs to `UnitKey::Factory(print)`: states without an ID and with the same
   print are one unit. A blank print never joins an ID unit.

**Timelines and points.**
- `pub struct Timeline { pub unit: UnitKey, pub snapshots: Vec<Snapshot> }`, oldest first, ordered
  by `(secs, id)`. `Timeline::newest()`, `Timeline::model()` (of the newest),
  `Timeline::points() -> Vec<Point<'_>>`, `Timeline::point_of(id) -> Option<Point<'_>>`.
- `pub struct Point<'a> { pub snapshots: Vec<&'a Snapshot> }`: the states in a row that hold the
  same image (equal `sha256`), oldest first. A unit read again unchanged is one point, not many.
  `first()`, `id()` (of the first), `time()` (of the first), `last_seen()` (time of the last),
  `seen()` (how many), `pinned()` (any of them), `label()` (the first that has one).
- `pub struct History { pub units: Vec<Timeline>, pub kept: Vec<Snapshot> }`. `units` holds
  states only, the unit seen most recently first. `kept` holds the kept images.
  - `History::of(all: Vec<Snapshot>) -> History` and `History::load(store) -> Result<History, Error>`.
  - `History::resolve(&self, token) -> Result<&Snapshot, Error>`: a whole id, or the start of
    one. Looks in `units` and in `kept`. Refusals: `no snapshot "{token}" in the history`;
    `"{token}" is too short to name a snapshot: give at least 4 characters` (when it is not a
    whole id); `"{token}" names more than one snapshot ({short ids, comma separated}): give more
    of it`.
  - `History::unit(&self, token) -> Result<&Timeline, Error>`: the start of `UnitKey::text()`.
    Refusals: `no unit "{token}" in the history`; `"{token}" names more than one unit ({texts}):
    give more of it`.
  - `History::timeline_of(&self, id) -> Option<&Timeline>`: the timeline holding that snapshot.
  - `History::find(&self, unit_id: Option<&str>, print: &str) -> Option<&Timeline>`: the history
    of a connected unit. With an ID: the `Id` timeline. Without: if the print is blank, the
    `Factory(blank)` timeline; else the one timeline holding a state with that print, and when
    several do, `Factory(print)` if it is among them, else none.

**Diff by region.** In `src/history/diff.rs` (declared from `src/history.rs`):
- `pub fn region_map(image: &[u8], model: &str) -> Vec<Region>`: `sector_map(image, CHIP_KEY,
  board)`, the board from `board_from_key(model)`, else `Analysis::new(image, None,
  CHIP_KEY).board`. `CHIP_KEY` because that is how `plan_restore` reads a backup.
- `pub fn differing(a: &Snapshot, b: &Snapshot) -> Vec<usize>`: sector numbers whose hashes
  differ, ascending. No image is read.
- `pub struct RegionDiff { pub region: Region, pub differ: Vec<usize>, pub of: usize }` and
  `pub struct Diff { pub sectors: Vec<usize>, pub regions: Vec<RegionDiff>, pub layout_changed: bool }`.
- `pub fn diff_maps(differ: &[usize], a_map: &[Region], b_map: &[Region]) -> Diff`. A sector
  belongs to a region when either map names it so. `regions` holds, in `Region::LEGEND` order,
  every region either map has: `of` counts its sectors, `differ` those of them that differ. A
  sector the two maps name differently counts under both names. `layout_changed` is
  `a_map != b_map`. So a region is "the same" only when no sector either image calls by that
  name differs.
- `pub fn diff_images(a: &[u8], a_model: &str, b: &[u8], b_model: &str) -> Result<Diff, Error>`:
  compares the bytes sector by sector and calls `diff_maps` with the two `region_map`s. Refuses
  `not a full image: {n} bytes, {FLASH_SIZE} expected`.
- `pub fn words(r: Region) -> &'static str`: Boot `bootloader`, Firmware `firmware`, Settings
  `settings`, Pairings `Bluetooth pairings`, Calibration `calibration`, Presets `presets`,
  Sequences `sequences`, Sounds `sounds`, Mac `factory data`, Free `unused space`.
- `pub fn sector_ranges(sectors: &[usize]) -> String`: `04-9B, A0`, hex sector numbers as
  `region_ranges` prints them.
- `Diff::same()`: no sector differs. `Diff::changed() -> String`: the words of the regions that
  differ, joined (`a`, `a and b`, `a, b and c`).
- `Diff::sentence() -> String`:
  - nothing differs: `Nothing differs: the two hold the same image.`
  - else the changed words with a capital first letter, ` changed`, then, when some region is the
    same, `; ` and their words and ` the same`, then `.` Unused space is named only when it
    differs. Example on the stock FM-1 layout: `Firmware and settings changed; bootloader,
    Bluetooth pairings, sounds and factory data the same.`
  - when `layout_changed`, this follows: ` The two firmwares keep their data in different
    places: a sector they name differently is counted under both names.`
- `Diff::lines() -> Vec<String>`: one per region in `regions`: `{name:<12} the same`, or
  `{name:<12} changed  {k} of {of} sectors  {sector_ranges}`, the name from `Region::name`.

### Files
- Changed: `src/history.rs` (the room).
- Added: `src/history/diff.rs`.
- Not touched: `src/store.rs`, `src/ops.rs`, `src/sectormap.rs`, `src/boards.rs`, `src/tests.rs`,
  `src/main.rs`, `Cargo.toml`.

### Tests first
In `#[cfg(test)] mod tests` at the foot of each file, as `picker_tests` in `controller.rs` does.
Snapshots are made by putting images into a store in a temporary folder. Units are
`crate::tests::FakeFlash`. Where `seams.md` shares no image builder, a test makes its own: an
image of `FLASH_SIZE` bytes with the bytes it needs changed; `region_map(&image, "fm1")` then
gives the stock FM-1 layout.
- `a_snapshot_with_a_unit_id_is_filed_under_it`: two IDs give two timelines, each oldest first.
- `a_snapshot_without_an_id_joins_the_one_unit_with_its_factory_data`: rule 2.
- `two_units_with_the_same_factory_data_do_not_take_in_a_snapshot_without_an_id`: rule 3 when
  rule 2 is ambiguous.
- `blank_factory_data_never_joins_a_unit`: an erased key and MAC sector stays in `Factory(blank)`.
- `the_factory_print_of_an_image_is_its_snapshots`: `print_of(image)` equals `factory_print` of
  the snapshot the store made from it.
- `the_timeline_agrees_with_plan_restore_on_the_same_unit`: a session without an ID on image A,
  whose key and MAC sector is not blank (a blank one takes any backup in `plan_restore`); B (A
  with a firmware byte changed) is found by `History::find` and `plan_restore(&B, None, false)`
  allows the whole flash; C (B with a byte at 0xFF800 changed) is not found and `plan_restore`
  warns of another unit.
- `kept_images_are_not_points`: a kept image is in `History::kept` and in no timeline.
- `the_same_image_in_a_row_is_one_point`: A, A, B, A gives three points, the first seen twice.
- `a_prefix_names_one_snapshot_or_is_refused`: the three refusals of `resolve`, by their words.
- `regions_are_said_changed_or_the_same`: the example sentence above, to the letter, and its
  `lines`.
- `a_sector_two_layouts_name_differently_counts_under_both`: `diff_maps` with two hand-made maps.
- `the_same_image_differs_in_nothing`: `same()`, and the sentence for it.

### Done when
The tests above pass and `cargo test --release` is green. `src/history.rs` and
`src/history/diff.rs` name no device call, no `Flash::erase` and no `Flash::program`.

### Not in this task
Storing, taking in backups and retention (T2). Commands (T3, T4). The page (T5, T6). A unit whose
chip key is not `CHIP_KEY` is mapped by the stock layout; no chip key is kept per snapshot.

### Hardware check
None.

## Task T2: Keeping images, taking in old backups, and what is kept

### Goal
Three things on top of the store. Other lanes get two calls to keep and fetch an image. Backups
in the backups folder can be taken into the history without those files being touched. And the
rule for what the history keeps by default exists as one tested function.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md` (the store's put, list, read and drop calls).
- `src/history.rs` and `src/history/diff.rs` from T1: `History`, `Timeline`, `Point`, `Kind`,
  `is_state`, `is_automatic`, `is_partial`, `secs`. Use the store as that file does.
- `src/ops.rs`: `Session::snapshot` (the keys of a backup's `.json`: `firmware`, `unit id`,
  `sha256`, `saved` as `%Y%m%d-%H%M%S` local time), `Session::mark_partial` and
  `Session::backup_stem_at` (a backup saved during an interrupted write says `"firmware":
  "partial"` and is named `...-partial`), `check_backup_file`, `backup_unit_id`,
  `Session::plan_restore` (its `not a full backup` words).
- `src/controller.rs`: `recent_backups` (which files of the folder count as backups: `.bin`, any
  case, not below it).
- `src/boards.rs`: `Analysis::new`, `CHIP_KEY`, `FLASH_SIZE`.
- `src/tests.rs`: `a_backup_that_no_longer_matches_its_checksum_is_refused`,
  `save_as_after_failed_verification_preserves_the_original_recovery_pair`.

### Behaviour
**For other lanes** (`src/history/keep.rs`). Lane C calls these three and nothing else of the
store.
- `pub struct About<'a> { pub unit_id: Option<&'a str>, pub model: &'a str, pub firmware: &'a str, pub why: &'a str }`.
- `pub fn store_image(store: &Store, image: &[u8], about: &About) -> Result<Snapshot, Error>`:
  keeps the image as a kept image (`Kind::Kept`, `why` as given, the time now). Refuses `not a
  full image: {n} bytes, {FLASH_SIZE} expected`. A kept image is in no unit's timeline, is never
  rolled back to and is never dropped by retention.
- `pub fn fetch_image(store: &Store, id: &str) -> Result<Vec<u8>, Error>`: the image of any
  snapshot by its whole id, every sector checked by the store. An unknown id is refused: `no
  snapshot "{id}" in the history`.
- `pub fn forget(store: &Store, id: &str) -> Result<(), Error>`: drops one kept image (a
  cartridge that was deleted). An id that is gone already is fine. A state is refused:
  `{short} is a point of a unit's history, not a kept image: it is not dropped`.

**Taking in backups** (`src/history/keep.rs`).
- `pub enum Taken { New(Snapshot), Already(String), Skipped(String) }`.
- `pub fn import_file(store: &Store, have: &History, path: &Path) -> Taken`, in this order:
  1. The file's metadata: not a regular file is `Skipped("not a file")`; a length other than
     `FLASH_SIZE` is `Skipped("not a full backup: {n} bytes, {FLASH_SIZE} expected")`, before
     anything is read.
  2. Read it. A failure is `Skipped("cannot read {path}: {e}")`.
  3. `check_backup_file(path, &data)`. A refusal is `Skipped` with its text: a backup that fails
     its own checksum is not taken in.
  4. The unit: `backup_unit_id(path)`. The model: the key of `Analysis::new(&data, None,
     CHIP_KEY).board`, else `unknown`. The firmware: the `.json`'s `firmware` when it has one,
     else the analysis's `firmware_text`. The time: the `.json`'s `saved`, read as local time
     (the earlier one when a clock change makes it two); when there is none, or it is a time
     the clock skipped, the file's modified time.
  5. `Already(id)` when the history has a state with the same image SHA-256 and the same time.
  6. Else `Store::put` as `Kind::Import` with the file's name, under that time: the point sits
     in the timeline where the backup was made, not at today. A store failure is
     `Skipped("cannot keep it: {e}")`.
- `pub fn import_folder(store: &Store, dir: &Path) -> Result<Vec<(PathBuf, Taken)>, Error>`: every
  entry of `dir` whose extension is `bin` in any case, by name, not below it. Two files with the
  same image and time give one `New` and one `Already`. Fails only when the folder cannot be
  listed (`cannot read the folder {dir}: {e}`) or the store cannot be listed.
- The files are only read. Nothing in the folder is moved, renamed, written or deleted, and no
  file is added to it.
- **Partial backups.** One saved while a write was interrupted is taken in like any other and
  stays marked: its firmware is `partial`, so `is_partial` holds. It is kept for the record (its
  untouched sectors may be all that is left of a preset) and, being taken in, is never dropped by
  retention. It is never a point to roll back to (T4 refuses it; T6 switches the key off).

**What is kept** (`src/history/retain.rs`). Only automatic snapshots (`is_automatic`) that are
neither pinned nor labelled can be dropped. A taken-in backup, a pinned or labelled snapshot and
a kept image are never dropped.
- `pub const KEEP_NEWEST: usize = 100;`
- `pub fn to_drop(t: &Timeline) -> Vec<String>` is `to_drop_keeping(t, KEEP_NEWEST)`;
  `pub fn to_drop_keeping(t: &Timeline, newest: usize) -> Vec<String>` gives the ids to drop:
  1. In a run of states with the same image, the first and the last stay. The ones between are
     dropped when they can be.
  2. Of what remains, the newest `newest` stay.
  3. Of what remains and is older, one stays when it is the timeline's oldest, or the first or
     the last of what remains on its day (the day is `secs / 86_400`, UTC). The others are
     dropped when they can be.
- `pub struct Tidied { pub dropped: Vec<String>, pub kept: usize }` and
  `pub fn tidy(store: &Store, dry_run: bool) -> Result<Tidied, Error>`: `to_drop` over every
  timeline, then the store's drop call for those ids (not when `dry_run`). The store then lets
  go of sectors no remaining snapshot names; that part is the store's.
- `pub const KEPT_WORDS: &str = "Keeps a unit's newest 100 snapshots, then the first and last of each day. Its oldest, and every pinned, labelled or taken-in one, stay for ever.";`
- Nothing here runs by itself. `history prune` (T3) and the page (T6) call `tidy`. `seams.md`
  says whether the snapshot hook calls it too.

### Files
- Added: `src/history/keep.rs`, `src/history/retain.rs`.
- Changed: `src/history.rs` (declares the two, re-exports `store_image`, `fetch_image`, `forget`).
- Not touched: `src/store.rs`, `src/ops.rs`, `src/controller.rs`, `src/tests.rs`, any file in a
  backups folder.

### Tests first
Stores and backup folders are temporary folders. A backup pair is made with
`Session::save_backup(Some(&dir))` on a `FakeFlash` unit, or written by the test (a `.bin` and a
`.json` with the right `sha256`).
- `a_kept_image_comes_back_whole_and_is_no_point`: `store_image` then `fetch_image` gives the
  same bytes; `History::load` has it in `kept` and in no timeline.
- `forget_drops_a_kept_image_and_refuses_a_point`.
- `a_backup_is_taken_in_under_its_own_time_and_unit`: the snapshot's unit is the `.json`'s, its
  time the `.json`'s `saved`, its kind `Import`, its image the file's.
- `the_backups_folder_is_only_read`: after `import_folder` the folder has the same names, bytes
  and modified times, and nothing new.
- `taking_in_twice_adds_nothing`: the second run is all `Already`.
- `a_backup_that_fails_its_checksum_is_skipped`: one byte changed in the `.bin`; the reason
  names the SHA-256.
- `a_file_that_is_not_a_full_image_is_skipped`: by the `not a full backup` words.
- `a_bin_without_a_json_is_taken_in_by_what_the_image_says`: no unit ID, the file's modified
  time, the firmware from `Analysis`.
- `a_partial_backup_is_taken_in_and_stays_marked`: `"firmware": "partial"` in the `.json` gives
  a state for which `is_partial` holds.
- `pinned_labelled_and_taken_in_snapshots_are_never_dropped`.
- `the_middle_of_a_run_of_one_image_is_dropped`: of five reads of one image the first and the
  last stay.
- `beyond_the_newest_a_day_keeps_its_first_and_last`: `to_drop_keeping(t, 3)` over states on
  three days.
- `tidy_drops_exactly_what_to_drop_names`: every snapshot that stays still reads back whole,
  kept images are untouched, and a dry run drops nothing.

### Done when
The tests above pass and `cargo test --release` is green.

### Not in this task
Commands (T3). The page's TAKE IN BACKUPS key (T6). Taking backups in by itself at start: it
happens only when asked. A limit by age or by size on disk. Removing a taken-in backup from the
history.

### Hardware check
None. (T3 has the line for taking in a real backups folder.)

## Task T3: The history and diff commands

### Goal
`m-flasher history` shows the units the history knows and a unit's points, pins and labels them,
takes in backups and prunes. `m-flasher diff` says what differs between two points, or between a
point and a backup file, by region. Both have a `--json` form. Neither opens a unit.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`: the command table, what a command is handed
  (its arguments, the store, the backups folder, where its lines go), and the `--json` form.
- `src/cli.rs`, or what the foundation made of it under `src/cli/`: `USAGE`, `main`, `run`,
  `default_backup_dir`, how a refusal is printed (`Refused: ...`).
- `src/history.rs`, `src/history/diff.rs`, `src/history/keep.rs`, `src/history/retain.rs` from T1
  and T2.
- `src/ops.rs`: `check_backup_file`, `Error`.

### Behaviour
The rooms are `src/cli/history.rs` and `src/cli/diff.rs`. Each holds one function that takes the
store, its arguments and a sink for its lines (`&mut dyn FnMut(String)`), so a test can run it;
how the table calls it is in `seams.md`. A refusal is an `Error::Refused` with the words below.

**`history`**
```text
m-flasher history [--unit UNIT] [--json]
m-flasher history pin ID | unpin ID | label ID [TEXT]
m-flasher history import [BACKUP.bin | FOLDER]
m-flasher history prune [--dry-run]
```
- No history at all: `No history yet: it starts the first time a unit is read. Old backups can
  be taken in: m-flasher history import`.
- Several units and no `--unit`: one line a unit, the most recent first:
  `Unit {UnitKey::text} · {model} · {n} points · newest {when}`, then
  `A unit's points: m-flasher history --unit {the first 4 characters of the first unit}`. The
  model is the board's `name` when the snapshot's model is a board key, else the text as it is.
- One unit, or `--unit UNIT` (through `History::unit`): its header line, then its points, oldest
  first, one line each: `  {short id}  {when}  {firmware}  {why_text}`, then as they apply
  ` · seen {n} times, last {when}`, ` · pinned`, ` · "{label}"`, and for a partial one
  ` · PARTIAL: saved while a write was interrupted`. The id is the point's first snapshot's.
- Kept images are not listed. When there are some, a last line says `{n} images kept for other
  features.`
- `--json`: one document,
  `{"units": [{"unit", "unit_id", "model", "points": [{"id", "time", "firmware", "why", "why_text", "pinned", "label", "partial", "sha256", "seen", "last_seen", "snapshots"}]}], "kept": [{"id", "time", "why_text", "sha256"}]}`.
  Times are `rfc3339`. `why` is `read`, `written`, `import` or `kept`. `snapshots` holds the ids
  of the point's snapshots, oldest first. `unit` is `UnitKey::text`; `unit_id` and `label` are
  null when there is none.
- `pin ID` pins the snapshot `ID` names: `Pinned {short} ({when}, {firmware}): it is never
  dropped.` `unpin ID` unpins every pinned snapshot of the point that holds it: `Unpinned
  {short}.`
- `label ID TEXT` sets the label on the point's first snapshot and clears it from the point's
  others: `Labelled {short} "{text}".` Without TEXT the point's labels are cleared: `Label
  removed from {short}.` `pub fn clean_label(text: &str) -> Result<Option<String>, Error>` in
  `src/history.rs` trims; empty is `None`; more than 40 characters, or a control character, is
  refused: `a label is 1 to 40 characters on one line`.
- The two acts are `pub fn pin(store, history, id, on: bool) -> Result<(), Error>` and
  `pub fn label(store, history, id, text: Option<&str>) -> Result<(), Error>` in
  `src/history.rs`; the page uses them too. A kept image is refused by both: `{short} is an
  image another feature keeps, not a point of a unit's history`.
- `import` with no argument takes the backups folder (`--backup-dir`, else
  `default_backup_dir()`); with a folder, that folder; with a `.bin`, that file. One line each:
  `taken in        {name}: {short} ({when}, {firmware})`, `already there   {name}`,
  `skipped         {name}: {reason}`. A partial one says `taken in        {name}: {short}
  (partial: saved while a write was interrupted; kept for the record, not offered for
  rollback)`. Then `{a} taken in, {b} already there, {c} skipped. The files were only read.`
  `--json`: `{"files": [{"file", "result", "id", "reason"}]}`, `result` being `taken_in`,
  `already_there` or `skipped`.
- `prune`: `tidy(store, false)`, then `Dropped {n} snapshots; {m} kept.` and `KEPT_WORDS`.
  `prune --dry-run`: `tidy(store, true)`, then `Would drop {n} snapshots:` and a line for each
  as in the list. `--json`: `{"dropped": [ids], "kept": m, "dry_run": bool}`.
- Anything else after `history` is refused with the four usage lines above.

**`diff`**
```text
m-flasher diff A B [--json]
```
- A and B are each a snapshot (`History::resolve`), or, when the word names a file that exists,
  a backup `.bin`: read, refused with `not a full backup: {n} bytes, {FLASH_SIZE} expected` when
  it is not `FLASH_SIZE`, and checked with `check_backup_file`. A file's model is the key of
  `Analysis::new(&data, None, CHIP_KEY).board`, else `unknown`.
- A snapshot's image comes through `fetch_image`, so a damaged store is said and nothing is
  compared.
- Text: `A  {short}  {when}  {firmware}` and the same for B (a file: `A  {file name}
  {firmware_text}`); `A is a {model}, B is a {model}.` only when they differ; `Diff::sentence()`;
  `Diff::lines()` each indented by two; `{n} of 256 sectors differ.`
- `--json`: `{"a": {"id" or "file", "firmware", "model"}, "b": {...}, "same": bool, "sectors": [numbers], "layout_changed": bool, "regions": [{"region", "words", "changed", "sectors", "of"}], "sentence"}`.
  `region` is `Region::name`.

### Files
- Changed: `src/cli/history.rs`, `src/cli/diff.rs` (the rooms), `src/history.rs` (`clean_label`,
  `pin`, `label`).
- Not touched: the command table and the foundation's other files in `src/cli/`, `src/ops.rs`,
  `src/store.rs`, `src/main.rs`.

### Tests first
Each test runs the command's function on a store in a temporary folder and reads its lines. JSON
is parsed with `serde_json` and read by field.
- `an_empty_history_says_how_it_starts`.
- `history_lists_the_units_when_there_are_several`: the most recent first, with the hint line.
- `history_lists_one_units_points_oldest_first`: a run of one image is one line with `seen`.
- `history_json_names_units_points_and_snapshots`.
- `a_unit_is_named_by_the_start_of_its_key_or_refused`.
- `pin_unpin_and_label_change_the_store`: read back through `History::load`; unpin clears every
  pin of the point; a label moves to the point's first snapshot.
- `a_label_is_1_to_40_characters_on_one_line`, and a kept image is refused by `pin` and `label`.
- `prune_dry_run_drops_nothing_and_says_what_would_go`.
- `import_says_taken_in_already_there_and_skipped`: a folder with a good pair, the same again,
  and a short file; then the summary line.
- `diff_says_the_regions_and_counts_the_sectors`.
- `diff_takes_a_backup_file_for_either_side`: a file that fails its checksum is refused.
- `diff_json_lists_the_sectors_and_regions`.

### Done when
The tests above pass and `cargo test --release` is green. `src/cli/history.rs` and
`src/cli/diff.rs` do not name `find_devices`, `Device`, `Connection` or `Session`: the two
commands work with no unit and never open one.

### Not in this task
`rollback` and `history export` (T4). Comparing against the connected unit: `rollback` shows that.
A command that drops a single snapshot by hand.

### Hardware check
- With an FM-1 connected, run `m-flasher info`, then `m-flasher history`: one unit, its newest
  point dated now, the firmware the unit shows.
- `m-flasher history import`: the counts match the `.bin` files in the backups folder, and those
  files have the dates and sizes they had before.
- Install another firmware, then `m-flasher diff A B` with the two newest ids: firmware changed,
  factory data the same.

## Task T4: Rollback as a plan and a command, and a point exported as a backup

### Goal
`m-flasher rollback` puts a unit back to a point of its own history. The plan comes from
`Session::plan_restore` and is written by `Session::apply`, so every restore rule holds and only
the sectors that differ are written. `history export` writes a point out as an ordinary backup
pair, which is also how the window will hand a point to its restore (T6).

### Read first
- `docs/roadmap/SPEC.md` (rules 1 to 3), `docs/roadmap/seams.md`: how a command gets a session
  on the one unit, the shared confirm-and-apply and restart, the `--json` form, the snapshot
  hook, how a test damages a stored sector.
- `src/ops.rs`: `Session::plan_restore` (all of it), `Plan` (`title`, `notes`, `warnings`,
  `sectors`, `describe`), `Session::apply` (it picks the unit's own screen text from the start of
  the plan's title), `Session::ensure_backup`, `Session::snapshot` (the `.json` keys),
  `create_backup_files` and `Backup::write` (both names reserved first, both synced, both removed
  when either fails), `check_backup_file`, `backup_unit_id`.
- `src/cli.rs` or its successor: `confirm_and_apply`, `restart`, the `restore` branch of `main`.
- `src/formats.rs`: `check_boot_area`, `BOOT_AREA`, `SECTOR`. `src/boards.rs`: `factory_ranges`,
  `Analysis::new`, `KEY_MAC`.
- `src/history.rs`, `src/history/diff.rs`, `src/history/keep.rs` from T1 and T2;
  `src/cli/history.rs` from T3.
- `src/tests.rs`: `restore_same_unit_other_unit_other_model`, `unit_id_decides_same_unit`,
  `a_restore_can_keep_the_units_bootloader`.

### Behaviour
**The plan** (`src/history/rollback.rs`).
- `pub struct Facts { pub diff: Diff, pub boot: Option<(String, String)>, pub cannot_start: Option<String> }`
  and `pub fn facts(point: &[u8], point_model: &str, now: &[u8], now_model: &str) -> Result<Facts, Error>`.
  `diff` is `diff_images(point, .., now, ..)`. `boot` is the point's and the unit's
  `Analysis::bootloader_text` when their first `BOOT_AREA` bytes differ. `cannot_start` is
  `check_boot_area(point)`'s reason when it fails.
- `pub struct Rollback { pub plan: Plan, pub facts: Facts, pub lines: Vec<String> }`.
- `pub fn plan_rollback<F: Flash>(s: &Session<F>, store: &Store, history: &History, target: &Snapshot, keep_bootloader: bool) -> Result<Rollback, Error>`,
  in this order:
  1. A kept image is refused: `{short} is an image another feature keeps, not a point of a
     unit's history`.
  2. A partial point is refused: `{short} was saved while a write was interrupted: it is not a
     state the unit ran in, so it is not rolled back to. To write it all the same, export it and
     restore the file: m-flasher history export {short} FILE.bin, then m-flasher restore
     FILE.bin`.
  3. The point must be in this unit's history: `history.find(s.unit_id.as_deref(),
     &print_of(&s.flash))` must be the timeline that holds it. Else: `{short} is from another
     unit ({UnitKey::text}): a rollback goes back to a point of this unit's own history. To put
     that image on this unit, export it and restore the file; its factory data is then left
     out`. This is stricter than `restore`, on purpose.
  4. `fetch_image(store, &target.id)`. The store checks every sector; its error is returned and
     nothing is planned.
  5. `s.plan_restore(&image, target.unit_id.as_deref(), keep_bootloader)?`. Its refusals (another
     model), its allowed ranges, notes and warnings stand as they are. Nothing of it is removed.
  6. `plan.title = format!("Restore the unit as it was on {}", when(secs(target)))`. It must
     begin with `Restore`: `Session::apply` picks the unit's own screen text from the start of
     the title, and any other start shows BOOTLOADER on the unit.
  7. `facts(&image, &target.model, &s.flash, board key or "unknown")`.
  8. At the front of `plan.notes`: `Against the unit as it is now: {facts.diff.sentence()}`.
  9. When the plan writes a sector below `BOOT_AREA` and `facts.boot` is some, a note: `The
     bootloader differs too: this puts back the point's ({point's}). To keep this unit's
     ({unit's}), keep the bootloader (--keep-bootloader, or the box in the window).`
  10. When the plan writes a sector below `BOOT_AREA` and `facts.cannot_start` is some, a
      warning: `The point's boot area cannot start the unit ({reason}): the unit did not start
      as it was then. Keep this unit's bootloader instead.`
  11. When the plan writes a sector inside `factory_ranges(&s.flash, board)` (`KEY_MAC` when the
      board is unknown), a note: `This writes the unit's factory data as the point holds it
      ({ranges_text}).`
  12. `lines`, what is shown before the plan:
      ```text
      Rollback to {when} · {firmware} · {short}{ · "label"}{ · pinned}
        {why_text}{ · seen {n} times, last {when}}
      The unit as it is now: {s.analysis.firmware_text}
        {facts.diff.sentence()}
        {each of facts.diff.lines(), indented by four}
        {n} of 256 sectors differ; this plan writes {plan.sectors.len()} of them.
      ```
- `pub fn previous<'a>(t: &'a Timeline, now: &[u8]) -> Option<&'a Snapshot>`: the first snapshot
  of the newest point that is not partial and whose image SHA-256 differs from that of `now`.

**The command** (`src/cli/rollback.rs`).
```text
m-flasher rollback ID|previous [--keep-bootloader] [--yes] [--restart] [--json]
```
- It gets a session on the one unit the way `restore` does (the model, loader and info lines are
  printed as today; `--device`, `--board` and `--backup-dir` hold). The hook has by then kept
  the unit as read.
- `ID` goes through `History::resolve`. `previous` goes through `previous` on the unit's
  timeline; none is refused: `this unit's history holds no earlier point to go back to`. A unit
  with no timeline is refused: `this unit has no history yet`. No argument is refused with the
  usage line and the unit's five newest points as `history` lists them.
- Then `plan_rollback`, its `lines`, and the shared confirm-and-apply. So the user is shown, in
  this order: the point, what differs by region, the two sector counts, `plan.describe()` (the
  title, `Writes N sectors (K KiB): ranges`, every note), each warning as `WARNING: ...`, and the
  question `Type "yes" to write: `. Only `yes`, or `--yes`, writes. Anything else prints `Nothing
  written.`
- `Session::apply` then saves the recovery backup before the first erase, as for every write,
  and the hook keeps the result as a new newest point. A rollback adds to the history; it never
  removes from it.
- When the point is the unit as it is, the plan has no sectors and `describe` says so; nothing
  is asked.
- `--restart` starts the unit afterwards, as for `restore`.
- `--json` never asks. Without `--yes` it writes nothing and prints `{"point": {...}, "diff":
  {...}, "plan": {"title", "sectors", "ranges", "notes", "warnings"}, "written": false}`. With
  `--yes` it applies through `Session::apply` and prints the same with `"written": true` and
  `"log"`, the lines `apply` logged. `point` is a point as `history --json` gives it, `diff` as
  `diff --json` gives it, `ranges` pairs of first and last address.

**A point as a backup pair** (`src/history/rollback.rs`).
- `pub fn export_pair(store: &Store, s: &Snapshot, path: &Path) -> Result<PathBuf, Error>`: the
  image (through `fetch_image`) to `path`, and beside it a `.json` with `model`, `firmware`,
  `unit id` (the ID, else what `Session::info` writes for an unknown one), `sha256`, `saved` (`stamp` of the
  snapshot's time), `tool` (`m-flasher {version}`) and `history` (the snapshot's id). Built with
  `serde_json`, not by hand: the firmware text was read from a unit. `path` must end in `.bin`
  (`the file name must end in .bin`). Both names are reserved with `create_new` before anything
  is written, and neither is ever replaced: `{path} or its .json already exists. Choose a new
  name.` Both files are synced; when either write fails both are removed. `seams.md` names the
  data folder's writer that does this and gives the files to the user who ran sudo; use it.
- So `check_backup_file` passes for the pair, `backup_unit_id` reads the unit, and `restore`
  takes it like any backup.
- `m-flasher history export ID FILE.bin` (in `src/cli/history.rs`): `Exported {short} to {path}
  and its .json. It restores like any backup: m-flasher restore {path}`. A partial point is
  exported with one more line: `It was saved while a write was interrupted: restoring it leaves
  the unit as it was then.` The usage lines of T3 gain this one.

### Files
- Added: `src/history/rollback.rs`.
- Changed: `src/cli/rollback.rs` (the room), `src/cli/history.rs` (`export`), `src/history.rs`
  (declares `rollback`).
- Not touched: `src/ops.rs` (nothing is added to `plan_restore`, and nothing but it plans the
  write), `src/store.rs`, `src/controller.rs`, `src/ui.rs`.

### Tests first
Units are `FakeFlash`, with `own` set for a unit ID. The command's function is run with `--yes`.
- `a_rollback_writes_only_the_sectors_that_differ`: two states differing in two sectors; the
  plan's sectors are those two; after `apply` the unit holds the point's image and
  `recovery_path()` is some.
- `a_rollback_title_begins_with_restore`.
- `a_rollback_adds_a_point_and_removes_none`: after it the timeline has one more point.
- `a_point_of_another_unit_is_refused`, by its words.
- `a_partial_point_is_not_rolled_back_to`.
- `a_kept_image_is_not_rolled_back_to`.
- `another_models_point_is_refused_by_plan_restore`: the unit's ID on an image with the SMK-37
  calibration marker, the session set to the FM-1: the words are `plan_restore`'s own.
- `keep_bootloader_leaves_the_boot_area_out`: no allowed range begins below `BOOT_AREA`, and
  `plan_restore`'s note is there.
- `a_bootloader_that_differs_is_said`: note 9, with both bootloader texts.
- `a_point_whose_boot_area_cannot_start_the_unit_warns`: a point with an erased boot area.
- `previous_is_the_newest_point_that_differs_from_now`: partial ones and the unit's own image
  are passed over.
- `a_damaged_sector_in_the_store_stops_the_rollback_before_any_write`: nothing is programmed
  (`FakeFlash::programmed` is 0).
- `rollback_json_without_yes_writes_nothing`.
- `an_exported_point_restores_as_a_backup_file`: `check_backup_file` passes, `backup_unit_id`
  gives the unit, and `plan_restore` on the file gives the sectors `plan_rollback` gives.
- `export_never_replaces_a_file`: with the `.bin` there, and with only the `.json` there.

### Done when
The tests above pass and `cargo test --release` is green. `src/history/rollback.rs` and
`src/cli/rollback.rs` name neither `erase` nor `program`. `Plan::new` is reached only through
`plan_restore`.

### Not in this task
The window (T5, T6). Rolling back by region ("only the presets of that point"): a new planner,
not built. Keeping the bootloader by default: a rollback restores what `restore` restores, says
when the bootloader differs, and offers `--keep-bootloader`.

### Hardware check
- FM-1 with stock firmware: `m-flasher info`, install another firmware, then `m-flasher rollback
  previous`. Before the question it names the earlier point and says firmware changed and
  factory data the same. Type `yes`: the unit's screen says RESTORE BACKUP and counts sectors,
  then DONE - VERIFIED. Switched off and on, it runs the stock firmware with the presets it had.
- A recovery backup with the time of the rollback is in the backups folder.
- `m-flasher history`: a new newest point, `after: Restore the unit as it was on ...`.
- With m-bootloader installed after the earlier point: `rollback previous` says the bootloader
  differs. With `--keep-bootloader`, hold PLAY while switching on afterwards: the recovery menu
  is still there.
- `m-flasher rollback previous`, answered with Enter alone: `Nothing written.`, and the unit
  starts as before.

## Task T5: The history page, a timeline over the flash map

### Goal
The window gains the history page: the connected unit's points on a track with a scrubber, a
display that says what the point under the scrubber is, and the flash map with the sectors that
differ from now outlined. It only looks: nothing is written to a unit or to the store. For a
player who wants to see what changed and when.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`: the pages list, what a page is handed each
  frame (the controller, its `Shared` copy, the painter and helpers, whether a dialog is over
  it), how a page reaches the store, and how it learns which snapshot the session last kept.
- `src/ui.rs`, or where the foundation moved these: `Board`, `Painter` (`rect`, `frame`, `vgrad`,
  `hline`, `vline`, `text`, `text_fit`, `measure`, `label`), `key`, `led`, `hatch`, `lock`,
  `region_color`, the colours (`INK`, `DIM`, `LAV`, `LAVLINE`, `MINT`, `KEYINK`, `LCD1`, `LCD2`,
  `LCDINK`, `WARN`), `ControlState`, `accessible_control`, `accessible_key`, `accessible_text`,
  `accessible_progress` (how a value and its bounds go on a node), `flash_map` (the grid's
  numbers, how a marked sector is drawn and the others dimmed, the legend, the hover line, the
  one spoken summary), the LCD block of `App::ui`, `prompt`, and `accessibility_tests`.
- `src/controller.rs`: `Shared` (`device`, `map`, `busy`, `phase`), `Controller::snapshot`, how
  `work_if` runs one thing at a time on a thread and asks for a repaint.
- `src/history.rs`, `src/history/diff.rs`, `src/history/keep.rs` from T1 and T2.

### Behaviour
Board coordinates are those of the 1536 x 1024 board, for a page body that begins under the
masthead rule at y = 128, as the first page's does. If `seams.md` gives a page a smaller
rectangle, keep the order and scale into it.

**What it shows** (`src/history/view.rs`, pure, no egui).
- `pub struct PointView { pub id: String, pub ids: Vec<String>, pub time: u64, pub last_seen: u64, pub seen: usize, pub firmware: String, pub why: String, pub pinned: bool, pub label: Option<String>, pub partial: bool, pub differ: Vec<usize> }`.
- `pub struct View { pub unit: String, pub model: String, pub connected: bool, pub points: Vec<PointView>, pub reference: String, pub units: usize, pub which: usize }`.
- `pub fn load(history: &History, now: Option<&str>, which: usize) -> Option<View>`. `now` is the
  id of the snapshot the session last kept. When it is in a timeline, that timeline is shown,
  `connected` is true and that snapshot is the reference. Otherwise `history.units[which %
  len]` is shown and its newest snapshot is the reference. Each point's `differ` is
  `differing(first, reference)`. None when the history has no unit.
- `pub fn step(at, n, by: isize) -> usize`, held at the ends. `pub const TRACK_POINTS: usize = 96;`
  `pub fn window(first, at, n) -> usize`: the first shown point, moved as little as needed for
  `at` to be among the `TRACK_POINTS` shown. `pub fn track_x(k, shown) -> f32`: `50.0 + 829.0 *
  k / (shown - 1)`, and 879.0 for a single point. `pub fn nearest(x, shown) -> usize`.
- `pub fn lcd(view, at, diff: Option<&Diff>) -> [String; 5]`: `{at + 1}/{n}`; `when(time)`; the
  firmware in capitals; `why` in capitals with ` · PINNED` and ` · "{label}"` as they apply; and
  the bottom line:
  - the reference's own point: `THIS IS THE UNIT AS IT IS NOW` (not connected: `THE NEWEST POINT
    OF THIS UNIT`);
  - another point with nothing differing: `THE SAME AS NOW` (`THE SAME AS THE NEWEST POINT`);
  - with a diff: `{Diff::changed() in capitals} DIFFER FROM NOW · {n} SECTORS` (`DIFFERS` for one
    region; `FROM THE NEWEST POINT` when not connected);
  - before the diff is ready: `{n} SECTORS DIFFER FROM NOW`;
  - a partial point has `INTERRUPTED WRITE · ` in front.
- `pub fn spoken(view, at, diff) -> String`: `Point {at + 1} of {n}. {when}. Firmware {firmware}.
  {why}.`, then ` Pinned.` and ` Labelled {label}.` as they apply, then the bottom line in
  sentence case.

**Loading.** The page never locks the unit and never talks to a device. It keeps its state in an
`Arc<Mutex<..>>` and runs one job at a time on a thread of its own, which ends by asking for a
repaint, as the controller's threads do. A result from an older request is dropped. It loads
when first shown, and again when the session's snapshot id or the presence of a unit changes. For
the point under the scrubber it asks for `diff_images(point image, reference image)` through
`fetch_image`, once the scrubber has rested there for a frame, and keeps the answers by id.
Until an answer comes, the sectors (from the hashes) are shown and the words wait. A store that
cannot be read is said on the status line and the page stays up.

**The left column** (x 38 to 891).
- `p.label(38, 148, "UNIT HISTORY", None)`; right-aligned at x = 891, `tech` 15, `LAV`: `UNIT
  {unit} · {model}`, and ` · {which + 1} OF {units}` when no unit is connected and there are
  several.
- The display, where the first page has its own and drawn the same way: bezel `r(38, 158, 853,
  212)`, glass `r(62, 173, 805, 182)` with the `LCD1` to `LCD2` gradient, the frame and the scan
  lines, `vline(346, 185, 312)`, `hline(84, 845, 317)`. In `lcd` type and `LCDINK`: `POINT` at
  (92, 214) size 30; `lcd[0]` at (92, 262) size 58; `lcd[1]` at (372, 214) size 58 fitted to
  470; `lcd[2]` at (372, 254) size 30; `hline(372, 845, 272)`; `lcd[3]` at (372, 293) size 30;
  `lcd[4]` at (84, 337) size 29 fitted to 740. No blinking cursor.
- `p.label(38, 388, "TIMELINE", Some(891))`.
- The track: a bar `r(50, 432, 829, 6)`, filled 0x1d1917, framed 0x6c6464. The shown points
  (`window`, at most `TRACK_POINTS`) are marks at `track_x`, y = 435: the point under the
  scrubber is `led(.., true)`; the others are `led(.., false)` when 48 or fewer are shown, else
  ticks `r(x - 1, 427, 2, 16)` in 0x4f6a62. A partial point's tick is `WARN`. A pinned point has
  a `MINT` triangle above it, (x - 4, 414), (x + 4, 414), (x, 421). A labelled point has a `LAV`
  square under it, `r(x - 3, 446, 6, 6)`. The scrubber is a cap drawn with `key(p, r(x - 9, 412,
  18, 46), true, hovered, disabled, focused)`. Under the track at y = 462, `tech` 12: at the
  left the first shown point's date in `DIM`, with `◂ {first} EARLIER · ` in front when points
  are off the left end; at the right, right-aligned at 879, `NOW` in `LAV` when the last shown
  point is the reference, else that point's date.
- Keys at y = 484, 38 high, drawn with `key` and `cond` 18 text as CHOOSE FILE is: EARLIER
  `r(38, 484, 150, 38)`, LATER `r(198, 484, 150, 38)`, NOW `r(358, 484, 110, 38)` (NEWEST when
  not connected), and, only when no unit is connected and there are several, OTHER UNIT `r(741,
  484, 150, 38)`, which shows the next unit.
- `p.label(38, 552, "THIS POINT AGAINST NOW", Some(891))` (`AGAINST THE NEWEST POINT` when not
  connected) over a frame `r(38, 562, 853, 224)` in `LAVLINE`. Inside, one cell for each region
  of the diff, in its order, in two columns of five (the map has ten regions at most): the
  first five down from x0 = 56, the rest down from x0 = 478, at y = 586 and every 24 below.
  A cell: a square `r(x0, y - 8, 16, 16)` in `region_color` (`hatch` for Free); `Region::name`
  at x0 + 26, `tech` 15, `INK`; at x0 + 160, `tech` 14, either `THE SAME` in `DIM` or
  `DIFFERS · {k} OF {of}` in 0xf4efe4, the outline colour of a marked sector. The sector
  numbers are on the map and in `diff`'s lines, not here. Before the diff is ready: one line,
  `READING THE POINT…`, in `DIM`. The frame's lower part, from y = 706, is left free for T6.
- `p.label(38, 884, "HISTORY", Some(891))` over a frame `r(38, 900, 853, 96)` in 0x50465a: at
  (56, 924) `tech` 15 `INK`, `{n} POINTS · {pinned} PINNED · {labelled} LABELLED`; at (56, 950)
  `tech` 13.5 `LAV`, `KEPT_WORDS` in capitals, fitted to 815; at (56, 976) `plex` 13, the status
  (`READING THE HISTORY…`, or a failure in `WARN`).
- No history at all: the display says `NO HISTORY YET` and, on its bottom line, `IT STARTS THE
  FIRST TIME A UNIT IS READ`; the track is empty and the keys are off.

**The right column: the flash map.** The grid has the first page's numbers: `(gx, gy, gw, gh,
pad, gap) = (972, 198, 528, 532, 4, 5)`, the column letters at y = 187, the row numbers at x =
938, the label `FLASH MAP` and `1 MiB = 256 × 4 KiB` on the line at y = 148. The page paints the
grid itself in its own file, with the shared `hatch`, `lock` and `region_color`: `flash_map` is
tied to the controller's marks and is left as it is.
- The regions are the reference's: `Shared::map` when connected (it is the unit's map as it is
  now), else `region_map` of the reference's image, from the worker.
- A sector in the point's `differ` gets the outline of a sector that will change (0xf4efe4, 2
  wide, 1.5 outside). When any differ, the others are drawn at 0.42. Free sectors are hatched.
  A calibration sector that does not differ has the lock.
- The region legend, laid out as `flash_map` lays it out (three a row from x = 938, y = 762,
  190 apart, 24 down), then `hline(938, 1500, 848)`, then at y = 862 the two marks: an outlined
  square, `DIFFERS FROM NOW · {n}`, and a square filled 0x3b4a45, `THE SAME`.
- Under the pointer, at (938, 906), `plex` 14, `DIM`: `SECTOR {i:02X} · 0x{a:05X}-0x{b:05X} ·
  {region}`, then ` · differs from now` or ` · the same`.

**Controls and accessibility.** A control is live only when the page is not under a dialog and
the controller is neither busy nor choosing a file; under a dialog every control is hidden from
AccessKit (`exposed: false`), as the first page's are.
- The scrubber is one control over `r(38, 404, 853, 66)`: `ui.interact` with
  `Sense::click_and_drag()`; a press or a drag puts it on `nearest` of the pointer's x. Its node
  is a slider: `WidgetInfo::slider(enabled, (at + 1) as f64, "Timeline")`, with 1 and `n` as its
  bounds and `spoken(..)` as its value, set through `accesskit_node_builder` the way
  `accessible_progress` sets bounds. While it has focus, Left and Right step by one and Home and
  End go to the ends; `Memory::set_focus_lock_filter` with `horizontal_arrows` keeps those keys
  from moving focus, as egui's own slider does. It also adds AccessKit's `Increment` and
  `Decrement` actions and steps on `InputState::num_accesskit_action_requests`.
- EARLIER, LATER, NOW and OTHER UNIT are `accessible_key` buttons, spoken as `Earlier point`,
  `Later point`, `Go to the unit as it is now` (`Go to the newest point`) and `Show another
  unit's history`. At an end the key that leads nowhere is off.
- The display is one `accessible_text` holding `spoken(..)`. The table is one `accessible_text`:
  `This point against now. {Diff::sentence()}`. The map is one `accessible_text` over `r(938,
  158, 562, 748)`: `Flash map at {when}. {n} sectors differ from now. {Diff::sentence()}`. None
  of the three is a live region, for the reason `accessible_text` gives.
- Text goes through `Painter::text`, so letters the fonts lack are found as on the first page.

### Files
- Changed: `src/ui/history.rs` (the room: the page, its state and its worker), `src/history.rs`
  (declares `view`).
- Added: `src/history/view.rs`.
- Not touched: `src/ui.rs`, the pages list, `src/controller.rs`, `src/ops.rs`, `src/store.rs`.

### Tests first
The view's tests need no window. The control's tests run a bare `egui::Context`, as
`custom_painted_widgets_export_accesskit_semantics` does; for that the scrubber's interaction is
a function of its own in `src/ui/history.rs`, apart from its painting.
- `the_page_shows_the_connected_units_history`: `load` with the session's snapshot: connected,
  that snapshot the reference.
- `without_a_unit_the_most_recent_units_history_is_shown`, and `which` steps through the units.
- `a_point_knows_which_sectors_differ_from_now`.
- `the_scrubber_lands_on_the_nearest_point`: `nearest(track_x(k, n), n) == k`, both ends, one
  point.
- `stepping_stops_at_the_ends`.
- `the_track_window_follows_the_scrubber`.
- `the_display_says_the_point_and_what_differs`: the five lines for a point that differs, for
  the reference's own, for a partial one, and with no unit connected.
- `the_scrubber_is_a_slider_with_bounds_and_the_points_words`: role, value, bounds and value
  text of its node.
- `arrow_keys_move_the_scrubber_not_the_focus`.
- `under_a_dialog_the_pages_controls_are_hidden`.

### Done when
The tests above pass and `cargo test --release` is green. `src/ui/history.rs` and
`src/history/view.rs` call nothing of the controller that changes a choice or starts work, and
no store call but list and read.

### Not in this task
Pin, label, taking in backups and restore (T6). A list of the points beside the track. Zooming
the track by time: points are spaced evenly.

### Hardware check
- Connect an FM-1 and open the history page: the scrubber is at NOW, the display says THIS IS
  THE UNIT AS IT IS NOW, and no sector is outlined.
- After installing another firmware: one more point. EARLIER: the firmware's sectors are
  outlined on the map, the table says FIRMWARE DIFFERS, and the display names the earlier
  firmware and its time.
- Unplug the unit: the page stays, now with NEWEST in place of NOW.
- With a screen reader, Tab to the timeline: it says the point's number, time, firmware and what
  differs; Left and Right move it.

## Task T6: The history page, with pins, labels, taking in backups and restore from a point

### Goal
The history page acts. A point can be pinned and labelled, the backups folder can be taken in,
and the unit can be put back to the point under the scrubber. The restore goes the way a backup
file does today: the point is staged as a backup pair, chosen as the file to restore, planned by
`plan_restore`, shown in the review dialog and written only from there.

### Read first
- `docs/roadmap/SPEC.md` (rules 1 and 2), `docs/roadmap/seams.md`: how a page asks the window
  for the review of the controller's plan, the lane's folder in the data folder.
- `src/controller.rs`: `Controller::pick_backup`, `set_keep_boot`, `confirm`, `replan_now` (its
  `Mode::Restore` branch: the file is read, `check_backup_file`, `backup_unit_id`,
  `plan_restore`), `Shared` (`mode`, `plan`, `keep_boot`, `busy`, `phase`, `backup_dir`,
  `file_path`), `PlanView`, `PlanKind`, `FileKind`, `Controller::log`.
- `src/ui.rs` or its successor: `Dialog::Review` in `App::dialogs` (what the review shows and
  that only WRITE calls `confirm`), `review_when_planned` in `App::ui`, the primary key and its
  bolt, `checkbox`, the file field of `file_row`, `accessible_readonly_text` (a real text control
  for a screen reader).
- `src/ui/history.rs` and `src/history/view.rs` from T5; `src/history/rollback.rs` (`facts`,
  `export_pair`) from T4; `src/history.rs` (`pin`, `label`, `clean_label`) from T3;
  `src/history/keep.rs` (`import_folder`, `Taken`) and `src/history/retain.rs` (`tidy`) from T2.

### Behaviour
All store work runs on the page's worker (T5), one job at a time; while one runs, the page's
keys are off. A failure is said on the status line and logged with `Controller::log`.

**Pin and label.** In the keys row, when no label is being typed: PIN `r(478, 484, 120, 38)`,
which reads UNPIN on a pinned point, and LABEL `r(608, 484, 123, 38)`.
- PIN calls `history::pin(.., true)` on the point's id; UNPIN `history::pin(.., false)`. Then
  the page loads again.
- LABEL puts a text field in place of the row: `LABEL` at (56, 503), `tech` 14, `LAV`; the field
  `r(120, 484, 520, 38)`, filled 0x1d1917 and framed 0x5a5060 as a file field is, holding an
  `egui::TextEdit::singleline` with no frame, `plex` 17, `char_limit(40)`, the point's label to
  start with, named `Label for this point` on its node, and focused; SAVE `r(650, 484, 115,
  38)`; CANCEL `r(775, 484, 116, 38)`. Enter or SAVE runs `clean_label`, then `history::label`:
  an empty field removes the label. Escape or CANCEL leaves it as it was. A refusal is shown on
  the status line and the field stays. A real text control is used so that a screen reader gets
  the text, as the operation log does.

**Taking in backups.** At the right of the HISTORY frame, TAKE IN BACKUPS `r(715, 912, 164,
38)`, spoken `Take the backups folder into the history`. It runs
`import_folder(store, &st.backup_dir)`, logs a line for each file as `history import` prints it,
and sets the status to `{a} TAKEN IN · {b} ALREADY THERE · {c} SKIPPED · THE FILES WERE ONLY
READ` (`pub fn import_words(&[(PathBuf, Taken)]) -> String` in `src/history/view.rs`). The lines
of that frame are fitted to 640 so they stop short of the key.

**Retention.** The first time the page is shown in a run of the window, its worker runs
`tidy(store, false)` before it loads, and logs `History: {n} old snapshots dropped` when n is
not 0.

**Restore from a point.**
- Under the region cells: at (56, 722), `tech` 14, fitted to 815, the bootloader line when
  `facts.boot` is some: `THE BOOTLOADER DIFFERS: THE POINT HAS {point's}, THE UNIT {unit's}`, in
  `LAV`; or, when `facts.cannot_start` is some, `THE POINT'S BOOT AREA CANNOT START THE UNIT
  ({reason}): KEEP THIS UNIT'S BOOTLOADER`, in `WARN`. The worker's answer for the point is now
  `facts(..)` in place of the bare diff.
- At (56, 756) the first page's own checkbox: `Keep this unit's bootloader (don't restore the
  boot area)`, showing `st.keep_boot` and calling `set_keep_boot`.
- The primary key `r(38, 796, 853, 62)`, drawn as the first page's (the bolt, `cond` 32). Its
  label says its state (`pub fn restore_key(..) -> (&'static str, bool)` in
  `src/history/view.rs`):
  - no unit connected: `CONNECT THIS UNIT TO RESTORE`, off;
  - the point is the unit as it is, or nothing differs: `THIS IS THE UNIT AS IT IS NOW`, off;
  - a partial point: `NOT A STATE TO GO BACK TO`, off;
  - the facts not ready: `READING THE POINT…`, off;
  - staging: `STAGING…`, off; planning: `PLANNING…`, off;
  - else `REVIEW & RESTORE THIS POINT`, on when the page is live and `st.phase` is `Ready`.
- On a press the worker stages the point: `pub fn stage_restore(store: &Store, dir: &Path, s: &Snapshot) -> Result<PathBuf, Error>`
  in `src/history/rollback.rs` removes the `.bin` and `.json` files that are directly in `dir`
  (the lane's folder in the data folder, `history/restore`; only this function writes there),
  then calls `export_pair` to `dir/{model}-{stamp}-{short}.bin`. The firmware text is not in the
  name: it was read from a unit. Then the page calls `ctl.pick_backup(path)` and remembers the
  path. Nothing in the backups folder is touched.
- From then on, each frame (`pub fn after_staging(..) -> Next` in `src/history/view.rs`, with
  `pub enum Next { Wait, Review, Stop }`): while the controller is busy, wait. If the mode is no
  longer `Restore` or the restore file is no longer the staged path, stop: the user chose
  something else. If the plan is a write that is ready, ask the window for the review and stop.
  If it is a write with no sectors, or refused (the controller has raised its alert), stop.
- So what the user is shown and must confirm, in this order: on the page, the point (the
  display), what differs by region (the table), the bootloader line and the checkbox; then the
  review dialog as it is for any restore: the line `RESTORE {file} · N SECTORS (K KiB) ·
  {range}`, `Restore a backup: writes N sectors (K KiB): {ranges}`, `plan_restore`'s notes and
  warnings, the recovery backup line, `Do not unplug or switch off the unit while it writes.`,
  and the keys CANCEL and WRITE N SECTORS. Only WRITE N SECTORS writes, through
  `Controller::confirm`. The page has no write of its own and adds no way round the review.
- After the write the hook keeps the result, the session's snapshot id changes, and the page
  loads again with the scrubber at NOW.
- **Asking for the review.** `seams.md` says how a page does it. If it gives no way, this task
  makes the one shared change it needs: in the window's frame function, where
  `review_when_planned` is read, `st.mode == Mode::Bootloader` becomes `matches!(st.mode,
  Mode::Bootloader | Mode::Restore)`, and what a page is handed gains a way to set that flag.
  Nothing else there changes, and the hand-in says so.

### Files
- Changed: `src/ui/history.rs`, `src/history/view.rs` (`import_words`, `restore_key`,
  `after_staging`), `src/history/rollback.rs` (`stage_restore`).
- Perhaps, as said above and only then: the window's frame function, for `review_when_planned`.
- Not touched: `src/controller.rs` (the page uses `pick_backup`, `set_keep_boot`, `log` and
  `snapshot` as they are), `src/ops.rs`, `src/store.rs`, the review dialog.

### Tests first
- `a_staged_point_is_one_backup_pair_that_checks_out`: staged twice, the folder holds one `.bin`
  and one `.json`; `check_backup_file` passes; `backup_unit_id` gives the unit.
- `a_staged_point_plans_as_the_rollback_command_does`: `plan_restore` on the staged file gives
  the sectors `plan_rollback` gives for the point.
- `the_review_is_asked_for_only_for_the_staged_file`: `after_staging` while busy, with another
  mode, with another file, with a refused plan, with an empty plan and with a ready one.
- `the_restore_key_says_why_it_is_off`: each state of `restore_key`.
- `the_label_field_is_a_text_input_with_a_name`: its AccessKit role and label.
- `taking_in_from_the_page_says_the_counts`: `import_words`.
- `the_page_tidies_once_in_a_run`: the first load asks for a tidy, a second does not.

### Done when
The tests above pass and `cargo test --release` is green. `src/ui/history.rs` names neither
`confirm`, `apply`, `erase` nor `program`: the write is reachable only through the review
dialog's WRITE key.

### Not in this task
A confirmation dialog of the page's own. Restoring part of a point. Dropping a point by hand.
Exporting a point from the page (`history export` does it). The first page's restore panel is
unchanged; after a staged restore it shows the staged file as the chosen backup.

### Hardware check
- FM-1, two points or more. Scrub to an earlier point, press REVIEW & RESTORE THIS POINT: the
  review opens and names RESTORE and the sector count. CANCEL: switched off and on, the unit
  starts as before.
- Again, and WRITE N SECTORS: the unit's screen says RESTORE BACKUP and counts; the window says
  DONE; switched off and on, the unit runs the earlier firmware with its presets. The page has
  one more point and the scrubber is at NOW. A recovery backup of that minute is in the backups
  folder.
- On a point from before m-bootloader was installed, with the keep box ticked: after the write,
  holding PLAY while switching on still opens the recovery menu.
- Pin a point and label it; close M-Flasher and open it: the triangle and the label are there.
- TAKE IN BACKUPS: the counts match the folder, the files keep their dates and sizes, and a
  backup saved with `-partial` in its name shows an amber mark and cannot be restored from the
  page.
- With a screen reader: the label field is announced as `Label for this point`, and the restore
  key's label says why it is off.

## Crates

- `serde_json` 1 (MIT OR Apache-2.0). For the `--json` documents of `history`, `diff` and
  `rollback`, for the `.json` beside an exported point, for reading `firmware` and `saved` from a
  backup's `.json`, and for the tests that read those documents back. Used through
  `serde_json::Value` and `json!` only: no derive, so nothing of `syn` is added for this lane.
  `serde` and `memchr` are in `Cargo.lock` already; it adds itself, `itoa` and its float
  formatter. A few seconds of build, about 0.1 to 0.2 MiB in the release binary. Not needed if
  the foundation's `--json` seam already gives a writer and a reader for JSON values.

No other crate: times are `chrono`, hashes `sha2`, the page `egui`, all there today.

## Needs from the foundation

`docs/roadmap/seams.md` decides the exact names and signatures. The briefs write placeholders
(`Store`, `Snapshot`, `Store::list`, `Store::image`, `Store::put`) and tell the implementer that
`seams.md` wins. What this lane needs to be true:

1. **The store.** List every snapshot without reading images. Read an image by id with every
   sector checked. Keep an image with a given unit ID, model, firmware text, why and time (a
   taken-in backup is filed under the time it was saved, not now). Set and clear a pin and a
   label. Drop the snapshots named, then the sectors no remaining snapshot names. Listing while
   another thread keeps a snapshot is safe: a manifest is seen whole or not at all.
2. **The snapshot record.** `id`; `unit_id` as `Session::unit_id` holds it, or none; `model` as a
   `Board::key` or `unknown`; `firmware` as the session's `analysis.firmware_text` at that moment,
   so `partial` shows as it does in a backup's `.json`; a time that orders (seconds since 1970,
   UTC); the 256 sector hashes, each the plain SHA-256 of the sector's bytes; the image's SHA-256;
   `pinned`; `label`.
3. **Why, as a kind.** Four kinds that can be told apart: the hook's first read, the hook's
   verified write (with the plan's title), a backup taken in (with its file name), an image kept
   by another lane (with its text). T1 falls back to text prefixes if it is one string.
4. **The hook.** The session, and the `Shared` a page reads, name the snapshot the session last
   kept (none when the store could not be written). A snapshot taken while an earlier write is
   incomplete carries `partial`. If the hook can call `crate::history::tidy(&store, false)` off
   the write path after it keeps a snapshot, retention holds for people who never open the page;
   the room would need that function, doing nothing, from the start.
5. **The command table.** Three commands for this lane, each with a room: `history`
   (`src/cli/history.rs`), `diff` (`src/cli/diff.rs`), `rollback` (`src/cli/rollback.rs`). A
   command gets its positionals, flags of its own (`--unit VALUE`, `--dry-run`), the shared
   options (`--device`, `--board`, `--backup-dir`, `--yes`, `--restart`, `--keep-bootloader`,
   `--json`), the store, and a sink for its lines that a test can read. `rollback` may take
   `--keep-bootloader` and `--restart`, which `main` in `cli.rs` allows only for `restore` today.
   Shared helpers: a session on the one unit (what `main` does from `pick_device` to the info
   lines), `confirm_and_apply`, `restart`. What `--json` means for a command that writes.
6. **Pages.** A room `src/ui/history.rs`. A page is handed the controller, its `Shared` copy,
   whether a dialog is over it, the store, and can reach from its own file: `Board`, `Painter`,
   `key`, `led`, `checkbox`, `hatch`, `lock`, `draw_icon`, `region_color`, the colours,
   `ControlState` and the `accessible_*` helpers. A page can ask the window to open the review
   dialog for the controller's current plan. The page body is the board under the masthead.
7. **The data folder.** A folder of this lane's own, `history/`, and the writer that syncs a
   file and gives it to the user who ran sudo, as `Backup::write` does (`write_synced`,
   `sync_dir` and `give_to_sudo_user` are private in `ops.rs` today).
8. **The module room** `src/history.rs`, declared in `main.rs`, free to declare submodules under
   `src/history/`.
9. **Tests.** Whether the image builders and unit makers of `src/tests.rs` (`fm1_016_image`,
   `image_016`, `session_with`, `own`, `fm1_session`) are shared. They are private today;
   `FakeFlash` is public. The briefs work without them. And how a test damages one stored sector.
10. **The crate** `serde_json`, or a JSON writer and reader in the `--json` seam.

## Questions

1. Should a rollback keep the unit's bootloader unless told otherwise? Default taken: no. It
   restores what `restore` restores, says when the bootloader differs, and offers
   `--keep-bootloader` and the page's box.
2. Should a rollback refuse a point whose boot area cannot start the unit? Default taken: it
   warns. `restore` does not refuse it either, and lane V's report will carry the same check.
3. A rollback to a point of another unit's history is refused (export it, then `restore`).
   Default taken: yes, stricter than `restore`.
4. Partial backups are taken in, shown marked, kept for ever and never offered for rollback.
   Default taken: yes. The other choice is to skip them at import.
5. Retention: the newest 100 snapshots of a unit, then the first and last of each UTC day; the
   oldest, pinned, labelled and taken-in ones for ever; no limit by age or size. A firmware
   developer's unit under `watch` keeps about two snapshots for each day of work beyond the
   hundred. Default taken: as said.
6. Taking in the backups folder happens only when asked (the command, or the page's key).
   Default taken: yes, never by itself.
7. A unit with no unique ID is known by its key and MAC sector alone. An SMK-37 without an ID
   gets a second history once m-bootloader has put its copy of the calibration in that sector.
   Default taken: accept it; `plan_restore` treats that older image as another unit's too.
8. The window's restore from a point goes through a staged backup pair and the first page's
   restore, so the review shows `plan_restore`'s own words and the region words stay on the
   page. Default taken: yes. The other choice is a seam for a page to hand the controller a
   plan, with its own line for the display and the review.

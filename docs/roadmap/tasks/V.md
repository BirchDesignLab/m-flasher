## Task V1: The report, the first boot checks and `preflight image`

### Goal
A flash image can be checked on its own. `src/preflight.rs` gives a `Report`: a list of checks, each
with an id, a line a player understands, a state (passed, warned, refused, not checked) and the
reason. The first two checks follow a unit's start from the flash header into the boot area, and
`m-flasher preflight image IMAGE.bin` prints the report for a backup file with no unit connected, as
text or as JSON, with an exit code a script can use. The later V tasks add checks to this list.

### Read first
- `docs/roadmap/SPEC.md` (the rules, lane V) and `docs/roadmap/seams.md` (how the room `preflight` is
  filled: the module, the command table entry, how a command reads its arguments, prints its `--json`
  form and returns its exit code).
- `src/formats.rs`: `flash_header_valid`, `boot_table`, `stored_bootloader`, `bankcb_check`,
  `bootloader_identity`, `config_cut_short`, `reads_config`, `check_boot_area`, `FormatError`.
- `src/boards.rs`: `Analysis::new`, `Analysis::model_text`, `FLASH_SIZE`, `CHIP_KEY`, `flash_text`.
- `src/ops.rs`: `check_backup_file`, `backup_unit_id`, `json_text`, `Error`, and in `plan_bootloader`
  the warning that begins "This unit's boot configuration has been cut short".
- `src/tests.rs`: `FakeFlash`, `with_boot_area`, `set_config_crc`, `stock_boot`, `fm1_016_image`,
  `fm1_session`, `own`, and the tests `a_package_boot_area_that_cannot_start_the_unit_is_not_written`
  and `the_stock_bootloader_comes_with_the_packages_whole_boot_area`.

### Behaviour
Nothing here reaches a unit. The build stays free of warnings without any `#[allow(`: everything this
task adds is used by the command.

**1. Types, in `src/preflight.rs`.**

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State { Passed, Warned, Refused, NotChecked }

impl State {
    pub fn word(self) -> &'static str; // the terminal: "passed", "WARNED", "REFUSED", "not checked"
    pub fn key(self) -> &'static str;  // JSON: "passed", "warned", "refused", "not_checked"
}

#[derive(Debug, Clone, PartialEq)]
pub struct Check {
    pub id: &'static str,    // stable, for scripts and tests
    pub short: &'static str, // upper case, 10 letters at most, for the window
    pub line: String,        // what was looked at, in a player's words
    pub state: State,
    pub reason: String,      // why it has that state; lower case start, no full stop at the end
}

impl Check {
    pub fn new(id: &'static str, short: &'static str, line: &str, state: State, reason: impl Into<String>) -> Check;
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Report { pub checks: Vec<Check> }

/// What is checked.
pub struct Subject<'a> { pub image: &'a [u8], pub key: u16, pub flash_id: Option<u32> }

impl Report {
    pub fn new(subject: &Subject) -> Report;
    pub fn for_image(image: &[u8], key: u16, flash_id: Option<u32>) -> Report;
    pub fn count(&self, state: State) -> usize;
    pub fn worst(&self) -> State;          // Refused if any refused, else Warned if any warned, else Passed
    pub fn refusal(&self) -> Option<&str>; // the reason of the first refused check
    pub fn summary(&self) -> String;       // "Pre-flight: 2 passed, 0 warned, 0 refused, 0 not checked"
    pub fn lines(&self) -> Vec<String>;    // the summary, then one line per check
}
```

Every check is made through `Check::new`. A line of `lines()` after the summary is
`format!("  {:<12} {}: {}", state.word(), line, reason)`. The reason of a refused check is a clause
that stands alone, as the planners' refusals do, because `refusal()` hands it on by itself.

`Report::new` makes one `Analysis::new(image, flash_id, key)` and runs the checks below in order. An
image that is not `FLASH_SIZE` bytes gives a report of one check and nothing else: id `image-size`,
short `SIZE`, line "The image is a whole flash", `Refused`, reason
`not a full flash image: {n} bytes, {FLASH_SIZE} expected`.

**2. A split in `src/formats.rs`, with no change in behaviour.** `check_boot_area` makes six checks.
Move the first five, unchanged, in the same order and with the same words, into

```rust
/// The first part of check_boot_area: the bootloader passes its checksum, and the
/// configuration is after it in the boot area, whole, with the chip-key record intact.
/// Returns the bootloader.
pub fn boot_area_files(flash: &[u8]) -> Result<Vec<u8>, FormatError>
```

`check_boot_area` becomes: `let boot = boot_area_files(flash)?;` then its sixth check as it is
(`reads_config(&boot) && config_cut_short(flash)` gives "its boot configuration is incomplete for its
bootloader"). Why the split: that sixth rule is right for a stock bootloader and too strict for
m-bootloader 1.3 and older, which start over the shortened configuration when its settings are there
(the test `installing_m_bootloader_cuts_the_configuration_short` expects no warning from
`plan_bootloader` for them). `plan_bootloader` itself applies the rule only to a bootloader without an
identity (`None if config_cut_short(&self.flash)`), and so does the check below.

**3. The checks of this task.**

| id | short | line |
| --- | --- | --- |
| `chain-header` | `HEADER` | The flash header is whole |
| `chain-boot-area` | `BOOT AREA` | The boot area can start the unit |

`chain-header`, from `flash_header_valid(image)` (today only read inside `boot_table`):
- `Passed`: `its checksum is good`
- `Warned`: `its checksum fails: the bootloader can't be found, and the unit may not start`

`chain-boot-area`:
- `NotChecked` when `chain-header` did not pass: `the flash header is damaged`
- `boot_area_files(image)` is `Err(e)`: `Warned`, `{e.0}: the unit may not start`
- the bootloader it returns fails `bankcb_check`: `Warned`,
  `its bootloader is not a valid bootloader container (BANKCB): the unit may not start`
- `bootloader_identity` of it is `None` and `config_cut_short(image)`: `Warned`,
  `its boot configuration has been cut short, and this bootloader may need all of it: the unit may not start`
- otherwise `Passed`: `{bootloader_text}, with its configuration and the chip-key record`, the text
  from the `Analysis`.

Both are existing rules. What is new is where they are applied: to any image, so to what a restore
or a bootloader file would leave, which no planner checks today (`plan_restore` looks at no boot
area, and `build_boot_area` keeps a configuration without checking its checksum). No state here is
`Refused`: a restore of a unit's own backup must stay possible whatever the backup holds.

**4. One function in `src/ops.rs`,** beside `backup_unit_id`:

```rust
/// The text of `key` in a backup's .json, if it has one.
pub fn backup_text(backup: &Path, key: &str) -> Option<String>
```

It reads the `.json` beside the backup and answers through the existing private `json_text`.

**5. The command,** in the lane's command room (`src/cli/preflight.rs` unless seams.md names another
file), registered as seams.md says. It must be reachable with no unit: it never calls `find_devices`,
`Device::open`, `Connection` or anything in `midi`.

```text
usage: m-flasher preflight image IMAGE.bin [--json]
Checks a flash image as a whole. No unit is opened and nothing is written.
Exit: 0 every check passed, 2 something is warned, 3 refused, 1 the check could not be made.
```

The work is in functions the tests call, apart from the table's adapter:

```rust
pub(crate) enum Action { Image(PathBuf) }
pub(crate) struct Job { pub action: Action }
pub(crate) struct Outcome { pub exit: i32, pub text: Vec<String>, pub json: Json }  // crate::cli::out::Json
pub(crate) fn run_job(job: &Job) -> Result<Outcome, Error>
```

`run_job` for `Action::Image(path)`:
1. Reads the file (`Error::Io("cannot read {path}: {e}")`), then `check_backup_file(path, &data)?`: a
   backup that no longer matches its SHA-256 is an `Err`, as in `restore`.
2. The chip key is `backup_text(path, "chip key")` read as hex (`0x980F`), or `CHIP_KEY` when the
   `.json` does not say. The flash chip is `backup_text(path, "flash")` read as hex, or `None`.
3. `Report::for_image(&data, key, flash_id)`. A file of the wrong size is not an `Err`: its report
   refuses, and the verdict is refused.
4. `text`, with the rows laid out as `cli`'s `info` rows are (`"  {k:11} {v}"`):

```text
Pre-flight of IMAGE.bin (no unit is opened, nothing is written)
  model       FM-1
  bootloader  stock (M-VAVE)
  firmware    FM-1 015 (stock)
  chip key    0x980F (from its .json)
  flash chip  0x856014 (old)
Pre-flight: 2 passed, 0 warned, 0 refused, 0 not checked
  passed       The flash header is whole: its checksum is good
  passed       The boot area can start the unit: stock (M-VAVE), with its configuration and the chip-key record
Verdict: passed
```

   Without the `.json` values the two rows read `0x980F (assumed: its .json does not say)` and
   `not known: its .json does not say`. The last line is `Verdict: passed`, `Verdict: warned` or
   `Verdict: refused: {reason}`. The model, bootloader and firmware rows come from the `Analysis` of
   the image; for a file of the wrong size the three rows are left out.
5. `exit`: 3 when `worst()` is `Refused`, 2 when `Warned`, else 0.
6. `json`: one object on one line, with these keys in this order. Later tasks fill the ones that are
   empty here, so the shape never changes:

```json
{"command":"preflight","action":"image","image":"IMAGE.bin","against":null,"verdict":"passed","refusal":null,"title":null,"sectors":0,"ranges":"","notes":[],"warnings":[],"unit":{"model":"FM-1","bootloader":"stock (M-VAVE)","firmware":"FM-1 015 (stock)","chip_key":"0x980F","chip_key_known":true,"flash":"0x856014"},"checks":[{"id":"chain-header","short":"HEADER","state":"passed","line":"The flash header is whole","reason":"its checksum is good"}]}
```

   `verdict` is `passed`, `warned` or `refused`; `refusal` is the reason or `null`; `flash` is `null`
   when not known. Build it as a `crate::cli::out::Json`; its `Display` writes the one line and
   escapes the strings.

The adapter gives `json` to `Out::emit` when `--json` is given and the `text` lines to `Out::say`
otherwise, both on standard output, and passes `exit` to `Out::set_exit`. An `Err` leaves by the table's own error path (exit 1). Wrong
arguments are `Error::Refused` with the usage above.

### Files
- Changed: `src/preflight.rs` (the room; all of the above but the command), `src/cli/preflight.rs`
  (the room; the command), `src/formats.rs` (`check_boot_area` split into `boot_area_files` and the
  rest, nothing else), `src/ops.rs` (`backup_text` added, nothing else).
- Changed only if seams.md does not already share them: `src/tests.rs`, the visibility of the builders
  the tests below use (`pub(crate)`), with no other change.
- Not touched: `src/controller.rs`, `src/ui.rs` and everything under `src/ui/`, `src/jl.rs`,
  `src/scsi.rs`, `Cargo.toml`, the planners in `src/ops.rs`, any other lane's file.

### Tests first
In `#[cfg(test)]` modules beside the code. Images come from the builders of `src/tests.rs`; backups on
disk are made with `Session::save_backup` over a `FakeFlash` in a temporary folder.
- `boot_area_files_is_check_boot_area_without_its_last_rule`: for the four broken boot areas of
  `a_package_boot_area_that_cannot_start_the_unit_is_not_written` both functions fail with the same
  words; for a stock bootloader over the shortened configuration `boot_area_files` passes and
  `check_boot_area` still fails.
- `a_whole_boot_area_passes_both_boot_checks`: a stock bootloader, and the bundled m-bootloader, over
  `fm1_016_image()` give two passed checks, in order, with the bootloader named in the reason.
- `a_blank_image_fails_at_the_header_and_the_boot_area_is_not_checked`.
- `the_boot_area_check_warns_where_the_planners_do`: each broken boot area above is warned with the
  words of `boot_area_files`; a stock bootloader over the shortened configuration is warned exactly
  when `plan_bootloader(Some(&stock), None)` warns "cut short"; m-bootloader 1.3 over the bundled
  build's configuration is passed, as the planner gives no warning for it.
- `a_wrong_sized_image_is_refused_outright`: one check, `image-size`, refused, and `refusal()` gives
  its reason.
- `summary_lines_and_worst`: the exact summary and line texts for a report made by hand.
- `preflight_image_takes_the_chip_key_and_flash_chip_from_the_json`: exit 0, the two rows name the
  `.json`; with the `.json` removed they say assumed and not known.
- `preflight_image_exits_2_when_warned_3_when_refused_and_fails_on_a_bad_checksum`: a damaged boot
  area gives 2, a short file gives 3, a backup changed after it was saved is an `Err` naming SHA-256.
- `preflight_json_names_every_check_and_escapes_text`: the keys above in order, each check's id, and a
  path with a quote and a backslash survives.

### Done when
The tests above pass, `cargo test --release` is green with no existing test changed, and
`cargo check --all-targets` gives no new warning. The diff of `check_boot_area` shows five checks
moved and none changed.

### Not in this task
The checks of the firmware, the chip-key record and the way back (V2). Anything about a change or a
plan (V3). `preflight firmware`, `restore` and `bootloader` against a backup (V4). The window (V5, V6).

### Hardware check
No unit is needed, but no seat has a real image. With M-Flasher's own backups of a healthy FM-1 and a
healthy SMK-37, each made once on the stock bootloader and once on m-bootloader: run
`m-flasher preflight image BACKUP.bin`. Expect both checks passed, the right model, bootloader and
firmware in the rows, and exit code 0. A warning on a unit that starts is a false alarm: note the
bootloader version and the reason.


## Task V2: The rest of the checks over an image, and the table other lanes add to

### Goal
The report covers a whole image: the clock setting against the bootloader, the firmware's file
table, every firmware file, the program itself, the chip-key record, the firmware's reach, where it
keeps its data, and whether download mode can be reached again. A later lane adds a check of its
own by adding one line to a table. `preflight image` shows all of it.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`, and `src/preflight.rs` and `src/cli/preflight.rs`
  as V1 left them.
- `src/formats.rs`: `app_table`, `app_read`, `app_files_status`, `AppStatus`, `Entry`, `crc16`,
  `config_sys_clk`, `reads_config`, `bootloader_identity`, `stored_bootloader`, `boot_table`,
  `build_short_boot_area` (how it finds the chip-key record), `CONFIG_KEY`, `SECTOR`.
- `src/boards.rs`: `factory_ranges`, `Board` (`factory`, `menu_key`), `FM1`, `KEY_MAC`, `Analysis`
  (`boot` names "m-bootloader").
- `src/ops.rs`: in `plan_firmware`, `firmware_end` and the refusal "reaches this unit's factory
  data"; in `plan_bootloader`, the BAD CONFIG warning; `board_from_key`, `ranges_text`.
- `src/sectormap.rs`: `sector_map` (which table entries are files, which are data areas, and `PRCT`).
- `src/tests.rs`: `image_016_with`, `image_016_vm`, `with_version`, `older_size`, and the tests
  `an_older_bootloader_warns_on_fm1_016s_configuration` and `declared_settings_are_never_erased`.

### Behaviour
No `#[allow(`: what this task adds is used by `Report::new` and the command.

**1. The model joins the subject.** `Subject` gains `pub board: Option<&'static Board>`, and
`Report::for_image` becomes `for_image(image, key, board, flash_id)`. The command takes
`--board fm1|smk37` (through `ops::board_from_key`, an unknown key refused as `cli` does:
`unknown board {b}`); without it the board is the one the image's `Analysis` finds. `Job` gains
`pub board: Option<&'static Board>`, and the model row shows the chosen board's name when one was
given, as `Session::info` does.

```rust
/// The flash ranges with a unit's factory data, as its image and model say: the key and
/// MAC page, the model's own, and an SMK-37 calibration wherever its marker is found.
pub fn factory_of(image: &[u8], board: Option<&Board>) -> Vec<(usize, usize)>
```

It is `factory_ranges(image, board)` for a known board and `factory_ranges(image, &FM1)` for none
(the FM-1's list is the key and MAC page alone, which every model has).

**2. The checks, in this order after V1's two.**

| id | short | line |
| --- | --- | --- |
| `chain-clock` | `CLOCK` | The bootloader takes the clock setting |
| `chain-table` | `TABLE` | The firmware's file table reads with the unit's chip key |
| `chain-files` | `FILES` | Every firmware file passes its checksum |
| `chain-app` | `APP.BIN` | The firmware's program (app.bin) is there and whole |
| `key-record` | `KEY RECORD` | The chip-key record firmware installers need is in place |
| `reach` | `REACH` | The firmware stays clear of this unit's factory data |
| `data-areas` | `DATA AREAS` | The firmware keeps its data off the bootloader, its own files and the factory data |
| `way-back` | `WAY BACK` | Getting back to download mode afterwards |

`chain-clock` restates the rule `plan_bootloader` applies before it warns of BAD CONFIG, over the
image's own bootloader and configuration, in the planner's order:
- `stored_bootloader(image)` is `None`: `NotChecked`, `the bootloader can't be read`
- `!reads_config(&boot)`: `Passed`, `this bootloader does not read the boot configuration`
- it has an identity with version `v`: with `hz = config_sys_clk(image)` and `before_1_3` exactly as
  the planner computes it (the version does not start with a digit, or starts with `1.0`, `1.1` or
  `1.2`), `hz.is_none_or(|hz| before_1_3 && hz != 360_000_000)` gives `Warned`:
  `this bootloader ({v}) rejects the boot configuration ({clock}): it would stop at its menu with BAD CONFIG on every start. Boot app in that menu still starts the firmware; m-bootloader 1.4 or newer reads no configuration`,
  where `{clock}` is `its clock is 320 MHz` or `it sets no clock`. Otherwise `Passed`:
  `{v} takes {mhz} MHz`.
- no identity: `Passed`, `not an m-bootloader: nothing is known to reject its clock setting`

`chain-table`, from `app_table(image, key)`: files are its entries with attribute `0x82`, data areas
those with `0x12` or `0x92` (as `sector_map` and `plan_firmware` read them).
- at least one file: `Passed`, `{f} files and {d} data areas`
- none: `Warned`,
  `no firmware file is listed under chip key 0x{key:04X}: none is installed, or it was made for another chip key`

`chain-files` needs a list this task adds:

```rust
pub struct AppFile { pub name: String, pub start: usize, pub end: usize, pub status: AppStatus }
/// Each file of the firmware's table with its own state, by the rules of app_files_status.
pub fn app_files(image: &[u8], key: u16) -> Vec<AppFile>
```

Per file, as `app_files_status` decides for the first bad one: an end past the image is `BadCrc`; a
checksum that fails is `Incomplete` when a sector the file lies in is all `0xFF`, else `BadCrc`; else
`Ok`. `start` and `end` are flash addresses (`BOOT_AREA` added).
- no file: `NotChecked`, `no firmware file is listed`
- all `Ok`: `Passed`, `app.bin, cfg_tool.bin, DX7.bin: 3 of 3 good`
- else `Warned`, each bad file as `{name} ({ranges_text}): {status.text()}`, joined with `; `

`chain-app`: `NotChecked` as above when there is no file; `Warned` `the table lists no app.bin` when
no file has that name; `Warned` with its `status.text()` when it is not `Ok`; else `Passed`,
`{firmware_text}, {n} KiB` from the `Analysis`.

`key-record`: the record is the first `CONFIG_KEY` bytes of `isd_config.ini`, found through
`boot_table` as `build_short_boot_area` and `boot_area_files` find it, whole when the CRC16 of its
first 32 bytes equals the two bytes after them (little endian).

```rust
/// The chip-key record of an image, if it is where the boot table says and passes its checksum.
pub fn key_record(image: &[u8]) -> Option<&[u8]>
```

It needs the entry's length to be at least `CONFIG_KEY` and the record to end inside the boot area.
`Passed`: `its checksum is good`. `Warned`:
`no whole chip-key record is found in the boot area: firmware installers need it`.

`reach` restates `plan_firmware`'s rule over the image instead of a package. `firmware_end` is the
largest of `BOOT_AREA + addr + len` over the files and `addr + len` over entries named `PRCT`
(saturating, as the planner). With `factory = factory_of(image, board)`:
- no file: `NotChecked`, `no firmware file is listed`
- `firmware_end > FLASH_SIZE`, or a factory range `(a, b)` with `BOOT_AREA < b && a < firmware_end`:
  `Warned`, `its files or protected area run to 0x{end:05X}, over the factory data at {range}` (or
  `past the end of the flash`)
- else `Passed`: `it ends at 0x{end:05X}, clear of {ranges_text(factory)}`, the address being
  `firmware_end - 1`

`data-areas` is new. For each data area of the table with a length above zero and a name other than
`PRCT`, its range `[addr, addr + len)` is warned when it overlaps the boot area (`addr < BOOT_AREA`),
runs past `FLASH_SIZE`, overlaps a file's `start..end`, or overlaps a range of `factory_of` unless
its name is `USRTRIM` (the calibration's own entry, which stock SMK-37 firmware declares).
- no file: `NotChecked`, `no firmware file is listed`
- the first one found: `Warned`,
  `its {name} area ({range}) lies over {what}: once running it may overwrite it`, `{what}` being
  `the boot area`, `the end of the flash`, `its own file {file}` or
  `this unit's factory data at {range}`
- none: `Passed`, `{d} data areas, none over them`

Why it is sound: these entries are where the firmware itself says it writes (`sector_map` colours the
map from them and `plan_firmware` writes resources only inside them). M-Flasher never erases them,
but the firmware will write there, and `declared_settings_are_never_erased` shows a package may
declare its settings over the boot area. It only warns.

`way-back` is new and is made from the checks before it. `menu` is true when `chain-boot-area`
passed and the image's bootloader is one `Analysis` names m-bootloader (an identity whose version
starts with a digit and holds a dot). `starts` is true when all six `chain-` checks passed.
- `menu`: `Passed`,
  `m-bootloader {v} is in place: hold {key} while switching on for its recovery menu, whatever the firmware does`,
  `{key}` being the board's `menu_key`, or `PLAY (FM-1) or SEQ PLAY (SMK-37)` for no board
- `starts` without `menu`: `Passed`,
  `the firmware checks out, and download mode is reached from the running firmware. This bootloader has no recovery menu: if a firmware ever fails to start, download mode may need the USB_KEY dongle`
- neither: `Warned`,
  `the result may not start, and it has no m-bootloader with a recovery menu: download mode may then need the USB_KEY dongle. Install m-bootloader first`

It claims no more than the window's own recommendation of m-bootloader and `docs/usage.md` already
say.

**3. The table other lanes add to.**

```rust
/// A check another lane adds to every report. It gets what is checked and the checks
/// made so far; None says nothing. It is called on every planning, off the window's
/// thread: one that is slow keeps its own cache. It must not panic (a release build
/// aborts on a panic).
pub type Extra = fn(&Subject, &Report) -> Option<Check>;

/// The checks other lanes add, run after the ones above, in this order.
/// To add one, add its line here and change nothing else in this file.
pub const EXTRA: &[Extra] = &[];

impl Report {
    pub fn new(subject: &Subject) -> Report; // Report::with(subject, EXTRA)
    pub fn with(subject: &Subject, extra: &[Extra]) -> Report;
}
```

Extras do not run for an image of the wrong size. The twin lane (E) adds the one line
`crate::twin::preflight_check,` and nothing else: that function exists with and without E's cargo
feature and returns `None` without it.

### Files
- Changed: `src/preflight.rs`, `src/cli/preflight.rs` (`--board`, the usage line).
- Not touched: `src/formats.rs`, `src/ops.rs`, `src/boards.rs`, `src/sectormap.rs`,
  `src/controller.rs`, `src/ui.rs`, `src/ui/`, `Cargo.toml`, any other lane's file.

### Tests first
- `the_clock_check_warns_where_the_bootloader_planner_does`: for the versions and clocks of
  `an_older_bootloader_warns_on_fm1_016s_configuration` (1.2 and a bare hash at 320 MHz, 1.2 at 360,
  1.3, 1.4, 2.0 and the bundled build at 320, and a configuration with no settings), the planner's
  target is warned by `chain-clock` exactly when the planner's warnings hold "BAD CONFIG". Build the
  images with `set_config_crc` after the clock is written, so that `chain-boot-area` passes.
- `a_whole_firmware_passes_table_files_and_app`: `fm1_016_image()` names its three files, 3 of 3 good.
- `file_states_agree_with_app_files_status`: for a whole image, one with a byte of `DX7.bin` flipped
  and one read with another chip key, the worst state of `app_files` is what `app_files_status` says,
  and the warned reason names the file and its range.
- `a_firmware_for_another_chip_key_is_not_found`: key `0x1234` warns `chain-table`, and the files, the
  program, the reach and the data areas are not checked.
- `the_key_record_is_found_where_the_bootloader_builders_read_it`: over `with_boot_area`, and over the
  target of `plan_bootloader(None, None)` (the record at `CONFIG_AT`), `key_record` is the same 34
  bytes; one flipped byte gives `None` and a warned check.
- `a_firmware_reaching_factory_data_is_warned`: a second `PRCT` entry to `0xC2000` on an SMK-37 warns
  `reach`; the plain image passes.
- `data_areas_over_the_boot_area_a_file_or_factory_data_are_warned`: settings at 0 (the boot area), at
  `BOOT_AREA` (its own files) and an area to `0x100000` (the key and MAC) are each warned with the
  area named; `USRTRIM` at `0xC1000` on an SMK-37 passes.
- `factory_of_is_the_key_and_mac_page_for_an_unknown_model_and_finds_the_marker`.
- `the_way_back_names_the_recovery_menu_or_warns`: m-bootloader on an FM-1 passes and names PLAY; a
  stock bootloader with a whole firmware passes and names the dongle; a stock bootloader with a
  damaged `app.bin` warns; m-bootloader with no firmware passes.
- `checks_come_in_a_fixed_order`: the ten ids, in order.
- `an_extra_check_is_added_without_touching_the_list`: `Report::with` with a check made in the test
  puts it last and hands it the ten checks made before; `Report::new` equals `Report::with` over
  `EXTRA`.
- `preflight_image_takes_the_board`: `--board smk37` changes the model row and the way back's key.
- `stock_images_pass_every_image_check_when_given`: the one test here that uses `need!`, as the
  existing ones do. For `fm1-stock.bin` and `smk37-stock.bin` every check is passed. It is skipped
  without `FLASHER_TEST_DATA` and is not the only proof of any check.

### Done when
The tests above pass, `cargo test --release` is green with no existing test changed, and
`cargo check --all-targets` gives no new warning.

### Not in this task
A change, a plan, or anything compared before and after (V3). The picture a check can carry (V5).
Lane E's own check: only its place is made.

### Hardware check
With real backups, no unit: `m-flasher preflight image` on backups of an FM-1 and an SMK-37 with
stock firmware, and with each custom firmware you run (Baud Girl, Snoop37, Shrub, Felucca). Expect
all ten checks passed on stock, and WAY BACK naming the right key on m-bootloader. A `DATA AREAS` or
`REACH` warning on a firmware that works is a false alarm: note the firmware and the reason, and run
`cargo test --release` once with `FLASHER_TEST_DATA` set.


## Task V3: The change itself, and the guard in the write path

### Goal
A report made for a plan checks the change as well as the image: only allowed areas are written,
the plan still matches what the unit holds, the factory data stays unless the plan says it writes
it, the chip-key record stays the unit's own, and a new bootloader is known to run on the flash
chip. The three checks that can refuse run again inside `Session::apply`, so no caller can write
past them, and the command line shows the whole report before it asks. This task touches the write
path and is to be reviewed as such.

### Read first
- `docs/roadmap/SPEC.md` (rules 1 to 3), `docs/roadmap/seams.md` (where `confirm_and_apply` lives
  after the command table, and what the foundation changed in `Session::apply`), `src/preflight.rs`
  as V2 left it.
- `src/ops.rs`: `Plan`, `Plan::new`, `Plan::runs`, `Session::apply` (it writes exactly `plan.runs()`,
  and after a failed write copies what it read back into `self.flash`), `plan_restore` (`same_unit`,
  `factory`, `allowed`), `plan_firmware` (the factory refusal), `plan_bootloader` (the flash chip
  warning), `ranges_text`.
- `src/boards.rs`: `factory_ranges`, `flash_tested`, `flash_text`.
- `src/controller.rs`: `Controller::confirm` (after a failed write the same plan stays and can be
  confirmed again).
- `cli`'s `confirm_and_apply`.
- `src/tests.rs`: `one_sector_change`, `unit_id_decides_same_unit`,
  `factory_data_is_kept_whatever_the_model`, `save_as_after_failed_verification_preserves_the_original_recovery_pair`,
  `installing_m_bootloader_warns_about_an_untested_flash_chip`.

### Behaviour
The report never replaces a planner's refusal. It is made from a `Plan`, so from a change a planner
already accepted, and no planner reads it. No refusal, warning or check of `plan_restore`,
`plan_firmware`, `plan_bootloader`, `Plan::new` or `Session::apply` is removed or reworded. No
`#[allow(`.

**1. `Plan` says when it writes factory data** (`src/ops.rs`). `Plan` already has the field (F1):

```rust
/// The factory ranges this change means to write: empty unless the planner says so.
pub factory: Vec<(usize, usize)>,
```

Pre-flight reads it and refuses a change to factory data that is not listed there; its
`#[allow(dead_code)]` goes. `Plan::new` sets it empty. `plan_restore` ends with:

```rust
let mut plan = Plan::new("Restore a backup".into(), &self.flash, target, allowed, notes, warnings)?;
if same_unit {
    // its own backup may bring back its factory data: said, so that pre-flight lets it
    plan.factory = crate::preflight::factory_of(&self.flash, board);
}
Ok(plan)
```

The `#[allow(dead_code)]` on `Plan::allowed` and its comment go: pre-flight reads the field now.

**2. The subject gains the change** (`src/preflight.rs`).

```rust
pub struct Change<'a> { pub current: &'a [u8], pub plan: &'a Plan }
// Subject gains: pub change: Option<Change<'a>>   (None from for_image)

impl Report {
    /// The report for a plan a planner accepted: the image it would leave, and the change.
    pub fn for_plan<F: Flash>(session: &Session<F>, plan: &Plan) -> Report;
    /// Err with the first refusing check's reason.
    pub fn allow(&self) -> Result<(), Error>;
}

/// The promises of the write path, checked again from the two images. Called first in
/// Session::apply, before anything is saved or erased.
pub fn guard(current: &[u8], plan: &Plan, board: Option<&'static Board>) -> Result<(), Error>
```

`for_plan` checks `plan.target` with `current = &session.flash`, `key = session.dev.chip_key()`,
`board = session.board()` and `flash_id = Some(session.dev.flash_id()).filter(|&id| id != 0)`.
With a change, `reach` and `data-areas` take the factory ranges from `factory_of(current, board)`:
it is this unit's factory data that matters.

**3. Checks added and changed.** The order is V2's ten, then these four, then the extras.

| id | short | line |
| --- | --- | --- |
| `flash-chip` | `FLASH CHIP` | The bootloader is known to run on this flash chip |
| `change-bounds` | `BOUNDS` | Only the areas this action may touch are written |
| `change-plan` | `PLAN` | The plan was made from what the unit holds now |
| `factory` | `FACTORY` | This unit's factory data stays as it is |

The four are made only when there is a change. A sector "differs" when `current` and `plan.target`
are not equal over it.

`change-bounds` is `Plan::new`'s rule, made again from the images and extended to the plan's own
list, because `Session::apply` erases every sector in `plan.sectors` whether it differs or not.
- an address in `plan.sectors` that is not a multiple of `SECTOR` inside the flash: `Refused`,
  `internal error: the plan lists 0x{a:X}, which is not a sector of the flash`
- a sector that differs and is not wholly inside one range of `plan.allowed`: `Refused`,
  `internal error: the change at 0x{a:05X} is outside the allowed ranges ({ranges_text(allowed)})`
  (the words of `Plan::new`)
- a listed sector outside them: `Refused`,
  `internal error: the plan lists 0x{a:05X}, outside the allowed ranges ({ranges_text(allowed)})`
- else `Passed`: `{n} sectors, all inside {ranges_text(allowed)}`

`change-plan` is new. `Session::apply` writes `plan.runs()` and nothing else, so the unit ends
holding `plan.target`, the image every other check looked at, only if every sector that differs is
in the list.
- `plan.target.len() != current.len()`: `Refused`, `internal error: image size mismatch`
- a sector that differs and is not in `plan.sectors`: `Refused`,
  `the unit's flash is not what this plan was made from (0x{a:05X} differs and is not in the plan): plan again, nothing was written`
- else `Passed`: `its {n} sectors cover every difference between the unit and the result`

A list longer than the differences passes: that is the same plan confirmed again after a failed
write, which the window and the tests do today, and writing a sector that already matches is
harmless.

`factory`, with `ranges = factory_of(current, board)` and `changed` the ranges that differ:
- none changed: `Passed`, `{ranges_text(ranges)}: the same before and after`
- every changed range lies inside one range of `plan.factory`: `Warned`,
  `{ranges_text(changed)} is written from this unit's own backup, as the restore says`
- else `Refused`:
  `this change would overwrite this unit's factory data at {ranges_text(changed)}, which only a restore of this unit's own backup may write. If the model is set wrong, set it and plan again`

Why it refuses something the planners allow today: `plan_restore` keeps `board.factory` out of
another unit's backup, but not a calibration found by its marker, which `plan_firmware` does keep
(`factory_ranges`, the test `factory_data_is_kept_whatever_the_model`). An SMK-37 set to FM-1, or
whose model is unknown, restored from another unit's backup would lose its calibration, against
`docs/safety.md` ("kept, also when restoring another unit's backup"). The refusal closes that and
nothing else: with the right model, or with the unit's own backup, the same restore passes.
`plan_restore`'s own rules are not changed.

`flash-chip` restates the planner's warning over the result:
- the bootloader is not changed (`stored_bootloader(current) == stored_bootloader(target)`):
  `Passed`, `the bootloader is not changed`
- the result's bootloader has no identity: `Passed`, `not an m-bootloader`
- no flash chip known: `NotChecked`, `the flash chip is not known`
- `flash_tested(id)`: `Passed`, `m-bootloader runs on {flash_text(id)}`
- else `Warned`: `flash chip 0x{id:06X} is not one m-bootloader is known to run on`

`key-record` compares before and after when there is a change, with `key_record` of each:
- both whole and equal: `Passed`, `unchanged by this write`
- both whole and different: `Warned`,
  `it changes: the result's record is not the one this unit has now, and a record for another chip key stops firmware installers`
- whole now, not in the result: `Warned`,
  `the unit has one now and the result has none that is whole: it comes back only from a backup`
- not whole now, whole in the result: `Passed`, `the result has a whole one, the unit has none now`
- neither: `Warned`, `neither the unit nor the result has a whole one: firmware installers need it`

**4. The guard.** `guard` makes `change-bounds`, `change-plan` and `factory` through the same code
the report uses and returns `Error::Refused` with the reason of the first that refuses. The first
statement of `Session::apply` becomes `crate::preflight::guard(&self.flash, plan, self.board())?;`,
before the "Nothing to write" return and before `ensure_backup`. Nothing else in `apply` changes.

**5. The command line's confirmation.** In `confirm_and_apply`, after the return for a plan with
nothing to write and before the question:

```rust
let report = crate::preflight::Report::for_plan(s, plan);
for line in report.lines() {
    println!("{line}");
}
report.allow()?;
```

So every write command shows the report under the plan and its warnings, and a refusing check ends
the command as any refusal does (`Refused: ...`, exit 1) before the question, with `--yes` too.
`confirm_and_apply` becomes `pub(crate)` for its test.

The commands of the table ask through `ask_plan` in `src/cli/unit.rs` (F6), which does not call
`confirm_and_apply`. There, after the plan is shown (with `--json`, after its line is emitted), when
the plan has sectors and before the question or the `true`:

```rust
let report = crate::preflight::Report::for_plan(s, plan);
for line in report.lines() {
    out.note(line);   // standard error in both forms
}
report.allow()?;
```

### Files
- Changed: `src/preflight.rs`; `src/ops.rs` (the last lines of `plan_restore`, the first line of
  `Session::apply`, the two `#[allow]`s removed);
  `confirm_and_apply` in `src/cli.rs` or where seams.md says it moved; `ask_plan` in
  `src/cli/unit.rs`.
- Not touched: `plan_firmware`, `plan_bootloader`, the rest of `plan_restore` and `Session::apply`,
  `src/formats.rs`, `src/boards.rs`, `src/controller.rs`, `src/ui.rs`, `src/ui/`, `Cargo.toml`, any
  other lane's file.

### Tests first
Units are `FakeFlash`; "nothing was written" means `dev.programmed == 0`, `dev.mem` unchanged and
`recovery_path()` is `None`.
- `the_guard_passes_every_plan_the_planners_accept`: a firmware install, one with a resource, the
  bundled bootloader, the stock bootloader from a package, a restore of the unit's own backup, of
  another unit's, and one keeping the bootloader: `guard` is `Ok`, no check is refused, and `apply`
  writes as before.
- `a_change_outside_the_allowed_ranges_is_refused_again`: a plan whose target is altered after
  `Plan::new` is refused by `change-bounds`, and `apply` refuses with nothing written.
- `a_listed_sector_outside_the_allowed_ranges_is_refused`: a factory sector pushed onto
  `plan.sectors` with the same content.
- `a_plan_from_an_older_image_is_refused`: the session's image changes after planning; `change-plan`
  refuses, `apply` refuses with nothing written.
- `the_same_plan_passes_again_after_a_failed_write`: two failed programs, then the same plan applies.
- `factory_data_changes_only_when_the_plan_says_so`: a hand-made plan that changes `0xFF000` is
  refused; with the range in `plan.factory` it is warned; left alone it passes.
- `restoring_a_units_own_backup_says_it_writes_factory_data`: `plan_restore` with matching unit IDs
  and different factory data sets `plan.factory`, the check warns, the guard passes; a restore of
  another unit's backup leaves it empty.
- `another_units_backup_never_reaches_a_calibration_found_by_its_marker`: a unit with `trimdat` at
  `0xC1224` set to FM-1, and another unit's backup that differs at `0xC1000` and in the key and MAC
  page: `plan_restore` still answers a plan, the guard names `0xC1000-0xC1FFF`, `apply` refuses with
  nothing written; with the board set to SMK-37 the same restore passes and keeps the sector.
- `the_key_record_is_compared_before_and_after`: unchanged for a firmware install; each of the four
  other cases with hand-made images.
- `the_flash_chip_check_warns_where_the_bootloader_planner_does`: the cases of
  `installing_m_bootloader_warns_about_an_untested_flash_chip`; a firmware install says the
  bootloader is not changed.
- `the_command_line_refuses_what_preflight_refuses`: `confirm_and_apply` with `yes` set and a plan
  the report refuses returns `Error::Refused` with that reason and nothing was written.
- `a_table_command_refuses_what_preflight_refuses`: `ask_plan` with `yes`, with and without
  `--json`, on a plan the report refuses returns `Error::Refused` with that reason and nothing
  was written.
- `a_report_for_a_plan_has_fourteen_checks_in_order`.

### Done when
The tests above pass. `cargo test --release` is green and no test in `src/tests.rs` is changed,
removed or weakened: every refusal they pin still refuses with the same words. `cargo check
--all-targets` gives no new warning. The diff of `Session::apply` is one added line, and the diffs of
`plan_firmware` and `plan_bootloader` are empty.

### Not in this task
Any change to what `plan_restore` allows: the hole is closed by the guard and asked about under
Questions. The window (V5). Planning with no unit (V4). Lanes that write without a confirmation
(watch, kiosk, mcp) call `Report::for_plan(..).allow()?` themselves before `Session::apply`; the
guard inside `apply` covers the three refusing checks for them whatever they do.

### Hardware check
On a real FM-1, from the command line: install a firmware, install m-bootloader, put the stock
bootloader back from its package, and restore the first backup. Each time the report is printed
under the plan before the question, nothing is refused that was allowed before, the write ends
verified, and a last backup is byte for byte the first. On an SMK-37: `restore` of another unit's
backup with `--board fm1` is refused naming `0xC1000-0xC1FFF`, and without `--board` it goes through
and the calibration is kept.


## Task V4: `preflight` against a backup: a write planned with no unit

### Goal
`m-flasher preflight firmware`, `restore` and `bootloader` check a package, an image or a bootloader
against a backup file: the backup stands in for the unit, the same planner runs with every refusal
it has, and the report is printed as text or JSON with an exit code. No unit is opened and nothing
can be written. It is for players who want to know before they plug in, and for scripts and the
later lanes that plan without a unit.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md` (the command table), `src/preflight.rs` as V3 left
  it and `src/cli/preflight.rs` as V2 left it.
- `src/jl.rs`: the `Flash` trait and its default methods.
- `src/ops.rs`: `Session::open` (it reads through `Flash::read` and checks with `Flash::crc32`),
  `Session::info`, `plan_restore`, `plan_firmware`, `plan_bootloader`, `Plan::describe`,
  `check_backup_file`, `backup_unit_id`, `backup_text`.
- `src/cli.rs` (or its files after the foundation): how `restore`, `firmware` and `bootloader` read
  their files and options, and what `confirm_and_apply` prints.
- `src/tests.rs`: `FakeFlash`, `package`, `package_with`, `own`, `fm1_session`.

### Behaviour
No `#[allow(`. The built program is never run by a seat: the tests call `run_job`.

**1. A unit that is only a file** (`src/preflight.rs`).

```rust
/// A flash image standing in for a unit, to plan with no unit connected. It reads as the
/// image and refuses every erase and program.
pub struct ImageUnit { /* path, image, key, flash_id, unit_id */ pub key_known: bool, pub flash_known: bool }

/// A session over a backup file. Never give it to Session::apply.
pub fn offline_session(backup: &Path, board: Option<&'static Board>) -> Result<Session<ImageUnit>, Error>
```

`ImageUnit` implements `Flash`: `path` is the file's path; `chip_key` is the `.json`'s `chip key` or
`CHIP_KEY`; `flash_id` is the `.json`'s `flash` or 0; `unique_id` is `backup_unit_id`; `read` returns
the bytes; `crc32` returns `Some` of the CRC32 of the range, so `Session::open` reads once; `loader`
is `none (a backup file)`; `erase` and `program` return
`ScsiError::Failed("this is a backup file, not a unit: nothing is written")`.

`offline_session` reads the file (`cannot read {path}: {e}`), refuses a wrong size with
`plan_restore`'s words (`not a full backup: {n} bytes, {FLASH_SIZE} expected`), runs
`check_backup_file`, then `Session::open` with an empty backup folder path and sinks for the log and
the progress, and sets `board_override` to the board given.

**2. The command grows.**

```text
usage: m-flasher preflight firmware PACKAGE.fwsc --against BACKUP.bin
       m-flasher preflight restore IMAGE.bin --against BACKUP.bin [--keep-bootloader]
       m-flasher preflight bootloader [--stock PACKAGE.fwsc | --file UBOOT.boot] --against BACKUP.bin
       m-flasher preflight image IMAGE.bin
       options: --board fm1|smk37  --json
Checks what a write would leave on the unit, with no unit connected: BACKUP.bin stands in for the
unit. Nothing is opened and nothing is written.
Exit: 0 every check passed, 2 something is warned, 3 refused, 1 the check could not be made.
```

```rust
pub(crate) enum Action {
    Image(PathBuf),
    Firmware(PathBuf),
    Restore { image: PathBuf, keep_bootloader: bool },
    Bootloader { stock: Option<PathBuf>, file: Option<PathBuf> },
}
// Job gains: pub against: Option<PathBuf>
```

For the three new actions `run_job`:
1. Needs `against`: without it, `Error::Refused` with
   `preflight {action} needs --against BACKUP.bin, the backup that stands in for the unit` and the
   usage. `image` with `--against` is refused: `--against is not for preflight image`.
   `--keep-bootloader` is for `restore`, `--stock` and `--file` for `bootloader`, both together are
   refused, each with the usage.
2. `offline_session(against, board)?`. A file that cannot be read, has the wrong size or fails its
   checksum is an `Err` (exit 1): the check could not be made.
3. Plans exactly as the write commands do: `plan_firmware(&raw)`;
   `check_backup_file(image, &data)?` then
   `plan_restore(&data, backup_unit_id(image).as_deref(), keep_bootloader)`;
   `plan_bootloader(None, Some(&package))`, `plan_bootloader(Some(&file), None)` or
   `plan_bootloader(None, None)`.
4. A planner's `Error::Refused(t)` is a result, not an error: the verdict is refused, `refusal` is
   `t`, there are no checks. Any other `Err` is passed on.
5. For a plan: `Report::for_plan(&session, &plan)`. The verdict is refused when the report refuses,
   warned when it warns or when `plan.warnings` is not empty, else passed. Exit 3, 2 or 0.
6. `text`:

```text
Pre-flight of PACKAGE.fwsc against BACKUP.bin (no unit is opened, nothing is written)
  model       FM-1
  bootloader  stock (M-VAVE)
  firmware    FM-1 015 (stock)
  chip key    0x980F (from its .json)
  flash chip  0x856014 (old)

Install firmware FM-1_016
Writes 165 sectors (660 KiB): 0x04000-0xA8FFF
Installs FM-1_016 (0x04000-0xA8FFF).
WARNING: ...
Pre-flight: 14 passed, 0 warned, 0 refused, 0 not checked
  passed       The flash header is whole: its checksum is good
  ...
Verdict: warned
```

   The rows are V1's, taken from the session (`Session::info` for the first three, `dev.key_known`
   and `dev.flash_known` for the words after the last two). After the empty line: `plan.describe()`,
   then `WARNING: {w}` for each of the plan's warnings, as `confirm_and_apply` prints them, then the
   report's lines and the verdict. For the bundled bootloader the first line says
   `Pre-flight of the bundled m-bootloader against BACKUP.bin`. When a planner refuses, the rows are
   followed by `Refused: {t}` and `Verdict: refused: {t}`.
7. `json`: V1's object with `action` set, `image` the package, image or bootloader file (`null` for
   the bundled bootloader), `against` the backup, `title` the plan's title, `sectors` its count,
   `ranges` `ranges_text(&plan.runs())`, and `notes` and `warnings` the plan's. When a planner
   refuses: `title` `null`, `sectors` 0, `checks` empty, `refusal` its text.

### Files
- Changed: `src/preflight.rs` (`ImageUnit`, `offline_session`), `src/cli/preflight.rs`.
- Not touched: `src/ops.rs`, `src/jl.rs`, `src/formats.rs`, `src/controller.rs`, `src/ui.rs`,
  `src/ui/`, `Cargo.toml`, any other lane's file.

### Tests first
Backups on disk come from `Session::save_backup` over a `FakeFlash` in a temporary folder.
- `an_image_file_stands_in_for_a_unit_and_cannot_be_written`: the session has the backup's unit ID,
  chip key and flash chip; `erase` and `program` fail; the flash is read once.
- `a_plan_against_a_backup_is_the_plan_on_the_unit`: `plan_firmware` over `offline_session` and over a
  `FakeFlash` session on the same image give the same target, sectors, notes and warnings.
- `a_backup_without_json_is_taken_with_the_usual_chip_key`: `key_known` and `flash_known` are false,
  the rows say so, and `flash-chip` is not checked for a bootloader install.
- `a_backup_that_fails_its_checksum_is_not_planned_against`: an `Err` naming SHA-256.
- `preflight_firmware_passes_with_exit_0`.
- `preflight_shows_a_planners_refusal_with_exit_3`: a package for the other model, and one for another
  chip key: the planner's own words, no checks.
- `preflight_exits_2_for_a_warning_of_the_plan_or_of_a_check`.
- `preflight_restore_takes_the_units_id_and_keep_bootloader`: another unit's image gives the planner's
  "another unit" warning; `keep_bootloader` leaves the boot area out of the ranges.
- `preflight_bootloader_takes_the_bundled_one_a_file_or_a_package`.
- `preflight_wants_against_and_refuses_options_that_do_not_fit`.
- `preflight_json_carries_the_plan_and_every_check`.

### Done when
The tests above pass, `cargo test --release` is green with no existing test changed, and
`cargo check --all-targets` gives no new warning. No call to `find_devices`, `Device::open`,
`Connection` or `midi` is reachable from the command.

### Not in this task
Any write: `offline_session` exists to plan, and `Session::apply` is never called here. A package or
an image fetched from anywhere (lane H). The emulator (lane E).

### Hardware check
With a backup M-Flasher made of your FM-1 and the unit unplugged:
`m-flasher preflight firmware PACKAGE.fwsc --against BACKUP.bin`. Then plug the unit in, in download
mode, and run `m-flasher firmware PACKAGE.fwsc` without `--yes`, answering no: the plan lines, the
warnings and the report are the same in both. Run the first command again with the unit plugged in:
its screen does not change and the command does not ask for administrator rights.


## Task V5: The report in the window's confirmation

### Goal
The REVIEW dialog of every write shows the report in the panel's own language: the boot chain as a
row of chevrons, a lamp for each other check, what was warned in words, and a small picture beside
them, read out whole by a screen reader as the dialog is today. A report that refuses never reaches
the dialog: it is shown as any refusal is, and there is no plan to confirm.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md` (the pages seam, where the window's code lives
  after it, how a page's plan reaches the controller), `src/preflight.rs` as V4 left it.
- `src/controller.rs`: `PlanView`, `PlanKind`, `Controller::replan_now` (its `Ok` and `Err` arms),
  `Controller::confirm`.
- `src/ui.rs`: `App::dialogs` (the `Dialog::Review` arm, how `body` becomes wrapped lines, the
  dialog's height, `accessible_body`), `dialog_accessible_text`, `accessible_text`, `prompt`, `wrap`,
  `fit_alert`, `Painter`, `Board`, `key`, `led`, the chevrons under "transfer progress" in `App::ui`,
  the colours `MINT`, `WARN`, `BAD`, `DIM`, `INK`, `LAV`, and the tests in `accessibility_tests`.

### Behaviour
No `#[allow(`. The window is never opened by a seat: what is drawn is specified here and what can be
tested is pulled into plain functions.

**1. A check can carry a picture** (`src/preflight.rs`).

```rust
/// A picture a check shows beside its line: `rgba` is width * height * 4 bytes.
#[derive(Debug, Clone, PartialEq)]
pub struct Picture { pub width: usize, pub height: usize, pub rgba: Vec<u8>, pub alt: String }

impl Picture {
    /// None when the bytes are not width * height * 4, or a side is 0.
    pub fn new(width: usize, height: usize, rgba: Vec<u8>, alt: String) -> Option<Picture>;
}
// Check gains: pub picture: Option<Picture>   (None from Check::new)
impl Check { pub fn with_picture(self, picture: Option<Picture>) -> Check; }
impl Report {
    /// For a screen reader: the summary, the lines that passed, and what the pictures show.
    pub fn spoken(&self) -> String;
}
```

`spoken()` is `"{summary}. Passed: {line}; {line}. Pictures: {alt}; {alt}."`, a part left out when it
has nothing. The first picture is made here: when `change-bounds` passes it carries the change as a
map, 16 by 16, one pixel a sector in flash order: a sector in `plan.sectors` `0xF4EFE4`, another one
inside `plan.allowed` `0x3B4A45`, any other `0x26221F`, all opaque. Its `alt` is
`{n} of 256 sectors change: {ranges_text(&plan.runs())}`. The flash map behind the dialog is dimmed
and partly covered, so this is where the change is seen while confirming. Lane E's check brings the
twin's screen the same way, through `with_picture`.

**2. The plan's view carries the report** (`src/controller.rs`). `PlanView` gains
`pub report: Option<crate::preflight::Report>`: `None` for a backup, a need and a planner's refusal.
The `match` that makes the view is in `publish` (F5), which `replan_now` and `plan_custom` both
use. Both make the report while the unit is still locked (`Report::for_plan(unit, &plan)` on the
planner's `Ok`) and hand `publish` a `Result<(Plan, Report), Error>`; the F5 tests in `seam_tests`
that call `publish` pass a report too. `publish` makes the view with one new function:

```rust
/// The window's view of a plan with its report. A report that refuses gives a refusal:
/// there is then no plan to confirm.
fn view_of(plan: &Plan, report: Report) -> PlanView
```

- The report refuses: `kind: PlanKind::Refused`, `title` the refusal's reason, `ready: false`, the
  other fields as the `Err` arm sets them, and `report: Some(report)` (the page of V6 shows it). The
  caller then does what the `Err` arm does: the plan is not stored (`*self.plan` is `None`), the
  marks are cleared, `Refused: {reason}` is logged and raised as the alert.
- Otherwise the view the `Ok` arm builds today, with `report: Some(report)`.

`Controller::confirm` is not changed: with no stored plan it writes nothing, and `Session::apply`
has the guard of V3.

**3. The dialog** (`App::dialogs`, the `Dialog::Review` arm). The lines of `body` come from a new
plain function, in this order:

```rust
fn review_body(plan: &PlanView, recovery_name: Option<&str>) -> Vec<(String, Color32)>
```

1. the title line, as today
2. the notes, as today
3. each warned check: `⚠ {line}: {reason}` in `WARN`; then each check not made:
   `NOT CHECKED · {line}: {reason}` in `DIM`
4. the plan's warnings, as today
5. the backup line and the "Do not unplug" line, as today

Between the LCD line and the text the dialog draws the strip, from the lane's page room
(`src/ui/preflight.rs` unless seams.md names another file), which may use `ui`'s private drawing
helpers as a child module does:

```rust
pub(super) fn strip_height(report: &Report, compact: bool) -> f32
pub(super) fn strip(p: &Painter, report: &Report, x: f32, y: f32, compact: bool, pictures: &[TextureHandle])
```

The strip is 696 board units wide at the dialog's text edge (x 420), top to bottom:
- A heading, 24 high: the label `PRE-FLIGHT` drawn as `Painter::label` draws, and at the right edge
  the counts that are not zero, such as `13 PASSED · 1 WARNED`, in "tech" 14, `MINT` when nothing is
  warned and `WARN` otherwise.
- The chain, 30 high: the checks whose id starts with `chain-`, in order, as chevrons of equal width
  shaped as the transfer progress chevrons are, each with its `short` in "cond" 14. Passed: fill
  `0x2b4d3f`, ink `MINT`, and the tick the READ stage has when done. Warned: fill `0x4a3a16`, ink
  `WARN`. Refused: fill `0x4a1f1a`, ink `BAD`. Not checked: fill `0x2a2a28`, ink `0xb7b0aa`.
- 10 of space, then the lamps: the other checks in rows 22 high, each a mark and its `short` in
  "tech" 13.5. The mark tells the state by shape as well as colour: passed a filled disc in `MINT`,
  warned a triangle outline in `WARN`, refused a cross in `BAD`, not checked a ring in `DIM`. The
  label is `INK`, `WARN`, `BAD` or `DIM`.
- To the right of the lamps, the pictures of the first two checks that have one, each in a box 120
  wide and 96 high: the picture scaled to fit with nearest filtering, a frame in `0x3a322d`, and the
  check's `short` under it in "tech" 12, `DIM`. With `p` pictures the lamps take `4 - p` columns over
  the rest of the width.
- 10 of space.

`strip_height` is `24 + 30 + 10 + block + 10`, `block` being the larger of the lamp rows' height and
96 when there is a picture. Compact, it is `24 + 30 + 10`: no lamps and no pictures. The dialog is
compact when its full height would pass `H - 24`; its height is today's formula plus the strip's.
Positions may move by up to 8 units where text would collide. The parts, their order, shapes and
colours may not.

A picture becomes a texture once, not every frame: `App` keeps the textures of the report it last
drew, keyed by a hash of the picture's size and bytes, and makes them with `Context::load_texture`.

The dialog's accessible text is today's with the report added: `accessible_body` gains a space and
`report.spoken()`. The warned lines are already in the body, so a screen reader hears the title, the
review line, what is written, the warnings, the count of checks, every line that passed and what
each picture shows, as one item, as now. The keys, their order (CANCEL before WRITE) and their
spoken labels do not change.

### Files
- Changed: `src/preflight.rs` (`Picture`, the field, `with_picture`, `spoken`, the change map);
  `src/controller.rs` (`PlanView::report`, `view_of`, `publish` using it, `replan_now` and
  `plan_custom` making the report); `src/ui.rs`
  (`review_body`, the `Dialog::Review` arm, the textures kept on `App`); `src/ui/preflight.rs` (the
  strip).
- Not touched: `Controller::confirm`, `src/ops.rs`, `src/formats.rs`, `src/cli.rs` and `src/cli/`,
  `Cargo.toml`, any other lane's file, and every other dialog.

### Tests first
- `a_picture_must_have_its_bytes`: `Picture::new` is `None` for bytes that do not fit and for a side
  of 0.
- `the_change_map_marks_the_sectors_of_the_plan`: 16 by 16, the plan's sectors bright, and the alt
  text names the count and the ranges.
- `spoken_gives_the_summary_what_passed_and_the_pictures`.
- `a_refusing_report_gives_a_refusal_and_no_plan_to_write`: `view_of` with a refusing report is
  `PlanKind::Refused`, not ready, titled with the reason, and still carries the report.
- `a_passing_report_rides_on_the_view`: `view_of` gives today's fields and the report.
- `review_body_says_what_was_warned_and_keeps_the_plans_warnings`: the order above; passed checks add
  no line; the plan's own warnings are all still there.
- `review_text_speaks_the_whole_report`: `dialog_accessible_text` over `review_body` and `spoken()`
  holds the review line, a warned reason, a passed line and a picture's alt text.
- `the_strip_fits_the_board`: `strip_height` for 14 checks with no picture, one and two; compact drops
  the lamps; a dialog with 30 lines of text is compact.

### Done when
The tests above pass, `cargo test --release` is green with the existing `accessibility_tests`
unchanged, and `cargo check --all-targets` gives no new warning.

### Not in this task
A page of its own (V6). A way to write past a refusal: there is none. The twin's check and its
picture (lane E): the place is ready, E changes nothing here.

### Hardware check
In the window, with a real FM-1: choose a firmware, press REVIEW & FLASH. The dialog shows the
PRE-FLIGHT strip, the chain all mint with ticks, a lamp for each other check, and the change map
matching the outlined sectors of the flash map. WRITE works as before. On a unit with the stock
bootloader choose FLASH BOOTLOADER with a file of m-bootloader 1.2 over FM-1 016's configuration:
CLOCK is amber and its reason is in the text. With NVDA (Windows), VoiceOver (macOS) or Orca
(Linux): opening the dialog with the keyboard reads the counts, the lines that passed and the
picture's text, Tab reaches CANCEL before WRITE, and the arrow keys move nothing.


## Task V6: The pre-flight page and the manual

### Goal
The window's PRE-FLIGHT page shows every check with its reason, twice: for the unit as it was
read, and for the change that is planned, with the pictures large. `docs/safety.md` and
`docs/usage.md` say what pre-flight checks, what it can refuse and how to use the command.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md` (the pages seam: the function a page draws
  through, what it is given, how it is listed), `src/preflight.rs` as V5 left it and
  `src/ui/preflight.rs` with V5's strip.
- `src/controller.rs`: `Shared`, `Controller::connect_now`, `Controller::set_model`,
  `Controller::confirm` (where the device view and the map are made again after a write),
  `Controller::drop_unit`, `device_view`.
- `src/ui.rs`: `App::flash_map` (how a part of the panel is drawn and given one accessible text),
  `accessible_text`, `Painter`, `Board`, `wrap`, the picture textures V5 keeps on `App`.
- `docs/safety.md`, `docs/usage.md` (their tone and headings), `linux/package/m-flasher.1`.

### Behaviour
No `#[allow(`. The window is never opened by a seat.

**1. The unit as read** (`src/controller.rs`). `Shared` gains
`pub unit_report: Option<crate::preflight::Report>`, made by

```rust
fn unit_report(u: &Unit) -> Report
```

which is `Report::with` over the unit's image as read (`u.flash`, its chip key, `u.board()`, its
flash chip), with no change and no extras: the emulator is for a change about to be written, not for
every connection. It is set where `device_view(u)` is set: in `connect_now`, in `set_model` and after
`apply` in `confirm`. `drop_unit` clears it.

**2. The page** (`src/ui/preflight.rs`, drawn through the function seams.md gives a page, listed as
seams.md says, titled `PRE-FLIGHT`). Two columns under the masthead, split as the first page is at
x 913:
- Left, x 38 to 891: the label `THE UNIT AS READ`, then the checks of `unit_report`.
- Right, x 938 to 1500: the label `THE PLANNED CHANGE` with the plan's title after it, then the
  checks of the plan's report (`Shared::plan`, its `report`), then its pictures side by side, each
  up to 270 wide and 150 high, nearest filtering, with the check's `short` under it.

Each column's heading carries the counts as V5's strip does. A check is a row 44 high: V5's mark for
its state, the line in "tech" 15 (`INK`), and under it the reason in "plex" 13 (`DIM` when passed or
not checked, `WARN`, `BAD`), wrapped with `wrap` to two lines, the second cut with `…` when there is
more. With no unit the left column says `NO UNIT: CONNECT ONE ON THE FIRST PAGE`. With no report on
the plan the right column says `NO CHANGE PLANNED: CHOOSE AN OPERATION ON THE FIRST PAGE`. A plan
that pre-flight refused shows its report, the refused row in `BAD`.

Each column is one accessible text, as the flash map is one, made by a plain function:

```rust
pub(super) fn column_text(heading: &str, report: Option<&Report>, empty: &str) -> String
```

It is `"{heading}. {summary}. {word}: {line}: {reason}. ..."` over every check in order, `{word}`
being `State::word()` in lower case, then `Pictures: {alt}; {alt}.` when there are any; or
`"{heading}. {empty}."` when there is no report. The page writes nothing and has no control that
starts a write: reviewing and writing stay on the first page.

**3. The manual.**
- `docs/safety.md`: a part **Pre-flight**, after "Before writing". What it is: before a write, the
  image the write would leave is checked as a whole and each check is shown with its reason. The
  fourteen checks in a sentence or two each, in the report's order. What only warns and why (a
  restore of a unit's own backup must stay possible whatever it holds). The three that refuse, and
  that they are checked again as the write starts. That another unit's backup is refused when it
  would overwrite a calibration found on the unit under another model, and to set the model then.
  What it cannot know: the chip's ROM and the hardware are not checked, so a pass does not prove a
  unit starts.
- `docs/usage.md`: under "The actions", that REVIEW shows the pre-flight report and what the
  chevrons, lamps and the picture mean; a short part **The pre-flight page**; under "Command line",
  the four `preflight` forms, `--json` and the exit codes, with one example.
- `linux/package/m-flasher.1`: the `preflight` command, in the page's own form.

No em dashes, in the files' tone.

### Files
- Changed: `src/ui/preflight.rs` (the page, `column_text`), `src/controller.rs` (`Shared::unit_report`,
  `unit_report`, the three places it is set and the one it is cleared), `docs/safety.md`,
  `docs/usage.md`, `linux/package/m-flasher.1`, and `docs/roadmap/hardware-checklist.md` (the lines
  of the six V tasks, under the heading seams.md gives the lane, or `## V: pre-flight`).
- Not touched: `src/preflight.rs` beyond what the page needs to read, `src/ops.rs`,
  `src/formats.rs`, `src/cli.rs` and `src/cli/`, the first page and its dialogs, `Cargo.toml`, any
  other lane's file.

### Tests first
- `the_column_text_reads_every_check_with_its_reason`: the heading, the summary, each state word,
  line and reason in order, and the pictures' alt texts.
- `an_empty_column_says_why`: no unit, and no plan.
- `a_reason_wraps_to_two_lines_and_is_cut_with_an_ellipsis`: the function that lays out a row's
  reason, with a width function given by the test as the tests of `wrap` do.
- `fourteen_rows_fit_a_column`: the rows' height against the column's.
- `the_unit_report_has_no_change_and_no_extras`: the function that makes it, over a `FakeFlash`
  session if `Unit` allows it and otherwise over the image, gives V2's ten checks.

### Done when
The tests above pass, `cargo test --release` is green with no existing test changed, and
`cargo check --all-targets` gives no new warning. `docs/safety.md` names every check id's subject,
and `docs/usage.md` shows the command's usage as the program prints it.

### Not in this task
Any control that plans or writes from this page. Lane E's twin: its check and picture appear here
through the report with no change to this page. The fork's README and the feature page (lane S).

### Hardware check
In the window, with a real FM-1 and then an SMK-37: open PRE-FLIGHT. The left column shows ten
checks for the unit, all passed on a healthy unit, WAY BACK naming the dongle on the stock
bootloader and the menu key on m-bootloader. Choose a firmware on the first page and come back: the
right column shows fourteen checks and the change map, the same as the REVIEW dialog. After a
write, the left column is the new image's. With a screen reader each column reads as one text.
Unplug the unit: the left column says there is none.


## Crates

None. The JSON of the command is written by hand unless the foundation names a writer for commands.

## Questions

1. **Should a result that may not start refuse, when the unit starts now?** Default taken: it warns.
   A restore of a unit's own backup must stay possible whatever the backup holds, recovery sometimes
   writes an image that is not whole (a firmware first, the bootloader after), and the boot area
   rule has a known false alarm on units that work through m-bootloader's menu. Only the three
   promises of the write path refuse.
2. **`plan_restore` guards `board.factory`, not `factory_ranges`.** Another unit's backup overwrites
   an SMK-37's calibration when the model is unknown or set to FM-1. Default taken: `plan_restore`
   is left as upstream has it and the guard in `Session::apply` refuses the write. Should the
   planner itself be changed, here or upstream?
3. **Which bootloaders give a way back?** Default taken: any that `Analysis` names m-bootloader,
   with the words of the window's own recommendation. The earlier open bootloader is not counted.
4. **`data-areas` is unproven on real images.** Default taken: it ships as a warning. Run the tests
   once with `FLASHER_TEST_DATA`, and the checklist's backups, before a release.
5. **Exit codes of `preflight`.** Default taken: 0 passed, 2 warned, 3 refused, 1 the check could not
   be made. Every other command keeps 0 and 1.
6. **A backup with no `.json`.** Default taken: chip key `0x980F` is assumed and said, the flash chip
   is "not known".
7. **May lane E's check refuse?** SPEC leaves it to you. The report supports both: a refusing extra
   stops the window's and the command line's confirmation, and is not part of the guard in `apply`.

## Needs from the foundation

- **The room.** `mod preflight;` in `main.rs`, the command `preflight` in the table, the page
  `PRE-FLIGHT` in the list. These briefs assume `src/preflight.rs`, `src/cli/preflight.rs` and
  `src/ui/preflight.rs`, the page a child module of the window's module so that it can use `Painter`
  and `Board`.
- **The command table.** A command can run with no unit looked for or opened. A command returns its
  own exit code (here 0, 2, 3), not only success or failure. How `--json` is asked for and written.
  How `--board` reaches a command. `confirm_and_apply` stays the one confirmation of every write
  command, the new lanes' included.
- **One confirmation in the window.** Every page that wants a write hands its `Plan` to the
  controller, and the REVIEW dialog and `Controller::confirm` stay the only way to a write. Every
  plan becomes a `PlanView` through one function (V5's `view_of`), so each carries its report.
- **Tests.** The builders of `src/tests.rs` reachable from a lane's own test module (`pub(crate)`):
  `session_with`, `fm1_session`, `own`, `apply`, `fm1_016_image`, `image_016`, `image_016_vm`,
  `image_016_with`, `package`, `package_with`, `with_boot_area`, `set_config_crc`, `stock_boot`,
  `older_size`, `with_version`, `one_sector_change`.
- **For seams.md, so the other lanes know:**
  - A planner that means to write factory data lists the ranges in `Plan::factory` (F1 adds the
    field), or the guard in `Session::apply` refuses the write. Lane P needs this. Cartridges and
    firmware installs leave it empty, and the guard then proves they keep the factory data.
  - A lane that writes without the REVIEW dialog or `confirm_and_apply` (watch, mcp, kiosk) calls
    `preflight::Report::for_plan(&session, &plan).allow()?` before `Session::apply`, and says what
    was warned in its own output.
  - A plan is applied to the session it was made from. `Session::apply` now refuses a plan whose
    sector list no longer covers what differs (a plan kept by id across another write).
  - `preflight::offline_session` plans against a backup file with no unit, for any lane.
  - Lane E adds one line to `preflight::EXTRA`, and its function exists with and without its cargo
    feature. An extra must not panic and keeps its own cache.
- **Order in `Session::apply`.** V3 adds its guard as the first statement. The snapshot hook comes
  after a write that verified, so the two do not meet.
- **`docs/roadmap/hardware-checklist.md`.** Where a lane's lines go, and its heading.

## Task C1: What a cartridge holds: the layout and the cartridge type

### Goal
A pure model, with no unit and no files: for any flash image, which of its 256 sectors are the boot area, the factory data, the firmware's image, the firmware's own saved data, or nobody's; and the `Cartridge` type, which holds a firmware's image and its data and can never hold the rest. The planner, the file, the shelf, the commands and the page (C2 to C6) all build on these two types, so the decisions about what belongs to a firmware are made here, once.

### Read first
- `docs/roadmap/SPEC.md` (the rules, lane C) and `docs/roadmap/seams.md` (the `cart` room, the test helpers).
- `src/ops.rs`: `Session::plan_firmware`, all of it. This task copies how it decides things: `firmware_end` (the files with attribute 0x82 and the `PRCT` entry), the `regions` closure (entries with attribute 0x12 or 0x92), `declared` (only regions that start at or after the image's end), the reach check against `factory_ranges`, and the chain of reasons a resource is not written. Also `ranges_text`, `Error`.
- `src/formats.rs`: `app_table`, `Entry`, `app_files_status`, `AppStatus`, `Package`, `Resource`, `BOOT_AREA`, `SECTOR`.
- `src/sectormap.rs`: `sector_map`, `region_of`, `Region`. Note where it differs from `plan_firmware`: it marks a declared region even inside the firmware's area. This task follows `plan_firmware`, the write side.
- `src/boards.rs`: `Board`, `BOARDS`, `factory_ranges`, `KEY_MAC`, `FLASH_SIZE`, `CHIP_KEY`, `Analysis::new`.
- `src/tests.rs`: `image_016_with`, `image_with_usr`, `fm1_016_image`, `package`, `package_with`, and the tests `declared_settings_are_never_erased`, `package_resources_go_only_where_the_firmware_declares`, `factory_data_is_kept_whatever_the_model`.
- `docs/safety.md`, the last section, and `docs/usage.md`, "The actions": why no erasing is right for every firmware.

### Behaviour
**The room.** The lane's module is `cart`; its root file is the one the foundation made (`seams.md` names it). This task adds `src/cart/layout.rs` and `src/cart/cartridge.rs`, declares them `pub mod` in the root, and adds `#[cfg(test)] mod tests;` (`src/cart/tests.rs`). Nothing in the program calls the lane's code until C5, so the root also gets the one suppression this lane's briefs name, unless `seams.md` gives another way: `#![allow(dead_code)] // called from the cart command (C5) and the shelf page (C6); C6 removes this line`.

**The five kinds of sector.** For an image of `FLASH_SIZE` bytes, a chip key and a model, each 4 KiB sector is exactly one kind, the first that fits:

1. `Boot`: below `BOOT_AREA` (0x00000-0x03FFF). Never held, never written.
2. `Factory`: overlapping any range of `factory_ranges(image, board)` (the model's `factory` ranges, and the SMK-37 calibration sector wherever its marker is found). Never held, never written, even when a declared region covers it (the stock SMK-37 firmware declares `USRTRIM` there, and its `VM` can span it).
3. `Firmware`: from `BOOT_AREA` to the image's end. The end is the `image_end` given, or `firmware_end(image, key)` rounded up to a sector.
4. `Data(i)`: any byte of it lies in data region `i`.
5. `Unclaimed`: none of the above. Not held, not written.

`firmware_end(image, key)` is `plan_firmware`'s expression, kept identical: the largest of `BOOT_AREA + addr + len` over entries with attribute 0x82 and `addr + len` over entries named `PRCT`, with saturating adds, 0 if there are none.

The data regions are the entries of `app_table(image, key)`, in table order, with attribute 0x12 or 0x92, whose name is not `PRCT`, with `len > 0`, `addr >= image end` and `addr + len <= FLASH_SIZE`. A region declared inside the image or the boot area is not data (as `declared` in `plan_firmware` and the test `declared_settings_are_never_erased`). A region's name is made printable (anything not ASCII graphic becomes `?`, an empty name `region`).

```rust
// src/cart/layout.rs
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind { Boot, Factory, Firmware, Data(usize), Unclaimed }

pub struct DataRegion { pub name: String, pub region: Region, pub start: usize, pub end: usize }
impl DataRegion {
    /// "settings", "pairings", ... as the flash map names it; the table's name when the map has none.
    pub fn label(&self) -> String;
    /// Pairings and calibration: data about one unit, not about the firmware.
    pub fn unit_data(&self) -> bool;
}

pub struct Layout { pub image_end: usize, pub regions: Vec<DataRegion>, pub kinds: Vec<Kind> } // 256 kinds

pub fn firmware_end(image: &[u8], key: u16) -> usize;
impl Layout {
    pub fn read(image: &[u8], key: u16, board: &'static Board, image_end: Option<usize>) -> Result<Layout, String>;
    /// Address ranges of the sectors `want` accepts, runs joined, ascending.
    pub fn ranges(&self, want: impl Fn(usize, Kind) -> bool) -> Vec<(usize, usize)>;
    /// The unclaimed sectors of `image` that are not all 0xFF.
    pub fn unclaimed_data(&self, image: &[u8]) -> Vec<(usize, usize)>;
}
```

`DataRegion::region` is `sectormap::region_of(name)`, `Region::Free` when it knows none; `unit_data` is true for `Region::Pairings` and `Region::Calibration`. `region_of` is private today: this task makes it `pub(crate)` (that word only).

`Layout::read` fails, with these words, when the layout cannot be read:
- the image is not `FLASH_SIZE` bytes: `not a full flash image`
- `app_files_status(image, key)` is not `Ok`: `its firmware does not pass its check ({})` with `AppStatus::text()` (so a blank unit reads `none installed`, and a wrong chip key the same)
- `firmware_end` is past the flash: `its firmware's own area runs past the flash (to 0x{:05X})`
- a given `image_end` is below `firmware_end`: `its firmware reaches past its image (to 0x{:05X}, the image ends at 0x{:05X})`; one that is not a sector boundary or is past the flash: `its image does not end on a sector`
- the image range overlaps a factory range: `its firmware ({}) reaches the factory data` with `ranges_text`

**The cartridge.**

```rust
// src/cart/cartridge.rs
#[derive(Debug, Clone, PartialEq)]
pub struct Cartridge {
    pub name: String,
    pub model: &'static Board,
    /// The package's identity ("FM-1_016") when made from a package.
    pub identity: Option<String>,
    /// `Analysis::firmware_text` of its image ("FM-1 016 (stock)").
    pub firmware: String,
    /// The chip key its firmware is encrypted for.
    pub key: u16,
    pub image_end: usize,
    /// When its data was last taken from a unit (%Y%m%d-%H%M%S); None for one made from a package.
    pub saved: Option<String>,
    /// The unit whose pairings or calibration it holds; None when it holds none.
    pub unit: Option<String>,
    /// FLASH_SIZE bytes, 0xFF in every sector not held.
    pub image: Vec<u8>,
    /// 256: which sectors it holds.
    pub held: Vec<bool>,
}

impl Cartridge {
    pub fn capture(image: &[u8], key: u16, board: &'static Board, name: &str, unit: Option<&str>,
                   image_end: Option<usize>) -> Result<Cartridge, Error>;
    pub fn from_package(raw: &[u8], key: u16, name: &str) -> Result<(Cartridge, Vec<String>), Error>;
    pub fn check(&self) -> Result<(), String>;
    pub fn layout(&self) -> Result<Layout, String>;   // Layout::read of its own image, key, model and image_end
    pub fn held_ranges(&self) -> Vec<(usize, usize)>;
    pub fn fingerprint(&self) -> String;
    pub fn data_sha(&self) -> String;
    pub fn portable(&self) -> Cartridge;
}
pub fn fingerprint_of(image: &[u8], key: u16) -> Option<String>;
pub fn valid_name(name: &str) -> bool;
pub fn valid_unit(unit: &str) -> bool;
```

- `valid_name`: 1 to 48 characters, no control character, none of `/ \ : * ? " < > |`, no space at either end, not `.` or `..`. `valid_unit`: 1 to 64 ASCII graphic characters.
- `capture` is what eject uses. It reads the layout (`Layout::read(image, key, board, image_end)`; a failure is `Error::Refused("this firmware cannot be kept as a cartridge: {why}")`), holds every `Firmware` and every `Data` sector, blank ones included (a blank sector of a region is part of the firmware's saved state: on insert it must be written blank), and copies those sectors; every other sector of `image` is 0xFF in the cartridge. Unit data (regions with `unit_data()`) is held only when `unit` is `Some` and `valid_unit`; then `Cartridge::unit` is that id, otherwise `None`. `firmware` is `Analysis::new(image, None, key).firmware_text` with anything outside ASCII 32 to 126 replaced by `?`. `identity` is `None`, `saved` is now.
- `from_package` makes a cartridge that was never on a unit. It keeps what `plan_firmware` checks, with its words where they exist: `Package::parse` (its error, as `Error::Refused`); the model is the entry of `BOARDS` whose `models` holds `pkg.model()`, else `this package is for the {}, which is not a model M-Flasher knows`; `the package is larger than the flash`; `app_files_status` of the padded image with `key`, else `the package's firmware does not decrypt with chip key 0x{key:04X}`; `the package's firmware reaches past its flash image (to 0x{:05X}, the image ends at 0x{:05X})`; then `Layout::read(padded, key, model, Some(pkg.flash.len()))`, a failure being `this package cannot be made a cartridge: {why}`. It holds the image, `BOOT_AREA` to `pkg.flash.len()`. Each resource is placed as `plan_firmware` places it, by the same tests in the same order with the same reasons (no address; not whole sectors; past the flash; in the boot area; inside the firmware; not on a sector boundary; not inside one data region of the layout; holding factory data, here the model's `factory` ranges; overlapping a resource placed before it), plus one: inside a region with `unit_data()` (`it is inside the firmware's {label}, which belongs to a unit`). A placed resource's sectors are held. One that is not placed adds a line to the returned list: `The package's {name} is not in the cartridge: {why}.`
- `check` is the one statement of what a cartridge may be; `capture`, `from_package`, the file reader (C3) and the planner (C2) all call it. In order, with these words: the name (`its name is not a name for a cartridge`); sizes (`internal error: sizes`); `layout()` (its words); a held `Boot` sector (`it holds the boot area`); a held `Factory` sector (`it holds factory data ({ranges})`); a held `Unclaimed` sector (`it holds {ranges}, which its firmware does not declare as data`); a `Firmware` sector not held (`it does not hold all of its firmware's image ({ranges})`); a sector not held that is not all 0xFF (`internal error: data outside what it holds`); a held sector of a `unit_data()` region while `unit` is `None` (`it holds {label} without saying which unit's`).
- `fingerprint` names the firmware and nothing else: the SHA-256, in hex, of `image[BOOT_AREA..firmware_end rounded up to a sector]`. `fingerprint_of` is the same for a unit's image, `None` unless `app_files_status` is `Ok` and the end is inside the flash. `data_sha` names everything held: SHA-256 over, for each held sector ascending, its address as 4 bytes little endian and its 4096 bytes. Neither covers the name, the times or the unit.
- `portable` is the cartridge as it may leave the computer: the same, without the sectors of `unit_data()` regions (0xFF, not held) and with `unit` `None`.

### Files
- Added: `src/cart/layout.rs`, `src/cart/cartridge.rs`, `src/cart/tests.rs`.
- Changed: the `cart` room's root (module declarations and the one `allow` line above). `src/sectormap.rs`: `fn region_of` becomes `pub(crate) fn region_of`, nothing else. `src/tests.rs`: only if `seams.md` does not already give lane tests the helpers, make `session_with`, `fm1_session`, `own`, `apply`, `fm1_016_image`, `image_016`, `image_016_vm`, `image_016_with`, `image_with_usr`, `package`, `package_with` `pub(crate)` (that word only).
- Not touched: `src/ops.rs`, `src/formats.rs`, `src/boards.rs`, `Cargo.toml`, anything else.

### Tests first
In `src/cart/tests.rs`, on synthetic images from `image_016_with` and its kin.
- `the_016_layout_is_boot_firmware_three_regions_and_the_key`: for `fm1_016_image()`, sectors 00-03 are `Boot`, 04-A8 `Firmware`, BA-D9, DA-EB and EC `Data` labelled settings, sequences and pairings, FF `Factory`, and every other sector `Unclaimed`.
- `a_region_declared_inside_the_image_or_the_boot_area_is_not_data`: with `VM` at 0, 0x4000 and 0xA8000 (`image_016_vm`), no sector below the image's end is `Data` and no `Boot` sector is anything else.
- `factory_data_inside_a_declared_region_is_never_data`: on an SMK-37 image whose `VM` spans 0xC1000 and which declares `USRTRIM` there, sector C1 is `Factory`; with the calibration marker present it is `Factory` for the FM-1 too; a region that runs to the end of the flash leaves FF `Factory`.
- `a_layout_that_cannot_be_read_says_why`: a blank flash, a flipped firmware byte, a wrong chip key, a `PRCT` past the flash and a `PRCT` reaching 0xFF000 each fail with their words.
- `capture_holds_the_image_and_every_declared_sector_and_nothing_else`: from an image with data everywhere, the cartridge's held sectors are exactly the `Firmware` and `Data` ones, blank ones included, its bytes there equal the image's, and its boot area, key sector and unclaimed sectors are 0xFF.
- `capture_without_a_unit_id_leaves_out_pairings`: with `unit` `None` the pairings sector is not held and `unit` stays `None`; with an id it is held and tagged.
- `portable_drops_unit_data_and_the_unit`: `portable()` holds no pairings or calibration sector, has no unit, equals the original elsewhere, and passes `check`.
- `check_refuses_what_a_cartridge_may_never_hold`: a held boot sector, a held key sector, a held unclaimed sector, a missing image sector, bytes outside what is held, unit data without a unit and a bad name are each refused with their words.
- `the_fingerprint_follows_the_firmware_not_its_data`: two captures of one firmware with different data share a fingerprint and differ in `data_sha`; a changed firmware byte changes the fingerprint; `fingerprint_of` agrees with `capture`.
- `from_package_holds_the_image_and_its_placed_resources`: a package with a resource in a declared region gives a cartridge holding the image and that resource's sectors, with the package's identity and no `saved`.
- `from_package_refuses_what_plan_firmware_refuses`: a damaged package, an unknown model, a firmware past its image (the same words as `plan_firmware`), an image reaching 0xFF000 and a wrong chip key are refused.
- `a_resource_that_cannot_be_placed_is_left_out_and_said`: for each reason in the list, the cartridge holds only the image and the returned line names the resource and the reason.

### Done when
The tests above pass, `cargo test --release` is green, and `cargo check --all-targets` shows no new warning. No function of this task opens a file or a device.

### Not in this task
The planner and the proof that data was kept (C2). The file format (C3). Anything on disk (C3, C4). Holding a firmware whose layout cannot be read: no cartridge is made of it; C2 and C4 say what a swap does then. Holding unclaimed sectors: they are reported by `unclaimed_data`, never held.

### Hardware check
None.

## Task C2: plan_cartridge, the planner, and the proof that the unit's data was kept

### Goal
`Session::plan_cartridge`: the one planner that puts a cartridge's firmware and data on a unit, through `Plan::new`, with allowed ranges that never reach the boot area or the factory data, and with every check `plan_firmware` makes. It cannot be called without a `Kept`: proof that what the unit holds now was stored first. This is the function the shelf's swap (C4), the commands (C5), the page (C6) and the kiosk lane call.

### Read first
- `docs/roadmap/SPEC.md` (rules 1 to 3, lane C) and `docs/roadmap/seams.md`.
- `src/cart/layout.rs` and `src/cart/cartridge.rs` (C1): `Layout`, `Kind`, `DataRegion`, `Cartridge`, `Cartridge::check`, `Cartridge::from_package`, `Cartridge::capture`.
- `src/ops.rs`: `Session::plan_firmware` (every refusal, the two warnings, how the resource warning names what it replaces from `sector_map`), `Session::plan_restore` (how allowed ranges leave out the factory data), `Plan::new`, `Session::apply` (it picks the words on the unit's own screen from the first words of `Plan::title`: `Install firmware`, `Restore`, anything else shows BOOTLOADER; and it saves the recovery backup before the first erase), `Session::board`, `Session::recovery_path`, `Session::save_backup`, `check_backup_file`, `ranges_text`.
- `src/boards.rs`: `factory_ranges`. `src/sectormap.rs`: `sector_map`.
- `src/ui.rs`, `App::dialogs`, the `Dialog::Review` arm: it leaves out notes that start with `Installs `, because the title says it.
- `src/tests.rs`: `FakeFlash`, `fm1_session`, `apply`, and the firmware tests from `fm1_016_upgrade_reinstall_and_downgrade` to `factory_data_is_kept_whatever_the_model`.

### Behaviour
All of it is in a new file, `src/cart/plan.rs`. `ops.rs` is not edited: `plan_cartridge` is a method of `Session`, written in a second `impl` block in the lane's file, and uses only what `Session` makes public (`flash`, `analysis`, `dev`, `unit_id`, `board()`, `recovery_path()`).

```rust
// src/cart/plan.rs
/// Proof that what a unit holds was stored before an insert is planned.
pub struct Kept { image: [u8; 32], held: Vec<bool>, how: How }
enum How { Cartridge(String), Backup(String), Recovery(String), Nothing(String) }
impl Kept {
    /// For `Shelf::eject` (C4) only: the sectors now in the cartridge named.
    pub(super) fn in_cartridge(flash: &[u8], held: Vec<bool>, name: &str) -> Kept;
    pub fn note(&self) -> String;
}
pub fn kept_in_backup<F: Flash>(s: &Session<F>, backup: &Path) -> Result<Kept, Error>;
pub fn nothing_to_eject<F: Flash>(s: &Session<F>) -> Result<Kept, Error>;

impl<F: Flash> Session<F> {
    pub fn cartridge_fits(&self, cart: &Cartridge) -> Result<&'static Board, Error>;
    pub fn plan_cartridge(&self, cart: &Cartridge, kept: &Kept) -> Result<Plan, Error>;
}
```

**Kept.** `image` is the SHA-256 of the session's `flash` when the proof was made; `held` says which sectors of it are stored. Its fields are private and there are three ways to get one:
- `Kept::in_cartridge`, called by eject (C4) after the cartridge file is on the disk and read back.
- `kept_in_backup(s, path)`: for a caller that saved a whole backup instead (the kiosk, after `Session::save_backup`). It reads the file, runs `check_backup_file`, and refuses unless the bytes equal `s.flash`: `{path} is not a backup of what this unit holds now`. All 256 sectors are held.
- `nothing_to_eject(s)`: for a unit no cartridge can be made of. If `s.analysis.app_status` is `AppStatus::Unverified` (an earlier write of this session is incomplete), what the unit held is in the recovery backup: all sectors held, `How::Recovery` with `s.recovery_path()`'s file name (no path: `internal error: an incomplete write without a recovery backup`). Otherwise it calls `Cartridge::capture(&s.flash, key, board, "cartridge", None, None)`: if that succeeds the firmware can be ejected and this is refused (`internal error: this unit's firmware can be ejected`); if it is refused, the reason becomes `How::Nothing(why)` and no sector is held. Without a model: `the model could not be identified: choose it first`.

`note()`: `Ejected first: this unit's firmware and what it saved are kept in cartridge "{name}".` / `Kept first: the whole flash, in the backup {file}.` / `An earlier write to this unit is incomplete: what it held before is in the recovery backup {file}.` / `Nothing is ejected: {why}.`

**cartridge_fits.** The checks that need no proof, so a caller can run them before it ejects. In order:
1. `self.board()`, else `the model could not be identified: choose it first` (the words of `need_board`).
2. `cart.model.key != board.key`: `this cartridge is for the {}, the connected unit is a {}` (the two `name`s).
3. `cart.check()` fails: `this cartridge is damaged: {why}`. This is where the firmware's end is checked against its image.
4. `app_files_status(&cart.image, self.dev.chip_key())` is not `Ok`: `the cartridge's firmware does not decrypt with this unit's chip key (0x{key:04X}): writing it would not start`.
5. `factory_ranges(&self.flash, board)` overlaps `BOOT_AREA..cart.image_end`: `the cartridge's firmware ({}) reaches this unit's factory data`.

**plan_cartridge.**
1. `cartridge_fits`.
2. `kept.image` is not the SHA-256 of `self.flash`: `what this unit holds was not kept for this plan: eject first, then insert`.
3. The target starts as `self.flash`. The image, `BOOT_AREA..cart.image_end`, is copied from the cartridge; that range is the first allowed range.
4. Each held sector at or after `cart.image_end`, ascending (it is a `Data` sector of the cartridge's own layout, by `check`):
   - it overlaps this unit's `factory_ranges`: not written;
   - its region has `unit_data()` and `cart.unit` is `None` or differs from `self.unit_id`: not written;
   - otherwise copied into the target; runs of such sectors become allowed ranges.
5. `Plan::new(title, &self.flash, target, allowed, notes, warnings)`.

Nothing else is written. A sector the cartridge does not hold is left as the unit has it, and that includes the regions the outgoing firmware used and the incoming one does not declare. They are left, not cleared, for these reasons, which the function's comment gives in a few lines: the eject already holds them, so clearing is not needed to keep them; the incoming firmware does not declare them, and every sector it does declare is written from the cartridge, blank ones included, so nothing stale is inside what it reads; clearing could erase the only copy of something no cartridge holds (data a firmware keeps where it does not declare it, the stock sounds under a firmware that does not declare them); and the existing rule of `plan_firmware` and `docs/safety.md` is that an install erases nothing it does not replace.

Title: `Install firmware {cart.firmware} from cartridge "{cart.name}"`. It must start with `Install firmware`, or the unit's screen would say BOOTLOADER while it writes.

Notes, in this order:
- `Installs the cartridge's firmware {firmware} ({range}).`
- per region with sectors written: `Puts back its {label} ({ranges}).`
- per region with unit data not written: `Its {label} ({ranges}) was saved on another unit: not written. This unit keeps what it holds there.`
- per region with sectors the cartridge does not hold (and that are not factory data here): `The cartridge holds nothing for its {label} ({ranges}): what the unit holds there is left.`
- `kept.note()`

Warnings:
- The model warning of `plan_firmware`, same condition on `self.analysis.firmware_models`, against the cartridge's model name: the model part of `identity` when there is one, else the one entry of `Analysis::new(&cart.image, None, key).firmware_models` when there is exactly one, else no warning. Its text is `plan_firmware`'s with `This cartridge's firmware targets {}.` in place of `This package targets {}.`
- When some declared sector is left (either of the last two kinds of note) and the installed firmware's regions, compared as `plan_firmware` compares them (`old` not empty and `old != new`): `The installed firmware ({}) keeps its data in other places than {}, and the cartridge does not hold all of its own; what is left behind can confuse the new firmware (wrong presets, no sound).`
- Held sectors that are factory data on this unit: `The cartridge's data at {ranges} is not written: that holds this unit's factory data.`
- Every sector the plan changes that `kept.held` does not cover and that is not all 0xFF on the unit: `Inserting replaces what this unit holds at {ranges}{what}, which no cartridge holds. That comes back only from a backup.` where `what` is the names from `sector_map(&self.flash, key, Some(board))`, lower case, in brackets, `Free` left out, as the resource warning of `plan_firmware` builds it.

A held sector that is factory data on this unit is skipped on its own (a region can span the SMK-37's calibration). So a cartridge made from a package can write part of a resource where `plan_firmware` would write none of it; that only happens on a unit set to the wrong model, and the warning says which sectors.

### Files
- Added: `src/cart/plan.rs`. Changed: the `cart` room's root (`pub mod plan;`), `src/cart/tests.rs`.
- Not touched: `src/ops.rs` (no planner there is edited, and `apply` is not), `src/formats.rs`, `src/boards.rs`, `src/sectormap.rs`, `Cargo.toml`.

### Tests first
In `src/cart/tests.rs`, with `fm1_session` and `session_with` on `FakeFlash`; the proof in most tests is `kept_in_backup` on `s.save_backup(None)`.
- `a_fresh_cartridge_plans_what_plan_firmware_plans`: for a package over the same layout, over another layout, with a resource in a declared region and with overlapping resources, `plan_cartridge(from_package(raw))` has the same `target` and `sectors` as `plan_firmware(raw)`.
- `a_cartridge_is_refused_where_plan_firmware_refuses`: the other model (`board_override`), another chip key on the unit, an image that reaches factory data found on this unit by its marker, and a session with no model are each refused, with the words above.
- `insert_never_allows_the_boot_area_or_factory_data`: on an FM-1 and on an SMK-37 with its calibration marker, for cartridges whose regions surround the factory data, every allowed range starts at or after `BOOT_AREA` and overlaps no range of `factory_ranges`, and the target equals the unit's flash in both; a held sector that is factory data here is not written and is warned about.
- `insert_puts_back_every_held_sector_blank_ones_too`: on a unit with other data all over the cartridge's regions, after `apply` the unit's memory equals the cartridge in every held sector, the blank ones too.
- `sectors_the_cartridge_does_not_hold_are_left`: unclaimed sectors and the outgoing firmware's regions outside the cartridge's are the same in the target as on the unit, the notes say what is left, and the layout warning appears only when a declared sector is left and the layouts differ.
- `a_swap_and_back_restores_a_firmware_and_its_data_byte_for_byte`: capture A, insert a capture of B (another layout), change B's data, capture B, insert A: A's image and regions equal the first image, the boot area and 0xFF000 never changed, and the recovery backup of the session holds the first image.
- `pairings_go_back_only_to_the_unit_they_came_from`: a cartridge tagged with another unit's id leaves the pairings sector as the unit has it, with the note; tagged with this unit's id it is written.
- `the_plan_needs_proof_for_this_image`: a `Kept` made before the session's image changed is refused.
- `overwriting_what_no_cartridge_holds_is_warned`: with a `Kept` that does not cover a sector holding data that the plan replaces, the warning names its range and region; with one that covers it there is none.
- `nothing_to_eject_only_when_nothing_can_be`: on a blank unit it gives the reason and holds nothing; on a unit with a readable firmware it is refused; after a failed write (`fail_writes`) it names the recovery backup.
- `kept_in_backup_needs_the_backup_to_be_this_image`: a backup of the session passes; the same file after a byte changed, or after the session's image changed, is refused.
- `the_title_starts_as_a_firmware_install`: the title starts with `Install firmware` and names the cartridge, and the first note starts with `Installs `.

### Done when
The tests above pass, `cargo test --release` is green, no new warning, and a search of `src/cart/` finds no call of `erase` or `program`.

### Not in this task
Finding the cartridge that is in a unit, and storing an eject (C4). Clearing regions: nothing is cleared, by the decision above. Changing `apply`'s screen words: the title is chosen to fit them. Writing to a unit: nothing calls this planner outside tests until C5.

### Hardware check
None: nothing in the program calls the planner yet. Its lines are in C5.

## Task C3: The cartridge file (.mcart), the shelf folder, import and export

### Goal
A cartridge as one self-contained file, `NAME.mcart`: the format of the shelf and of sharing at once, checked when read as a package is. And the shelf: the folder of the user's cartridges, with adding, replacing, finding, listing, importing and exporting. An exported file never holds factory data, the boot area, the unit's id, pairings or calibration.

### Read first
- `docs/roadmap/SPEC.md` (lane C) and `docs/roadmap/seams.md`: the data folder (where the cartridges folder is), and the helper for writing a file synced, if it names one.
- `src/cart/cartridge.rs` and `src/cart/layout.rs` (C1): `Cartridge`, `check`, `portable`, `held_ranges`, `data_sha`, `valid_name`, `valid_unit`.
- `src/formats.rs`: `Package::parse` (how a file is refused: one reason each, `FormatError`), `SECTOR`, `BOOT_AREA`.
- `src/ops.rs`: `Backup::save_in`, `Backup::write`, `create_backup_files`, `write_synced`, `sync_dir`, `create_dirs`, `Session::save_backup_as` (a name is never replaced; the extension is added), `board_from_key`.

### Behaviour
**Why a file of its own.** A cartridge does not point into the history's sector store: it is whole in its file, so pruning the history can never take a sector a cartridge needs, a shelf can be copied by hand, and one reader with one set of checks serves the shelf and a shared file.

**The format** (`src/cart/file.rs`), numbers little endian:

```text
0x00  8   "MFLCART" and the format's version, the byte 0x01
0x08  4   M: the manifest's length in bytes, 1 to 4096
0x0C  4   N: the sectors held, 1 to 251
0x10  32  SHA-256 of everything from 0x30 to the end
0x30  M   the manifest, UTF-8 text
...   N * 4096 bytes: the held sectors, ascending by flash address
```

The file is exactly `0x30 + M + N * 4096` bytes. The manifest is lines ended by `\n`: the first is `m-flasher cartridge 1`, the rest `key: value`, in this order when written:

```text
m-flasher cartridge 1
name: Shrub live set
model: fm1
firmware: SHRUB V2.55
identity: FM-1_901
chip-key: 980F
image: 04000-A8FFF
held: 04000-A8FFF BA000-ECFFF
saved: 20261222-143052
unit: 0123456789abcdef
tool: m-flasher 0.14.0
```

`model` is the board's `key`. `identity`, `saved` and `unit` are left out when `None`. `image` and `held` are flash address ranges, five hex digits, last byte included; `held` is ascending and its sectors are the payload, in order. There are no hashes of the unit, no path and no computer name in it.

```rust
// src/cart/file.rs
pub const EXTENSION: &str = "mcart";
impl Cartridge {
    pub fn to_bytes(&self) -> Vec<u8>;
    pub fn parse(raw: &[u8]) -> Result<Cartridge, FormatError>;
}
```

`parse` refuses, in this order, with these words:
1. shorter than 0x30 bytes or not starting `MFLCART`: `not a cartridge file (.mcart)`
2. another version byte: `this cartridge file is of a newer format ({n}): update M-Flasher`
3. M or N out of range, or the length not as stated: `damaged cartridge file (size)`
4. the SHA-256 differs: `damaged cartridge file (SHA-256)`
5. the manifest is not UTF-8, its first line is not the one above, a line has no `: `, a key that is needed (`name`, `model`, `firmware`, `chip-key`, `image`, `held`) is missing, or any known key is there twice: `damaged cartridge file (manifest: {what})`. Unknown keys are passed over.
6. `model` is not a key `board_from_key` knows: `this cartridge is for a model M-Flasher does not know ({model})`
7. `chip-key` is not four hex digits, `unit` is not `valid_unit`, a range is not two five-digit hex addresses on sector boundaries with start before end, `held` is not ascending or overlaps itself, `image` does not start at `BOOT_AREA`, or `held` does not count N sectors: `damaged cartridge file (ranges)` (for the first two: `(manifest: chip-key)`, `(manifest: unit)`)
8. a held sector below `BOOT_AREA`: `the cartridge file holds the boot area: refused`; one inside the model's `factory` ranges: `the cartridge file holds factory data ({ranges}): refused`
9. `Cartridge::check()` on the result fails: `damaged cartridge file ({why})`. This is where the firmware is run through `app_files_status` with the stated chip key, where the firmware's end is held against its image, and where a sector its firmware does not declare is refused, so a file can only ever carry data to places its own firmware declares.

`to_bytes` writes what `parse` reads; `parse(to_bytes(c)) == c`.

**The shelf** (`src/cart/shelf.rs`).

```rust
pub struct Shelf { pub dir: PathBuf }
pub struct Entry { pub id: String, pub cart: Result<Cartridge, String> }
impl Shelf {
    pub fn open(dir: PathBuf) -> Shelf;                     // touches nothing on the disk
    pub fn list(&self) -> Vec<Entry>;                       // every *.mcart, by name; a damaged one with why
    pub fn find(&self, name: &str) -> Result<(String, Cartridge), Error>;
    pub fn add(&self, cart: &Cartridge) -> Result<String, Error>;
    pub fn replace(&self, id: &str, cart: &Cartridge) -> Result<(), Error>;
    pub fn import(&self, raw: &[u8], name: Option<&str>) -> Result<(String, Vec<String>), Error>;
    pub fn export(&self, id: &str, to: &Path) -> Result<PathBuf, Error>;
}
```

- A cartridge is the file `{id}.mcart` in `dir`. The id is made from the name when it is added: lower case, ASCII letters and digits kept, every other run of characters one `-`, none at the ends, at most 40 characters, `cartridge` if nothing is left, `-cart` added if it is a Windows device name (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`), then `-2`, `-3` and so on while the file exists. The name in the manifest is the cartridge's name; the id only names the file.
- Names are unique on a shelf, compared without regard to ASCII case. `add` refuses a taken one: `a cartridge named "{name}" is already on the shelf`.
- `find` takes a name (exact, then without regard to ASCII case) or an id: `no cartridge named "{name}" on the shelf`. A file that does not parse: `{file}: {why}`.
- Writing (`add`, `replace`) is whole or not at all, and synced as a backup is: the folder is made with `ops::create_dirs`; the bytes go to `{id}.mcart.new` (a leftover one is removed first), are synced, the file is renamed over `{id}.mcart`, the folder's names are synced where `sync_dir` in `ops.rs` does that, and the file is read back and compared; a difference is `Error::Io("{path} did not read back as saved")`. Use the foundation's helper if `seams.md` names one; otherwise write this once in `shelf.rs`. A failure leaves the cartridge that was there as it was. `add` and `replace` call `check()` first and refuse a cartridge that fails it (`internal error: {why}`).
- `import` is `Cartridge::parse` (its words, as `Error::Refused`), then `portable()`: a shared file that carries pairings, calibration or a unit id does not bring them in, and the returned lines say so (`Its {label} was left out: it belongs to another unit.`). The name is `name` or the file's own; a taken one is refused: `a cartridge named "{name}" is already on the shelf: give it another name`.
- `export` writes `portable().to_bytes()` to `to`, with `.mcart` added when the extension is another (as `save_backup_as` adds `.bin`), and never replaces a file: `{path} already exists. Choose a new name.`

### Files
- Added: `src/cart/file.rs`, `src/cart/shelf.rs`. Changed: the `cart` room's root (the two `pub mod` lines), `src/cart/tests.rs`.
- Not touched: `src/ops.rs` (its private helpers stay private), `src/formats.rs`, the store, `Cargo.toml`.

### Tests first
In `src/cart/tests.rs`; folders are temporary ones under `std::env::temp_dir()`, removed at the end.
- `a_cartridge_file_round_trips`: `parse(to_bytes(c))` equals `c` for a capture with a unit, a capture without and a cartridge from a package.
- `a_damaged_cartridge_file_is_refused_with_its_reason`: a table of changes (cut short, another magic, version 2, a wrong M, a wrong N, a flipped payload byte, a manifest without `model`, `name` twice, an unknown model, a range off a sector boundary, `held` out of order), each refused with its words; those past the SHA-256 are made with the checksum put right.
- `a_file_that_holds_what_a_cartridge_may_not_is_refused`: files built by hand with a good checksum that hold a boot sector, the key sector, a sector no region declares, or a firmware that fails its check are refused, each with its words.
- `an_exported_file_holds_no_boot_area_factory_data_pairings_or_unit_id`: from a unit image with a distinct 16-byte pattern in the boot area, in 0xFF000 and in the pairings sector, captured with a unit id, the exported file's bytes contain none of the three patterns and not the id.
- `the_shelf_adds_finds_and_lists`: `add` then `find` by name, by name in another case and by id; a second cartridge of the same name is refused; a text file renamed `.mcart` is listed with its reason and does not hide the others.
- `replace_is_whole_or_not_at_all`: `replace` leaves the new content, read back equal; when the write cannot be made (a folder in the way of `{id}.mcart.new`), it fails and `find` still returns the old cartridge.
- `import_checks_and_strips_and_export_never_replaces`: a damaged file is refused and nothing is added; a file with pairings and a unit id is stored without them, with the line saying so; `export` adds the extension and refuses a path that exists.

### Done when
The tests above pass, `cargo test --release` is green, no new warning.

### Not in this task
Eject, the record of which cartridge is in which unit, the swap (C4). Renaming and removing (C5). Compression, signing, or a cartridge without its firmware: not built. Earlier states of a cartridge: the history lane keeps every image a session read; the shelf keeps the latest.

### Hardware check
None.

## Task C4: Eject and the swap: what is in the unit, and nothing lost

### Goal
Eject: the connected unit's firmware and what it saved, stored as a cartridge, with the rule that decides which cartridge is "in" the unit and what happens when none is. And the swap: an insert is planned only after the unit's own data is ejected and read back from the disk; if that cannot be stored, the insert is refused. For the owner who moves between firmwares and expects every preset where it was.

### Read first
- `docs/roadmap/SPEC.md` (lane C; and the foundation's snapshot hook, which this is not) and `docs/roadmap/seams.md`.
- `src/cart/cartridge.rs` (C1): `Cartridge::capture`, `fingerprint`, `fingerprint_of`, `data_sha`, `Layout::unclaimed_data`.
- `src/cart/plan.rs` (C2): `Kept::in_cartridge`, `nothing_to_eject`, `kept_in_backup`, `Session::cartridge_fits`, `Session::plan_cartridge`.
- `src/cart/shelf.rs` (C3): `Shelf`, `add`, `replace`, `find`, `list`, and how it writes a file.
- `src/ops.rs`: `Session` (`flash`, `analysis`, `unit_id`, `board`), `Session::apply` and `Session::refresh_after_write` (what `analysis.app_status` is after a write that verified and after one that did not), `Session::ensure_backup`.
- `src/tests.rs`: `FakeFlash` (`fail_writes`, `own`), `fm1_session`.

### Behaviour
All in `src/cart/swap.rs`, with one small record file on the shelf.

**Which cartridge is in a unit.** By what was last inserted into, or ejected from, that unit, and only while the firmware still matches and the cartridge has not changed since. Not by the firmware alone: two units with the same firmware must never share a cartridge by accident, or one's presets would replace the other's. The record is the file `in-units.txt` in the shelf's folder, one line per unit, `{unit id}\t{cartridge id}\t{data sha}`, written whole and synced as cartridges are. A unit without a usable id (`Session::unit_id` is `None` or not `valid_unit`) has no line. A line that cannot be read is passed over; a missing file is an empty record.

```rust
// src/cart/swap.rs
pub enum Ejected {
    Into { id: String, name: String, new: bool, kept: Kept, notes: Vec<String> },
    /// No cartridge can be made of what the unit holds, and why.
    Not(String),
}
impl Shelf {
    pub fn in_unit(&self, unit: &str) -> Option<(String, String)>;      // (cartridge id, data sha)
    pub fn set_in_unit(&self, unit: &str, id: &str, data_sha: &str) -> Result<(), Error>;
    pub fn eject<F: Flash>(&self, s: &Session<F>, into: Option<&str>, name: Option<&str>) -> Result<Ejected, Error>;
}
pub struct Swap { pub id: String, pub name: String, pub plan: Plan, pub ejected: Option<(String, bool)>, data_sha: String }
pub fn plan_swap<F: Flash>(s: &Session<F>, shelf: &Shelf, target: &str, into: Option<&str>) -> Result<Swap, Error>;
pub fn insert<F: Flash>(s: &mut Session<F>, shelf: &Shelf, swap: &Swap, event: &mut dyn FnMut(Event),
                        log: &mut dyn FnMut(String)) -> Result<(), Error>;
```

**eject.** It reads the session's image; it never touches the unit.
1. No model: `Error::Refused("the model could not be identified: choose it first")`.
2. `s.analysis.app_status` is `Unverified`: `Ok(Ejected::Not("an earlier write to this unit is incomplete: what it holds is not a firmware's saved data"))`.
3. `Cartridge::capture(&s.flash, key, board, "cartridge", unit, None)`. If it is refused, the firmware's layout cannot be read: `Ok(Ejected::Not(why))`, with the reason from the refusal. Nothing is stored.
4. Where it goes, the first that holds:
   - `into` names a cartridge X: X's `fingerprint` must equal the capture's and its model the unit's, else `cartridge "{name}" holds another firmware ({its firmware}); this unit runs {this firmware}`. The capture replaces X.
   - the record has a line for this unit, naming X, and X is on the shelf, X's `fingerprint` equals the capture's, and X's `data_sha` equals the line's: the capture replaces X. This is the usual case: the cartridge this unit was given, unchanged on the shelf since.
   - some cartridge on the shelf has the capture's `data_sha`: nothing is written; that cartridge is the one.
   - otherwise a new cartridge is added. This is what is done when the unit's firmware matches no cartridge, and when the cartridge it was given has since been changed by another unit. Its name is `name` if given (a taken one is refused by `add`); else the name of the cartridge the record names when that one has the same firmware; else the firmware's text made a valid name, or `{board name} firmware` when the text is `unknown`; each made valid by replacing what `valid_name` refuses with `-`, and numbered (` 2`, ` 3`) until free.
   When the capture replaces X it keeps X's name and identity, and if X's `image_end` is past the capture's, the capture is made again with `Some(X.image_end)` so a cartridge made from a package keeps its whole image (if that capture is refused, a new cartridge is added instead).
5. The file is written by `Shelf::replace` or `Shelf::add`, which sync it and read it back. Any failure is returned as the error it is: nothing is "kept" unless the bytes are on the disk.
6. The record is set to this cartridge and its `data_sha` (a failure to write the record is a note, not an error: the next eject then makes a new cartridge, which loses nothing).
7. `Ejected::Into`, with `Kept::in_cartridge(&s.flash, held, name)` and the notes: `Kept as new cartridge "{name}".` or `Kept in cartridge "{name}".`; when `unclaimed_data` is not empty, `{n} sectors that hold data ({ranges}) belong to neither this firmware's image nor its data regions: they are not in the cartridge.`; when the unit has no usable id and the firmware declares unit data, `Its {label} is not in the cartridge: this unit's id could not be read.`

**plan_swap.** The only way the commands and the page plan an insert.
1. `shelf.find(target)`, then `s.cartridge_fits(&cart)`: an insert that cannot be made is refused before anything is ejected.
2. `shelf.eject(s, into, None)`:
   - `Into`: its `Kept`.
   - `Not(why)`: `nothing_to_eject(s)`. The plan then carries the note `Nothing is ejected: {why}.` and the warning that names every sector with data the insert replaces; the recovery backup that `Session::apply` saves before the first erase is what keeps them.
   - an error: `Error::Refused("what this unit holds could not be ejected ({error}): nothing is inserted")`. This is the one place in the program where a failure to store stops a write, and it is by design: an insert replaces the regions the eject is the only tidy copy of. The foundation's snapshot hook still never stops a write, and this function does not use it.
3. The target is read from the shelf again (the eject may have written into it), then `s.plan_cartridge(&cart, &kept)`.
4. `Swap`, with `ejected` the name of the cartridge ejected into and whether it is new.

Inserting the cartridge that is already in the unit is not a special case: the eject brings the cartridge up to date and the plan then has nothing to write.

**insert.** `s.apply(&swap.plan, event, log)`; then, if it returned `Ok` and `s.analysis.app_status` is `AppStatus::Ok` and the unit has a usable id, `set_in_unit(unit, id, data_sha)` and the log line `Cartridge "{name}" is in the unit.` A record that cannot be written is logged (`The shelf's record could not be written ({error}).`) and is not an error. A failed `apply` returns its error unchanged and the record is not touched: the unit is still recorded with the cartridge it had, whose firmware no longer matches, so the next eject of a completed unit makes a new cartridge rather than replacing one.

After an interrupted insert in the same session, `plan_swap` again does not eject the half-written state (step 2 of eject) and the plan's note names the recovery backup.

### Files
- Added: `src/cart/swap.rs`. Changed: the `cart` room's root (`pub mod swap;`), `src/cart/tests.rs`.
- Not touched: `src/ops.rs`, `src/store.rs` and the history lane's files, `src/controller.rs`, `Cargo.toml`.

### Tests first
In `src/cart/tests.rs`: sessions on `FakeFlash` with made-up unit ids (`unit-a`, `unit-b`), shelves in temporary folders. A helper makes two firmwares with different layouts from `image_016_with`.
- `eject_makes_a_new_cartridge_for_a_firmware_not_on_the_shelf`: on an empty shelf, eject adds one cartridge named after the firmware, equal to `capture` of the session, and records it for the unit.
- `eject_goes_back_into_the_cartridge_this_unit_was_given`: after `plan_swap` and `insert` of X, with the unit's data then changed, eject replaces X and adds nothing.
- `another_units_eject_never_replaces_a_cartridge`: unit B with the same firmware and other data, and no line in the record, gets a new cartridge with a number; the first unit's cartridge is byte for byte as it was.
- `a_cartridge_changed_on_the_shelf_is_not_replaced`: when X was replaced by another unit after this unit was given it, this unit's eject adds a new cartridge named after X.
- `an_identical_eject_writes_nothing`: ejecting twice in a row leaves one cartridge and the same file bytes.
- `eject_into_a_named_cartridge_needs_the_same_firmware`: `into` a cartridge of another firmware is refused with both firmware names; `into` one of the same firmware replaces it and keeps its name and identity.
- `a_cartridge_from_a_package_keeps_its_whole_image_when_ejected_into`: ejecting into a cartridge whose image is longer than the firmware's own end keeps `image_end`.
- `a_firmware_that_cannot_be_read_is_not_ejected_and_the_plan_says_so`: on a blank unit and on one with a damaged firmware, eject returns `Not`, the shelf is unchanged, and `plan_swap` gives a plan whose note says nothing is ejected and whose warning names the sectors with data it replaces.
- `an_eject_that_cannot_be_stored_refuses_the_insert`: with a file where the shelf's folder should be written, `plan_swap` is refused with `nothing is inserted`, and the unit was never programmed (`FakeFlash::programmed` is 0).
- `a_swap_ejects_first_then_inserts_and_records`: `plan_swap` then `insert`: the outgoing cartridge on the shelf holds the unit's regions as they were, the unit holds the target's, the record names the target, and the boot area and 0xFF000 are unchanged.
- `an_insert_that_cannot_be_made_ejects_nothing`: a target for the other model is refused and the shelf has no new cartridge.
- `a_retry_after_an_interrupted_insert_ejects_no_half_written_state`: with `fail_writes` making `insert` fail, a second `plan_swap` adds no cartridge, its note names the recovery backup, and its `insert` completes.

### Done when
The tests above pass, `cargo test --release` is green, no new warning.

### Not in this task
The commands and the page (C5, C6). Putting a cartridge's saved data back over the unit's newer data without ejecting: that is a rollback, the history lane's. Keeping earlier states of a cartridge. Any use of the sector store. The kiosk: it calls `Session::save_backup`, `kept_in_backup` and `Session::plan_cartridge` itself, and does not record its units on the shelf.

### Hardware check
None: nothing in the program calls this yet. Its lines are in C5.

## Task C5: The cart commands

### Goal
`m-flasher cart ...`: the shelf, eject and insert from the command line, each with a `--json` form for a machine. After this task the lane's code is reachable from the program.

### Read first
- `docs/roadmap/SPEC.md` (lane C, the command table of lane F) and `docs/roadmap/seams.md`: how the `cart` command's room is filled and found, how a command gets its arguments and `--json`, how it opens the unit as `info` does (the device, `--board`, the session), how it asks before a write, how it restarts the unit, where the cartridges folder is, and how an image is fetched from the history by a snapshot's id.
- `src/cli.rs` as it is now, or the files of `src/cli/` it became: `main`, `confirm_and_apply` (the words of the prompt and of the progress), `read`, `pick_device`, `restart`.
- `src/cart/` (C1 to C4): `Cartridge` (`capture`, `from_package`, `parse`, `layout`, `held_ranges`, `fingerprint`, `data_sha`), `Layout`, `Shelf` (`list`, `find`, `add`, `import`, `export`, `eject`, `in_unit`), `plan_swap`, `insert`, `Swap`, `Ejected`.
- `src/ops.rs`: `check_backup_file`, `backup_unit_id`, `Plan::describe`, `Session::snapshot` (how JSON is written by hand here, with `\` and `"` escaped), `board_from_key`. `src/boards.rs`: `Analysis::new`, `CHIP_KEY`.

### Behaviour
The command's file is the room the foundation made (`src/cli/cart.rs`, or as `seams.md` says). Each verb is a function that takes its parsed arguments, a `&Shelf` and, for `eject` and `insert`, a `&mut Session<F>` for any `F: Flash`, and returns what to print, as text and as JSON; opening the unit and printing are the thin part around it, so every verb is tested without a unit.

```text
m-flasher cart list [--json]
m-flasher cart show NAME [--json]
m-flasher cart layout FILE [--board fm1|smk37] [--json]
m-flasher cart new NAME (--package FILE.fwsc | --backup FILE.bin | --snapshot ID) [--board fm1|smk37] [--json]
m-flasher cart import FILE.mcart [--name NAME] [--json]
m-flasher cart export NAME FILE.mcart [--json]
m-flasher cart rename NAME NEW [--json]
m-flasher cart remove NAME [--json]
m-flasher cart eject [--into NAME | --name NEW] [--json]
m-flasher cart insert NAME [--into NAME] [--yes] [--restart] [--json]
```

A verb that is not one of these, or a missing argument, is refused with this usage text. `NAME` is a cartridge's name or its id (`Shelf::find`).

- `list`: one line a cartridge: name, firmware, model, what it holds (the labels of its regions with held sectors, after `firmware`), `saved` or `never on a unit`, and `in a unit` when the shelf's record names it. A damaged file is listed last with its reason. An empty shelf: `No cartridges yet. cart eject keeps what a unit holds; cart new makes one from a package.`
- `show`: the same, then the image's range, each region (label, the table's name, range, held or not), the sectors held and their size in KiB, the fingerprint, the data SHA-256, and when it holds unit data: `Holds pairings or calibration of one unit: export it to share it, do not copy the file.`
- `layout FILE`: what a cartridge of a file would hold, without a unit and without the shelf. The file is a full image (`FLASH_SIZE` bytes: a backup), a cartridge file or a package, tried in that order. For an image the model is `--board`, else `Analysis::new(data, None, CHIP_KEY).board`, else `the model could not be identified from this image: pass --board fm1 or --board smk37`; the key is `CHIP_KEY`. It prints the five kinds with their ranges and sector counts, the regions with their labels, and for an image the unclaimed sectors that hold data. A layout that cannot be read is refused with its reason.
- `new`: `--package` is `Cartridge::from_package(raw, CHIP_KEY, name)`; the lines about resources left out are printed. `--backup` runs `check_backup_file`, then `Cartridge::capture(data, CHIP_KEY, board, name, backup_unit_id(path), None)` with the model found as for `layout`. `--snapshot` gets the record with `History::load` and `History::resolve(ID)` (lane T), then the image with `fetch_image` by the record's id; the unit id is the record's `origin.unit` and the model `--board`, else its `origin.model`; then the same. Then `Shelf::add`. Exactly one source is needed: `cart new needs one of --package, --backup, --snapshot`.
- `import`, `export`: `Shelf::import`, `Shelf::export`, their notes printed. `export` ends with `Never in the file: the boot area, factory data, pairings, calibration, the unit's id.`
- `rename`: a new method `Shelf::rename(id, new_name)`: the cartridge with the new name is added (a taken name is refused by `add`), then the old file is deleted and a line of the record that named the old id names the new one. `data_sha` does not cover the name, so the unit's record stays good.
- `remove`: a new method `Shelf::remove(id)`: the file is moved into the folder `removed` inside the shelf's folder, under `{id}-{%Y%m%d-%H%M%S}.mcart`, and the path is printed (`Moved to {path}. Nothing was deleted.`). Nothing on the shelf is ever deleted by this program. `Shelf::list` does not look in `removed`.
- `eject`: opens the unit as `info` does, `Shelf::eject(&s, into, name)`, prints the notes. `Ejected::Not(why)` is printed as `Nothing ejected: {why}.` and the command ends with success: nothing was to be kept. The unit is not written.
- `insert`: opens the unit, `plan_swap(&s, &shelf, name, into)`, prints the eject's line and then the plan and its warnings exactly as `confirm_and_apply` prints them, asks as it asks (`--yes` skips the question; an answer other than `yes` prints `Nothing written.` and, when a cartridge was ejected, `What the unit held is kept in cartridge "{name}".`), then `cart::swap::insert` with the same progress line, then restarts the unit with `--restart` as the other writing commands do. Use the foundation's prompt if `seams.md` gives one that leaves the write to the caller; otherwise print and ask here in the same words.

`--json` prints one JSON object on standard output and nothing else there; strings are written with the helper `seams.md` names, or by hand as `Session::snapshot` writes them. `insert --json` without `--yes` is refused before the unit is opened: `--json needs --yes: there is no one to ask`. The objects:
- `list`: `{"cartridges": [{"id", "name", "model", "firmware", "identity", "saved", "sectors", "holds": [..], "unit_data", "in_a_unit"}], "damaged": [{"file", "why"}]}` (`identity` and `saved` are `null` when there is none)
- `show`: one such cartridge object and `"image", "regions": [{"name", "label", "range", "held"}], "fingerprint", "data_sha256"`
- `layout`: `{"model", "firmware", "boot", "factory": [..], "image", "regions": [..], "unclaimed_with_data": [..], "sectors"}`
- `new`, `import`, `export`, `rename`, `remove`: `{"id", "name", "path", "notes": [..]}`
- `eject`: `{"ejected": true, "id", "name", "new", "notes": [..]}` or `{"ejected": false, "why"}`
- `insert`: `{"ejected": {..} | null, "plan": {"title", "sectors", "ranges", "notes": [..], "warnings": [..]}, "written": true}`

No unit id is printed in any form of any verb.

### Files
- Changed: the `cart` command's room (`src/cli/cart.rs`), with its tests in a `#[cfg(test)]` module beside the code; `src/cart/shelf.rs` (`rename`, `remove`); `src/cart/tests.rs` (their two tests).
- Not touched: the command table itself and `main.rs` (the room is already found through them; if a verb cannot be reached without editing them, stop and report it), `src/ops.rs`, `src/controller.rs`, `Cargo.toml`.

### Tests first
- `rename_keeps_the_cartridge_and_its_place_in_a_unit`: after `rename`, `find` by the new name returns the same `data_sha`, the old name is gone, and the record's line names the new id.
- `remove_moves_the_file_and_deletes_nothing`: after `remove`, the cartridge is not listed and its bytes are in `removed`, unchanged.
- `list_and_show_say_what_a_cartridge_holds`: text and JSON for a shelf of two cartridges and one damaged file; the JSON parses back with the keys above (a small check written in the test, no crate).
- `layout_reads_an_image_a_package_and_a_cartridge_file`: the three kinds of file give the ranges `Layout::read` gives; a blank image is refused with its reason; an image whose model cannot be found asks for `--board`.
- `new_from_a_package_and_from_a_backup`: both add a cartridge; a backup whose `.json` SHA-256 does not match is refused by `check_backup_file`'s words; two sources at once are refused.
- `eject_then_insert_through_the_commands`: on `FakeFlash`, `eject` adds a cartridge, `insert --yes` of another ejects first, writes, and the unit holds the target; the JSON of `insert` has `"written": true` and the ejected cartridge's name.
- `insert_refusals_reach_the_user_unchanged`: a cartridge for the other model, a name not on the shelf, and `--json` without `--yes` are refused with the planner's, the shelf's and this task's words.
- `no_form_prints_a_unit_id`: the text and JSON of every verb, for a cartridge tagged with a unit id, do not contain the id.

### Done when
The tests above pass, `cargo test --release` is green, no new warning. The built program is not run: `cart` opens devices.

### Not in this task
The window (C6). Batch work over many units (the kiosk lane). Fetching packages (the hub lane): `cart new --package` takes a file. Changing how other commands parse or print.

### Hardware check
- With an FM-1 on stock firmware and presets of your own, in download mode: `m-flasher cart eject`. A new cartridge is named after the firmware; `cart show` lists its image and regions, and the ranges agree with the window's flash map. Switch the unit off and on: nothing has changed.
- `m-flasher cart new shrub --package SHRUB.fwsc` (any custom package), then `m-flasher cart insert shrub`. Read the plan before answering: no range below 0x04000, none at 0xFF000-0xFFFFF, the eject named first. The unit's screen says INSTALL FIRMWARE while it writes, then DONE. The unit starts the new firmware.
- Use the new firmware, save something in it, return to download mode, `m-flasher cart insert "FM-1 015 (stock)"` (the name the first eject gave). The stock firmware starts with every preset, sequence, setting and Bluetooth pairing as before the first swap.
- Save a backup before the first swap and after the swap back; run `m-flasher cart layout` on both. The two images are equal in every range the stock cartridge holds, and equal at 0x00000-0x03FFF and 0xFF000-0xFFFFF.
- Swap forth and back three times, saving something under each firmware each time. Each firmware finds what it saved last.
- Pull the cable in the middle of an insert. Reconnect, run the same insert again: it finishes, the log names the recovery backup, no cartridge with a half-written state appears in `cart list`.
- On an SMK-37: the same swap. The plan shows no range at 0xC1000-0xC1FFF; pads and keys respond as before (the calibration is untouched).
- `cart export`, then `cart import` on another computer or shelf, then insert into a second unit of the same model if there is one: it starts; its Bluetooth address is its own; the note says the pairings were not written.
- A firmware with a resource that names no address (Melodee): after its own installer has run, `cart eject`, and read the note about sectors outside its regions. Swap away and back and check its sounds. Report what the note listed.

## Task C6: The shelf page

### Goal
A page in the window, beside today's panel: the shelf as cartridges you can see, what each holds, which one is in the connected unit, and INSERT and EJECT, with the same review before a write as every other write. For the owner who never opens a terminal.

### Read first
- `docs/roadmap/SPEC.md` (lane C, the pages of lane F) and `docs/roadmap/seams.md`: how the `cart` page's room is filled and found, what a page is given to draw with, how a page runs work with the connected unit off the drawing thread, how it puts a plan up for the window's review, and how it learns a write verified.
- `src/ui.rs`: the colours (`BG` to `BAD`, `region_color`), `Painter` (`label`, `text`, `text_fit`, `rect`, `frame`, `hline`), `Board`, `key`, `led`, `hatch`, `lock`, `accessible_key`, `accessible_control`, `accessible_text`, `App::flash_map` (how the 16 by 16 map and its legend are drawn), the `Dialog::Review` arm of `App::dialogs` (what the review shows from a plan), and the test `custom_painted_widgets_export_accesskit_semantics`.
- `src/controller.rs`: `Controller::work_if`, `Controller::confirm`, `Controller::choose_file` and `PickerClaim` (one file dialog at a time, never on the drawing thread), `Shared`, `PlanView`.
- `src/cart/` (C1 to C5): `Shelf` (`list`, `in_unit`, `eject`, `import`, `export`, `remove`, `add`), `Cartridge` (`layout`, `held`, `from_package`, `fingerprint`, `fingerprint_of`), `plan_swap`, `insert`, `Swap`, `Ejected`.

### Behaviour
The page's file is the room the foundation made (`src/ui/cart.rs`, or as `seams.md` says). It has two parts: a model with no drawing in it, which is tested, and the drawing.

**The model.**

```rust
pub struct UnitFacts { pub model: &'static Board, pub firmware: String, pub fingerprint: Option<String>,
                       pub unit: Option<String>, pub key: u16 }
pub struct Card {
    pub id: String, pub name: String, pub firmware: String, pub model: String, pub saved: String,
    /// 256 cells: the region of each sector the cartridge holds (`Region::Firmware` for its image), `Region::Free` for one it does not.
    pub cells: Vec<Region>,
    /// 256: the boot area and the model's factory data, which no cartridge holds.
    pub never: Vec<bool>,
    /// ("FIRMWARE", "0x04000-0xA8FFF"), ("SETTINGS", ...): what it holds, in flash order.
    pub holds: Vec<(String, String)>,
    pub in_unit: bool,
    /// Why INSERT is not offered, in the panel's capitals; None when it is.
    pub no_insert: Option<String>,
}
pub fn cards(shelf: &Shelf, unit: Option<&UnitFacts>) -> (Vec<Card>, Vec<String>);
```

- `in_unit`: the unit has a usable id, the shelf's record for it names this cartridge, and the unit's `fingerprint` equals the cartridge's.
- `no_insert`: `NO UNIT CONNECTED`; `FOR THE {MODEL} · THIS UNIT IS A {MODEL}`; `MADE FOR ANOTHER CHIP KEY` (`app_files_status` of the cartridge's image with the unit's key is not `Ok`); `IN THE UNIT`. Otherwise `None`.
- The second value is one line a damaged file: `{file}: {why}`.
- `cards` reads files, so it is never called while drawing: the page asks for it off the drawing thread when it opens, when a unit connects or goes, and after each action, and draws the last result.

**What is drawn**, on the window's fixed board, in its language (capitals in the `tech` face for labels, `plex` for values, `cond` on keys, the palette of `ui.rs`, no new colour):
- A heading `CARTRIDGES`, and at its right the count and `SHELF FOLDER`, which opens the folder as `BACKUPS` opens the backups folder.
- `IN THE UNIT`: a framed slot the width of the left column. With a unit: its model and firmware, then `CARTRIDGE · {NAME}` in `MINT` with a lit `led`, or `NOT ON THE SHELF YET` in `WARN`; and the key `EJECT` (spoken `Eject: keep what the unit holds in a cartridge`). Without a unit: `NO UNIT · CONNECT ONE TO EJECT OR INSERT` in `DIM`, and the key is off.
- `SHELF`: the cards, three to a row, nine to a screen, with `◂` and `▸` keys and `1 / 2` when there are more. A card is a key-shaped plate with one corner cut, like a cartridge: its name (`cond`), its firmware (`plex`), its model and `SAVED {date}` or `NEVER ON A UNIT` (`tech`, `DIM`), and at its right a small 16 by 16 map of its cells: a held sector in its `region_color`, one not held hatched as the flash map hatches free sectors, the `never` sectors with the `lock` mark. A lit `led` on the card that is in the unit. The chosen card has a `MINT` frame. Each card is one control (spoken `Cartridge {name}, {firmware}, {model}`, with `in the unit` when it is).
- `CARTRIDGE`, the right column, for the chosen card: rows as `DEVICE INFO` draws them (`NAME`, `FIRMWARE`, `MODEL`, `SAVED`), then `HOLDS`, one line a region with a square of its colour, its label and its range, then in `DIM`: `NEVER HELD: BOOT AREA · FACTORY DATA`. Under it the keys `INSERT`, `EXPORT…` and `REMOVE`; when `no_insert` is `Some`, `INSERT` is off and the reason is drawn under it. Damaged files are listed below in `BAD`.
- Under the shelf, the keys `IMPORT…` and `NEW FROM PACKAGE…`.
- An empty shelf says, in `DIM`: `NO CARTRIDGES YET · EJECT KEEPS WHAT A UNIT HOLDS · NEW FROM PACKAGE MAKES ONE FROM A .FWSC`.

**What the keys do.** Each runs through the seam's way of working off the drawing thread, one thing at a time, as `work_if` does; none is offered while the window is busy, a dialog is open or a file is being chosen.
- `EJECT`: `Shelf::eject(&unit, None, None)`. The alert says `Kept as new cartridge "{name}".` or `Kept in cartridge "{name}".` with the eject's notes, or for `Ejected::Not`, as a warning, `Nothing ejected: {why}.` The unit is not written.
- `INSERT`: `plan_swap(&unit, &shelf, id, None)`, then the plan is put up for the window's own review (the title, the sectors, the notes, the warnings, CANCEL first), and on WRITE the write is made by `cart::swap::insert`, with the flash map, the stages and the alerts behaving as for any write. The eject happens when INSERT is pressed, before the review, and its line is the first line of the review (`Ejected first: ...`); CANCEL leaves the unit as it was and the eject on the shelf. A refusal is the window's REFUSED alert with the planner's words.
- `IMPORT…`: a file dialog for `.mcart` (through the picker's claim), then `Shelf::import`; a refusal is an alert with the reader's words.
- `EXPORT…`: a save dialog with `{id}.mcart` as the name, then `Shelf::export`; the alert names the file and ends `Never in the file: the boot area, factory data, pairings, calibration, the unit's id.`
- `NEW FROM PACKAGE…`: a file dialog for `.fwsc`, then `Cartridge::from_package(raw, CHIP_KEY, name)` with the package's identity as the name (numbered if taken) and `Shelf::add`; the lines about resources left out are in the alert.
- `REMOVE`: `Shelf::remove`; the alert says where the file went and that nothing was deleted.

This task also removes the `allow(dead_code)` line C1 put on the lane's root. What is then reported as unused is deleted, or moved under `#[cfg(test)]` if only tests use it; what the kiosk lane will call (`kept_in_backup`) stays, with `#[allow(dead_code)] // the kiosk lane calls this` on that one function if it is still unused.

If `seams.md` does not give a page a way to run work with the unit, to put a plan up for the window's review, or to make the reviewed write through `cart::swap::insert`, do not add one in `controller.rs` or `ui.rs`: build the model and the drawing, leave INSERT off with `NOT AVAILABLE IN THIS BUILD`, and report what is missing.

### Files
- Changed: the `cart` page's room (`src/ui/cart.rs`), with the model's tests in a `#[cfg(test)]` module beside it; the `cart` room's root (the `allow` line removed).
- Not touched: `src/ui.rs` and `src/controller.rs` beyond what `seams.md` says a page adds, the pages' list, `src/ops.rs`, `Cargo.toml`.

### Tests first
- `cards_show_what_each_cartridge_holds`: for a capture of the 016 image, `cells` is `Firmware` in 04-A8, `Settings` in BA-D9, `Sequences` in DA-EB, `Pairings` in EC and `Free` elsewhere; `never` is the boot area and FF; `holds` lists the four with their ranges.
- `the_card_in_the_unit_is_found_by_the_record_and_the_firmware`: with the record naming it and the fingerprints equal it is `in_unit`; with the record naming it and another firmware on the unit it is not; without a unit id none is.
- `insert_is_offered_only_where_the_planner_would_take_it`: no unit, the other model, another chip key and the cartridge in the unit each give their `no_insert` words; a fitting cartridge gives `None`, and `Session::cartridge_fits` agrees for each case.
- `damaged_files_are_listed_and_hide_nothing`: a shelf with a damaged file gives its line and still the cards of the others.
- `the_pages_controls_are_named_for_a_screen_reader`: drawn in a test context as `custom_painted_widgets_export_accesskit_semantics` does, the page exposes EJECT, INSERT, IMPORT, EXPORT, NEW FROM PACKAGE, REMOVE and each card as controls with the spoken names above, and an off key as disabled.

### Done when
The tests above pass, `cargo test --release` is green, `cargo check --all-targets` shows no warning from the lane with the `allow` line gone. The window is not opened by the implementer.

### Not in this task
Renaming from the window (the command does it). Dragging a cartridge onto the slot, sounds, animation. Showing the history of a cartridge (the history page has every image). A cartridge picker on today's panel.

### Hardware check
- Open the window with an FM-1 connected: the page shows the unit's model and firmware under IN THE UNIT, and `NOT ON THE SHELF YET` the first time.
- EJECT: a card appears, named after the firmware, lit; its small map matches the window's flash map for the image and the regions, with the first four sectors and the last one locked.
- NEW FROM PACKAGE with a custom firmware, choose its card, INSERT: the review opens with the eject as its first line and no range below 0x04000 or at 0xFF000; CANCEL writes nothing and the unit starts as before; INSERT again and WRITE: the flash map lights as for a firmware install, the unit's screen says INSTALL FIRMWARE, and the new card is lit afterwards.
- Insert the first card again: the unit starts its old firmware with every preset and pairing.
- With no unit connected: EJECT and INSERT are off and say why. With a screen reader: each key and card is announced by name.
- EXPORT, then REMOVE, then IMPORT the exported file: the card is back; the removed file is in the `removed` folder.

## Crates

None. The lane uses what the program already has: `sha2` for the checksums and the fingerprint, `chrono` for the times, `rfd` for the page's file dialogs.

## Questions

1. Pairings and calibration that is not factory data are held on the shelf, tagged with the unit's id, written back only to that unit, and never exported or imported. Is that the rule you want? Default taken: yes.
2. Does a firmware's settings region (`VM`) hold anything of the unit itself, a Bluetooth address or name? If so it should be treated as pairings are. Default taken: settings are held and exported.
3. A shared cartridge carries the firmware's image, and stock firmware is M-VAVE's. Should export be able to leave the firmware out? Default taken: export always carries the firmware; a data-only file is not built.
4. Sectors that hold data and belong to neither the image nor a declared region are never in a cartridge; eject reports them, and an insert warns when it replaces one. Does any firmware you know keep data it does not declare (Melodee's sounds, which name no address)? Default taken: left on the unit, reported, kept by the recovery backup and the history.
5. A cartridge made from a package holds nothing for its settings; on insert those sectors are left as the unit has them, with `plan_firmware`'s warning, not cleared. Default taken: left, as an install leaves them today.
6. An eject replaces the cartridge's earlier data (only when the cartridge is unchanged since that unit was given it). The earlier state is then only in the history and the backups. Should the shelf keep one earlier state itself? Default taken: no.
7. The plan's title starts `Install firmware` so the unit's screen says INSTALL FIRMWARE while a cartridge goes in; `Session::apply` has no words for anything but firmware, restore and bootloader. Should it get INSERT CARTRIDGE? Default taken: no change to `apply`.
8. In the window, the eject happens when INSERT is pressed, before the review, so cancelling the review leaves the eject on the shelf. Default taken: yes, so no plan exists without its proof.
9. The kiosk does not eject its units into the shelf or record them: it keeps a whole backup of each and proves it with `kept_in_backup`. Default taken: yes.

## Needs from the foundation

Where a signature is the foundation's to decide, the briefs point at `docs/roadmap/seams.md`; this is what the lane needs to find there.

- **The room.** The `cart` module's root file, the `cart` command's file and the `cart` page's file, and how each is found. The lane adds submodules under `src/cart/`.
- **Dead code between tasks.** C1 to C4 are library code that only tests call until C5 and C6. Either the room's root may carry `#![allow(dead_code)]` until C6 removes it (the briefs assume this), or say another way. The kit profile flags suppressions and asks for no new warnings; this one needs to be allowed by name.
- **Test helpers.** `session_with`, `fm1_session`, `own`, `apply`, `fm1_016_image`, `image_016`, `image_016_vm`, `image_016_with`, `image_with_usr`, `package`, `package_with` in `src/tests.rs` are private. Lane tests need them `pub(crate)` (C1 does it if the foundation has not).
- **`sectormap::region_of`** as `pub(crate)` (C1 does it if not).
- **The data folder**: a function giving the cartridges folder.
- **Synced files**: a helper that writes a file synced, renames it into place, syncs the folder's names where `sync_dir` does and gives the file to the sudo user as `give_to_sudo_user` does. Without it C3 writes its own and files made under sudo stay root's.
- **Commands**: how `cart` gets its arguments and `--json`; a function that opens the unit as `info` does and returns the session; the prompt before a write as a step that leaves the write itself to the caller (C5 must call `cart::swap::insert`, not `Session::apply` alone); `--restart` allowed for `cart insert`; a JSON string helper if there is one.
- **Pages**: what a page is given (the painter, the board, the colours, `key`, `led`, `hatch`, `lock`, the accessible helpers); how it runs work with the connected session off the drawing thread under the one-thing-at-a-time rule; how it puts a `Plan` it made up for the window's own review and has the reviewed write made through a function it names; how it uses the file picker's claim. Without the last three the page cannot offer INSERT (C6 says what it does then). The history page's restore needs the same.
- **`Session::apply`'s screen words** are chosen from the plan's title. If the foundation changes how, say so: C2's title relies on starting with `Install firmware`.
- **`Plan`** stays as it is (`title`, `target`, `allowed`, `notes`, `warnings`, `sectors`), and `Session`'s `flash`, `analysis`, `dev`, `unit_id`, `board()`, `recovery_path()`, `save_backup()` stay public.

### From lane T

- A function that fetches a stored image by a snapshot's id, checked, with the unit id and the model recorded with it (`cart new --snapshot`). That is the lane's only use of the store: cartridges are whole files, so pruning never concerns them.
- Region names in a diff that match `DataRegion::label` (both come from `sectormap::Region::name`).

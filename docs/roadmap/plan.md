# Plan

Built by scripts/roadmap/build-plan.mjs from docs/roadmap/tasks/. Edit the lane files, not this one.
The rules every task keeps are in docs/roadmap/SPEC.md.

# Lane F

## Task F1: The data folder, the rooms and the snapshot record

### Goal
One small module says where M-Flasher keeps its files: the backups folder as today, and beside it a
folder for the store, the cartridges, the hub cache and each lane's own. The nine rooms exist as
empty modules listed in `main.rs`, and the tests' helpers can be used from any file. `src/store.rs`
holds the snapshot's record and its text form, with no disk access yet (F2 adds the disk). This is
for the lanes after it: none of them edits `main.rs` or `src/tests.rs`.

### Read first
- `docs/roadmap/SPEC.md` (the rules) and `docs/roadmap/tasks/README.md`.
- `src/cli.rs`: `default_backup_dir` and `sudo_user_home` (how the backups folder is chosen today:
  `Documents/M-Flasher/backups` in the home folder, or `M-Flasher/backups` without a Documents,
  and under sudo the home of the user who ran it).
- `src/controller.rs`: `Controller::idle` (it calls `default_backup_dir`).
- `src/ops.rs`: `Session::snapshot` (the backup's `.json` is written by hand, no crate),
  `Backup::write`, `write_synced`, `sync_dir`, `create_dirs`, `give_to_sudo_user`, `json_text`.
- `src/tests.rs`, its top: `FakeFlash`, `session`, `session_with`, `apply`, `fm1_016_image`,
  `image_016`, `image_016_vm`, `image_016_with`, `package`, `package_with`, `package_files`,
  `fm1_session`, `own`, `one_sector_change`.
- `src/boards.rs`: `FLASH_SIZE`. `src/formats.rs`: `SECTOR`. `src/main.rs`: the module list.
- `Cargo.toml`: `panic = "abort"` in the release profile. A panic anywhere ends the program, also
  while another thread writes a unit. Nothing in this task may panic on data it did not make.

### Behaviour

**1. `src/paths.rs`, the data folder.** It makes paths only and never touches the disk; whoever
writes creates the folder with `ops::create_dirs`.

```rust
/// Names another data folder than the one in the home folder.
pub const DATA_ENV: &str = "MFLASHER_DATA";
/// The folder the variable names: None when it is not set or is empty.
pub fn data_override(var: Option<std::ffi::OsString>) -> Option<PathBuf>;

pub struct DataDir { root: PathBuf }
impl DataDir {
    /// This user's: the folder the default backups folder is in.
    pub fn standard() -> DataDir;      // root = crate::cli::default_backup_dir().parent()
    /// A folder of the caller's choosing (the tests' temporary ones).
    pub fn at(root: PathBuf) -> DataDir;
    pub fn root(&self) -> &Path;
    pub fn backups(&self) -> PathBuf;     // root/backups
    pub fn store(&self) -> PathBuf;       // root/store
    pub fn cartridges(&self) -> PathBuf;  // root/cartridges
    pub fn hub(&self) -> PathBuf;         // root/hub
    /// A lane's own folder, by its room's name: root/<name>.
    pub fn room(&self, name: &str) -> PathBuf;
}
```

`default_backup_dir` in `src/cli.rs` gains three lines at its top and is otherwise not touched:

```rust
    // another data folder than the home folder's (src/paths.rs): the backups are in it
    if let Some(root) = crate::paths::data_override(std::env::var_os(crate::paths::DATA_ENV)) {
        return root.join("backups");
    }
```

So `DataDir::standard().backups()` is always `default_backup_dir()`, with and without the variable.
`--backup-dir` still moves only the backups of that run.

**2. Visibility, nothing else.** In `src/ops.rs`: `write_synced`, `sync_dir`, `give_to_sudo_user`
and `json_text` become `pub(crate)`. In `src/tests.rs`: `session`, `session_with`, `apply`,
`fm1_016_image`, `image_016`, `image_016_vm`, `image_016_with`, `package`, `package_with`,
`package_files`, `fm1_session`, `own`, `one_sector_change`, `image_with_usr`, `with_boot_area`,
`set_config_crc`, `stock_boot`, `older_size` and `with_version` become `pub(crate)`, and in
`src/sectormap.rs` so does `region_of`. No body changes.

Also in `src/ops.rs`, `Plan` gains one field, set to empty by `Plan::new`, whose signature does
not change. Lane P sets it and lane V reads it:

```rust
    /// The factory ranges this change means to write: empty unless the planner says so.
    #[allow(dead_code)] // read by pre-flight (lane V)
    pub factory: Vec<(usize, usize)>,
```

**3. The rooms.** Nine new files, each holding two doc lines and no code, and `main.rs` lists them
(with `paths` and `store`) in its alphabetical module list:

| File | First line |
| --- | --- |
| `src/history.rs` | `//! The history of a unit: its snapshots in order and what changed between them (lane T).` |
| `src/cart.rs` | `//! Cartridges: a firmware with its own saved data, swapped as one (lane C).` |
| `src/hub.rs` | `//! The firmware hub's catalogue, and installing from it (lane H).` |
| `src/preflight.rs` | `//! Pre-flight: the image a write would leave, checked as a whole (lane V).` |
| `src/twin.rs` | `//! The twin: the image a write would leave, started in an emulator first (lane E).` |
| `src/watch.rs` | `//! Watch: a package file written to the unit each time it changes (lane L).` |
| `src/mcp.rs` | `//! A Model Context Protocol server on standard input and output (lane L).` |
| `src/paper.rs` | `//! Paper: the factory data as QR codes on one page, and back (lane P).` |
| `src/kiosk.rs` | `//! Kiosk: units in, units out, with no window (lane K).` |

The second line of each: `//! Empty until that lane is built: docs/roadmap/seams.md says how.`

**4. `src/store.rs`, the record.** It starts with `#![allow(dead_code)]` and a comment that the
store's whole surface is kept whether or not a lane uses each piece yet. Everything here is pure:
no file is opened.

```rust
pub const SECTORS: usize = FLASH_SIZE / SECTOR;   // 256

/// A SHA-256.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Sha(pub [u8; 32]);
impl Sha {
    pub fn of(data: &[u8]) -> Sha;
    pub fn hex(&self) -> String;               // 64 lower-case digits
    pub fn parse(hex: &str) -> Option<Sha>;    // exactly 64 hex digits, either case
}
// Debug prints the hex.

#[derive(Debug, Clone, PartialEq)]
pub enum StoreError {
    /// The disk said no: what was being done, and its words.
    Io(String),
    /// The store holds something that is not what it should be: which file, and what is wrong.
    Damaged(String),
    /// Something the store does not have or will not do.
    Refused(String),
}
// Display: the text alone. From<StoreError> for ops::Error: Io becomes Error::Io, the other two
// Error::Refused.

/// What is known of the unit an image came from, as a session has it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Origin {
    pub unit: Option<String>,   // Session::unit_id
    pub model: Option<String>,  // the board's key: "fm1", "smk37"
    pub firmware: String,       // Analysis::firmware_text
    pub reason: String,         // "first read", "after: Install firmware FM-1_016", "imported: x.bin"
}

#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub id: String,         // "20261222-133052-3f9a1c2e", see below
    pub unit_key: String,   // unit_key(origin.unit): the folder its unit's snapshots are in
    pub origin: Origin,
    pub time: i64,          // milliseconds since 1970, UTC
    pub image: Sha,         // of the whole 1 MiB
    pub sectors: Vec<Sha>,  // 256, in flash order
    pub label: String,      // "" for none
    pub pinned: bool,
}
impl Snapshot {
    /// The record of `image` taken at `time`: hashes it and its 256 sectors. No label, not pinned.
    pub fn new(image: &[u8], origin: &Origin, time: i64) -> Result<Snapshot, StoreError>;
    /// The manifest's text.
    pub fn encode(&self) -> String;
    /// Reads a manifest found as `<id>.snap` in the folder of `unit_key`. No label, not pinned.
    pub fn parse(unit_key: &str, id: &str, text: &str) -> Result<Snapshot, StoreError>;
}
pub fn unit_key(unit: Option<&str>) -> String;
pub fn valid_unit_key(key: &str) -> bool;
pub fn valid_id(id: &str) -> bool;
/// Text from a unit or a person, kept on one line: control characters become spaces, then trimmed.
pub fn clean(text: &str) -> String;
pub fn encode_tag(pinned: bool, label: &str) -> String;
pub fn parse_tag(text: &str) -> Result<(bool, String), StoreError>;
/// The label as it is kept (`clean`ed), or the refusal.
pub fn check_label(label: &str) -> Result<String, StoreError>;
```

Decisions:

- **Unit key.** A valid key is 1 to 64 characters of `a-z`, `0-9`, `_` and `-`. `unit_key` gives
  the unit's ID in lower case when that is a valid key, and `"no-id"` otherwise (no ID, or text
  that is not one). It is a folder name, so it is never taken from outside without this check.
- **Id.** The UTC time as `%Y%m%d-%H%M%S` (from `time / 1000`), a hyphen, and the first 8 hex
  digits of the image's SHA-256. Time 1797946252000 gives `20261222-133052-…`. `valid_id` accepts
  exactly: 8 digits, `-`, 6 digits, `-`, 8 lower-case hex digits, and optionally `-` and 1 to 6
  digits (F2 appends a number when a name is taken).
- **The manifest** is text, UTF-8, lines ending in `\n`, in exactly this order. A key and its
  value are separated by one space; a key with no value is the key alone.

  ```text
  m-flasher snapshot 1
  unit 1120050204010521
  model fm1
  firmware FM-1 016 (stock)
  reason first read
  time 1797946252000
  image <64 hex>
  sectors 256
  <64 hex>            (256 lines, sector 00 first)
  end <64 hex>        (the SHA-256 of every byte before this line)
  ```

  `encode` writes `unit`, `model`, `firmware` and `reason` through `clean`. No JSON and no crate:
  a line format is read back safely by a few lines of code.
- **`parse`** gives `Damaged(what)` for anything else, with `what` one of: `its first line is not
  "m-flasher snapshot 1"`; `line N: "KEY" expected`; `the time is not a number`; `WHAT is not a
  SHA-256`; `N sectors listed, 256 expected`; `its check line does not match: the file was cut
  short or changed`; `its name does not match the image it lists` (the id is not valid, or its 8
  hex digits are not the image's); `it is in the folder of another unit` (`unit_key` of its `unit`
  line is not the folder's). F2 puts the file's path before it.
- **`Snapshot::new`** refuses an image that is not 1 MiB with `Refused("not a full flash image: N
  bytes, 1048576 expected")`, and a time chrono cannot turn into a date with `Refused("the time N
  cannot be written as a date")`.
- **The tag** (label and pin, kept apart from the manifest so that a manifest never changes):

  ```text
  m-flasher tag 1
  pinned 1
  label before the gig
  ```

  `parse_tag` gives `Damaged("not a tag file")` for anything else. `check_label` refuses a label
  of more than 80 characters after `clean` with `Refused("a label is one line of at most 80
  characters")`.
- **No panics.** Outside `#[cfg(test)]` this file has no `unwrap`, `expect`, `panic!`, and no
  index or slice that data from a file or a unit could put out of range (use `get`, `chunks`,
  `split_once`). Put `#![deny(clippy::unwrap_used, clippy::expect_used, clippy::indexing_slicing,
  clippy::panic)]` at its top as a tripwire, and allow them inside the test module.

### Files
- Added: `src/paths.rs`, `src/store.rs`, and the nine room files of the table above.
- Changed: `src/main.rs` (eleven `mod` lines), `src/cli.rs` (`default_backup_dir`: the three
  lines), `src/ops.rs` (four functions `pub(crate)`, the field of `Plan`), `src/tests.rs`
  (nineteen functions `pub(crate)`), `src/sectormap.rs` (`region_of` `pub(crate)`).
- Not touched: `Session` and every body in `src/ops.rs` but the new field of `Plan` and its
  empty value in `Plan::new`; `src/controller.rs`;
  `src/ui.rs`; `Cargo.toml`.

### Tests first
In `src/paths.rs`:
- `data_folders_sit_beside_the_backups`: `DataDir::at(root)` gives `root/backups`, `root/store`,
  `root/cartridges`, `root/hub` and `root/paper` for `room("paper")`.
- `the_standard_data_folder_holds_the_default_backups`: `DataDir::standard().backups()` equals
  `crate::cli::default_backup_dir()`.
- `an_empty_override_is_no_override`: `data_override` of None and of an empty value is None, of a
  path is that path. (The environment is never changed by a test.)

In `src/ops.rs`:
- `a_new_plan_writes_no_factory_data`: `factory` of a plan made by `Plan::new` is empty.

In `src/store.rs`:
- `a_snapshot_names_256_sectors_and_the_image`: for `crate::tests::fm1_016_image()`, 256 hashes,
  each the SHA-256 of its 4 KiB, and `image` that of the whole (this also proves the helpers of
  `src/tests.rs` can be reached).
- `an_image_of_the_wrong_size_is_refused`: 4096 bytes gives the refusal above, word for word.
- `ids_carry_the_time_and_the_image`: time 1797946252000 gives an id that starts
  `20261222-133052-` and ends with the image's first 8 hex digits, and `valid_id` accepts it.
- `the_manifest_round_trips`: `parse(key, id, &s.encode())` equals `s`.
- `a_manifest_cut_short_or_changed_is_damaged`: dropping the last line, changing one hex digit of
  a sector line, and changing the firmware text each give `Damaged`.
- `a_manifest_in_another_units_folder_is_damaged`.
- `text_from_a_unit_stays_on_one_line`: a firmware text with `\n` and `\r` in it encodes to one
  line and parses back as the cleaned text.
- `unit_keys_are_safe_folder_names`: a 16-digit hex ID in upper case gives its lower case; None,
  `""`, `"../x"`, `"a/b"`, `"a b"` and 65 characters give `"no-id"`; `valid_unit_key` and
  `valid_id` refuse `".."`, `""` and anything with `/` or `\`.
- `tags_round_trip_and_long_labels_are_refused`.

### Done when
- The tests above pass and `cargo test --release` is green.
- `cargo build --release` gives no warning it did not give before.
- The diff of `src/cli.rs`, `src/ops.rs`, `src/sectormap.rs` and `src/tests.rs` is the three
  lines, the field of `Plan` with its empty value, and the visibility words, nothing else.

### Not in this task
Any file on disk (F2). Pruning, import, and the session's hook (F3). The command and page rooms
(F4, F5). Moving `default_backup_dir` out of `src/cli.rs`: it stays where it is.

### Hardware check
None.

## Task F2: The sector store on disk

### Goal
`Store` keeps flash images on disk: each 4 KiB sector once, under its SHA-256, and each snapshot
as a small manifest naming its 256 sectors. An image put in comes back byte for byte with every
hash checked, snapshots are listed per unit, and they can be labelled and pinned. A damaged store
says what is damaged and never panics. This is what the history, the cartridges and the kiosk
build on.

### Read first
- `docs/roadmap/SPEC.md` and `docs/roadmap/tasks/README.md`.
- `src/store.rs` as F1 left it: `Sha`, `StoreError`, `Origin`, `Snapshot` (`new`, `encode`,
  `parse`), `unit_key`, `valid_unit_key`, `valid_id`, `encode_tag`, `parse_tag`, `check_label`,
  and its rule against panics.
- `src/ops.rs`: `write_synced` and `sync_dir` (how a backup is put on the disk before the write
  it guards: the file is synced, then the folder's list of names; a file system with no folder
  sync is not an error), `create_dirs` and `give_to_sudo_user` (new folders and files belong to
  the user who ran sudo), `Backup::save_in` (a taken name gets `-2`, `-3`), `create_backup_files`
  (`File::create_new` to reserve a name).
- `src/paths.rs`: `DataDir::store`.
- `Cargo.toml`: `panic = "abort"` in release. A panic here could end the program while another
  thread writes a unit.

### Behaviour

**Layout**, under the root the caller gives (`DataDir::store()` in the program, a temporary
folder in tests):

```text
<root>/format                      one line: "m-flasher store 1"
<root>/lock                        empty; locked while the store is changed
<root>/sectors/<2 hex>/<64 hex>    one sector, exactly 4096 bytes, named by its SHA-256
<root>/units/<unit key>/<id>.snap  a manifest (F1's text), never changed once written
<root>/units/<unit key>/<id>.tag   label and pin, replaced when they change; absent: none
```

`<2 hex>` is the first two digits of the sector's hash. A name with `.tmp-` in it is a file
being written: every reader ignores it.

**API** (added to `src/store.rs`):

```rust
pub struct Store { root: PathBuf }

#[derive(Debug, Clone, PartialEq)]
pub struct Put {
    pub snapshot: Snapshot,
    /// False: the unit's history already ended in this image, and nothing was written.
    pub new: bool,
    /// Sector files written by this call (0 when every sector was there already).
    pub sectors_written: usize,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Listing {
    pub snapshots: Vec<Snapshot>,   // oldest first: by time, then id
    /// One line for each file that should be a snapshot or a tag and cannot be read as one.
    pub damaged: Vec<String>,
}

/// Milliseconds since 1970 (UTC), never the same twice in one run of the program: a call that
/// would repeat or go back gives the last value plus one.
pub fn now() -> i64;

impl Store {
    pub fn open(root: &Path) -> Result<Store, StoreError>;
    pub fn root(&self) -> &Path;
    /// Keeps `image` as a snapshot taken now.
    pub fn put(&self, image: &[u8], origin: &Origin) -> Result<Put, StoreError>;
    /// The same, taken at `time` (import and the tests give their own).
    pub fn put_at(&self, image: &[u8], origin: &Origin, time: i64) -> Result<Put, StoreError>;
    /// The record alone, with its label and pin.
    pub fn get(&self, unit_key: &str, id: &str) -> Result<Snapshot, StoreError>;
    /// The image, with every sector's hash and the whole image's hash checked.
    pub fn read(&self, unit_key: &str, id: &str) -> Result<Vec<u8>, StoreError>;
    /// The unit keys that have a folder, sorted.
    pub fn units(&self) -> Result<Vec<String>, StoreError>;
    pub fn list(&self, unit_key: &str) -> Result<Listing, StoreError>;
    pub fn label(&self, unit_key: &str, id: &str, label: &str) -> Result<Snapshot, StoreError>;
    pub fn pin(&self, unit_key: &str, id: &str, pinned: bool) -> Result<Snapshot, StoreError>;
}
```

**`open`** makes `<root>`, `sectors` and `units` with `ops::create_dirs` and writes `format` if it
is not there. A `format` whose first line is anything else gives `Damaged("<path> says \"LINE\",
not \"m-flasher store 1\": this folder is not a store this version can use")`. A root that is a
file, or cannot be made, gives `Io("cannot create <root>: <the system's words>")`. Files it does
not know are left alone.

**`put_at`**, in this order:
1. `Snapshot::new(image, origin, time)` (its refusals pass through).
2. Take the shared lock (below).
3. If the unit's snapshot with the greatest `time` not after `time` holds the same image
   (`image` hashes equal), return it with `new: false` and write nothing. So connecting the same
   unit again adds nothing, an image that comes back after another is a new snapshot, and the
   same backup imported twice is one snapshot.
4. For each distinct sector hash: if its file exists and holds exactly these 4096 bytes, leave
   it. Otherwise (absent, or damaged: this repairs it) write it to
   `<name>.tmp-<process id>-<a counter>` with `File::create_new` and `write_synced`, rename it to
   its name, and `give_to_sudo_user`. If the rename fails and the file now holds exactly these
   bytes, that is success (another M-Flasher put it there).
5. `sync_dir` each `sectors/<2 hex>` folder touched.
6. Only now the manifest: `encode()` to a `.tmp-` name in `units/<unit key>/`, synced, renamed to
   `<id>.snap`, then `sync_dir` of that folder. If `<id>.snap` is already there for another
   image, the id gets `-2`, `-3`, … as `Backup::save_in` does. A manifest is in place only after
   every sector it names is on the disk under its name.

A crash before step 6 leaves sectors no manifest names and no snapshot: harmless, and F3's prune
removes them.

**`read`** reads the manifest, then each of the 256 sector files: one that is missing, is not
4096 bytes or does not hash to its name gives `Damaged("<manifest path>: sector NN (<hash>) is
missing")`, `"… is N bytes, 4096 expected"` or `"… does not match its SHA-256"` (NN is the
sector's number in hex). The assembled image must hash to `image`, else `Damaged("<manifest
path>: the image does not match its SHA-256")`. It never returns bytes that failed a check.

**`get`** reads the manifest (`Snapshot::parse`; its `Damaged(what)` becomes `Damaged("<path>:
<what>")`) and the tag. A tag that is absent means no label and not pinned. A tag that cannot be
read means `pinned: true` and no label: what might be pinned is never treated as free to remove.
**`list`** gives every `<id>.snap` of the unit that reads, and one `damaged` line for each that
does not and for each unreadable tag (`"<path>: not a tag file; its snapshot is treated as
pinned"`). A unit with no folder is an empty `Listing`, not an error.

**`label` and `pin`** check the snapshot exists, then write the whole tag (both values) to a
`.tmp-` name, synced, renamed over `<id>.tag`, then `sync_dir`. `label` goes through
`check_label`; an empty label removes the label. They hold the shared lock.

**Every `unit_key` and `id` argument** is checked with `valid_unit_key` and `valid_id` before any
path is made: `Refused("\"X\" is not a unit's key")`, `Refused("\"X\" is not a snapshot id")`. A
snapshot that is not there: `Refused("no snapshot ID of unit KEY")`.

**The lock.** `put_at`, `label` and `pin` open `<root>/lock` (created if absent) and hold
`File::lock_shared` until they return. F3's prune takes `File::lock`, so nothing is removed while
something is added, also across two running M-Flashers. If the file system cannot lock
(`ErrorKind::Unsupported`), they go on without: adding is safe on its own. Any other failure is
`Io("cannot lock <path>: …")`. (`File::lock`, `lock_shared`, `try_lock` and `unlock` are in the
standard library since Rust 1.89; no crate.)

**Words for `Io`**, as `src/ops.rs` has them: `cannot create PATH: E`, `cannot write PATH: E`,
`cannot read PATH: E`.

**No panics**, as F1's rule says: a file that is short, long, not UTF-8 or not what its name says
is `Damaged`, never an index out of range.

### Files
- Changed: `src/store.rs` only.
- Not touched: `src/ops.rs`, `src/cli.rs`, `src/controller.rs`, `src/ui.rs`, `src/tests.rs`,
  `Cargo.toml`.

### Tests first
All in `src/store.rs`, each in its own temporary folder
(`std::env::temp_dir().join(format!("mflasher-store-{}-{n}", std::process::id()))`), removed at
the end. Images are `crate::tests::fm1_016_image()` and copies of it with a few bytes changed.
- `an_image_put_is_read_back_the_same`.
- `a_sector_is_kept_once`: two images that differ in three sectors leave as many sector files as
  they have distinct sectors, and the second `put` reports `sectors_written == 3`.
- `the_same_image_again_adds_nothing`: `new` is false, and one snapshot is listed.
- `an_image_that_comes_back_later_is_a_new_snapshot`: A, B, A gives three snapshots.
- `snapshots_are_listed_per_unit_oldest_first`: two units, times given out of order with
  `put_at`; each unit lists only its own, by time. `units()` names both.
- `a_changed_sector_file_is_found_on_read`: one byte flipped in a sector file gives `Damaged`
  naming that sector, and no bytes.
- `a_missing_sector_file_is_found_on_read`.
- `a_put_repairs_a_damaged_sector_it_holds`: after the flip, putting an image with that sector
  (to another unit) makes the first snapshot read again.
- `a_damaged_manifest_is_listed_as_damaged_and_the_rest_still_reads`.
- `a_file_being_written_is_not_a_snapshot`: a `.tmp-` file beside the manifests is not listed
  and not reported.
- `a_folder_that_is_not_a_store_is_refused`: another first line in `format` gives `Damaged`.
- `a_root_that_is_a_file_is_an_error_not_a_panic`.
- `a_taken_name_gets_a_number`: a manifest of another image put under the id's name first; the
  put's snapshot has the id with `-2` and reads back.
- `labels_and_pins_survive_and_leave_the_manifest_alone`: the `.snap` file's bytes are the same
  before and after, and a new `Store::open` on the folder sees the label and the pin.
- `a_tag_that_cannot_be_read_counts_as_pinned`.
- `names_that_are_not_names_never_reach_the_disk`: `get("..", id)`, `read(key, "../x")` and
  `label` with a bad id are `Refused`.
- `now_never_repeats`: a thousand calls in a row strictly increase.

### Done when
- The tests above pass and `cargo test --release` is green, with no new warning from
  `cargo build --release`.
- `src/store.rs` has no `unwrap`, `expect`, `panic!` or unchecked index outside its tests.

### Not in this task
Pruning and import (F3). Taking snapshots from a session (F3). Any command or page that shows the
history (lane T). Choosing what to prune and when (lane T).

### Hardware check
None.

## Task F3: Pruning, import and the snapshot hook

### Goal
The store can drop snapshots without ever dropping a sector a kept snapshot names, and can take
an old backup file in. A session records a snapshot of the image as first read and one after each
write that verified, on a thread of its own, so a store that fails or hangs is said and never
stops or delays a write. The recovery backup before a write is exactly as it was.

### Read first
- `docs/roadmap/SPEC.md`, the hook's paragraph and rules 1 and 2. `docs/roadmap/tasks/README.md`.
- `src/store.rs` as F2 left it: `Store` (`open`, `put`, `put_at`, `get`, `list`, `units`), `Put`,
  `Listing`, `now`, the shared lock, the layout, and the rule against panics.
- `src/ops.rs`: `Session` (its fields), `Session::open`, `Session::apply` (the success path ends
  with `refresh_after_write(true)`, then the branch for an earlier write that is still
  incomplete, then the DONE screen), `ensure_backup` (not touched), `check_backup_file`,
  `backup_unit_id`, `json_text`, `Session::plan_restore` (it reads a backup with
  `Analysis::new(data, None, CHIP_KEY)`).
- `src/cli.rs`: `run`, and `main` from `Session::open` to `s.show_on_unit()`.
- `src/controller.rs`: `Controller::connect_now` from `Session::open` to `unit.show_on_unit()`.
- `src/tests.rs`: `FakeFlash` (`fail_writes`), `fm1_session`, `fm1_016_image`, `apply`,
  `one_sector_change`, and the test `manual_export_cannot_be_the_only_backup_when_the_session_is_lost`
  (how a folder is made unwritable in a test: a file put where the folder should be).
- `Cargo.toml`: `panic = "abort"`. The recorder's thread runs while a write may be running: a
  panic on it would end the program in the middle of the write.

### Behaviour

**1. Prune** (in `src/store.rs`):

```rust
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Pruned {
    pub removed: Vec<String>,   // ids of the snapshots removed
    pub sectors: usize,         // sector files removed
    pub bytes: u64,
    /// False: a manifest could not be read, so no sector file was removed.
    pub swept: bool,
    pub notes: Vec<String>,     // what was skipped, and why
}
impl Store {
    /// Removes the snapshots `drop` says yes to, then every sector no snapshot names.
    pub fn prune(&self, drop: &dyn Fn(&Snapshot) -> bool) -> Result<Pruned, StoreError>;
}
```

In this order, holding `File::lock` on `<root>/lock` (exclusive: no `put`, `label` or `pin` of
any M-Flasher runs meanwhile):
1. For every unit, every snapshot that reads: if it is not pinned and `drop` says yes, remove its
   `.snap`, then its `.tag`, and `sync_dir`. A pinned snapshot is never removed, whatever `drop`
   says. A manifest that cannot be read is never removed: it gets a note.
2. Read every manifest that is left, of every unit. If any cannot be read, stop here with
   `swept: false` and a note naming the file: what it names is not known, so no sector may go.
3. Otherwise remove every file under `sectors/` whose name is not a hash some manifest names,
   and every `.tmp-` file in the store, and `sync_dir` the folders touched.

If the lock cannot be taken because the file system has none: `Refused("this folder cannot be
locked (E), which a prune needs: nothing was removed")`. `prune(&|_| false)` only sweeps.

**2. Import** (in `src/store.rs`):

```rust
impl Store {
    /// Takes a backup file (a 1 MiB image, with its .json if it has one) in as a snapshot.
    pub fn import(&self, file: &Path) -> Result<Put, StoreError>;
}
```

It reads the file (`Io("cannot read PATH: E")`), checks it with `ops::check_backup_file` (its
refusal passes through as `Refused`), and puts it with: `unit` from `ops::backup_unit_id(file)`;
`model` and `firmware` from `Analysis::new(&data, None, CHIP_KEY)` (the board's key, and
`firmware_text`); `reason` `"imported: <the file's name>"`; and as its time the `saved` value of
its `.json` (`%Y%m%d-%H%M%S`, local time, read with `ops::json_text`) or, without one, the file's
modification time. So an old backup takes its own place in the history, and the same file twice
is one snapshot (F2's rule in `put_at`). A file of the wrong size gets `Snapshot::new`'s refusal.

**3. The recorder** (in `src/store.rs`):

```rust
/// Takes snapshots on a thread of its own, so that the store can neither stop nor slow a write.
/// The thread ends when every clone is dropped.
#[derive(Clone)]
pub struct Recorder { /* an mpsc::Sender of jobs */ }
impl Recorder {
    /// Touches no disk: the store at `root` is opened by the thread, for the first snapshot.
    /// `say` gets one line for each snapshot that could not be kept, and nothing for one that was.
    pub fn new(root: PathBuf, say: impl Fn(String) + Send + 'static) -> Recorder;
    /// The recorder for this user's store, or None when the history is switched off.
    pub fn standard(say: impl Fn(String) + Send + 'static) -> Option<Recorder>;
    /// Queues a snapshot of `image` as it is now and returns at once. It cannot fail.
    pub fn record(&self, image: &[u8], origin: Origin);
    /// (unit key, id) of the snapshot last kept. None before the first, and after a failure.
    pub fn last(&self) -> Option<(String, String)>;
}
/// Waits until every snapshot queued in this program is done, at most `limit`. False: it is not.
pub fn settle(limit: std::time::Duration) -> bool;
```

- `record` copies the image, stamps it with `store::now()` (the moment it was true), counts it
  in a program-wide count of pending jobs (a `static` `Mutex<usize>` with a `Condvar`) and sends
  it. If the thread is gone, it takes the count back and does nothing more.
- The thread, for each job: opens the store if it has none yet (a store that did not open is
  tried again for the next job), calls `put_at`, and on any error calls `say(format!("History not
  kept: {e}"))`. Then it lowers the count and wakes `settle`. It never panics: no `unwrap` on a
  lock or a channel (`if let Ok(..)`), as the file's rule says.
- The thread sets what `last` gives after each `put_at`, also when `Put::new` is false, to the
  snapshot's `unit_key` and `id`, and to None after a failure. Every clone reads the same value.
- If the thread cannot be started, `new` says `History not kept: cannot start its thread: E` once
  and returns a recorder whose `record` does nothing.
- `standard` returns None when the environment variable `MFLASHER_HISTORY` is `0`, and always
  under `#[cfg(test)]`: no test may write this user's real history. Otherwise
  `Recorder::new(crate::paths::DataDir::standard().store(), say)`.

**4. The hook in `src/ops.rs`**, all of it:
- `Session` gains `pub recorder: Option<crate::store::Recorder>`, with the comment `/// The
  history: where this session's images are recorded, if anywhere.`, set to `None` in
  `Session::open`. `Session::open`'s signature does not change.
- A new method:

  ```rust
      /// Hands the image as it stands to the history, if one is attached. It returns at once
      /// and cannot fail: the store works on its own thread and says what goes wrong.
      pub fn record(&self, reason: &str) {
          if let Some(r) = &self.recorder {
              r.record(&self.flash, crate::store::Origin {
                  unit: self.unit_id.clone(),
                  model: self.board().map(|b| b.key.to_string()),
                  firmware: self.analysis.firmware_text.clone(),
                  reason: reason.to_string(),
              });
          }
      }
  ```
- In `Session::apply`, one line: `self.record(&format!("after: {}", plan.title));`, placed after
  the `if self.unverified.contains(&true) { … return Ok(()); }` block and before the DONE screen.
  So a snapshot is taken only when this write verified and no earlier write of the session is
  incomplete; a write that fails, and a write that verifies while an earlier one is incomplete,
  record nothing. `ensure_backup`, the write loop and every refusal are not touched.

**5. The callers**, two lines each:
- `src/cli.rs`, `main`, after the `--board` override and before `s.show_on_unit()`:
  `s.recorder = crate::store::Recorder::standard(|m| eprintln!("{m}"));` and
  `s.record("first read");`.
- `src/controller.rs`, `connect_now`, after `let mut unit = unit;`: the same two lines, with
  `{ let c = c.clone(); move |m| c.log(m) }` as `say`.
- `src/cli.rs`, `run`: the exit code is kept in a variable, then
  `if !crate::store::settle(std::time::Duration::from_secs(10)) { eprintln!("History: still
  saving after 10 s; the snapshot is left unfinished"); }`, then the code is returned. A command
  line's snapshot is finished before the program ends, and never held up its write.

Nothing new is printed when the history works, so the old commands' output is unchanged.

### Files
- Changed: `src/store.rs`; `src/ops.rs` (the field, its `None`, `record`, one line in `apply`);
  `src/cli.rs` (two lines in `main`, `run`); `src/controller.rs` (two lines in `connect_now`).
- Not touched: `ensure_backup`, `Backup`, `Recovery` and the planners in `src/ops.rs`;
  `src/ui.rs`; `src/tests.rs`; `Cargo.toml`.

### Tests first
All in `src/store.rs`, in temporary folders, with sessions from `crate::tests::fm1_session`.
- `prune_never_drops_a_sector_a_kept_snapshot_names`: three snapshots sharing most sectors; the
  middle one is dropped; the other two still `read` back byte for byte, and the sectors only the
  dropped one had are gone.
- `prune_keeps_pinned_snapshots_whatever_is_asked`: `prune(&|_| true)` leaves the pinned one.
- `prune_removes_what_no_snapshot_names`: an orphan sector file and a `.tmp-` file are removed,
  and `sectors` and `bytes` count the sector.
- `a_damaged_manifest_stops_the_sweep`: with one manifest cut short, an orphan sector file stays,
  `swept` is false and a note names the manifest.
- `import_takes_a_backup_with_its_unit_time_and_firmware`: a backup saved by
  `Session::save_backup` from a session whose unit ID is `0123456789ABCDEF`; the snapshot has
  that unit, model `fm1`, the session's firmware text, reason `imported: <name>`, and the time of
  the `.json`'s `saved`.
- `import_refuses_a_backup_that_fails_its_checksum`: one byte of the `.bin` changed.
- `importing_the_same_file_twice_adds_nothing`.
- `a_session_records_the_first_read_and_each_verified_write`: a recorder on a temporary root;
  `record("first read")`, then `apply` of `one_sector_change`; after `settle` the unit lists two
  snapshots, reasons `first read` and `after: test`, and the second reads back as the fake
  flash's memory. `say` was never called. `last` names the second.
- `a_write_that_does_not_verify_records_nothing`: `fail_writes = usize::MAX`; `apply` is refused
  as before and one snapshot is listed.
- `a_store_that_cannot_be_written_never_stops_a_write`: the recorder's root is a file; `apply`
  returns `Ok`, the fake flash holds the target, the recovery backup is where `recovery_path`
  says, and `say` got a line starting `History not kept: ` for each snapshot, and `last` is None.
- `a_store_that_is_held_never_delays_a_write`: the test holds `File::lock` on `<root>/lock`;
  `apply` returns `Ok` while it is held and `settle(100 ms)` is false; after the lock is let go,
  `settle` is true and the snapshot is listed.
- `no_test_gets_this_users_recorder`: `Recorder::standard(|_| {})` is None.

### Done when
- The tests above pass, every test of `src/tests.rs` passes unchanged, and `cargo test --release`
  is green with no new warning.
- The diff of `src/ops.rs` is the field, its `None`, the method and the one line in `apply`.

### Not in this task
Showing the history, or choosing what to prune (lane T). A snapshot of a unit left half written.
Any change to when or where the recovery backup is saved. A way for a command of the table to
open a unit (F6).

### Hardware check
- Connect an FM-1 in download mode. The log reads as in 0.13.0, and
  `Documents/M-Flasher/store/units/<the unit's ID>/` holds one `.snap` file.
- Unplug it and connect it again: still one `.snap` file.
- Install a firmware. After DONE there is a second `.snap`, its `reason` line is `after: Install
  firmware …`, and the recovery backup is in `backups` as before.
- Close M-Flasher, rename `store` away and put an empty file named `store` in its place. Connect
  and install a firmware: the write completes and verifies, and the log says `History not kept:`
  with the reason. Put the folder back afterwards.
- Connecting and writing take as long as they did (the first connection of a unit writes 256
  small files in the background).
- `m-flasher info` prints exactly what 0.13.0 printed.

## Task F4: The command table

### Goal
A new command lives in its own file under `src/cli/` and is found through one table, with shared
argument reading and a shared `--json` form. Today's nine commands, their options, their output
and their errors are unchanged, and none of their code moves. Each later lane has a room in the
table already, so no lane edits `src/cli.rs` or the table.

### Read first
- `docs/roadmap/SPEC.md` and `docs/roadmap/tasks/README.md`.
- `src/cli.rs`, all of it: `USAGE`, `RUN_RAM_HELP`, `run` (as F3 left it, with `settle`), `main`
  (one loop reads every option and refuses an unknown one; the command is the first argument that
  is not an option; the `-h`/`--help` arm), `pick_device`, `progress`, `confirm_and_apply`.
- `src/ops.rs`: `Error` and its `Display`. `src/main.rs`: `cli::run` is called when there are
  arguments.
- `src/tests.rs`: `use crate::cli::RamJob` (the path must keep working).
- `src/ops.rs`: `Session::snapshot` (JSON is written by hand in this code, with no crate).

### Behaviour

`src/cli.rs` stays the module's root and keeps everything it has. It gains its submodules
(`pub mod args; pub mod out; pub mod table;` and the nine rooms as `mod history;` and so on) and
two small changes, given below.

**1. `src/cli/table.rs`:**

```rust
/// A command of the table: `m-flasher NAME …`.
pub struct Command {
    /// The word after `m-flasher`.
    pub name: &'static str,
    /// One line for `m-flasher --help`. Empty: not listed there.
    pub summary: &'static str,
    /// What `m-flasher NAME --help` prints.
    pub usage: &'static str,
    pub run: fn(&mut Args, &mut Out) -> Result<(), Error>,
}

/// Every command of the table: each room's, in the order of the lanes.
pub const ROOMS: [&[Command]; 9] = [
    super::history::COMMANDS, super::cart::COMMANDS, super::hub::COMMANDS,
    super::preflight::COMMANDS, super::twin::COMMANDS, super::watch::COMMANDS,
    super::mcp::COMMANDS, super::paper::COMMANDS, super::kiosk::COMMANDS,
];
/// Today's commands, which `cli::main` reads itself.
pub const OLD: [&str; 9] =
    ["find", "download-mode", "restart", "info", "backup", "restore", "firmware", "bootloader", "run-ram"];

pub fn find(name: &str) -> Option<&'static Command>;
/// The lines `m-flasher --help` adds for the table; empty when no command has a summary.
pub fn help() -> String;
/// Runs the table's command if the first argument names one. None: it does not, and the caller
/// goes on as before.
pub fn dispatch(args: &[String]) -> Option<i32>;
/// Runs one command with what follows its name: 0 or the code of `Out::set_exit`, or 1 after
/// `out.fail`.
pub fn run_command(cmd: &Command, rest: Vec<String>, out: &mut Out) -> i32;
```

- **Only the first argument chooses.** `m-flasher history --json` runs the table's `history`.
  `m-flasher --yes history` and every other line go to `cli::main` exactly as today.
- `run_command`: makes `Args::new(rest, cmd.usage)`. If `--help` or `-h` is among them it prints
  `cmd.usage` to standard output and returns 0. If `--json` is among them it takes it out and
  calls `out.set_json(true)`. Then it calls `cmd.run`; `Ok` gives the code of `Out::set_exit`,
  0 if none was set; `Err(e)` goes to `out.fail(&e)` and gives 1. Each command calls `args.done()` itself, before it acts.
- `help()`, when at least one command has a summary:

  ```text
         more commands (`m-flasher COMMAND --help` for each):
           history     the snapshots kept of a unit
  ```

  (the first line indented 7 spaces as `USAGE`'s `options:` line is, each command by 9, the name
  padded to 12 columns). To keep them testable with a table of the test's own, `find` and `help`
  are thin wrappers over `find_in(table: &[&[Command]], name)` and `help_of(table)`.
- An empty room is `pub const COMMANDS: &[Command] = &[];`: it adds no command and no help line,
  so `m-flasher history` answers as any unknown word does today.

**2. `src/cli/args.rs`:**

```rust
/// What follows a command's name. Take the options first, then the plain arguments, then `done`.
pub struct Args { /* the arguments left, and the command's usage text */ }
impl Args {
    pub fn new(rest: Vec<String>, usage: &'static str) -> Args;
    /// Takes every `name` out; true if there was one.
    pub fn flag(&mut self, name: &str) -> bool;
    /// Takes `name VALUE` out.
    pub fn value(&mut self, name: &str) -> Result<Option<String>, Error>;
    /// Takes every `name VALUE` out, in order.
    pub fn values(&mut self, name: &str) -> Result<Vec<String>, Error>;
    /// Takes out the first argument left that does not start with `-`.
    pub fn next(&mut self) -> Option<String>;
    /// As `next`; `what` says what is missing ("a snapshot's id").
    pub fn need(&mut self, what: &str) -> Result<String, Error>;
    /// Takes out every argument left, in order, for a command that reads them itself.
    pub fn rest(&mut self) -> Vec<String>;
    /// Refuses whatever is left.
    pub fn done(&mut self) -> Result<(), Error>;
}
```

Its refusals are `Error::Refused` with the usage text on a new line after them, as `cli::main`
does with `USAGE`: `NAME needs a value`, `NAME is given more than once` (from `value`),
`missing WHAT`, `unknown option X` (a leftover starting with `-`), `unexpected argument "X"`.

**3. `src/cli/out.rs`:**

```rust
/// A JSON value, written by hand as the backup's .json is (no crate).
#[derive(Debug, Clone, PartialEq)]
pub enum Json {
    Null, Bool(bool), Int(i64), Str(String), List(Vec<Json>),
    /// Keys in the order given.
    Map(Vec<(String, Json)>),
}
impl Json {
    pub fn str(s: impl Into<String>) -> Json;
    pub fn list(items: impl IntoIterator<Item = Json>) -> Json;
    pub fn map<const N: usize>(pairs: [(&str, Json); N]) -> Json;
}
// Display: one line, no spaces. In a string `"` and `\` are escaped, `\n`, `\r` and `\t` are
// written so, every other character below 0x20 as \u00XX, everything else as it is.

/// Where a command of the table writes. Two forms: for a person, and with --json for a program.
pub struct Out { /* json: bool, and the tests' capture */ }
impl Out {
    pub fn new(json: bool) -> Out;
    /// For tests: nothing reaches the terminal, `lines` has it.
    pub fn captured(json: bool) -> Out;
    pub fn json(&self) -> bool;
    pub fn set_json(&mut self, json: bool);
    /// A line for a person, on standard output. With --json: nothing.
    pub fn say(&mut self, line: impl AsRef<str>);
    /// A line beside the result (progress, a warning), on standard error in both forms.
    pub fn note(&mut self, line: impl AsRef<str>);
    /// With --json: the value as one line on standard output, flushed. Without: nothing.
    pub fn emit(&mut self, value: &Json);
    /// An error: on standard error as `cli::run` prints it ("Refused: …", or the error's own
    /// text); with --json also `{"ok":false,"kind":"refused","error":"…"}` on standard output
    /// (kind: refused, usb or io).
    pub fn fail(&mut self, e: &Error);
    /// The code `run_command` returns when the command returns `Ok`.
    pub fn set_exit(&mut self, code: i32);
    /// What was captured: ("out" or "err", the line).
    pub fn lines(&self) -> &[(&'static str, String)];
}
```

The `--json` form, for every command of the table: standard output carries only JSON, one value
a line, each an object; a command that reports once emits one line, one that runs on (watch,
kiosk) one line an event. Everything for a person is on standard error. The exit code is 0 or
what `set_exit` gave, or 1 after `fail`.

**4. The rooms.** Nine files, `src/cli/history.rs`, `cart.rs`, `hub.rs`, `preflight.rs`,
`twin.rs`, `watch.rs`, `mcp.rs`, `paper.rs`, `kiosk.rs`, each:

```rust
//! The `history` commands (lane T). Empty until that lane is built: docs/roadmap/seams.md.

use super::table::Command;

pub const COMMANDS: &[Command] = &[];
```

**5. The two changes in `src/cli.rs`.**
- `run`: before `main` is called, `table::dispatch(&args)`; if it gives a code, that is the code
  (F3's `settle` still runs after it, for both paths).
- `main`, the `-h`/`--help` arm: after the `println!` that is there, and only when it printed
  `USAGE`, `print!("{}", table::help());`. With every room empty this prints nothing.

`table.rs`, `args.rs` and `out.rs` start with `#![allow(dead_code)]` and a comment that the
seam's whole surface is kept whether or not a lane uses each piece yet.

### Files
- Added: `src/cli/table.rs`, `src/cli/args.rs`, `src/cli/out.rs`, and the nine room files.
- Changed: `src/cli.rs` (the `mod` lines, `run`, one statement in `main`'s help arm, one line in
  its module comment naming the table).
- Not touched: every other line of `src/cli.rs` (`USAGE`, `main`'s loop and commands, `RamJob`,
  `confirm_and_apply`); `src/main.rs`; `src/ops.rs`; `Cargo.toml`.

### Tests first
In `src/cli/table.rs`. **No test may reach a unit:** `cli::main` and `cli::run` are called only
with the argument lists named here, each of which returns before `find_devices`, `pick_device`,
`download_mode` or `restart` is reached. Never `find`, `download-mode`, `restart`, or a command
with valid arguments.

Written first, and passing before `src/cli.rs` is changed (they pin today's behaviour):
- `old_refusals_are_word_for_word`: `main` of `["nonsense"]` is `Refused(USAGE)`; of `["--bogus"]`
  is `unknown option --bogus` and `USAGE`; of `["info", "--restart"]`, `["info",
  "--keep-bootloader"]`, `["info", "--port", "x"]` and `["info", "--addr", "1"]` each the "is for"
  refusal `main` has; of `["--device"]` is `--device needs a value` and `USAGE`; of `["firmware",
  "--with-bootloader"]` the "was removed" text; of `["run-ram"]` is `Refused(RUN_RAM_HELP)`.
- `old_help_and_version_still_answer`: `main` of `["--help"]`, `["run-ram", "--help"]` and
  `["--version"]` is `Ok`.

Then, with a table of the test's own holding one command `sample` (it takes `--loud` and a name,
calls `done`, then `say`s the name and `emit`s `{"name":…,"loud":…}`):
- `only_the_first_word_chooses_a_table_command`: `find_in` finds `sample`; `["--loud", "sample"]`
  is not dispatched.
- `an_empty_room_adds_nothing`: with a table of empty rooms nothing is found and `help_of` is
  empty.
- `a_command_runs_in_both_forms`: without `--json` the captured output is the name on "out"; with
  `--json` it is the one JSON line and nothing else on "out".
- `a_failing_command_gives_1_and_says_so_as_json`: `sample` with no name gives 1; with `--json`
  "out" has `{"ok":false,"kind":"refused","error":"missing a name…"}` and "err" has the
  `Refused:` line.
- `an_exit_code_set_by_a_command_is_returned_on_ok`: a command that calls `set_exit(3)` and
  returns `Ok` gives 3; one that then returns `Err` gives 1.
- `help_for_a_command_prints_its_usage_and_runs_nothing`.
- `help_lists_only_commands_with_a_summary`.
- `table_names_are_unique_and_shadow_no_old_command`: over the real `ROOMS`: no name twice, none
  in `OLD`, none starting with `-`. (This test stays true as lanes fill their rooms. No test
  here says a real room is empty.)

In `src/cli/args.rs`:
- `options_are_taken_out_and_the_rest_is_refused`: `flag`, `value`, `values`, `next`, `need`,
  `rest` and `done`, with each refusal word for word and the usage text after it.

In `src/cli/out.rs`:
- `json_is_one_line_with_everything_escaped`: a quote, a backslash, a newline, a tab, the
  character 0x01 and a non-ASCII letter in a string; a nested list and map; keys in the order
  given.

### Done when
- The tests above pass and `cargo test --release` is green with no new warning.
- The diff of `src/cli.rs` is the `mod` lines, `run`, and the one statement in the help arm.
- `crate::cli::RamJob` and `crate::cli::default_backup_dir` are still where they were.

### Not in this task
Moving today's commands into files of their own (they stay in `cli::main`). Any real command
(the lanes). Opening a unit from a command of the table (F6). A JSON form for today's commands.

### Hardware check
`m-flasher --help`, `m-flasher --version`, `m-flasher find` and `m-flasher info` print exactly
what 0.13.0 printed (apart from nothing: the history is silent when it works).

## Task F5: The pages seam

### Goal
The window gains pages beside today's panel. The panel is the first page and draws exactly as
before; while every room is empty there is no tab strip and the window is 0.13.0's to the pixel.
Each new page lives in its own file under `src/ui/`, is found through one list, and gets the
controller's snapshot, the controller and the painter. A page can ask for work on the unit in a
background thread and can offer a write only through the same review and the same `confirm` as
the panel. No later lane edits `App::ui`.

### Read first
- `docs/roadmap/SPEC.md` (rules 1, 2 and 5) and `docs/roadmap/tasks/README.md`.
- `src/ui.rs`, all of it. In particular: `App` and `App::new`; `App::ui` (in `impl eframe::App`):
  its head down to `let active = …`, the `button` and `key_button` closures, the `// ----
  background ----` block, and its last seven lines (the fonts); `prompt`; `App::dialogs` (the
  `Dialog::Review` arm, the key code `2 => ctl.confirm()`); `App::picker_opened`; `Board` and
  `Painter`; `accessible_control`, `accessible_key`, `accessible_text`, `accessible_radio_group`,
  `ControlState`, `key`; and `mod accessibility_tests` (how a frame is run and its AccessKit
  nodes read in a test).
- `src/ui/graphics.rs`: it builds `App::new(cc)` and uses `app.ctl`.
- `src/controller.rs`, all of it. In particular: `type Unit`, `Shared`, `DeviceView` and
  `device_view`, `Controller::idle` and `new` (`new` starts the scanner, which looks for real
  units: a test never calls it), `with`, `work`, `work_if`, `choose`, `replan_now` (its last
  statement is `match result { … }`, which shows a plan or a refusal), `replan`, `confirm` (it
  writes `self.plan` only if no choice was made since it was planned and no file dialog is
  open), `drop_unit`, `pick_file_with` and `PickerClaim`, and `mod picker_tests`.
- `src/wordmark.rs`: `draw`. `src/fonts.rs`: `Fonts::install`.

A page file is a child module of `ui`, so it can use every private item of `src/ui.rs` as
`super::…`: `Painter`, `Board`, the colours, `key`, `led`, `checkbox`, the `accessible_*`
functions. Nothing in `src/ui.rs` needs to become public and nothing moves out of it.

### Behaviour

**1. `src/ui/pages.rs`:**

```rust
/// Height of the tab strip above the board, in board units.
pub(super) const STRIP: f32 = 44.0;
/// Where a page draws, in board units: x, y, width, height (below the header's rule).
pub(super) const CONTENT: (f32, f32, f32, f32) = (36.0, 142.0, 1464.0, 854.0);

/// What a page is given each frame.
pub(super) struct PageCtx<'a> {
    /// What the controller shows, copied for this frame.
    pub st: &'a Shared,
    pub ctl: &'a Controller,
    /// Board coordinates and text, as the panel draws.
    pub p: &'a Painter<'a>,
    /// The window, as the parent of a file dialog. None in tests.
    pub frame: Option<&'a eframe::Frame>,
    /// A dialog or an alert is up: controls are passed `exposed: !modal`.
    pub modal: bool,
    /// Clicks are allowed: no dialog, no work on the unit, no file dialog open.
    pub active: bool,
    /// Set to open the review of the plan this page made with `Controller::plan_custom`.
    pub review: bool,
    /// Set to the id of the key that opened a file dialog: focus goes back to it.
    pub picker: Option<egui::Id>,
}

/// A page of the window beside the panel. One value lives as long as the window.
pub(super) trait Page {
    /// The tab's text: upper case, at most 10 letters ("HISTORY").
    fn tab(&self) -> &'static str;
    /// The page's name, for the header and for assistive technology ("History").
    fn name(&self) -> &'static str;
    /// Draws the page inside CONTENT and turns clicks into controller calls.
    fn draw(&mut self, ui: &mut egui::Ui, cx: &mut PageCtx<'_>);
    /// Whether the page shows a write as it runs. False: the window shows the panel for it.
    fn shows_writes(&self) -> bool { false }
}

/// The pages of the window: the panel (page 0, drawn by `App::ui`) and the rooms that are filled.
pub(super) struct Pages { /* rooms: Vec<Box<dyn Page>>, current: usize */ }
impl Pages {
    /// From the list: every room that gives a page, in the order of the lanes.
    pub(super) fn new(ctl: &Controller) -> Pages;
    /// For tests: these pages.
    pub(super) fn of(rooms: Vec<Box<dyn Page>>) -> Pages;
    /// 0.0 with no rooms, else STRIP.
    pub(super) fn strip_height(&self) -> f32;
    pub(super) fn on_panel(&self) -> bool;
    /// Makes page `i` the current one (0: the panel); a plan a page made is dropped.
    pub(super) fn select(&mut self, i: usize, ctl: &Controller);
    /// A write runs: back to the panel, unless the current page shows writes.
    pub(super) fn writing(&mut self);
    /// Draws the tabs above the board and switches on a click. Nothing with no rooms.
    pub(super) fn strip(&mut self, ui: &egui::Ui, p: &Painter, ctl: &Controller, modal: bool);
    /// Draws the header and the current room's page. Not called on the panel.
    pub(super) fn draw(&mut self, ui: &mut egui::Ui, cx: &mut PageCtx<'_>);
}
```

The one list, in `Pages::new`:

```rust
    [super::history::page, super::cart::page, super::hub::page, super::preflight::page,
     super::twin::page, super::watch::page, super::mcp::page, super::paper::page,
     super::kiosk::page].into_iter().filter_map(|room| room(ctl)).collect()
```

- **The strip** is drawn in board coordinates above the board, y from `-STRIP` to 0, so it scales
  with the board. Tabs start at x 38: `PANEL` first, then each room's `tab()`. A tab is its text
  in `"tech"` 16 with letter spacing 2.0, centred on y -22; its rectangle is the text's width
  plus 28 wide and from y -37 to -7; 8 between tabs. The current tab is `MINT` with a bar under
  it (`board.r(x, -9.0, w, 2.0)`, `MINT`); the others are `hex(0xa9d8e6)` (the colour of BACKUPS
  and ABOUT); one under the pointer and enabled gets the fill `hex(0x312a26)`. A rule
  `p.hline(36.0, 1500.0, -2.0, LAVLINE)` closes it.
- **Its controls** follow the MIDI port list in `App::dialogs`: one `accessible_radio_group` over
  the strip named `Pages` (hidden with `set_hidden` while `modal`), a child `Ui` with
  `accessibility_parent`, and each tab an `accessible_control` with `Role::RadioButton`, the label
  `Panel` or the page's `name()`, `ControlState { enabled: !modal, exposed: !modal }` and
  `Some(is current)`. A click calls `select`.
- **`select`** on a change of page calls `ctl.drop_custom()` (below).
- **The header**, drawn by `Pages::draw` before the page: the wordmark where the panel has it
  (`crate::wordmark::draw` at `board.p(40.0, 116.0)`, size `72.0 * s`, `MINT`), the page's
  `name()` in upper case at (38 + the wordmark's width + 24, 84) in `"tech"` 21, `LAV`, spacing
  2.4, and the rule `p.hline(36.0, 1500.0, 128.0, LAVLINE)`. The window's background is drawn by
  `App::ui` for every page (below).
- **A room** is a file `src/ui/history.rs` (and `cart`, `hub`, `preflight`, `twin`, `watch`,
  `mcp`, `paper`, `kiosk`):

  ```rust
  //! The history page (lane T). Empty until that lane is built: docs/roadmap/seams.md.

  use super::pages::Page;
  use crate::controller::Controller;

  /// None: the room is empty and the window shows no tab for it.
  pub(super) fn page(_ctl: &Controller) -> Option<Box<dyn Page>> {
      None
  }
  ```

**2. `src/ui.rs`**, every change:
- `mod pages;` and the nine room `mod` lines beside `mod graphics;`.
- `App` gains `pages: pages::Pages`, made in `App::new` from the controller
  (`let ctl = Controller::new(…); let pages = pages::Pages::new(&ctl);`).
- A new function, and `App::ui` uses it in place of its two lines that compute `s` and `board`
  (then `let s = board.s;`):

  ```rust
  /// The board in the window: centred and as large as fits, below a strip of `strip` board units.
  fn board_for(screen: Rect, strip: f32) -> Board {
      let s = (screen.width() / W).min(screen.height() / (H + strip));
      Board { s, o: screen.center() - vec2(W * s, (H + strip) * s) / 2.0 + vec2(0.0, strip * s) }
  }
  ```

  With `strip` 0.0 this is today's board exactly.
- The last seven lines of `App::ui` (from `let mut fonts = fonts;` to `self.fonts = fonts;`)
  become a method `fn keep_fonts(&mut self, ctx: &egui::Context, fonts: crate::fonts::Fonts,
  missing: RefCell<Vec<char>>)`, called there. This is the one move in the file.
- A new block in `App::ui`, after the `// ---- background ----` block and before `// ----
  masthead ----`:

  ```rust
        // ---- pages ----
        if st.phase == Phase::Working {
            self.pages.writing();
        }
        self.pages.strip(ui, &p, &self.ctl, modal);
        if !self.pages.on_panel() {
            self.selected_operation = None;
            let line = prompt(&st);
            let mut cx = pages::PageCtx { st: &st, ctl: &self.ctl, p: &p, frame: Some(&*frame),
                                          modal, active, review: false, picker: None };
            self.pages.draw(ui, &mut cx);
            let (review, picker) = (cx.review, cx.picker);
            if let Some(id) = picker {
                self.picker_opened(ui, id);
            }
            if review && st.custom.is_some() && self.dialog == Dialog::None {
                self.dialog = Dialog::Review;
            }
            self.dialogs(ui, &p, &st, &line);
            self.keep_fonts(&ctx, fonts, missing);
            return;
        }
  ```

  (If the borrow of `ui` by the `button` and `key_button` closures stands in the way, define
  those two closures after this block instead: no other line moves.)
- `prompt`, in its `PlanKind::Write` arm, one line after `what` is computed:
  `let what = s.custom.clone().unwrap_or(what);`.
- The panel's primary key, one condition added: `ready` is also `&& st.custom.is_none()`. A plan
  a page made is never offered under REVIEW & FLASH.

Nothing else in the panel's drawing, `flash_map` or `dialogs` changes. The review a page opens is
`Dialog::Review` as it is: it shows `st.plan` and writes through `ctl.confirm()`.

**3. `src/controller.rs`**, what a page asks of the controller:

```rust
pub type Unit = Session<Connection<Device>>;      // was private

pub struct Shared { …
    /// The line for a plan a page made (`plan_custom`), while that plan is the one shown.
    pub custom: Option<String>,
}
pub struct DeviceView { …
    /// The flash chip's unique ID, if the loader gives one.
    pub unit_id: Option<String>,
    /// The board's key ("fm1", "smk37"), if identified or chosen.
    pub board: Option<&'static str>,
    pub flash_id: u32,
}

impl Controller {
    /// No scanner is started: the tests' controller.
    pub(crate) fn idle(ctx: egui::Context) -> Controller;                 // was private
    /// Run f in a thread unless something is running; errors become alerts.
    pub fn work(&self, name: &'static str,
                f: impl FnOnce(&Controller) -> Result<(), Error> + Send + 'static);   // was private
    /// The connected unit, to read. Only from a `work` closure: during a write the unit is
    /// locked for the whole write, and a call from the window's thread would stop the window.
    pub fn with_unit<R>(&self, f: impl FnOnce(Option<&Unit>) -> R) -> R;
    /// Plans a page's own change on the connected unit in a background thread. The plan, or its
    /// refusal, is shown as any other and written only by `confirm`, after the review. `what` is
    /// the LCD's and the review's line for it ("ROLL BACK TO 20261222-133052").
    /// `after`, if given, is kept with the plan and run by `confirm` once `apply` returns `Ok`.
    pub fn plan_custom(&self, what: String,
                       f: impl FnOnce(&Unit) -> Result<Plan, Error> + Send + 'static,
                       after: Option<Box<dyn FnOnce(&Unit, &Controller) + Send>>);
    /// Forgets a plan made by `plan_custom` (its page was left): the selected operation is
    /// planned again. Nothing while work is running.
    pub fn drop_custom(&self);
    /// Opens a file dialog of a page's own in a thread, under the same claim as the panel's:
    /// one dialog at a time, none during work, and no write while one is open. `then` gets the
    /// file, if one was chosen, before the claim is given back.
    pub fn pick_with<T: Send + 'static>(&self, open: impl FnOnce() -> Option<T> + Send + 'static,
                     then: impl FnOnce(&Controller, T) + Send + 'static);
    /// Shows an alert, as a failed work does.
    pub fn alert(&self, kind: AlertKind, text: String);
    /// Asks for a repaint (a page's own thread changed what the page shows).
    pub fn repaint(&self);
}
```

- **`publish`**: the `match result { … }` that ends `replan_now` moves, unchanged, into a private
  method `fn publish(&self, custom: Option<String>, result: Result<Plan, Error>)`, which also
  sets `s.custom = custom` where it sets `s.plan`. `replan_now` ends with `self.publish(None,
  result)`. This is the one move in the file.
- **`plan_custom`** is a `work("planning", …)` that: sets the phase from Done to Ready as
  `replan` does; if the mode is `Mode::Backup` sets it to `Mode::Restore` (while the mode is
  Backup the window shows a write as a backup being saved); stores `choices` into `planned` under
  the `shared` lock, as `replan_now` does; calls `f` with the unit locked, or gives
  `Error::Refused("no unit connected")` without calling `f` when there is none; and ends with
  `publish(Some(what), result)`. So `confirm`'s rule holds for it unchanged: a choice made after
  the plan means it is not written.
- **`after`**: kept in a field of the controller beside the plan, set by `plan_custom` once its
  plan is published. `confirm` takes it and runs it when its `apply` returned `Ok`, with the unit
  still locked (so it never calls `with_unit`). A failed write keeps it, as it keeps the plan.
  `publish` of another plan, `drop_custom` and `drop_unit` drop it unrun. This is the one change
  to `confirm`.
- **`drop_custom`**: if `custom` is set and nothing is busy, it clears `custom`, the plan (both
  the controller's and the one shown) and the marks, counts a choice, and calls `replan`.
- **`pick_with`** takes the claim exactly as `pick_file_with` does (under `with`, refused when
  busy or when a dialog is open), runs `open` in a thread holding a `PickerClaim`, calls `then`
  if a value came back (one file, or several), and gives the claim back as `pick_file_with` does.
- `Shared::custom` is `None` in `Controller::idle` and cleared in `drop_unit`. `device_view`
  fills the three new fields from `u.unit_id`, `u.board()` and `u.dev.flash_id()`.
- `with_unit`, `plan_custom`, `drop_custom`, `pick_with`, `alert` and `repaint` each carry
  `#[allow(dead_code)]` with the comment `// for the pages: src/ui/pages.rs`, where nothing calls
  them yet. `src/ui/pages.rs` starts with `#![allow(dead_code)]` and the same kind of comment.

A page never gets `&mut Unit`: `Session::apply` needs it, so the only way from a page to a write
is `plan_custom`, the review, and `confirm`.

### Files
- Added: `src/ui/pages.rs` and the nine room files under `src/ui/`.
- Changed: `src/ui.rs` (as listed, about 45 lines); `src/controller.rs` (as listed).
- Not touched: `src/ui/graphics.rs`; `mod accessibility_tests` and `mod picker_tests` (new tests
  go in new test modules); `work_if`, `scan_loop` and `connect_now` in
  `src/controller.rs`, and `confirm` but for running `after`; `src/ops.rs`; `src/cli.rs`; `Cargo.toml`.

### Tests first
Tests build a controller with `Controller::idle(egui::Context::default())`, never `new`. A frame
is run as `mod accessibility_tests` does (`context.run_ui`); before the first frame the fonts are
installed on the context (`crate::fonts::Fonts::default().install(&context)`), or text in
`"tech"` has no font.

In `src/ui.rs`, a new `mod pages_tests`:
- `with_no_strip_the_board_is_where_it_was`: for windows of 1280 x 853, 900 x 600, 1920 x 1200
  and 700 x 1400, `board_for(screen, 0.0)` has exactly the `s` and `o` of today's two lines.
- `the_strip_takes_its_room_above_the_board`: with `STRIP`, the board's top is `STRIP * s` below
  where the strip starts, and the board with the strip fits in the window.
- `a_custom_plan_says_what_it_is_on_the_lcd`: a `Shared` with a device, a ready write plan and
  `custom: Some("ROLL BACK")` gives a `prompt` that starts `ROLL BACK`; with `custom: None` it is
  today's line.

In `src/ui/pages.rs`, with a page of the test's own (`Sample`: tab `SAMPLE`, name `Sample page`,
and a button `Do it` in `CONTENT` that sets `cx.review`):
- `with_no_rooms_there_is_no_strip`: `strip_height()` is 0.0, `on_panel()` is true, and a frame
  that calls `strip` exports no node named `Pages` or `Panel`.
- `tabs_are_radio_buttons_in_a_group`: with one room, the nodes `Panel` and `Sample page` are
  `RadioButton`s under a `RadioGroup` named `Pages`, the current one toggled.
- `a_click_on_a_tab_shows_its_page`: a primary click at the centre of the `SAMPLE` tab (pressed
  in one frame, released in the next) makes it current; `draw` then exports `Do it`.
- `tabs_are_hidden_under_a_dialog`: with `modal` true the tabs are hidden nodes and a click does
  not switch.
- `a_write_brings_the_panel_back`: on `Sample`, `writing()` makes the panel current; with a page
  whose `shows_writes` is true it does not.

In `src/controller.rs`, a new `mod seam_tests`:
- `a_published_plan_is_shown_with_its_line`: `publish(Some("ROLL BACK".into()), Ok(plan))` with a
  one-sector `Plan::new` gives a snapshot whose plan is a ready write of 1 sector, one mark, and
  `custom` set; `publish(None, Err(Refused))` gives a refused plan, the alert, and no `custom`.
- `a_custom_plan_without_a_unit_is_refused_and_f_is_not_called`.
- `a_dropped_custom_plan_drops_its_after_unrun`: a hook put in the controller's field is dropped
  without running by `drop_custom()`, and by `publish(None, ..)`.
- `a_dropped_custom_plan_is_gone`: after `publish(Some(..), Ok(plan))`, `drop_custom()` leaves no
  plan, no marks and no `custom`, and `confirm()` then writes nothing.
- `a_pages_file_dialog_takes_the_same_claim`: while `pick_with`'s `open` waits, `snapshot()` shows
  `picking`, a second `pick_with` and a `pick_file_with` do not open; after it returns a path,
  `then` got it and the claim is back.
- `a_pages_file_dialog_does_not_open_during_work`.

### Done when
- The tests above pass; every test of `mod accessibility_tests` and `mod picker_tests` passes
  unchanged; `cargo test --release` is green with no new warning.
- At this task's end every room's `page` returns None, so the window has no strip.
- In the diff of `src/ui.rs`, between `// ---- masthead ----` and `// ---- flash map ----` the
  only changed line is the one in `ready`.

### Not in this task
Any real page (the lanes). The pre-flight report in the review (lane V changes the
`Dialog::Review` arm; no other lane does). A new size for the window. Moving the drawing helpers
out of `src/ui.rs`.

### Hardware check
With a unit and without: the window looks and behaves as 0.13.0 (no tab strip). Tab through it
with the keyboard and with a screen reader: the order and the names are as before. Do one write
through REVIEW & FLASH: the review, the progress and the DONE alert are as before.

## Task F6: A command's way to a unit, seams.md and the crates

### Goal
A command of the table opens a unit and writes a plan through one pair of functions, so every new
command records the history and asks before writing in the same way. `docs/roadmap/seams.md`
tells a lane how to fill its room, with an example that was compiled. `Cargo.toml` has every
crate the lanes named, so no lane edits it. After this task the lanes start.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/tasks/README.md`, and `docs/roadmap/crates.md` (written
  by the coordinator from the planners' lists; if it is not there, do parts 1 and 2 and report
  that part 3 waits for it: do not guess a crate).
- `src/cli.rs`: `main` from `pick_device` to `s.show_on_unit()` (what the old commands do before
  they act), `pick_device`, `progress`, `confirm_and_apply`, `restart`.
- `src/cli/table.rs`, `src/cli/args.rs`, `src/cli/out.rs` and a room, `src/cli/history.rs` (F4).
- `src/store.rs`: `Recorder::standard`, `Store`, `Snapshot`, `settle` (F1 to F3).
- `src/ops.rs`: `Session::record`, `Session::apply`, `Plan` (`runs`, `describe`),
  `board_from_key`, and in `apply` how the unit's own screen picks its line from the plan's title.
- `src/ui/pages.rs` and a room, `src/ui/history.rs`; `src/controller.rs`: `work`, `with_unit`,
  `plan_custom`, `drop_custom`, `pick_with`, `alert`, `repaint`, `publish`, `Controller::idle`
  (F5).
- `src/paths.rs` (F1). `src/tests.rs`: the helpers F1 made `pub(crate)`.
- `Cargo.toml`, and `docs/development.md` (its Source table).

### Behaviour

**1. `src/cli/unit.rs`** (listed in `src/cli.rs` as `pub mod unit;`, the one line changed there):

```rust
/// The options every command that opens a unit shares, as the old commands have them.
pub struct UnitOptions {
    pub device: Option<String>,   // --device PATH
    pub board: Option<String>,    // --board fm1|smk37
    pub backup_dir: PathBuf,      // --backup-dir DIR, else default_backup_dir()
    pub yes: bool,                // --yes
}
impl UnitOptions {
    pub fn take(args: &mut Args) -> Result<UnitOptions, Error>;
}

/// Finds the unit, starts the loader, reads and checks the flash, then `attach`es: what the old
/// commands do before they act. Returns the unit's path too (for `restart`).
pub fn open_unit(o: &UnitOptions, out: &mut Out)
    -> Result<(String, Session<Connection<Device>>), Error>;

/// Sets the model if one was given, attaches the history, records the first read and shows our
/// screen on the unit.
pub fn attach<F: Flash>(s: &mut Session<F>, board: Option<&str>,
                        recorder: Option<crate::store::Recorder>) -> Result<(), Error>;

/// Shows the plan and asks for `word`, which `yes` answers. True: write it. Writes nothing.
pub fn ask_plan<F: Flash>(s: &Session<F>, plan: &Plan, word: &str, yes: bool, out: &mut Out)
    -> Result<bool, Error>;

/// `ask_plan` with the word `yes`, then `Session::apply`. False: declined.
pub fn apply_plan<F: Flash>(s: &mut Session<F>, plan: &Plan, yes: bool, out: &mut Out)
    -> Result<bool, Error>;

/// {"event":"plan","title":…,"sectors":N,"kib":N*4,"runs":[[start,end],…],"notes":[…],"warnings":[…]}
pub fn plan_json(plan: &Plan) -> Json;
```

- `open_unit`: `super::pick_device(o.device.clone())`, `out.note("Connecting to PATH")`,
  `Connection::start` and `Session::open` with the loader's lines to `out.note` and
  `super::progress` as the progress, the note about USB transfers sent again as `main` words it,
  then `attach(&mut s, o.board.as_deref(), Recorder::standard(|m| eprintln!("{m}")))`. It is the
  only function of this task that reaches a unit, and no test calls it.
- `attach`: an unknown `--board` is `Refused("unknown board X")` as in `main`; then
  `s.recorder = recorder; s.record("first read"); s.show_on_unit();`.
- `ask_plan` without `--json` prints what `super::confirm_and_apply` prints before its write, in
  the same words: the plan, its warnings, then, when the plan has sectors and `yes` is false,
  `Type "{word}" to write: `; any other answer prints `Nothing written.` and gives false. A plan
  with no sectors gives true and asks nothing. A caller whose question `--yes` must not answer
  passes `yes` false. With `--json`: without `yes` it is `Refused("with --json a write needs
  --yes: there is no one to ask")` before anything else; else it emits `plan_json(plan)` and
  gives true.
- `apply_plan` calls `ask_plan` with `"yes"`; when that is true and the plan has sectors it calls
  `s.apply`, with the progress line of `confirm_and_apply`, or with `--json` with the log lines to
  `out.note`. It returns what `ask_plan` returned.
- `plan_json`: `runs` are `Plan::runs()` (end not included).
- `cli::main` is not changed: the old commands keep their own lines.

**2. `docs/roadmap/seams.md`**, for the planners and implementers of the lanes. Plain words, no
em dashes, every name checked against the code as it stands. Its sections:

1. **A room.** For a lane's name N: `src/N.rs` (its logic, with its tests), `src/cli/N.rs` (its
   commands), `src/ui/N.rs` (its page), and `DataDir::room("N")` for its files (`store()`,
   `cartridges()` and `hub()` are named already). A lane edits only its room. It does not edit
   `main.rs`, `src/cli.rs`, `src/cli/table.rs`, `src/ui.rs`, `src/ui/pages.rs`, `src/store.rs`,
   `src/paths.rs`, `src/tests.rs` or `Cargo.toml`. If it must touch another shared file, its
   brief names the function.
2. **The data folder.** `DataDir`, `MFLASHER_DATA`, and that paths are made here and folders are
   created by whoever writes, with `ops::create_dirs`.
3. **The store.** The layout, the manifest and the tag as text, the whole API with one line each,
   and the promises: a sector is kept once; a read checks every hash; a manifest is in place only
   after its sectors; `put` adds nothing when the unit's history already ends in the image;
   `prune` never drops a sector a kept snapshot names, never drops a pinned snapshot, and sweeps
   nothing when a manifest cannot be read; errors are `Io`, `Damaged` or `Refused` and nothing
   panics.
4. **The hook.** When a snapshot is taken (the first read; after each write that verified with
   nothing earlier incomplete), that it runs on its own thread and only says failures, `settle`,
   `MFLASHER_HISTORY=0`, and that a lane may call `Session::record` with a reason of its own.
5. **A command.** `Command`, the rule that the first word chooses, `Args` (options first, then
   plain arguments, then `done`, all before acting), `Out` and the `--json` form (only JSON on
   standard output, one object a line; people's text on standard error; exit code 0, 1, or what
   `set_exit` gave),
   `UnitOptions`, `open_unit`, `ask_plan`, `apply_plan`, `Args::rest`, `Out::set_exit`. A room
   may hold several commands.
6. **A page.** `Page`, `PageCtx`, `CONTENT`, that a page file uses `super::` for the painter, the
   colours and the `accessible_*` controls and passes `ControlState { enabled: cx.active,
   exposed: !cx.modal }`, that every control it draws is an accessible one, and how it works in
   the background: work on the unit through `Controller::work` and `with_unit` (never
   `with_unit` from `draw`); other work (disk, network) on a thread of its own that ends with
   `repaint`; its own state in an `Arc<Mutex<…>>` it owns; file dialogs through `pick_with`.
7. **A write.** From a command: a planner, then `apply_plan`. From a page: `plan_custom`, then
   `cx.review = true` when `st.custom` is its own line and `st.plan` is ready; the review and
   `confirm` are the panel's. A new kind of change is a function in the lane's own module, generic
   over `F: Flash`, that reads `Session`'s public fields and ends in `Plan::new`; it is not added
   to `src/ops.rs`. The unit's own screen picks its line from the title's first words
   (`Session::apply`): a title starts with `Install firmware` or `Restore`, or the unit says
   BOOTLOADER.
8. **Tests.** `FakeFlash`, `MockRom` and the helpers in `crate::tests`; temporary folders;
   `Controller::idle`, never `Controller::new`; never `cli::main` or `cli::run` with arguments
   that reach a unit; never `DataDir::standard()` to write. `Unit` in the controller is a real
   device, so logic is written generic over `F: Flash` and tested there, and the glue in a page
   is kept thin.
9. **While a write runs.** Release builds abort on a panic (`Cargo.toml`), so code that can run
   while a unit is written (a page's thread, a recorder, a download) does not `unwrap` what it
   did not make.
10. **The worked example.** The history room filled in the smallest way: a command `history`
    that lists a unit's snapshots as lines and as JSON (`Store::open`, `list`), and a page that
    lists them with a key that plans a rollback of the newest one (`work` and `with_unit` to
    read the unit's ID, a thread of its own for `Store::list`, `plan_custom` with a closure that
    reads the image with `Store::read` and calls `plan_restore`, then `cx.review`). The code is
    given in full for `src/cli/history.rs` and `src/ui/history.rs`. It was compiled: paste it
    into the two room files, run `cargo test --release`, then put the empty rooms back. The
    rooms stay empty in the commit: the example is lane T's to build properly.

Also add four rows to the Source table of `docs/development.md`: `src/paths.rs`, `src/store.rs`,
`src/cli/` and `src/ui/pages.rs`, one line each in the table's own style.

**3. The crates.** Add to `Cargo.toml` exactly the crates `docs/roadmap/crates.md` lists, each
with the version and features it gives and behind the cargo feature it names (optional
dependencies with `dep:` in `[features]`, as `usb = ["dep:rusb"]` is). Add no other crate, no
other feature, and change no existing line. `Cargo.lock` is updated by the build and is part of
the change. A crate that cannot be added as listed (the version does not exist, it does not build
on this system) is not replaced by another: leave it out and say so in the report.

Also from `crates.md`: each crate's licence is added to the notices the packages ship, where the
others are listed; the release binary's size is measured before and after and both figures are
written into `seams.md`; and `sigstore-verify` is kept only if it resolves and builds on the three
platforms of CI. If it does not, it is left out, `seams.md` says so, and H6 stays unbuilt.

### Files
- Added: `src/cli/unit.rs`, `docs/roadmap/seams.md`.
- Changed: `src/cli.rs` (one `mod` line), `docs/development.md` (four table rows), `Cargo.toml`
  and `Cargo.lock` (the crates), and the files that hold the licence notices the packages ship.
- Not touched: `cli::main`; the room files (they are empty in the commit); `src/ops.rs`;
  `src/controller.rs`; `src/ui.rs`; `.github/workflows/build.yml`.

### Tests first
In `src/cli/unit.rs`, with sessions from `crate::tests::fm1_session` and `Out::captured`:
- `the_shared_options_are_taken`: `--device`, `--board`, `--backup-dir` and `--yes` are read and
  taken out; without `--backup-dir` it is `default_backup_dir()`.
- `attach_records_the_first_read`: with a recorder on a temporary root, after `settle` the unit
  lists one snapshot with the reason `first read`.
- `an_unknown_board_is_refused_as_before`: `attach` with `Some("fm2")` is `unknown board fm2` and
  no recorder was attached.
- `with_json_a_write_needs_yes`: `apply_plan` with `--json` and without `yes` is refused word for
  word, and the fake flash is untouched.
- `a_plan_is_written_through_the_session_and_reported`: with `--json` and `yes`, the fake flash
  holds the target, the recovery backup exists, and "out" has one line, the plan's JSON, with
  the right count of sectors and its runs.
- `asking_writes_nothing`: `ask_plan` with `--json` and `yes` is true, and the fake flash is
  untouched.
- `nothing_to_write_writes_nothing`: a plan with no sectors emits its JSON and programs nothing.

### Done when
- The tests above pass and `cargo test --release` is green, with the crates added and with no
  new warning. `cargo build --release` succeeds with default features, and once with each new
  feature `crates.md` names.
- The notices name each new licence, and `seams.md` has the binary's size before and after.
- `seams.md` names nothing that is not in the code: every type, function and path in it was
  looked up. Its example compiled as written (say so in the report, with the command run).
- The room files are empty in the commit, as F4 and F5 left them.

### Not in this task
Any lane's feature. A change to the workflow so that it builds the new features (the
coordinator's ruling: see Questions). Moving the old commands onto `open_unit`.

### Hardware check
None for this task alone: `open_unit` first runs when a lane's command uses it. The first such
command's check covers it: it connects as `m-flasher info` does, and a snapshot is kept as after
`info`.

# Lane T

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
- `Store`: the open sector store. `Store::units()` gives the unit keys and
  `Store::list(unit_key)` a unit's snapshots, `Store::read(unit_key, id)` an image with every
  sector checked, `Store::put_at(image, &Origin, time)` keeps one.
- `Snapshot`: one manifest. This lane reads `id` (text), `unit_key`, `origin.unit` (`Option`, the
  16 hex digits `Session::unit_id` holds), `origin.model` (`Option`: a `Board::key`; none when
  the model was not known, shown as `unknown`), `origin.firmware` (the session's
  `analysis.firmware_text` at the time, so `partial` after an interrupted write),
  `origin.reason`, `time` (milliseconds since 1970, UTC), `sectors` (256 SHA-256 hashes, sector
  0 first), `image` (the SHA-256 of the whole image), `pinned`, `label` (empty for none).
- `origin.reason` is text and tells four kinds apart: the hook's first read (`first read`), the
  hook's write that verified (`after: ` and the plan's title), a backup file taken in (begins
  `imported: `, then the file name; the store's own `import` writes the same), and an image
  another lane keeps (begins `kept `, then that lane's text).

**Kinds.** In `src/history.rs`:
- `pub enum Kind { Read, Written, Import, Kept }` and `pub fn kind_of(s: &Snapshot) -> Kind`, the
  one function that reads the store's `origin.reason`.
- `pub fn is_state(s) -> bool`: `Read`, `Written` or `Import`. Only a state is a point of a
  unit's history. A kept image never is: another lane may keep an image that no unit ever held
  (boot area blank, say), and it must not become something to roll back to.
- `pub fn is_automatic(s) -> bool`: `Read` or `Written`.
- `pub fn is_partial(s) -> bool`: `s.origin.firmware == "partial"`, the word `Session::mark_partial`
  sets and a backup's `.json` then carries.
- `pub fn why_text(s) -> String`: `as read`, `after: {plan title}`, `backup {file name}`, or the
  kept image's own text.
- `pub fn short(id: &str) -> &str`: its first 8 characters (all of it when shorter).
- `pub fn secs(s: &Snapshot) -> u64`: the one place that turns the store's time into seconds
  (`time / 1000`).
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
  same image (equal `image`), oldest first. A unit read again unchanged is one point, not many.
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
  keeps the image as a kept image (`Kind::Kept`, reason `kept {why}`, the time now). Refuses `not a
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
  6. Else `Store::put_at` with reason `imported: {file name}` (`Kind::Import`), under that time
     in milliseconds: the point sits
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
The room is `src/cli/history.rs`. It declares `mod diff;` (`src/cli/history/diff.rs`) and its
`COMMANDS` holds `history` and `diff`. Each of the two files holds one function that takes the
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
- Added: `src/cli/history/diff.rs`.
- Changed: `src/cli/history.rs` (the room), `src/history.rs` (`clean_label`,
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
`src/cli/history/diff.rs` do not name `find_devices`, `Device`, `Connection` or `Session`: the two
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
pair.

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
  5. `s.plan_restore(&image, target.origin.unit.as_deref(), keep_bootloader)?`. Its refusals (another
     model), its allowed ranges, notes and warnings stand as they are. Nothing of it is removed.
  6. `plan.title = format!("Restore the unit as it was on {}", when(secs(target)))`. It must
     begin with `Restore`: `Session::apply` picks the unit's own screen text from the start of
     the title, and any other start shows BOOTLOADER on the unit.
  7. `facts(&image, target.origin.model.as_deref().unwrap_or("unknown"), &s.flash, board key or
     "unknown")`.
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

**The command** (`src/cli/history/rollback.rs`, declared in `src/cli/history.rs`; its `rollback`
goes into that file's `COMMANDS` beside `history` and `diff`).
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
- Added: `src/cli/history/rollback.rs`.
- Changed: `src/cli/history.rs` (`export`, `mod rollback;`, the entry in `COMMANDS`), `src/history.rs`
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
`src/cli/history/rollback.rs` name neither `erase` nor `program`. `Plan::new` is reached only through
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
and the unit can be put back to the point under the scrubber. The restore is the plan of
`plan_rollback`, handed to the window with `plan_custom`, shown in the review dialog and written
only from there.

### Read first
- `docs/roadmap/SPEC.md` (rules 1 and 2), `docs/roadmap/seams.md`: how a page asks the window
  for the review of the controller's plan, the lane's folder in the data folder.
- `src/controller.rs`: `Controller::plan_custom`, `set_keep_boot`, `confirm`, `Shared` (`custom`,
  `plan`, `keep_boot`, `busy`, `phase`, `backup_dir`), `PlanView`, `PlanKind`,
  `Controller::log`.
- `src/ui.rs` or its successor: `Dialog::Review` in `App::dialogs` (what the review shows and
  that only WRITE calls `confirm`), `PageCtx::review` (F5), the primary key and its
  bolt, `checkbox`, the file field of `file_row`, `accessible_readonly_text` (a real text control
  for a screen reader).
- `src/ui/history.rs` and `src/history/view.rs` from T5; `src/history/rollback.rs` (`facts`,
  `plan_rollback`) from T4; `src/history.rs` (`pin`, `label`, `clean_label`) from T3;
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
  - planning: `PLANNING…`, off;
  - else `REVIEW & RESTORE THIS POINT`, on when the page is live and `st.phase` is `Ready`.
- On a press the page calls `ctl.plan_custom(what, f, None)`, `what` being `ROLL BACK TO {id}`
  and `f` opening the store, loading the `History`, resolving the point's id and returning the
  `plan` of `plan_rollback(unit, &store, &history, target, keep_boot)`, `keep_boot` being
  `st.keep_boot` as it was at the press. The page remembers `what`.
- From then on, each frame (`pub fn after_asking(..) -> Next` in `src/history/view.rs`, with
  `pub enum Next { Wait, Review, Stop }`): while the controller is busy, wait. If `st.custom` is
  no longer the page's `what`, stop: the user chose something else, or the plan was refused (the
  controller has raised its alert). If the plan is a write that is ready, set `cx.review` and
  stop, so it is asked for once. A write with no sectors: stop.
- So what the user is shown and must confirm, in this order: on the page, the point (the
  display), what differs by region (the table), the bootloader line and the checkbox; then the
  review dialog as it is for any write: the line `ROLL BACK TO {id} · N SECTORS (K KiB) ·
  {range}`, `Restore the unit as it was on {when}: writes N sectors (K KiB): {ranges}`, `plan_restore`'s notes and
  warnings, the recovery backup line, `Do not unplug or switch off the unit while it writes.`,
  and the keys CANCEL and WRITE N SECTORS. Only WRITE N SECTORS writes, through
  `Controller::confirm`. The page has no write of its own and adds no way round the review.
- After the write the hook keeps the result, the session's snapshot id changes, and the page
  loads again with the scrubber at NOW.

### Files
- Changed: `src/ui/history.rs`, `src/history/view.rs` (`import_words`, `restore_key`,
  `after_asking`).
- Not touched: `src/ui.rs`, `src/controller.rs` (the page uses `plan_custom`, `set_keep_boot`,
  `log` and `snapshot` as they are), `src/ops.rs`, `src/store.rs`, the review dialog.

### Tests first
- `the_review_is_asked_for_only_for_the_pages_own_plan`: `after_asking` while busy, with another
  `custom`, with none, with a refused plan, with an empty plan and with a ready one.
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
unchanged.

### Hardware check
- FM-1, two points or more. Scrub to an earlier point, press REVIEW & RESTORE THIS POINT: the
  review opens and names ROLL BACK TO and the sector count. CANCEL: switched off and on, the unit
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

# Lane C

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

# Lane H

## Task H1: The catalogue: its model, its parser and what may be installed

### Goal
The hub's list as Rust values, read from a kept file with no network, and one function that
says for an entry and a unit whether it may be offered and why not.

### Read first
`docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`, `docs/roadmap/research/hub-catalogue.md` (the
format and the hub's rules: this brief leans on it line by line), `src/boards.rs` (`Analysis`,
how the installed firmware and the flash chip id are known, `flash_text`).

### Behaviour
- `src/hub.rs` (the room; submodules under `src/hub/` as seams.md allows): `Catalogue { updated:
  String, entries: Vec<Entry>, smk37: Vec<Smk37Link>, stock: Option<Stock> }` and `Entry` with
  the fields the research file lists as seen on every entry that this lane uses: `id`, `name`,
  `author`, `repo`, `ident`, `product`, `what`, `devices`, `kind` (string or array, kept as a
  list), `lic`, `version`, `date`, `size`, `sha256`, `release`, `tag`, `source`, `site`, `talk`,
  `beta`, `hid` (keyboard, mouse), `chip`, `loader`, `asset_pkg`, `provenance`.
- `Catalogue::parse(&[u8]) -> Result<Catalogue, HubError>` with `serde_json::Value`. Unknown
  keys are ignored. An entry with a missing or wrongly typed field this lane needs (`id`,
  `name`, `repo`, `sha256` of 64 hex, `size`) is dropped and counted in `Catalogue::skipped`;
  the list never fails as a whole for one bad entry. A file that is not a JSON object with a
  `firmwares` array is refused: "this is not the hub's list".
- `Entry::offer(&self, unit: Option<&UnitFacts>) -> Offer`, where `Offer` is `Install`,
  `LinkOnly(reason)` or `No(reason)`, decided in this order: not for an FM-1 (`devices` lacks
  `m-vave-fm-1`) gives `LinkOnly("not an FM-1 firmware")`; no `tag` gives `LinkOnly("its
  maker's release cannot be read by a program")`; `chip` not one of `new`, `old`, `any`, or
  `loader` not null or `mvave`, gives `No("the list says something of it this version does not
  know")`; `chip: "old"` on a unit whose flash id is `0xB36014` gives `No("made for the first
  FM-1s' flash chip; this unit has the newer one")`; a unit that is not an FM-1 gives
  `No("the unit is not an FM-1")`. With no unit, an entry that would be `Install` on some unit
  stays `Install`.
- `Entry::on_unit(&self, product: &str) -> bool`: `ident` matched as a whole against the unit's
  product identity with `regex-lite`. A pattern that does not compile matches nothing. If
  `Analysis` gives no product identity for the unit, nothing is marked.
- A fixture written by hand, `src/hub/fixture.json`: six entries with invented makers and texts
  covering each `Offer`, one entry with a wrong type, and the `smk37` and `stock` shapes.

### Files
Adds `src/hub.rs` content and `src/hub/fixture.json`. Touches nothing outside the room.

### Tests first
`parses_the_fixture_and_skips_the_bad_entry`, `unknown_keys_and_values_do_not_fail`,
`not_the_hubs_list_is_refused`, `old_chip_is_never_offered_on_the_newer_flash`,
`unknown_chip_or_loader_is_not_offered`, `no_tag_is_link_only`, `ident_matches_whole_identity`,
`a_bad_ident_pattern_matches_nothing`.

### Done when
Those pass and `cargo test --release` is green.

### Not in this task
Any network code, the page, the commands.

### Hardware check
None.

## Task H2: Reading the list: once a day, kept on disk, one network module

### Goal
The list is fetched at most once a day and the program works from the kept copy, with all
network code behind one trait that tests replace.

### Read first
The rules of use in `docs/roadmap/research/hub-catalogue.md`, `DataDir::hub` in seams.md,
`write_synced` in `src/ops.rs`.

### Behaviour
- `src/hub/net.rs`: `pub trait Fetch { fn get(&mut self, url: &str, max: usize) ->
  Result<Vec<u8>, HubError>; }`. `Https` implements it with `ureq` 3: HTTPS only (any other
  scheme is refused before a connection), the User-Agent `m-flasher/<version>
  (+https://github.com/BirchDesignLab/m-flasher)`, a 10 s connect and 60 s overall limit, the
  body cut off and refused past `max`, and redirects followed by hand, at most five, each
  checked against `ALLOWED_HOSTS`: `thefirmwarehub.com`, `api.github.com`, `github.com`,
  `objects.githubusercontent.com`, `release-assets.githubusercontent.com`. A redirect anywhere
  else is refused with the host named. No other file in the program opens a connection.
- `src/hub/cache.rs`: `Kept::open(dir)`, `Kept::catalogue() -> Option<(Catalogue, when)>`,
  `Kept::refresh(&mut self, fetch: &mut dyn Fetch, now) -> Result<Refresh, HubError>`. A
  refresh inside 24 hours of the last attempt (kept in `hub/last-read`, written before the
  request, so a failed read counts) fetches nothing and returns `Refresh::TooSoon(next)`. A
  fetched list is parsed first and kept only if it parses; it then replaces the kept copy
  whole, so what dropped out of the list is gone here. Limit 8 MiB.
- With no kept copy and no network the caller is told "the hub's list has not been read yet".

### Files
Adds `src/hub/net.rs`, `src/hub/cache.rs`.

### Tests first
With a `FakeFetch` that records calls: `a_second_refresh_in_a_day_makes_no_request`,
`a_failed_read_still_counts_for_the_day`, `a_list_that_does_not_parse_keeps_the_old_one`,
`a_new_list_replaces_the_old_whole`, `http_is_refused_before_any_request`,
`a_redirect_to_another_host_is_refused` (a unit test of the host check, not a connection),
`a_body_over_the_limit_is_refused`.

### Done when
Those pass, `cargo test --release` is green, and `grep` finds `ureq` in `src/hub/net.rs` only.

### Not in this task
Packages, commands, the page.

### Hardware check
None.

## Task H3: A package from its maker's release, checked before it is believed

### Goal
For an entry that may be installed: its `.fwsc` from the maker's GitHub release, refused unless
its size and SHA-256 are the list's.

### Read first
"What this means for a client" in the research file, H1 and H2's code.

### Behaviour
- `hub::package(entry, kept, fetch) -> Result<Vec<u8>, HubError>`: a copy in
  `hub/packages/<sha256>.fwsc` is used if its SHA-256 still matches. Else
  `https://api.github.com/repos/<repo>/releases/tags/<tag>` (limit 1 MiB) is read for its
  `assets` (`name`, `size`, `browser_download_url`). The asset is the one whose name `asset_pkg`
  matches whole, or with no `asset_pkg` the only one ending `.fwsc`; none or several is refused
  with the names seen. Its listed size must equal the entry's. It is downloaded with limit
  `entry.size`, and its SHA-256 compared before anything else is done with the bytes.
- Refusals, each naming the firmware: "its maker's release has no package the list names",
  "the package is not the one the list names (SHA-256 differs): it was not kept", "GitHub is
  not answering more requests for now (try again after HH:MM)" for 403 and 429 with a reset
  time, "the release was not found".
- `repo` and `tag` are checked against `^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$` and
  `^[A-Za-z0-9._+-]+$` before a URL is built from them.

### Files
Adds `src/hub/package.rs`.

### Tests first
`a_matching_package_is_returned_and_kept`, `a_wrong_sha_is_refused_and_not_kept`,
`a_wrong_size_is_refused_before_the_download`, `two_fwsc_assets_without_a_pattern_are_refused`,
`a_kept_copy_makes_no_request`, `a_rate_limit_names_the_time`, `a_repo_with_a_slash_trick_is_refused`.

### Done when
Those pass and `cargo test --release` is green.

### Not in this task
Installing.

### Hardware check
None.

## Task H4: The hub commands and the install

### Goal
`hub refresh`, `hub list`, `hub search WORDS`, `hub info ID` and `hub install ID`, with
`--json`, where an install is the fetched package handed to `plan_firmware` unchanged.

### Read first
`plan_firmware` and `apply` in `src/ops.rs`, the command table and "a command's way to a unit"
in seams.md, how `firmware` confirms in `src/cli.rs`.

### Behaviour
- `list` and `search` read the kept copy only and never the network; they print name, version,
  maker, kind, and the `Offer`. `search` matches every word against name, maker, kind and text,
  without case. Above every list: `Firmware list: The Firmware Hub, thefirmwarehub.com (CC BY
  4.0), read <when>`.
- `info` adds licence, release, source, the maker's repository, beta, and "can act as a USB
  keyboard" or "mouse" when `hid` says so.
- `install ID`: the entry's `Offer` for the connected unit must be `Install`, else its reason is
  the refusal. The package is fetched (H3), parsed by `Package::parse`, planned by
  `Session::plan_firmware`, and confirmed and applied exactly as the `firmware` command does:
  same recovery backup, same warnings, same `--yes` and `--restart`. Before the confirmation it
  says beta and `hid` in a line each. The hub adds refusals and never removes one.
- `--json` gives the same facts through the foundation's `Json`.

### Files
Adds `src/cli/hub.rs` (the room). Does not touch `src/cli.rs` beyond what seams.md names.

### Tests first
Against `FakeFlash` and `FakeFetch`: `install_goes_through_plan_firmware` (the plan equals the
one `plan_firmware` gives for the same bytes), `install_refuses_what_offer_refuses`,
`a_package_plan_firmware_refuses_is_refused_with_its_words`, `list_never_touches_the_network`,
`the_hub_is_named_above_every_list`, `json_holds_the_offer_and_reason`.

### Done when
Those pass and `cargo test --release` is green.

### Not in this task
The page; attestations.

### Hardware check
On an FM-1: `hub refresh`, `hub install` of one firmware marked for the unit's chip, the unit
starts it; then stock V15 back through `firmware` or a restore.

## Task H5: The hub page

### Goal
The list in the window: search, filter by kind, what is on the unit, the facts of an entry, and
install through the same confirmation as every write.

### Read first
The pages seam and the worked example in seams.md, how the first page asks for a plan
(`Controller::plan_custom`) and runs work (`Controller::work`), the `accessible_*` helpers in
`src/ui.rs`, H4's code.

### Behaviour
- A list of entries (name, version, maker, kind, a mark for "on your unit", and a plain reason
  where `Offer` is not `Install`), a search field, kind filters, sort by name or date.
- The chosen entry's facts and three actions: INSTALL (fetch on a background thread, then the
  plan is handed to the controller so the existing confirmation shows it), RELEASE and SOURCE
  (opened with `Controller::open_link`).
- A READ THE LIST key, greyed with the time it may next be used inside the day.
- A second list, "SMK-37", of names and links only, headed "installed with their makers' own
  installers".
- The attribution line of H4 at the foot, as a link, always visible.
- Every control is reachable by keyboard and named for a screen reader as the first page's are.

### Files
Adds `src/ui/hub.rs` (the room).

### Tests first
Logic kept out of painting and tested as functions: `filter_and_search_narrow_the_list`,
`the_install_key_is_off_with_the_reason_when_not_offered`, `read_the_list_is_off_inside_the_day`,
and one accesskit test in the manner of `custom_painted_widgets_export_accesskit_semantics`
that the list, the search field and INSTALL are exported.

### Done when
Those pass and `cargo test --release` is green.

### Not in this task
Pictures of firmwares, videos, ratings, install counts.

### Hardware check
On an FM-1: the firmware on the unit is marked; INSTALL shows the usual confirmation and the
flash map of what will change.

## Task H6: "Built from source", checked here (may be left out)

### Goal
For a package, GitHub's attestation is fetched and verified in the program, so the page can say
"checked here" and never repeats the list's word as its own.

### Read first
The attestation part of `docs/roadmap/research/emulator-and-toolchain.md`. Neither crate named
there was compiled or tried: the first hour of this task is to verify a saved bundle with
`sigstore-verify` in a test. If that cannot be made to work in the sitting, stop with
`STOP: sigstore-verify could not verify the bundle because <reason>` and change nothing else.

### Behaviour
- Behind the cargo feature `provenance` (crates.md names the crate), off by default.
- `hub::provenance(entry, package_sha, fetch) -> Provenance`: `CheckedHere { repo, commit,
  workflow }` when the bundle from `https://api.github.com/repos/<repo>/attestations/sha256:<sha>`
  verifies, its subject digest is the package's, and its signer is
  `zvenson/fm1-build/.github/workflows/build.yml` at `refs/tags/v1` or `refs/tags/v2`;
  `ListSaysSo` when the list has `provenance.verified: true` and no check was made (feature off,
  no network, another signer); `NotInTheOpen` otherwise.
- Words on the page and in `hub info`: "built from source in the open: checked here",
  "the hub says it was built in the open; not checked here", "no record of how it was built".
  Always followed by: "This says where a package came from, not that it is safe."

### Files
Adds `src/hub/provenance.rs` and a saved bundle fixture from a public repository.

### Tests first
`a_saved_bundle_verifies`, `a_bundle_for_another_digest_is_not_checked_here`,
`another_signer_is_not_checked_here`, `the_lists_word_is_never_shown_as_checked_here`.

### Done when
Those pass with `--features provenance`, and `cargo test --release` without it is green.

### Not in this task
Refusing an install for a missing attestation.

### Hardware check
None.

# Lane V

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

# Lane E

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

# Lane L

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

# Lane P

## Task P1: The paper container

### Goal
`PaperBackup` exists: one unit's factory data, its chip-key record, its ID, its model, its chip
key and its flash chip ID, captured from a `Session` and turned into one self-checking run of
bytes (the container) and back. The rest of this lane (codes, page, reading back, restore)
carries these bytes; an owner sees nothing yet.

### Read first
- `docs/roadmap/SPEC.md` (the rules) and `docs/roadmap/seams.md` (how the `paper` room is filled).
- `src/boards.rs`: `Board` (its `factory` list, `key`, `name`), `FM1`, `SMK37`, `KEY_MAC`,
  `factory_ranges` (what it adds to `Board::factory`, and when), `flash_text`.
- `src/formats.rs`: `boot_table`, `CONFIG_KEY`, `BOOT_AT`, `BOOT_AREA`, `crc16`, `enc`,
  `AppStatus`; the chip-key record check inside `check_boot_area` and `build_short_boot_area`.
- `src/ops.rs`: `Session` (fields `flash`, `unit_id`, `dev`, `analysis`, `board_override`; `board()`,
  the words of `need_board`, what `mark_partial` sets), `Error`, `ranges_text`, `board_from_key`,
  the rule `backup_unit_id` uses for an ID (16 hex digits), and how `snapshot` takes a SHA-256
  with `sha2`.
- `src/jl.rs`: `Flash::unique_id`, `Flash::chip_key`, `Flash::flash_id`.
- `src/tests.rs`: `FakeFlash` (public), and how the private `session_with`, `own` and
  `with_boot_area` build a session and a boot area.

### Behaviour
All in `src/paper/container.rs`. Refusals are `Error::Refused` from `src/ops.rs` with the words
given here.

**Types.**
```rust
pub struct PaperRange { pub start: usize, pub data: Vec<u8> }   // is_blank(): every byte 0xFF
pub struct PaperBackup {
    pub board: &'static Board,
    pub chip_key: u16,                       // Flash::chip_key
    pub flash_id: u32,                       // Flash::flash_id
    pub unit_id: Option<[u8; 8]>,            // the bytes Session::unit_id spells in hex
    pub key_record: Option<[u8; CONFIG_KEY]>,
    pub ranges: Vec<PaperRange>,             // exactly board.factory, ascending by start
}
```
Both derive `Debug, Clone, PartialEq`. Methods: `PaperBackup::capture<F: Flash>(s: &Session<F>)
-> Result<PaperBackup, Error>`, `to_bytes(&self) -> Vec<u8>`, `from_bytes(raw: &[u8]) ->
Result<PaperBackup, Error>`, `sha256(&self) -> [u8; 32]` (the last 32 bytes of `to_bytes`),
`unit_id_text(&self) -> Option<String>` (16 lower-case hex digits, as `Session::unit_id` is
spelled). And two free functions: `chip_key_record(flash: &[u8]) -> Option<[u8; CONFIG_KEY]>`
and `range_words(start: usize) -> &'static str` (`KEY_MAC.0`: "key and Bluetooth address";
0xC1000: "key and pad calibration"; anything else: "factory data").

**`chip_key_record`.** The entry named `isd_config.ini` in `boot_table(flash)`; its address `at`
and length must satisfy `len >= CONFIG_KEY`, `at >= BOOT_AT`, `at + CONFIG_KEY <= BOOT_AREA`; the
34 bytes at `at`, returned only when `crc16` of the first 32 equals the little-endian two after
(the check `check_boot_area` makes). Anything else: `None`.

**`capture`**, in this order:
1. No board (`s.board()` is `None`): refuse `the model could not be identified: choose it first`.
2. `!s.analysis.certain && s.board_override.is_none()`: refuse `the model is not certain: choose
   it first, a page must say which model it is for`.
3. `s.analysis.app_status == AppStatus::Unverified` (a write that did not finish, as
   `Session::mark_partial` leaves it): refuse `a write to this unit did not finish in this
   session: finish it or restore the recovery backup before making a page`.
4. `factory_ranges(&s.flash, board)` holds a range that is not in `board.factory` (the SMK-37
   calibration marker on a unit set to another model): refuse `this unit is set to {board.name}
   but holds the SMK-37's calibration ({ranges_text of that range}): choose the right model first`.
   So a page always holds exactly `board.factory`.
5. The ranges are `board.factory` sorted by start, each with its bytes from `s.flash`. All of
   them blank: refuse `this unit holds no factory data at {ranges_text} (all 0xFF), so there is
   nothing to put on paper. If it was lost, it comes back only from a backup of this unit`.
   A blank range beside one that holds data is kept as it is (blank); later tasks say so on the
   page and never write it.
6. `unit_id`: `s.unit_id` when it is 16 hex digits, else `None`. `key_record`:
   `chip_key_record(&s.flash)`. `chip_key` and `flash_id` from `s.dev`.

**The container** (format 1; integers little-endian):

| at | bytes | what |
| --- | --- | --- |
| 0 | 4 | `MFPB` |
| 4 | 1 | format, 1 |
| 5 | 1 | flags: bit 0 a unit ID follows, bit 1 a chip-key record follows; the rest 0 |
| 6 | 2 | length of the whole container, digest included |
| 8 | 8 | `Board::key` in ASCII, padded with 0 (`fm1`, `smk37`) |
| 16 | 2 | chip key |
| 18 | 4 | flash chip ID |
| 22 | 8 | unit ID (0 when absent) |
| 30 | 34 | chip-key record (0 when absent) |
| 64 | 1 | number of ranges, 1 to 4 |
| 65 | 12 each | per range: start (u32), length (u32), packed length (u32) |
| then | | the packed ranges, in that order |
| end - 32 | 32 | SHA-256 of every byte before it |

No date and no program version: the same unit data gives the same bytes and the same SHA-256.

**Packing** (no crate; erased flash is 0xFF, and factory sectors are mostly erased). A packed
range is records `ff (u16), lit (u16), lit bytes`: `ff` bytes of 0xFF, then `lit` bytes as they
are. The packer, from position p: `ff` is the run of 0xFF at p (0 if none); the literal then
runs to the next place where 8 or more 0xFF in a row begin, or to the end; shorter runs of 0xFF
stay in the literal. The last record may have `lit` 0. A blank 4096-byte range packs to 4 bytes.
The unpacker is given the range's length: every record must add at least one byte, must not pass
that length, and the packed bytes must end exactly when the length is reached.

**`from_bytes` believes nothing before it is checked**, in this order, each with its words:
1. shorter than 97 bytes: `not a paper backup: {n} bytes is too short`
2. `not a paper backup (it does not start with MFPB)`
3. `this paper backup is format {v}, this program reads format 1: use a newer M-Flasher`
4. length field against `raw.len()`: `the paper backup is {n} bytes and says it is {m}: part of
   it is missing or added`
5. digest: `the paper backup is damaged: its SHA-256 does not match`
6. `the paper backup uses something this program does not know (flags 0x{flags:02X}): use a
   newer M-Flasher`
7. `the paper backup is for a model this program does not know ("{key}")` (`board_from_key`)
8. count 0 or over 4, or the table or a packed range passing the end: `the paper backup is
   damaged: its range table runs past its end`
9. the (start, start + length) list is not `board.factory` sorted: `the paper backup's ranges
   ({ranges_text}) are not the {board.name}'s factory ranges ({ranges_text})`. This is checked
   before anything is unpacked, so no length from the page sizes an allocation.
10. `the paper backup is damaged: the data for {range} does not unpack to {len} bytes`
11. bytes between the last packed range and the digest: `the paper backup is damaged: {n} bytes
    are not accounted for`
12. a chip-key record whose CRC16 fails: `the paper backup's chip-key record fails its checksum`

**How big.** Dense (no 0xFF at all): FM-1 65 + 12 + 4100 + 32 = 4209 bytes; SMK-37 65 + 24 +
8200 + 32 = 8321 bytes. Expected on real units, from m-bootloader's SPEC (sections 3.5 and 9.3;
nobody on this roadmap has measured a unit): an FM-1 holds data only in the last 256 bytes (a
key page at 0xFFF00, 8 address bytes at 0xFFF40), a container under 400 bytes; an SMK-37 holds
that, 0x22C calibration bytes at 0xC1000 and, with m-bootloader, its copy of them at 0xFF000,
about 1.3 KiB.

**Test kit**, `src/paper/testkit.rs` (`#[cfg(test)]`), for this and the later tasks:
`unit(mem: Vec<u8>, id: Option<&str>, flash_id: u32) -> Session<FakeFlash>` (as `session_with`
and `own` do, its backup folder a fresh one under `std::env::temp_dir()`), `fm1_flash()` (1 MiB
of 0xFF, a boot area whose table names `isd_config.ini` at 0x3938 with a good chip-key record,
laid out as `with_boot_area` does, 16 bytes at 0xFFF00 and 8 at 0xFFF40), `smk37_flash()` (the
same plus 0x22C bytes at 0xC1000 ending in `trimdat\0` at 0xC1224), `noise(seed, n)` (the same
bytes for the same seed, none of them 0xFF). An FM-1 session there sets `board_override =
Some(&FM1)`: a nearly blank image leaves the model uncertain.

### Files
- Added: `src/paper/container.rs`, `src/paper/testkit.rs`.
- Changed: the room's module file (`src/paper.rs`, or `src/paper/mod.rs` if seams.md laid it so):
  `pub mod container;` and `#[cfg(test)] pub(crate) mod testkit;`.
- Not touched: `src/ops.rs`, `src/boards.rs`, `src/formats.rs`, `src/tests.rs`, `src/main.rs`,
  `Cargo.toml`.

### Tests first
In `src/paper/container.rs`, as `src/formats.rs` keeps its own.
- `a_container_round_trips`: FM-1 and SMK-37 backups, with and without a unit ID and a chip-key
  record, come back equal from `from_bytes(to_bytes())`, and `to_bytes` twice gives the same bytes.
- `ff_runs_pack_small_and_unpack_exactly`: a blank range packs to 4 bytes, 300 bytes then 0xFF
  to 308, noise to 4100; a run of 7 0xFF stays literal and one of 8 does not; each unpacks to
  the bytes it came from.
- `sizes_for_each_model`: dense FM-1 is 4209 bytes, dense SMK-37 8321, `fm1_flash()` under 400.
- `every_length_and_digest_is_checked`: a container cut short, lengthened, with one byte
  flipped, a wrong magic, format 2, a wrong length field, an unknown flag, an unknown model, a
  range that is not the model's, a packed range that unpacks short or long, bytes left over, a
  bad record CRC (the digest made good again where the check under test comes after it): each
  is refused with its words.
- `capture_takes_the_boards_factory_ranges`: an FM-1 session gives 0xFF000 alone, an SMK-37
  session 0xC1000 and 0xFF000, with the bytes of the flash.
- `capture_refuses_what_a_page_cannot_say`: no model (a blank flash on chip 0xB36014, which
  both models have), an uncertain model (a blank flash on the FM-1's chip, no override), an
  unfinished write, an SMK-37 calibration on a unit set to FM-1, and wholly blank factory data
  (the model set by `board_override`) are each refused with their words.
- `a_blank_range_beside_data_is_kept_blank`: an SMK-37 (set by `board_override`, as the marker
  is gone) whose calibration sector is erased still captures, that range blank.
- `the_chip_key_record_is_found_where_the_boot_table_says`: at 0x3938 and at `CONFIG_AT`; a
  flipped bit, a table without the entry and a blank boot area give `None`.
- `the_unit_id_is_kept_only_when_it_is_one`: `1120050204010521` is kept, `x` and no ID are not.

### Done when
The tests above pass, `cargo test --release` is green, and `cargo build --release` prints no
new warning (what only later tasks call is marked `#[allow(dead_code)]` with a comment naming
the task, as `FLASH_CRC16` in `src/jl.rs` is, and unmarked when used).

### Not in this task
Codes, the page, reading pictures, any write. No compression beyond 0xFF runs. No password on
the data: one forgotten in ten years would defeat the page, so the page is kept like a key
instead (task P3 says so on it). The SMK-37's wheel values in its presets area are not factory
ranges in `Board::factory` and are not captured.

### Hardware check
None.

## Task P2: Codes with spares

### Goal
A container is split into numbered texts, one per QR code, with spare codes computed across the
set, so that losing codes, any of them, up to the number of spares loses nothing; and the texts
that are left, in any order, join back into the container. A test proves the claim.

### Read first
- `docs/roadmap/SPEC.md`, `docs/roadmap/seams.md`.
- `src/paper/container.rs` (task P1): `PaperBackup::to_bytes`, the container's last 32 bytes.
- `src/formats.rs`: `crc16` (CRC16/XMODEM, reused here).
- `src/paper/testkit.rs`.

### Behaviour
All in `src/paper/codes.rs`. Nothing here knows what a container means.

**The text of one code.** `M-FLASHER-PAPER-1-`, then RFC 4648 base32 (A-Z, 2-7, no padding) of
the payload, then `-`. Every character is in QR's alphanumeric set, so a code is dense and any
phone's QR reader shows it as plain text that survives copying. `pub const CODE_PREFIX: &str =
"M-FLASHER-PAPER-1-"`.

**The payload** (little-endian):

| at | bytes | what |
| --- | --- | --- |
| 0 | 4 | set: the first 4 bytes of the container's SHA-256 (its last 32 bytes) |
| 4 | 1 | index, from 0: data codes first, then spares |
| 5 | 1 | k, the number of data codes |
| 6 | 1 | m, the number of spare codes |
| 7 | 2 | L, the container's length |
| 9 | S | the shard |
| 9 + S | 2 | `crc16` of every byte before it |

`pub const SHARD: usize = 480` (S). The payload is 491 bytes, 786 base32 characters, the text 805
characters: it fits a version 18 QR code at level M, which holds 816 (task P3 tests that).

**Splitting.** `pub fn split(container: &[u8]) -> CodeSet`, `pub struct CodeSet { pub texts:
Vec<String>, pub data: usize, pub spare: usize }`. k = L / 480 rounded up; the last data shard
is padded with 0; m = `max(2, k / 4 rounded up)`. So a dense FM-1 container is 9 + 3 = 12 codes,
a dense SMK-37 one 18 + 5 = 23, and what is expected of real units 1 + 2 and 3 + 2.

**Spares** are Reed-Solomon over GF(2^8), written here (about a hundred lines, no crate): the
field with polynomial 0x11D and generator 2, `mul` and `inv` from exp and log tables; spare j
(0..m) is, byte by byte, the XOR over data shards i (0..k) of `mul(inv(j ^ (m + i)), data[i])`
(a Cauchy matrix: j < m <= m + i, so the XOR is never 0; k + m <= 255). Any k of the k + m
shards give the data back: the rows of the shards at hand (a unit row for a data shard, the
coefficients for a spare) form a k by k matrix, solved by Gauss-Jordan elimination over the field.

**Joining.** `pub fn join(texts: &[String]) -> Result<Joined, Error>`,
`pub struct Joined { pub container: Vec<u8>, pub read: usize, pub needed: usize, pub total: usize,
pub missing: Vec<usize>, pub rebuilt: bool }` (`missing`: the numbers, from 1, of codes not read;
`rebuilt`: a data code was missing and the spares made up for it). A text is upper-cased and
trimmed; one without the prefix is not ours and is passed over; one whose base32, final `-`,
length (at least 12 bytes) or CRC16 fails is dropped as if not read. Then, in this order:
1. none left: refuse `no M-Flasher paper codes among {n} texts`
2. more than one set: refuse `codes of {n} different paper backups were read (sets {A}, {B}):
   read one page at a time` (a set shown as 8 upper-case hex digits)
3. codes of one set that disagree on k, m, L or the shard length, or have k 0, k + m over 255,
   an index not below k + m, a shard over 2048 bytes, or L not within the last data shard:
   refuse `the codes of set {A} do not agree on how many there are: the page is damaged or is
   not one page`
4. the same index twice: the same bytes count once; different bytes: refuse `code {i} of set
   {A} was read twice and the two differ`
5. fewer than k: refuse `{read} of the {total} codes were read and {k} are needed: {k - read}
   more. Not read: {numbers}`
6. the data shards are taken as read, or rebuilt; the first L bytes are the container. Its last
   32 bytes must be the SHA-256 of the rest and start with the set: else refuse `the codes read
   do not add up to an undamaged paper backup (set {A}): read the page again`

The numbers people see count from 1 and are the ones task P3 prints under each code.

### Files
- Added: `src/paper/codes.rs`.
- Changed: the room's module file: `pub mod codes;`.
- Not touched: everything outside `src/paper/`.

### Tests first
- `one_unreadable_code_never_loses_the_backup`: for containers that need 1, 2, 4, 9 and 18 data
  codes, leaving out each single code in turn still joins to the same bytes.
- `any_spare_count_of_codes_can_be_lost`: for (k, m) of (1, 2), (2, 2), (4, 2), (5, 2) and
  (9, 3), every way of leaving out m codes joins to the same bytes; for (18, 5), every pair and
  200 fixed five-code choices. This is the proof of the lane's claim.
- `one_code_too_few_is_refused_with_what_is_missing`: m + 1 codes left out is refused, and the
  words name the count needed and the missing numbers.
- `codes_join_in_any_order_and_read_twice`: reversed, rotated and with repeats, the same bytes.
- `a_damaged_code_is_dropped_not_believed`: a changed character, a text cut short and one
  without its final `-` are passed over and the spares make up for them; `rebuilt` says so.
- `codes_of_two_pages_are_not_mixed`: texts of two containers together are refused, naming both.
- `codes_that_disagree_are_refused`: one text re-made with another k (its CRC made good) is
  refused; so is an index read twice with different bytes.
- `the_set_must_match_the_digest`: shards that rebuild to bytes whose SHA-256 fails are refused.
- `the_field_is_a_field`: every non-zero byte times its inverse is 1.
- `a_code_text_is_what_the_format_says`: 805 characters for a full shard, only characters of
  QR's alphanumeric set, the prefix first; base32 of a known vector (`foobar` is `MZXW6YTBOI`).
- `how_many_codes`: 4209 bytes split into 12, 8321 into 23, 400 into 3.

### Done when
The tests above pass and `cargo test --release` is green, with no new warning.

### Not in this task
Drawing a QR code or reading one. More than one page per read. Changing the shard size by
content: every code is the same size on purpose.

### Hardware check
None.

## Task P3: The printable page and `paper make`

### Goal
`m-flasher paper make` reads a unit and saves one self-contained HTML file: the unit's facts in
words, what the page is, how to restore from it, and the codes. Printed, it is the backup. It
writes nothing to the unit. For every owner: the thing to print once and put in a drawer.

### Read first
- `docs/roadmap/SPEC.md`, and `docs/roadmap/seams.md` for the command table (how
  `src/cli/paper.rs` is filled, how a command opens a session, `--json`).
- `src/paper/container.rs`, `src/paper/codes.rs` (tasks P1 and P2), `src/paper/testkit.rs`.
- `src/ops.rs`: `Session::backup_stem`, the field `Session::backup_dir`, `create_dirs`, how
  `Backup::save_in` finds a free name and `Session::save_backup_as` refuses a taken one.
- `src/boards.rs`: `flash_text`. `src/cli.rs` (or `src/cli/` after the foundation): how `backup`
  opens a session and prints.
- The `qrcodegen` crate, 1.8.0: `QrSegment::make_alphanumeric`, `QrSegment::is_alphanumeric`,
  `QrCode::encode_segments_advanced`, `Version::new`, `QrCodeEcc::Medium`, `size`, `get_module`.

### Behaviour
**Decisions.** One HTML file with the codes as inline SVG, not a bare SVG (HTML wraps text and
every browser prints it) and no PDF. Every code is QR version 18 (89 modules), error correction
M, `boostecl` false, the mask left to the crate: with the 4-module quiet zone 97 modules, drawn
at 0.45 mm a module, 43.65 mm a side. That is 5 pixels a module in a 300 dpi scan. Four codes
across fit both A4 and Letter inside 12 mm margins. Level M mends damage inside a code; the
spare codes of task P2 make up for a code that is gone.

**`src/paper/page.rs`.**
- `pub fn qr_modules(text: &str) -> Vec<Vec<bool>>`: 89 rows of 89, dark is true. The text is
  checked with `QrSegment::is_alphanumeric` first (`make_alphanumeric` panics otherwise).
- `pub fn qr_svg(modules: &[Vec<bool>]) -> String`: `<svg class="code" width="43.65mm"
  height="43.65mm" viewBox="0 0 97 97" shape-rendering="crispEdges">`, a white 97 by 97
  rectangle, and one black `<path>` of the dark modules as row runs, `M{x},{y}h{n}v1h-{n}z`,
  offset by the quiet zone.
- `pub fn sheets(codes: usize) -> usize`: the first sheet holds the words and up to 8 codes (two
  rows of four), each further sheet up to 16.
- `pub fn render_page(backup: &PaperBackup, made: &str, program: &str) -> String`: the whole
  file. `made` is `YYYY-MM-DD`, `program` the version; nothing else varies, so the same inputs
  give the same bytes. ASCII only, `\n` line ends, `<!DOCTYPE html>`, `<meta charset="utf-8">`,
  one `<style>`, no script, no link, no image, nothing fetched. CSS: `@page { margin: 12mm }`,
  a generic serif family at 9pt, the codes in a grid of four 43.65mm columns with a 3mm gap,
  `break-inside: avoid` on a code, each further sheet a `<section class="sheet">` with
  `break-before: page`.
- `pub const HOME: &str = "https://github.com/BirchDesignLab/m-flasher"`, printed as text.

**What the page says**, in this order (wording as here; `{...}` filled in):
- `M-Flasher paper backup`, then `{board.name}, unit {id}` or `{board.name}, unit ID not readable`.
- A table: `Model`; `Unit ID` (`{id} (the serial number of its flash chip)` or `not readable
  when this page was made`); `Flash chip` (`flash_text`); `Chip key` (`0x980F`); `On this page`,
  a line per range: `0xFF000-0xFFFFF: key and Bluetooth address, 4096 bytes` (`range_words`), or
  for a blank one `0xC1000-0xC1FFF: blank when this page was made, nothing kept`; `Chip-key
  record` (its 68 hex digits in groups of 4, or `not readable when this page was made`);
  `SHA-256` (64 hex digits in groups of 8); `Codes` (`{n}, of which any {k} are enough`, and
  `set {A}`); `Made` (`{made} with M-Flasher {program}`).
- `What this is`: `The part of this unit's flash memory that the factory wrote into this one
  unit and that no firmware file contains. Firmware, bootloader and sounds can be installed
  again from files. This cannot. The codes below hold it, byte for byte.`
- `Keep it like a key`: `Whoever has this page, or a picture of it, has this unit's Bluetooth
  address and keys. Keep it where you keep keys, and do not post pictures of it.`
- `Putting it back`, three numbered steps: `Get M-Flasher: {HOME}`; `Scan this page at 300 dpi
  or more, as PNG or JPEG. Or photograph each code, flat and sharp, so that it fills most of the
  picture.`; `Put the unit in download mode and run: m-flasher paper restore FILES`. Then: `It
  shows what would change and asks before it writes. It writes only the ranges named above, and
  only to the unit with this ID. A code that cannot be read is made up for by the others: any
  {k} of the {n} are enough.` (without an ID, the middle sentence is `This page does not say
  which unit it is from, so M-Flasher will refuse unless told more.`) Then: `If no program reads
  pictures of codes any more: each code is plain text. Read them with any QR reader, save the
  texts in one file, and give that file to "m-flasher paper read". The format is written down in
  docs/paper.md of M-Flasher's source.`
- `Print at 100% size, black on white.`
- The codes, each with a caption under it: `{i} of {n}`, and ` (spare)` on the spares.
- Each further sheet starts `M-Flasher paper backup, {board.name}, unit {id}, set {A}, sheet {s}
  of {S}`.

**Saving.** `pub fn save_page<F: Flash>(s: &Session<F>, out: Option<&Path>, made: &str) ->
Result<SavedPage, Error>`, `pub struct SavedPage { pub path: PathBuf, pub codes: usize, pub
needed: usize, pub sheets: usize, pub sha256: String }`. It captures (`PaperBackup::capture`),
renders with `env!("CARGO_PKG_VERSION")` and writes. Without `out`: the backups folder
(`s.backup_dir`, made with `create_dirs`), named `{s.backup_stem()}-paper.html`, then `-2`, `-3`
as `Backup::save_in` does. With `out`: `.html` is added when the name ends in neither `.html`
nor `.htm`; a file that is there is never replaced: refuse `{path} already exists. Choose a new
name.` The file is made with `File::create_new`, written and `sync_all`ed (or with the helper
seams.md names for a new user file, if it names one). A failure is `Error::Io("cannot write
{path}: {e}")`.

**The command**, in `src/cli/paper.rs`: `m-flasher paper make [OUT.html]`. It opens the session
as `backup` does, calls `save_page` with today's date (`chrono::Local`), and prints:
```text
Paper backup saved: {path}
{n} codes on {S} sheet(s); any {k} of them are enough.
It holds this unit's Bluetooth address and keys. Print it at 100% size, keep the paper like a
key, and delete the file if others use this computer.
```
With `--json`: one object with `path`, `codes`, `needed`, `sheets`, `sha256`. `m-flasher paper`
alone, or with an unknown word, is refused with the usage: `paper make [OUT.html]`.

**The sample.** `docs/paper-sample.html` is `render_page` of `fm1_flash()` captured with unit ID
`0000000000000000`, made `2000-01-01`, program `0.0.0`: a page anyone can open and print without
a unit. A test compares it; an ignored test writes it (`cargo test --release
write_the_sample_page -- --ignored`).

### Files
- Added: `src/paper/page.rs`, `docs/paper-sample.html`.
- Changed: the room's module file (`pub mod page;`), `src/cli/paper.rs` (the room's command).
- Not touched: `src/ops.rs`, the command table itself, `Cargo.toml`, other lanes' files.

### Tests first
- `every_code_is_a_version_18_medium_code`: every text of the sample set and of a dense SMK-37
  set encodes with version 18 as both bounds, level M, and gives 89 modules a side.
- `the_path_marks_exactly_the_dark_modules`: the runs of `qr_svg`'s path, read back into a grid,
  equal `qr_modules`.
- `the_page_is_the_same_every_time`: `render_page` twice gives the same bytes.
- `the_sample_page_is_the_one_in_docs`: `render_page` of the sample equals
  `docs/paper-sample.html` (carriage returns in the file ignored).
- `the_page_says_what_it_is_in_words`: the model, the unit ID, each range, the 64 hex digits,
  `any 1 of the 3`, the date, the version, `Keep it like a key` and `m-flasher paper restore`
  are in it.
- `the_page_stands_alone`: no `<script`, `<link`, `<img`, `src=`, `href=` or `url(`; ASCII only;
  one `<svg class="code"` per code.
- `a_blank_range_is_said_not_drawn`: an SMK-37 with an erased calibration sector says `blank
  when this page was made`.
- `a_page_without_a_unit_id_says_so`: the ID line and the sentence about refusing.
- `eight_codes_on_the_first_sheet_then_sixteen`: `sheets` of 3, 8, 9, 24 and 25 is 1, 1, 2, 2
  and 3; a 23-code page has one `class="sheet"` section.
- `paper_make_saves_a_page_and_never_replaces_one`: `save_page` on a `FakeFlash` session writes
  `...-paper.html` in the session's backup folder; a second one gets `-2`; a given name that is
  taken is refused and the file there is unchanged.
- `paper_make_writes_nothing_to_the_unit`: after `save_page`, `FakeFlash::programmed` is 0 and
  its `mem` is what it was.

### Done when
The tests above pass, `cargo test --release` is green, and `docs/paper-sample.html` opens in a
browser as one page with three codes (the reviewer opens the file; nobody starts the program).

### Not in this task
Reading a page back. A page made from a backup file without a unit. A hex listing of the data
on the page. Choosing paper sizes: the one layout fits A4 and Letter. The window.

### Hardware check
- FM-1 in download mode: `m-flasher paper make`. It names a file ending in `-paper.html`, says
  how many codes (write the number down: about 3 is expected for an FM-1 and about 5 for an
  SMK-37, and nobody has measured), and `m-flasher info` afterwards shows the unit unchanged.
- Open the file in a browser and print it at 100% on A4 or Letter. Everything is on one sheet,
  the codes are about 44 mm wide with white around each, nothing is cut at the margins.
- The same on an SMK-37, if one is at hand.

## Task P4: Reading a page back and `paper read`

### Goal
`m-flasher paper read FILE...` takes scans, photographs and text files of a printed page, in any
order, finds the codes, makes up for missing ones from the spares, checks every length and
digest, and says what the page holds. It needs no unit and writes nothing. For an owner: the
way to know, today, that the paper in the drawer still works.

### Read first
- `docs/roadmap/SPEC.md`, and `docs/roadmap/seams.md` for a command that runs without a unit and
  for `--json`.
- `src/paper/codes.rs` (`join`, `Joined`, `CODE_PREFIX`), `src/paper/container.rs`
  (`from_bytes`), `src/paper/page.rs` (`qr_modules`, for the tests).
- `Cargo.toml`: `panic = "abort"` in the release profile.
- The `rqrr` crate, 0.11.0: `PreparedImage::prepare_from_greyscale`, `detect_grids`,
  `Grid::decode`. The `image` crate, 0.25: `ImageReader` (`with_guessed_format`,
  `into_dimensions`, `decode`, `limits`), `DynamicImage::to_luma8`, `imageops::thumbnail`.

### Behaviour
**Decision: both ways in.** Pictures are read here, with `rqrr` (a port of quirc) and `image`.
That is honest only with its limits said: it reads flat scans and sharp, square-on photographs
well, and is worse than a phone's own reader at blur, glare, a tilted page or a code that is
small in the picture. So the second way is kept equal: every code is plain text, and a file of
the texts any phone QR reader shows is read just as a picture is. Neither way is trusted: what
decides is the CRC16 of each code and the SHA-256 of the whole.

**`src/paper/read.rs`.**
- `pub fn code_texts_in_text(text: &str) -> Vec<String>`: the text upper-cased; from every place
  `CODE_PREFIX` starts, the base32 characters that follow, with ASCII white space between them
  passed over (a hard-wrapped line), up to a `-`: that is one code text. One that meets any
  other character first is not returned. So one text per line, a CSV export, quotes around the
  texts and lines of other words all read.
- `pub fn code_texts_in_picture(name: &str, bytes: &[u8]) -> Result<Vec<String>, Error>`: the
  dimensions are read first, and a picture over 120 million pixels is refused before it is
  decoded: `{name} is {w} x {h} pixels: too large to be a scan of a page`. Decoded to grey;
  codes are looked for at each size `pub fn scales(w: u32, h: u32) -> Vec<u32>` gives (the
  divisors 1, then 2 and 4 while the shorter side divided stays 400 pixels or more), and the
  texts found at any size are returned once each. A grid that does not decode is passed over.
  A picture that cannot be decoded: `{name} cannot be read as a picture: {e}`.
- `pub fn read_files(paths: &[PathBuf]) -> Result<ReadReport, Error>`,
  `pub struct ReadReport { pub backup: PaperBackup, pub joined: Joined, pub files: Vec<FileRead> }`,
  `pub struct FileRead { pub path: PathBuf, pub picture: bool, pub codes: usize }`. A folder
  stands for the files in it (not deeper) that end in `png`, `jpg`, `jpeg`, `txt` or `csv`
  (Windows shells do not expand `*.jpg`). A file is told by how it starts, not by its name: PNG
  (`89 50 4E 47`) and JPEG (`FF D8 FF`) are pictures; `%PDF` is refused: `{name} is a PDF: save
  the scan as JPEG or PNG pictures instead`; `ftyp` at byte 4 with `heic`, `heix`, `mif1` or
  `hevc` after it: `{name} is a HEIC picture: export it as JPEG or PNG first`; a file over 64
  MiB: `{name} is larger than 64 MiB: not a scan of a page`; anything else is read as text
  (bytes that are not UTF-8 replaced). The size is asked of the file system before the file is
  read. A file that cannot be read: `Error::Io("cannot read {name}: {e}")`. No code text in
  any file: refuse `no M-Flasher paper codes were found in {n}
  files. In a picture a code must be flat, sharp and about 400 pixels across or more. Or read
  the codes with any QR reader and give their texts in a text file`. Then `join`, then
  `PaperBackup::from_bytes`: their refusals pass through unchanged.

**The command**: `m-flasher paper read FILE... [--json]`. No unit is opened. It prints:
```text
Paper backup: {board.name}, unit {id | "ID not readable"}
  flash chip   {flash_text}
  chip key     0x{chip_key:04X}
  holds        {range}: {range_words}, {len} bytes      (one line per range; a blank one says: blank, nothing kept)
  key record   {on the page, its checksum is good | not on the page}
  sha256       {64 hex digits}
  codes        {read} of {total} read, {needed} needed{; rebuilt from the spare codes, not read: 3, 8}
  {file name}  {n} codes ({picture | text})             (one line per file)
Checked: every length and the SHA-256 match. Nothing was written anywhere.
```
With `--json`: one object with `model` (the board key), `unit_id` (or null), `flash`,
`chip_key`, `key_record` (true or false), `sha256`, `ranges` (each `start`, `end`, `bytes`,
`blank`), `codes` (`read`, `needed`, `total`, `missing`, `rebuilt`) and `files` (each `path`,
`kind`, `codes`). The data itself (the factory bytes, the record) is never printed, in either
form: a terminal's scrollback is not a place for keys. `pub fn read_text(r: &ReadReport) ->
String` and `pub fn read_json(r: &ReadReport) -> String`, both in `src/paper/read.rs`, make the
two, so that tests can read them and the window (task P6) shows the same lines.

**Where reading may run.** The release build aborts on a panic, and a picture decoder is the
place one could come from. So a page is always read before a unit is opened (here there is no
unit at all; task P5 keeps the order), and never while a write runs (task P6).

### Files
- Added: `src/paper/read.rs`.
- Changed: the room's module file (`pub mod read;`), `src/cli/paper.rs` (the `read` word and its
  usage line: `paper read FILE... [--json]`).
- Not touched: everything else.

### Tests first
Pictures are made in the test: `qr_modules` painted into a grey `image` buffer (6 pixels a
module, the 4-module quiet zone, white between codes), encoded in memory.
- `codes_are_read_from_a_png_scan`: four codes on one picture are all found.
- `codes_are_read_from_a_jpeg_photograph`: the same picture turned a quarter turn and saved as
  JPEG at quality 70.
- `a_scan_is_tried_at_smaller_sizes_too`: a picture at 16 pixels a module is read; `scales` of
  4000 by 3000 is 1, 2 and 4, and of 700 by 700 only 1.
- `code_texts_are_found_in_any_text_file`: one per line, in a CSV with quotes, in lower case,
  hard-wrapped at 76 columns and with other lines around them; a text cut before its `-` is not
  returned, nor is one followed by letters instead of `-`.
- `pictures_and_text_files_mix_in_any_order`: the codes of one page, some in a PNG and the rest
  in a text file, given in reverse, read to the same `PaperBackup`.
- `a_code_painted_over_is_rebuilt`: one code of a scan covered in black still reads; the report
  says rebuilt and names its number.
- `too_few_codes_are_refused_by_number`: with more codes covered than there are spares, the
  refusal names how many are needed and which are missing.
- `a_pdf_and_a_heic_are_refused_in_words`, `a_huge_picture_is_refused_before_it_is_decoded` (a
  PNG header that claims 20000 by 20000).
- `files_without_codes_are_refused`: a picture of nothing and a text of other words.
- `a_folder_stands_for_its_pictures_and_texts`.
- `paper_read_says_what_the_page_holds_and_never_the_data`: `read_text` and `read_json` of a
  report hold the model, the unit ID, the SHA-256 and the counts, and neither holds the hex of
  the factory bytes or of the chip-key record.

### Done when
The tests above pass and `cargo test --release` is green. Nobody runs the built program to
check this task: the tests read pictures and texts made in memory and in temporary folders.

### Not in this task
PDF and HEIC decoding. A camera. Writing the data out to files. Mending a damaged page beyond
what QR level M and the spare codes give. Anything with a unit.

### Hardware check
- Scan the printed page at 300 dpi to PNG or JPEG: `m-flasher paper read scan.png` reads every
  code and prints the SHA-256 that is printed on the page.
- Photograph the whole page with a phone, then each code alone: say which of the two reads.
- Cover one code with a sticky note and scan again: it still reads and says `rebuilt from the
  spare codes`. Cover more codes than there are spares: refused, naming the numbers missing.
- Read each code with the phone's own QR reader, paste the texts into a `.txt` file:
  `m-flasher paper read codes.txt` gives the same SHA-256.
- A `.heic` straight from an iPhone is refused with the words about HEIC.

## Task P5: The restore planner and `paper restore`

### Goal
`plan_paper`, a fourth planner beside `plan_restore`, `plan_firmware` and `plan_bootloader`, puts
a page's factory data back onto the unit it came from, and `m-flasher paper restore FILE...`
runs it through the one write path. For the owner whose unit lost its factory data and who has
only the paper.

**This is the task SPEC rule 3 speaks of, and it says so in so many words: `plan_paper` writes
factory data.** Its allowed ranges are those ranges of the connected board's `Board::factory`
for which the page holds data, and no other byte of the flash. The boot area (0x00000-0x03FFF)
is never among them, so the chip-key record on a page is compared and never written.

### Read first
- `docs/roadmap/SPEC.md` (rules 1 to 3), `docs/roadmap/seams.md` (a lane's planner, a command
  that writes, the shared confirmation).
- `src/ops.rs`: `Session::plan_restore` (how it decides "same unit" from the two IDs, and falls
  back to the factory data being equal or blank; that it then allows the whole flash, factory
  ranges included), `Plan::new` (it refuses a changed sector outside the allowed ranges),
  `Plan::describe`, `Session::apply` (the recovery backup before the first erase, the read-back,
  and that the line on the unit's screen is chosen from the start of the plan's title),
  `Session::recovery_path`, `ranges_text`.
- `src/boards.rs`: `Board::factory`, `factory_ranges`, `KEY_MAC`.
- `src/paper/container.rs` (`PaperBackup`, `chip_key_record`, `range_words`), `src/paper/read.rs`
  (`read_files`), `docs/safety.md`.
- `src/tests.rs`: `restore_same_unit_other_unit_other_model`, `unit_id_decides_same_unit`.

### Behaviour
All of the planner is in `src/paper/restore.rs`; `src/ops.rs` is not edited. The planner is an
`impl<F: Flash> Session<F>` block there, so it reads `self.flash` as the other three do and
ends in `Plan::new`.

**Which unit.**
```rust
pub enum UnitMatch { Same, OtherModel, OtherUnit, NoPageId, NoUnitId, OtherChipKey }
pub fn unit_match(page: &PaperBackup, board: &Board, unit_id: Option<&str>, chip_key: u16) -> UnitMatch
```
(`UnitMatch` derives `Debug, Clone, Copy, PartialEq`.) In this order: the page's board key is
not the board's: `OtherModel`. The page has no ID:
`NoPageId`. The unit has none: `NoUnitId`. The two differ (compared without regard to case):
`OtherUnit`. The chip keys differ: `OtherChipKey`. Else `Same`. This is stricter than
`plan_restore`, which takes a unit with blank factory data for the same unit when an ID is
missing: a page goes back only when both IDs are read and equal. `UnitMatch::words(&self, page,
board, unit_id, chip_key) -> String` gives:
- `OtherModel`: `this page is from a {page.board.name}, the connected unit is a {board.name}`
- `OtherUnit`: `this page is from another unit (unit ID {p}); the connected unit is {u}. Factory
  data goes back only onto the unit it came from`
- `NoPageId`: `this page does not say which unit it is from (the unit's ID could not be read
  when it was made), so it cannot be matched to the connected unit`
- `NoUnitId`: `the connected unit's ID cannot be read, so the page (unit ID {p}) cannot be
  matched to it`
- `OtherChipKey`: `this page was made on a chip with key 0x{p:04X}, the connected unit's is
  0x{u:04X}: not the same unit`

**`pub fn plan_paper(&self, page: &PaperBackup, onto_another_unit: bool) -> Result<Plan, Error>`**,
in this order:
1. No board: refuse `the model could not be identified: choose it first`.
2. `OtherModel`: refuse with its words. Nothing overrides this.
3. `factory_ranges(&self.flash, board)` holds a range that is not in `board.factory`: refuse
   `this unit is set to {board.name} but holds the SMK-37's calibration ({range}): choose the
   right model first`.
4. The page's ranges, as (start, start + length), are not `board.factory` sorted, or a range's
   data is not as long as the range: refuse `internal error: the page's ranges are not this
   model's factory ranges`. (`from_bytes` already refuses such a page; the planner is the guard
   and checks again.)
5. Any other `UnitMatch` than `Same`: without `onto_another_unit`, refuse `{words}. If this is
   that unit with a new flash chip, the command line can write it all the same: see
   --onto-another-unit in docs/paper.md`. With it, a warning: `{Words}. Its factory data is
   written all the same, as asked: two units with one Bluetooth address disturb each other, and
   another unit's calibration is wrong for this one.`
6. For each range of `board.factory`, with the page's bytes `d` and the unit's `u`:
   - `d` blank: the range is left out of the allowed ranges; note `The page holds nothing for
     {range} (blank when it was made): this unit's is kept.` A page never erases.
   - `d == u`: allowed; note `{range} already holds what the page holds.`
   - `u` blank: allowed; note `This unit's {words} at {range} is blank; the page's is written.`
   - else: allowed; note `Writes {range} ({words}): {n} bytes differ.`, and a warning `This
     unit's factory data at {range} differs from the page's and is replaced by it. The backup
     saved before the write keeps what is there now.`
   (`{words}` is `range_words`.)
7. The chip-key record, when the page has one, against `chip_key_record(&self.flash)`: equal:
   note `The chip-key record on the page matches this unit's.` The unit's unreadable: warning
   `This unit's chip-key record is damaged and the page holds a good one. It is in the boot
   area, which this does not write: put back the stock bootloader from an official package
   (bootloader --stock PACKAGE.fwsc), which brings the record with it.` Different: warning `The
   chip-key record on the page differs from this unit's. This unit's is kept: this does not
   write the boot area.`
8. The flash chip IDs differ: note `The page was made on flash chip {flash_text}; this unit's is
   {flash_text}.`
9. The first note, before the others: `Only factory data is written ({ranges_text of the allowed
   ranges}), from the page of unit {id | "without an ID"}. The boot area, the firmware and its
   data stay as they are.` The title is `Restore factory data from a paper backup`: it starts
   with `Restore`, so `Session::apply` shows RESTORE BACKUP on the unit's screen. The target is
   `self.flash` with the allowed ranges replaced by the page's bytes; then `Plan::new`, then
   `plan.factory = board.factory.to_vec()` (the guard of the write path refuses a change to
   factory data that the plan does not list).

**Why this is safe to allow.** The ranges are the ones `plan_restore` already writes when it
takes a backup for this unit's, under a stricter test of "this unit". The bytes are checked
end to end before they are believed (task P4). Nothing outside the ranges can change: the target
is the current image, and `Plan::new` refuses any other difference. The write is `Session::apply`:
the recovery backup first, each run read back. And why the record is not written: it lives in
the boot area, putting it back would rewrite the file table's checksum as well, and
`plan_bootloader` with an official package already brings a good record under its own checks.

**The command**: `m-flasher paper restore FILE... [--onto-another-unit]`, with the options every
write has (`--yes`, `--restart`, `--device`, `--board`, `--backup-dir`).
1. `read_files` and the lines of `paper read`. A page that does not read stops here: no unit is
   opened.
2. The session is opened as `restore` opens it; `plan_paper`; the plan and its warnings are
   shown as every plan is.
3. The question, decided by `pub fn what_to_ask(flag_was_needed: bool, yes: bool, sectors:
   usize) -> Ask` (`pub enum Ask { Nothing, Yes, AnotherUnit }`) in `src/paper/restore.rs`,
   where `flag_was_needed` is `unit_match(..) != UnitMatch::Same`: no sectors: `Nothing`. The
   flag was not needed: the usual question (`Type "yes" to write:`), which `--yes` answers
   (`Nothing`). The flag was needed: `AnotherUnit`, whatever `--yes` says: `This writes factory
   data onto a unit the page is not shown to be from. Type "another unit" to write:`. Any other
   answer: `Nothing written.`
4. The write is the shared confirmation's `Session::apply`; `--restart` as for `restore`.
The flag exists only on the command line. Usage line: `paper restore FILE...
[--onto-another-unit]`.

### Files
- Added: `src/paper/restore.rs`.
- Changed: the room's module file (`pub mod restore;`), `src/cli/paper.rs` (the `restore` word).
- Not touched: `src/ops.rs`, `src/boards.rs`, `src/formats.rs`, `src/tests.rs`. If seams.md
  wants a lane's planner named in a shared list, that one line and nothing else.

### Tests first
Sessions are `FakeFlash` ones from `src/paper/testkit.rs`; "the same unit" is a second session
with the same ID string.
- `a_page_goes_back_onto_the_unit_it_came_from`: captured, the factory ranges of a second
  session's flash erased, planned and applied: the flash equals the first one's; `allowed` is
  the factory ranges; `factory` is `board.factory`; the title starts with `Restore`.
- `nothing_but_the_factory_ranges_can_change`: on a unit whose firmware and boot area differ
  from what they were when the page was made, the target equals the unit's flash outside
  `Board::factory`, for an FM-1 and an SMK-37, and no allowed range starts below 0xC1000.
- `another_units_page_is_refused`: a different ID is refused, naming both IDs; with
  `onto_another_unit` it plans, with the warning.
- `a_page_or_a_unit_without_an_id_is_refused`: both ways round, and also when the unit's factory
  data is blank (where `plan_restore` would go on).
- `another_models_page_is_always_refused`: with and without `onto_another_unit`.
- `a_unit_set_to_the_wrong_model_is_refused`: the calibration marker on a unit set to FM-1.
- `a_blank_range_on_the_page_is_never_written`: an SMK-37 page whose calibration was blank
  leaves the unit's calibration alone and out of `allowed`.
- `replacing_factory_data_that_is_there_warns`, `factory_data_already_there_writes_nothing`
  (no sectors, and `describe` says nothing is written).
- `the_chip_key_record_is_compared_and_never_written`: a page whose record differs from the
  unit's, and a unit whose record is damaged, each give their warning; the target's first
  0x4000 bytes are the unit's.
- `a_made_up_page_cannot_reach_outside`: a `PaperBackup` built by hand with a range at 0x4000,
  or with a range's data too short, is refused.
- `the_write_saves_the_recovery_backup_first`: after `apply`, `recovery_path` names a file that
  holds the flash as it was before.
- `the_other_unit_question_is_not_answered_by_yes`: `what_to_ask` gives `AnotherUnit` when the
  flag was needed, with and without `--yes`; `Nothing` when `--yes` is given and it was not, or
  when there is nothing to write; `Yes` otherwise.

### Done when
The tests above pass, `cargo test --release` is green, and every existing test in
`src/tests.rs` is unchanged and passes.

### Not in this task
Writing the chip-key record or anything in the boot area. Restoring to another model. The flag
in the window. Erasing factory data. A page for any range outside `Board::factory`.

### Hardware check
- On the unit a page came from, unchanged: `m-flasher paper restore scan.png` shows `Nothing to
  write: the flash already holds this.` and writes nothing.
- A page of one unit, another unit of the same model connected (if two are at hand): refused,
  naming both IDs. Do not add `--onto-another-unit` unless you mean it.
- An FM-1 page with an SMK-37 connected: refused by model.
- The write itself has only run against `FakeFlash`. It can be tried on a real unit only where
  the factory data already differs from the page. Then expect: a plan that names only
  0xFF000-0xFFFFF (and 0xC1000-0xC1FFF on an SMK-37), a recovery backup saved first, RESTORE
  BACKUP on the unit's screen, the write verified, and after a restart Bluetooth working (and
  the pads on an SMK-37). This is not something to stage on a healthy unit.

## Task P6: The Paper page in the window, and the lane's documentation

### Goal
The window gains a Paper page: save a page from the connected unit, read one back from scans or
photographs, and restore from it through the same review and confirmation every write has. And
`docs/paper.md` says what a page is, how it is kept, how it is read and restored, and the
format, so that someone with the paper and no M-Flasher could still write a reader.

### Read first
- `docs/roadmap/SPEC.md`, and `docs/roadmap/seams.md` for pages: how `src/ui/paper.rs` draws,
  reaches the connected session, runs work off the window's thread, opens a file dialog, and
  offers a plan for review.
- `src/controller.rs`: `Shared`, `Controller::work` and its one-at-a-time `busy`,
  `pick_file_with` and its claim, `replan_now` (how a `Plan` becomes a `PlanView`), `confirm`,
  `open_link`.
- `src/ui.rs`: how the first page draws its controls (`key`, `accessible_control`,
  `Painter::text`) and `accessibility_tests`.
- `src/paper/page.rs` (`save_page`), `src/paper/read.rs` (`read_files`, `ReadReport`),
  `src/paper/restore.rs` (`unit_match`, `plan_paper`).

### Behaviour
**The page**, `src/ui/paper.rs`, drawn with the first page's own helpers and colours. It holds
its own state: the last `ReadReport` or its refusal, and the path of the last page saved.
Everything it decides is in one function that needs no window:
```rust
pub struct UnitFacts { pub board: &'static Board, pub unit_id: Option<String>, pub chip_key: u16, pub ready: bool }
pub struct PaperLines { pub can_save: bool, pub can_read: bool, pub can_restore: bool,
                        pub facts: Vec<String>, pub verdict: Option<(bool, String)> }
pub fn paper_lines(unit: Option<&UnitFacts>, read: Option<&Result<ReadReport, String>>, busy: bool) -> PaperLines
```
- Always shown: `A paper backup holds what cannot be bought again: this unit's Bluetooth address
  and keys, and an SMK-37's calibration, as codes on a page you print.` and `Keep the page like
  a key: whoever has it, or a picture of it, has this unit's keys.`
- **SAVE A PAGE** (`can_save`: a unit connected and ready, nothing running). A save dialog
  titled `Save the paper backup`, in the backups folder, the name `{backup_stem}-paper.html`.
  Then `save_page`, on the controller's work gate. Done: the alert `Paper backup saved:` with
  the path and `Print it at 100% size and keep the paper like a key.`, and a control **OPEN IT**
  that opens the file in the browser the way `open_link` opens a page.
- **READ A PAGE** (`can_read`: nothing running; no unit is needed). A dialog for several files,
  filters `Scans and photographs` (png, jpg, jpeg) and `Code texts` (txt, csv). Then
  `read_files`, on the work gate, so never while a write runs. `facts` then holds the lines
  `paper read` prints (model and unit, what it holds, SHA-256, codes read and rebuilt); a
  refusal is shown in its own words.
- The verdict, when a page is read and a unit is connected, from `unit_match`: `Same`: (true,
  `This page is from the connected unit.`); anything else: (false, the match's words, and for
  all but `OtherModel`: ` It cannot be restored here.`).
- **RESTORE FROM IT** (`can_restore`: a page read, a unit connected and ready, nothing running).
  It offers the controller `pub fn restore_plan<F: Flash>(s: &Session<F>, page: &PaperBackup)
  -> Result<Plan, Error>`, which is `s.plan_paper(page, false)` and nothing more: the plan is
  shown in the review every write gets, with its notes and warnings, and written only by
  `Controller::confirm`. A refusal shows as every refused plan does. The window never passes
  `true`: writing onto another unit is for the command line.
- When the unit goes away, a plan offered from this page goes with it, as `drop_unit` drops
  every plan; the page read stays.

**`docs/paper.md`**, in the voice of `docs/safety.md`: what a page holds and what it does not
(firmware, presets and sounds, an SMK-37's wheel values in its presets area, the chip key
itself, which is in the chip); that it is kept like a key, and that the saved file holds the
same; making one; reading one back, with the honest weighing of pictures against a QR reader's
texts; restoring, with the exact rule (both IDs read and equal), the exact ranges, what
`--onto-another-unit` is for (the same unit after its flash chip was replaced, whose ID is the
chip's and so is new) and what it risks; that a page is believed for what it holds and not for
who made it, so restore only pages you printed; the format (container, packing, code text,
spares) in enough detail to write a reader; what was tested and what only a unit can show.

**The checklist.** `docs/roadmap/hardware-checklist.md` gains `## P: paper` with the Hardware
check lines of tasks P3 to P6 (the file is made if it is not there).

### Files
- Added: `docs/paper.md`.
- Changed: `src/ui/paper.rs` (the room's page), `docs/roadmap/hardware-checklist.md`.
- Not touched: `src/ui.rs`, `src/controller.rs`, `src/ops.rs` (the page calls what seams.md
  gives a page and edits none of them); other lanes' pages; `docs/safety.md` and
  `docs/usage.md` (the showcase lane's).

### Tests first
- `nothing_can_be_saved_or_restored_without_a_unit`: no unit: only reading is open.
- `a_busy_window_opens_nothing`: `busy` closes all three.
- `a_page_from_this_unit_can_be_restored`: the verdict is true with its words, restore is open.
- `a_page_from_another_unit_says_so`: for `OtherUnit`, `NoPageId`, `NoUnitId` and
  `OtherChipKey` the verdict is false and ends `It cannot be restored here.`; for `OtherModel`
  it names both models.
- `a_page_that_did_not_read_shows_its_refusal`: the refusal's words are the facts, restore is
  closed.
- `the_facts_are_the_ones_paper_read_prints`: the model, the unit, the SHA-256 and the counts.
- `the_window_never_asks_for_another_unit`: `restore_plan` on a `FakeFlash` session of another
  unit is refused with the words of `UnitMatch::OtherUnit`.
- `the_paper_page_draws_and_names_its_controls`: one frame in a headless `egui::Context`, as
  `custom_painted_widgets_export_accesskit_semantics` in `src/ui.rs` runs one, exports controls
  named `Save a page`, `Read a page` and `Restore from it` (through whatever seams.md gives a
  page for this; if it gives nothing, this test is left out and the review says so).
- `the_documentation_has_no_em_dash_and_names_the_commands`: `docs/paper.md` holds `paper make`,
  `paper read`, `paper restore`, `--onto-another-unit`, `like a key`, and no em dash.

### Done when
The tests above pass, `cargo test --release` is green, the first page of the window is
unchanged (its tests in `src/ui.rs` pass untouched), and `docs/paper.md` can be read on its own.

### Not in this task
Opening the window to look: no seat does. A camera view. Printing from the program. The flag
for another unit in the window. A reminder that a unit has no paper backup yet.

### Hardware check
- Open the window and its Paper page with no unit: SAVE A PAGE is off, READ A PAGE is on.
- Connect an FM-1: SAVE A PAGE saves, OPEN IT opens the page in the browser.
- READ A PAGE with a scan of that page: the facts appear with `This page is from the connected
  unit.`; RESTORE FROM IT opens the usual review, which says nothing is to be written. Cancel it.
- The three controls are reached with the keyboard and read by a screen reader.

# Lane K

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

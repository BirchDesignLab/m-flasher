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

## Crates

None for the foundation's own code. The manifest and the tag are lines of text read by a few
lines of code, JSON is written by hand as `Session::snapshot` in `src/ops.rs` already does,
SHA-256 is `sha2` and time is `chrono` (both dependencies today), and the store's lock is
`File::lock` of the standard library (Rust 1.89 and newer; CI builds with current stable).

F6 adds exactly what `docs/roadmap/crates.md` lists for the lanes.

## Questions

1. **The store sits in Documents.** `Documents/M-Flasher/store` holds up to 256 small files for
   each different image, and on many computers Documents is synced to a cloud. Each snapshot
   also holds the unit's factory data (calibration, Bluetooth address). Default taken: beside the
   backups, as SPEC.md says, with `MFLASHER_DATA` to put the whole data folder elsewhere.
2. **The history is on for everyone, for every connection**, also `m-flasher info`. Default
   taken: on; `MFLASHER_HISTORY=0` switches it off. No option was added to the old commands, so
   their usage text is unchanged.
3. **A write that verifies while an earlier write of the session is incomplete** takes no
   snapshot, as the image then holds sectors that never verified. Default taken: none until
   everything verified.
4. **Nothing is pruned by itself.** The foundation gives `prune`; when and what is lane T's.
   Default taken: every snapshot is kept until someone asks.
5. **The tab strip appears only once a room is filled**, and the window's default size is not
   changed, so the panel is then about 4 percent smaller at the default size. Default taken: keep
   1280 x 853.
6. **A plan made by a page while the panel's mode is BACKUP switches the mode to RESTORE**, so
   that the write is shown as a write. Default taken: switch.
7. **CI builds default features only.** A lane behind a cargo feature (the twin) is then not
   built or tested by the workflow. Default taken: the workflow is not changed by lane F.
8. **Six tasks hold eight pieces**, so F3 and F5 are near the top of one sitting. If seven are
   allowed, F3 splits cleanly before "The recorder" and F5 before "`src/controller.rs`".

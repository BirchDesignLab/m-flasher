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

## Needs from the foundation

Exact signatures are the foundation's; the briefs point at `docs/roadmap/seams.md` for them.
- **The room.** `mod paper` (a file the lane may add submodules beside), `src/cli/paper.rs`,
  `src/ui/paper.rs`, and the three crates below.
- **Commands.** One command word, `paper`, with its own words after it (`make`, `read`,
  `restore`), its own flags (`--onto-another-unit`), its own usage lines, and the shared options
  (`--yes`, `--restart`, `--device`, `--board`, `--backup-dir`, `--json`). A command must be able
  to run with no unit (`paper read`) and to do work before the unit is opened (`paper restore`
  reads the page first). The step that opens a session as today's `main` in `src/cli.rs` does
  (pick the device, `Connection::start`, `Session::open`, `--board`, `show_on_unit`, the info
  lines) must be callable from a command. The shared confirmation (today's private
  `confirm_and_apply`) must take the sentence to type and whether `--yes` answers it, or be
  split into show, ask and apply.
- **`--json`.** One way to write an object with strings escaped, used by every lane.
- **A lane's planner.** P5 assumes an `impl<F: Flash> Session<F>` block in the lane's own file,
  ending in `Plan::new`, with `src/ops.rs` unedited. If seams.md wants planners elsewhere, say so.
- **Pages.** A page must be able to: read the connected `Session` off the window's thread; run
  work on the controller's one-at-a-time gate (today's private `Controller::work`), errors
  becoming alerts; open file dialogs under the picker's claim (several files, and save); offer
  a `Plan` built by a closure over the session, shown in the same review and written only by
  `Controller::confirm`, and dropped when a choice or the unit changes; open a saved file as
  `open_link` opens a page; run one headless frame in a test.
- **A new user file.** A public helper that writes a new file as backups are written
  (`create_new`, synced, given to the user who ran sudo): today `write_synced` and
  `give_to_sudo_user` in `src/ops.rs` are private. P3 falls back to `File::create_new` and
  `sync_all`.
- **The unit's screen.** `Session::apply` takes the line on the unit's screen from the start of
  the plan's title, and anything that is neither `Install firmware` nor `Restore` shows
  BOOTLOADER. P5's title starts with `Restore`; other lanes' plans will meet this. A field on
  `Plan` would be better than a prefix.
- **Tests.** The lane writes its own kit from the public `FakeFlash`; `session_with`, `own` and
  `with_boot_area` in `src/tests.rs` are private. Nothing is needed unless seams.md prefers them
  shared.
- **The checklist.** P6 assumes each lane adds its own section to
  `docs/roadmap/hardware-checklist.md` in its last task.

## Crates

Sizes are estimates: planners may not run cargo. The foundation should build with and without
them and put the measured difference in seams.md (the Windows release build is 11.0 MB today).

| crate | version | licence | for | cost |
| --- | --- | --- | --- | --- |
| `qrcodegen` | `1.8` (1.8.0) | MIT | drawing the codes (P3) | no dependencies, one file, 15 KB of source; some tens of KB in the program |
| `rqrr` | `0.11`, `default-features = false` | (MIT OR Apache-2.0) AND ISC | finding and reading codes in a picture (P4) | 38 KB of source; brings `g2p` 1.x (a proc macro, with `g2gen` and `g2poly`: build time, `syn` is in the tree already) and `lru` 0.18 (`hashbrown` is in the tree); under 100 KB in the program. Its ISC part (ported from quirc) needs its notice shipped |
| `image` | `0.25`, `default-features = false`, `features = ["png", "jpeg"]` | MIT OR Apache-2.0 | decoding scans and photographs (P4), and making test pictures | already in `Cargo.lock` at 0.25.10 through `arboard` (the clipboard), with `png` and `tiff`; `jpeg` adds `zune-jpeg`, also already in `Cargo.lock` through `tiff`. Nothing new to download; perhaps 200 to 400 KB more in the program |

Written by hand instead of a crate: the FF-run packing, base32, and the Reed-Solomon spares.

## Questions

1. **A page onto a unit it cannot be shown to be from.** The unit ID is the flash chip's own
   (`Flash::unique_id`), and factory data is lost for good exactly when that chip dies and is
   replaced: the repaired unit then has a new ID and the strict rule would refuse its own page.
   Default taken: refused, unless `--onto-another-unit` on the command line and the typed words
   `another unit`, which `--yes` does not answer; never in the window. If the developer rules
   there is to be no such way, the flag goes and `plan_paper` is always called with `false`.
2. **The chip-key record.** Default taken: printed, compared, never written. It is in the boot
   area, and `bootloader --stock PACKAGE.fwsc` already brings a good one. Say so if it should
   be written from paper after all; that would be a second planner over the boot area.
3. **The SMK-37's wheel values.** m-bootloader's SPEC (5.5) says they sit in the presets header
   (about 0xC2060 and 0xC2080), outside `Board::factory`. Default taken: not on the page, and
   `docs/paper.md` says a full backup holds them. Adding them means a new factory range in
   `src/boards.rs`, which is upstream's to decide.
4. **How much a real unit holds.** Nobody has measured. Default taken: the page is sized for the
   dense worst case (FM-1 12 codes, SMK-37 23, two sheets); about 3 and 5 codes on one sheet are
   expected. The first hardware check of P3 gives the real numbers.
5. **The address printed on the page.** Default taken: the fork's,
   `https://github.com/BirchDesignLab/m-flasher`. A page is read years later: say if upstream's
   should be printed instead.
6. **Where `paper make` saves.** Default taken: the backups folder, beside the full backups,
   which hold the same keys.
7. **m-bootloader's copy of the calibration.** A page made before m-bootloader was installed on
   an SMK-37 puts back a key sector without its `TRIMCOPY` copy at 0xFF000. Its SPEC (9.3) says
   the bootloader makes the copy again when the slot is blank. Default taken: no special case,
   the plan's warning that the sector differs is all; to be seen on a unit.

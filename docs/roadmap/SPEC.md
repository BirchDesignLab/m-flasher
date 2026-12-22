# Roadmap: the layer under the hub

This fork (BirchDesignLab/m-flasher) builds on jvitkauskas/m-flasher. The firmware hub is a
storefront: browse, then install over Web MIDI. M-Flasher reaches what a browser cannot, the
chip's ROM download mode: the whole flash, on any firmware, on a unit that no longer starts.
Every feature here builds on that, and every write still goes through the one path that is
already tested: a `Plan` checked against allowed ranges, then `Session::apply`.

The work is run as a Centimanus program (`docs/roadmap/program.json`): one wave per lane, each on
its own branch, each landing by pull request into `main` of the fork.

## Rules for every task

These are also in the kit profile, so every seat is told them.

1. **One write path.** New code never calls `Flash::erase` or `Flash::program`. A change to a
   unit is a `Plan` built by `Plan::new` (which refuses anything outside its allowed ranges) and
   applied by `Session::apply`. A new kind of change is a new planner beside `plan_restore`,
   `plan_firmware` and `plan_bootloader`.
2. **Nothing is weakened.** No refusal, check, warning or the pre-write recovery backup is
   removed or loosened. History and cartridges are extra copies; the recovery backup stays.
3. **Factory data and the boot area stay guarded.** Only the existing planners write them, under
   their existing rules. A new planner leaves them out of its allowed ranges unless its task
   says otherwise in so many words.
4. **No hardware in tests.** Tests run against `FakeFlash` and `MockRom` (`src/tests.rs`). No
   seat ever runs the built program's device commands or opens the window: a real unit may be
   plugged into this computer.
5. **Additive.** A lane adds its own files and fills the rooms the foundation laid out for it.
   It does not edit another lane's files. A piece should be able to go upstream as its own
   pull request.
6. **Dependencies are named.** A task adds a crate only if its brief names it. The foundation
   adds every crate the lanes need (`docs/roadmap/crates.md`), so lanes do not edit
   `Cargo.toml`. The one exception is the emulator, which lane E adds in its own first task.
7. **The network is one module.** Only the hub lane makes requests: HTTPS GETs to the catalogue
   and to the release hosts it names. No telemetry, no uploads.
8. **Match the file.** Comments and names follow the surrounding code. No em dashes in anything
   a person reads.

## Lanes

Task ids are `<lane letter><number>`. A lane's planner may split or merge its tasks, keeping the
prefix, at most six a lane, each small enough for one sitting and each leaving
`cargo test --release` green.

### F: foundation (first, alone)

Lays out the rooms, so the lanes after it only touch their own files.

- **Data folder.** One place for where things live beside the backups folder: the store, the
  cartridges, the hub cache.
- **Sector store** (`src/store.rs`). The flash is 256 sectors of 4 KiB. A sector is kept once,
  under its SHA-256. A snapshot is a small manifest: the unit, the model, the firmware as read,
  why it was taken, the time, the 256 hashes and the SHA-256 of the whole image. Writes are
  synced like backups are. A read checks every hash. Snapshots can be listed per unit, pinned,
  labelled and pruned; pruning never drops a sector a kept snapshot names.
- **Snapshot hook.** A session records a snapshot of the image as first read, and one after each
  write that verified. A store that cannot be written is said, and never stops or delays a
  write: the recovery backup is what guards a write.
- **Command table** (`src/cli/`). Each command in its own file, found through one table. A
  `--json` form for what a machine reads.
- **Pages** (`src/ui/`). The window gains pages beside today's panel, each in its own file, found
  through one list. Today's panel is the first page and is unchanged.
- **Rooms.** An empty module, command and page for each lane below, and every crate the lanes
  name, so no lane edits `main.rs`, the tables or `Cargo.toml`. `docs/roadmap/seams.md` says how
  a lane fills its room.

### T: history ("Time Machine")

Every unit has a history. Needs F.

- The history of a unit: its snapshots in order, with what changed between two of them said by
  region from the flash map ("firmware changed, presets the same, factory data the same").
- `history`, `diff` and `rollback` commands. A rollback is a plan from a stored image through
  `plan_restore`, so only sectors that differ are written and every restore rule holds.
- A history page: a timeline over the flash map, scrub to see any point, restore from it.
- Old backups in the backups folder can be taken into the history.

### C: cartridges

A firmware with its own saved data, swapped as one. Needs T.

- A cartridge: a name, the firmware (its package identity and image), and that firmware's own
  data regions as last seen on the unit.
- **Eject** keeps what the running firmware saved into its cartridge. **Insert** plans the
  cartridge's firmware and data onto the unit: the bootloader and the factory data stay, and the
  firmware checks of `plan_firmware` hold (model, chip key, reach).
- `cart` commands, a shelf page, and a portable file a cartridge can be shared as, which never
  holds factory data.

### H: hub

The hub's catalogue, installed with a backup first and through the ROM. Needs F.

- The catalogue is read at most once a day and kept; the app works from the kept copy offline.
- A package is fetched from its maker's release, checked against the catalogue's SHA-256, then
  installed by `plan_firmware`. The install says what the catalogue says of it: maker, licence,
  flash chips it knows, whether it was built from source in the open.
- A hub page: search, filter, "on your unit", and what will not work on this unit's flash chip.
- `hub` commands.
- The hub's rules of use are kept (`docs/roadmap/research/hub-catalogue.md`): once a day, a
  User-Agent that names this program, packages from the makers' releases, the hub named where
  people see it, and what drops out of the list drops out here.
- The list gives no package for SMK-37 firmwares, so those are listed with their makers' links.
- "Built from source" is checked here too, from GitHub's attestation for the package, not taken
  on the list's word. It says where a package came from, not that it is safe.

### V: pre-flight

Before a write, the image that would result is checked as a whole, and the reasons are shown.
Needs F.

- One report from the checks the code already has (boot table, boot area, app files, chip key,
  clock setting against the bootloader, reach into factory data) plus what is missing, each a
  line that passed, warned or refused, with why.
- A `preflight` command for an image or a package against a backup, with no unit connected.
- The report is shown in the confirmation of every write.

### E: twin

The image that would result is started in an emulator before the unit is touched. Needs V.

- Built on fm1-emu (Joakim Eriksson, MIT), which runs unchanged firmware on an emulated chip:
  see `docs/roadmap/research/emulator-and-toolchain.md`.
- A boot check: the target image runs for a few emulated seconds. The report says whether the
  processor faulted, whether the screen was drawn and whether sound started, and keeps a picture
  of the screen. It is one more line of the pre-flight report, with the picture beside it.
- It is a hint, and says so: the ROM, the bootloader, the flash chip and the analogue parts are
  not emulated, so a pass does not prove a unit starts. A fail warns; whether it may refuse is
  the developer's ruling.
- `twin` commands: check an image or a package, and save the screen's picture.
- It is behind a cargo feature, so the program still builds without the emulator.

### L: lab

For people who write firmware. Needs F.

- `watch`: when a package file changes, plan it, write only what differs, start the unit. It
  never changes the bootloader.
- `mcp`: a Model Context Protocol server on standard input and output, so a coding agent can
  read a unit, plan and, when the server was started allowing it, write. A write takes two
  steps: a plan, then that plan's id.

### P: paper

What cannot be bought again, on paper. Needs F.

- The factory data, the chip-key record and the unit's id, as QR codes on one printable page,
  with enough redundancy to lose a code.
- Read back from photographs or scans, checked, and restored only to the unit it came from
  unless the developer says otherwise, as a plan over the factory ranges alone.

### K: kiosk

Units in, units out. Needs C.

- A loop with no window: wait for a unit, back it up, write a chosen cartridge or package,
  verify, show DONE on the unit's own screen, wait for it to be unplugged. A line of JSON per
  event.
- Several units at once.
- A page of instructions and a service file for a Raspberry Pi.

### Open, behind a ruling

- **Doctor.** A self-test that runs in the unit's RAM and reports keys, screen and lights, then
  knobs and sound. The research found the toolchain (pi32v2-llvm and pi32v2-rust, which build
  m-bootloader in CI) and drivers for the screen, keys and lights in m-bootloader; knobs and
  sound would have to be written. It is a program for the chip, built outside cargo, and only a
  real unit can prove it. It is planned after the developer rules on it.

### S: showcase (last)

The fork's README, a page on how each feature works and what was checked, and how it was built.

## What only the developer can do

No seat has a unit. Each lane ends with lines for `docs/roadmap/hardware-checklist.md`: what to
try on a real FM-1, and what to look for. Nothing is released before that list is walked.

# Review of the lane briefs against the foundation (2026-12-22, who: a Sonnet review session)

## Must fix before the foundation is built

1. **V3, P5: `Plan` has no way to say "factory data is meant".** V3 adds `Plan::factory` and a guard
   in `Session::apply` that refuses any factory change not listed there. Only `plan_restore` sets it.
   F.md does not have the field, P5 never sets it, and lanes V and P both need only F, so with both
   merged `paper restore` is refused. Fix: in F1, add `pub factory: Vec<(usize, usize)>` to `Plan`
   (empty from `Plan::new`; F1's "Not touched: `Plan`" changes with it); in P5, set it to
   `board.factory`; in V3, read the field instead of adding it.
   Applied: F.md F1; V.md V3 (and its notes for seams.md); P.md P5.
2. **C4, C6: a page cannot have its own code run around the reviewed write.** C6 needs the write made
   by `cart::swap::insert` (it records which cartridge is in the unit). F5 gives only `plan_custom`,
   and `confirm` calls `Session::apply` alone ("Not touched: `confirm`"), so C6 ships INSERT off.
   Fix: in F5, `plan_custom` also takes an optional `after: FnOnce(&Unit, &Controller)`, kept with the
   plan and run by `confirm` once `apply` returns `Ok`.
   Applied: F.md F5.
3. **C5, P5: no ask without write.** C needs "the prompt before a write as a step that leaves the
   write itself to the caller"; P needs its own sentence to type, unanswered by `--yes`. F6 gives only
   `apply_plan`, which asks and writes. Fix: in F6, add `ask_plan(s, plan, word, yes, out) -> bool`
   (same printed words, `--json` rules included) and make `apply_plan` call it, then `apply`.
   Applied: F.md F6. `ask_plan` gives `Result<bool, Error>`, not `bool`, so the `--json` refusal keeps its words.
4. **V2, K5: exit codes.** V needs 0, 2, 3; K needs 0 to 4. F4's `run` returns
   `Result<(), Error>` and `run_command` gives only 0 or 1. K5's fallback, `std::process::exit`,
   skips F3's `settle`. Fix: in F4, add `Out::set_exit(code)`, returned by `run_command` on `Ok`.
   Applied: F.md F4 (and F6 seams.md list).
5. **K5, L3, L5: raw words.** K5's `parse(args: &[String])` and L3's `prepare(words: &[String], ..)`
   need the words left. F4 gives `&mut Args` with no way to take them. K also expects the table to
   have parsed `--yes` and `--backup-dir`; it parses only `--json` and `--help`.
   Fix: in F4, add `Args::rest(&mut self) -> Vec<String>`.
   Applied: F.md F4 (and F6 seams.md list).
6. **T5, T6: the snapshot the session last kept.** T needs the session and `Shared` to name it.
   F3's `Recorder::record` returns nothing and nothing stores the id. Lanes may not edit `store.rs`
   or `controller.rs`. Fix: in F3, add `Recorder::last() -> Option<(String, String)>` (unit key, id),
   set by its thread after each `put`, also when `new` is false; None after a failure.
   Applied: F.md F3.
7. **P6: several files from one dialog.** F5's `pick_with` takes `open: FnOnce() -> Option<PathBuf>`;
   READ A PAGE picks several. Fix: in F5, make `pick_with` generic over the picked value `T`.
   Applied: F.md F5.
8. **C1, V2, V3: private test helpers.** F1's list lacks `image_with_usr` (C) and `with_boot_area`,
   `set_config_crc`, `stock_boot`, `older_size`, `with_version` (V), while seams.md forbids lanes to
   edit `src/tests.rs`. `sectormap::region_of` is private too (C). Fix: in F1, add all seven to the
   `pub(crate)` list (`region_of` is in `src/sectormap.rs`).
   Applied: F.md F1.
9. **C, K, L, V, P: seams.md is silent on two things they ask.** (a) Dead code between tasks:
   C1 uses `#![allow(dead_code)]` on the room root, K1 forbids it and uses `#[cfg(test)] mod`.
   (b) Where each lane's lines go in `hardware-checklist.md`, and who links lane docs (L).
   Fix: in F6, seams.md states one dead-code rule and the checklist heading per lane.
   Not applied: the fix names no rule (C wants an allow on the room root, K forbids it) and no headings or owner of lane doc links; a ruling is needed.

## Must fix before that lane is built

1. **T3, T4: command files that do not exist.** They name `src/cli/diff.rs` and `rollback.rs` as
   rooms. F4 makes one room per lane (`src/cli/history.rs`) and lanes may not edit `src/cli.rs`.
   Fix: in T3 and T4, use `src/cli/history/diff.rs` and `history/rollback.rs`, declared in
   `history.rs`, all three commands in its `COMMANDS`.
   Applied: T.md T3, T4 and its foundation needs.
2. **T1, T2: store shapes.** T assumes `Store::list()` (all units), `Store::image(id)`,
   `put(.., why, time)` and time in seconds. F gives `units()` + `list(unit_key)`,
   `read(unit_key, id)`, `put_at(image, &Origin, time)`, time in milliseconds, `model` optional.
   F3's `import` writes reason `imported: ..`, T1 expects `backup ..`. Fix: in T1, write these names,
   divide time by 1000, and treat `imported: ` as a taken-in backup.
   Applied: T.md T1, T2, T4 and its foundation needs.
3. **T6: restore by staging a backup pair.** Written for a window with no seam (T Q8). F5 gives
   `plan_custom`. Fix: in T6, call `plan_custom` with `plan_rollback` and set `cx.review`.
   Applied: T.md T6 (goal, read first, restore, files, tests, hardware check, question 8), T4 goal.
4. **V5: `replan_now` no longer holds the conversion.** F5 moves its `match` into `publish`, which
   `plan_custom` also uses. V5 as written leaves page plans with no report. Fix: in V5, call
   `view_of` from `publish`, and make the report in `plan_custom` too while the unit is locked.
   Applied: V.md V5.
5. **V3: `--json` and custom-question writes skip the report.** V3 adds it to `confirm_and_apply`
   only; F6's `apply_plan` with `--json` does not call that. Fix: in V3, also add it to
   `cli/unit.rs` `ask_plan` (foundation item 3), JSON included.
   Applied: V.md V3.
6. **V2: JSON type.** `Outcome.json` is a `String`; F4's `Out::emit` takes `&Json` and has no raw
   print. Fix: in V2, make it `Json`.
   Applied: V.md V1 (where `Outcome` is declared; V2 has no mention of it).
7. **K1, L1, L4: module paths.** They name `src/kiosk/mod.rs`, `src/watch/mod.rs`,
   `src/mcp/mod.rs`. F1 creates `src/kiosk.rs`, `watch.rs`, `mcp.rs`; both forms will not compile.
   Fix: in those tasks, say `src/kiosk.rs` (etc.) with files under the folder.
   Applied: K.md K1 and foundation needs; L.md L1, L2, L3, L4, L5, L6 paths.
8. **K3, K5: the hook is not automatic.** K3 relies on the hook having recorded "first read";
   `Session::open` leaves `recorder` None. Fix: in K5, `UsbDock::open` calls
   `cli::unit::attach(&mut s, None, Recorder::standard(..))`.
   Applied: K.md K5.

## Lanes that disagree with each other

1. **K on C.** K expects `fn(&Session<F>, &Cartridge)`. C gives
   `Session::plan_cartridge(cart, &Kept)`; the kiosk's `Kept` is `kept_in_backup` after
   `save_backup`. K5 says stop if insert comes only with an eject, and never names these.
   Fix: in K5, `plan` calls `save_backup`, `kept_in_backup`, `plan_cartridge` (C4, C Q9).
   Applied: K.md K5.
2. **V on K and L.** V expects watch, mcp and kiosk to call
   `preflight::Report::for_plan(..).allow()?` before `apply`. Neither K nor L mentions it, and none
   of the three needs another. A refusing extra (lane E) is not in `apply`'s guard.
   Fix: whichever of V, K, L builds later adds the call; say so in K3, L1 and L6.
   Applied: K.md K3; L.md L1, L6.
3. **C on T.** `cart new --snapshot ID` needs the image, unit id and model. T gives
   `fetch_image(store, id)`, the image only. Fix: in C5, get the record with `History::load` and
   `resolve`, then `fetch_image`.
   Applied: C.md C5.
4. **Same function, two changers.** `controller.rs` `confirm`: foundation item 2 and V6
   (`unit_report` after `apply`). `Shared`/publish path: F5 and V5, V6. `Session::apply`: F3 and V3
   (V says they do not meet). `src/tests.rs` visibility: C1, L1, K2, V (settled by item 8 above).
   Not applied: names no fix; its parts are covered by item 8 and foundation item 2.

## Against the SPEC's rules

Nothing found.

## Crates

Every crate in the lanes' `## Crates` (E not read) is in crates.md, and the reverse. F6 omits three
things crates.md asks of it. Fix: in F6, add (a) each new licence to the notices the packages ship,
(b) release binary size before and after, in seams.md, (c) keep `sigstore-verify` only if it builds
on all three CI platforms, else say so in seams.md.
Applied: F.md F6.

## Questions the developer must answer

1. Store and history (F Q1, Q2): history in `Documents`, holding factory data, on for every
   connection? Default: yes; `MFLASHER_DATA` moves it, `MFLASHER_HISTORY=0` stops it.
2. CI builds default features only (F Q7). Default: workflow unchanged; `twin`, `provenance` untested.
3. Retention (T Q5). Default: newest 100 per unit, then first and last of each day; pinned, labelled,
   imported for ever. It runs only when the page or `history prune` runs.
4. Rollback and bootloader (T Q1, Q2). Default: restores it, offers `--keep-bootloader`; a point that
   cannot start the unit warns.
5. Partial backups (T Q4). Default: imported, marked, never rolled back to.
6. Cartridge export (C Q1 to Q3). Default: settings exported, pairings and calibration never, firmware
   image (M-VAVE's for stock) always included.
7. Unit screen for a cartridge (C Q7). Default: says INSTALL FIRMWARE, no change to `apply`.
8. May a "may not start" result, or lane E's emulator, refuse a write (V Q1, Q7)? Default: warns; the
   report supports a refusing extra.
9. Should `plan_restore` itself guard found calibration (V Q2)? Default: no, `apply`'s guard does.
10. MCP (L). Defaults: agent may `accept_warnings`, may `enter_download_mode` with
    `--allow-writes`, may read factory data; refuses a guessed model.
11. Paper onto another unit (P Q1). Default: command line only, flag plus typed `another unit`.
    Chip-key record never written (P Q2); SMK-37 wheel values not on the page (P Q3).
12. Kiosk (K Q1, Q4). Defaults: no `--soft-key`; `--parallel` Linux only, capped at 4, untried.
13. Hub (H Q1, Q2). Defaults: network client accepted, one module; provenance behind an off feature.

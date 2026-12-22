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

## Crates

- `serde_json` 1 (MIT OR Apache-2.0), no derive: the list and GitHub's answers must be parsed.
- `ureq` 3 (MIT OR Apache-2.0), default TLS (rustls): the one HTTP client. Its size in the
  release binary is not measured; the foundation should measure it and say so in seams.md.
- `regex-lite` 0.1 (MIT OR Apache-2.0): `ident` and `assetPkg` are regular expressions.
- `sigstore-verify` 0.18 (Apache-2.0), optional, feature `provenance`: H6 only. Not yet tried.

## Questions

1. Is a network client acceptable in a tool that until now never went online? Default taken:
   yes, in one module, and the program makes no request unless the user opens the hub page or
   runs a `hub` command.
2. H6 adds a heavy crate for one line on the page. Default taken: built behind a feature that
   is off, for the developer to rule on after seeing its size.
3. The list's `ident` and the unit's product identity: if `Analysis` does not give the same
   kind of string the list holds, "on your unit" stays unmarked. To be seen on a unit.

## Needs from the foundation

- The `hub` room: a module, a command with sub-commands, a page.
- `DataDir::hub()`.
- A command's way to a unit, and the same confirmation the `firmware` command uses.
- `Controller::plan_custom`, `Controller::work` and `Controller::open_link` for the page.

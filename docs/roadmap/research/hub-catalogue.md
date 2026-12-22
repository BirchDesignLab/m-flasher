# The firmware hub's catalogue, as read on 2026-12-22

Source: The Firmware Hub, https://thefirmwarehub.com (the compilation is CC BY 4.0). Read by a
research session from https://thefirmwarehub.com/kb/#catalog and
https://thefirmwarehub.com/catalog.json. The file is about 1.5 MB; its first 40,000 and last
150,000 characters were read word for word, the middle was not. Field lists below come from the
entries seen. A full saved copy settles the rest; fetch it once, on another day.

## Rules of use (the hub's knowledge base)

- Read `catalog.json` at most once a day, with a User-Agent that says who you are.
- Do not read the pages. Download packages from the makers' releases, not from the hub.
- Install only a package whose SHA-256 matches the list.
- Never offer one marked `"chip": "old"` on an FM-1 with the newer flash chip (`0xB36014`; the
  first units have `0x856014`).
- Drop what drops out of the list.
- Name the hub with its address where people see it (the list's title or an info screen, and
  About): "Firmware list: The Firmware Hub, thefirmwarehub.com", with a working link, the
  licence, and whether anything was changed.
- The makers' texts and pictures are theirs, not CC BY: name each maker and link its repository.

## Shape

Top level: `license` (object), `updated` (string like `"2026-12-22 18:55 UTC"`, not ISO 8601),
`firmwares` (array), `smk37`, `handhelds`, `creators`, `stock`, `reserved`, `devices`. There is
no schema version. Unknown keys and values are to be expected.

An entry of `firmwares`, fields seen on every entry: `id`, `kind` (string or array), `name`,
`author`, `repo` (`owner/name`), `ident` (a regular expression over identities, such as
`FM-1_90\d{5}`), `product` (this package's identity, such as `FM-1_9010301`), `what` (the
maker's text), `devices` (ids such as `m-vave-fm-1`), `editor`, `play`, `cheat`, `install`,
`video`, `talk`, `site`, `release`, `source` (URLs or null), `added`, `date`, `published`,
`loader` (null or `"mvave"`), `lic` (SPDX id or null), `version` (not strict semver), `pkg` (a
path on the hub's mirror, which third parties must not download from), `size` (bytes),
`sha256`, `tag` (string or null), `beta` (bool), `hid` (`{keyboard, mouse}`: the package has
USB keyboard or mouse descriptors), `chip` (`"new"`, `"old"` or `"any"`; only `"old"` is
documented), `stars`, `base`, and more that are not documented.

Optional: `provenance`, `asset` (looks like a GitHub asset id and a time), `assetPkg` (a regular
expression that looks like the asset's file name), `installs`, `externalInstall` (seen once).

`provenance` has two shapes: verified (`sha256`, `repo`, `commit`, `ref`, `workflow`, `signer`,
`run`, `verified: true`, `by`) and not (`sha256`, `verified: false`, `note`). Read `verified`,
not presence.

`stock` is the official M-VAVE V15: `pkg`, `sha256`
(`db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a`), `size` (699956),
`product` (`FM-1_015`), `source` (a GitHub `blob` page in `m-vave/fm1_open`).

## What this means for a client

- **There is no download address.** An entry gives `repo`, `tag`, `release`, `asset`,
  `assetPkg` and `sha256`. A client asks GitHub for the release (`repo` and `tag`), picks the
  asset whose name matches `assetPkg` (or the one `.fwsc`), downloads it and checks `sha256`.
  This is inferred, not documented. An entry with no `tag` (one seen, whose release is a maker's
  own site) cannot be fetched this way and is shown with its link only.
- **SMK-37 firmwares have no package data.** `smk37` holds versions, stars and links, with no
  package, SHA-256, identity or chip. They install from their makers' installers. A client can
  list them and link out; it can install one only from a file the user gives it.
- `chip` and `loader` values that are not known are not offered for install.
- Caching headers were not visible to the reader.

## One entry, as it stands in the list

Maker: Charles Vestal, https://github.com/charlesvestal/fm1-x0x (GPL-3.0).

```json
{
  "id": "x0x", "kind": "groove", "name": "X0X", "author": "Charles Vestal",
  "repo": "charlesvestal/fm1-x0x", "ident": "FM-1_90\\d{5}",
  "devices": ["m-vave-fm-1"], "loader": null, "lic": "GPL-3.0",
  "version": "1.3.1", "date": "2026-11-29", "published": "2026-11-29T16:31:49Z",
  "pkg": "fw/x0x-1.3.1.fwsc", "product": "FM-1_9010301", "size": 609682,
  "sha256": "bf42d520804739ce298ebbfdb13176731851b85f95c4c451ce646bc31f91d07b",
  "release": "https://github.com/charlesvestal/fm1-x0x/releases/tag/v1.3.1",
  "tag": "v1.3.1", "beta": false, "hid": {"keyboard": false, "mouse": false}, "chip": "new",
  "provenance": {
    "sha256": "bf42d520804739ce298ebbfdb13176731851b85f95c4c451ce646bc31f91d07b",
    "repo": "charlesvestal/fm1-x0x", "commit": "37dbb026c7445a04f01b1c77e23fbdf8d362450e",
    "ref": "refs/tags/v1.3.1",
    "workflow": "zvenson/fm1-build/.github/workflows/build.yml@refs/tags/v1",
    "signer": "https://github.com/zvenson/fm1-build/.github/workflows/build.yml@refs/tags/v1",
    "run": "https://github.com/charlesvestal/fm1-x0x/actions/runs/46284205148/attempts/1",
    "verified": true, "by": "cryptography"
  },
  "asset": "809058627 2026-11-29T16:31:20Z",
  "source": "https://github.com/charlesvestal/fm1-x0x/tree/v1.3.1"
}
```

(Shortened: the keys for pictures, counts and the maker's text are left out.)

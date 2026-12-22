# Crates the roadmap adds

Task F6 adds exactly these to `Cargo.toml`, so no later lane edits it. One exception: lane E
adds the emulator itself in its own first task (E1), because the commit it pins comes out of
that task. Sizes are the planners' estimates; nothing here was built. F6 measures the release
binary before and after and writes the figures into `docs/roadmap/seams.md`.

| crate | version | features | licence | for | lanes |
| --- | --- | --- | --- | --- | --- |
| `serde_json` | `1` | default, no derive | MIT OR Apache-2.0 | parsing JSON: the hub's list and GitHub's answers, what an MCP client sends, a backup's `.json` | H, L, T, K |
| `ureq` | `3` | default (rustls) | MIT OR Apache-2.0 | the one HTTP client, used in `src/hub/net.rs` only | H |
| `regex-lite` | `0.1` | default | MIT OR Apache-2.0 | the list's `ident` and `assetPkg` patterns | H |
| `qrcodegen` | `1.8` | default | MIT | drawing QR codes | P |
| `rqrr` | `0.11` | `default-features = false` | (MIT OR Apache-2.0) AND ISC | reading QR codes from a picture | P |
| `image` | `0.25` | `default-features = false`, `png`, `jpeg` | MIT OR Apache-2.0 | decoding scans and photographs; writing the emulator's screen as a PNG | P, E |
| `sigstore-verify` | `0.18` | optional, cargo feature `provenance` | Apache-2.0 | checking GitHub's attestation for a package (H6, which may be left out) | H |

Notes for F6:

- Lanes that only write JSON use the foundation's own `Json` writer. `serde_json` is for the
  lanes that must read it.
- `image` is already in `Cargo.lock` at 0.25 through the clipboard crate; naming it adds a
  direct dependency, not a new download.
- `sigstore-verify` was not compiled or tried. Add it as an optional dependency only if it
  resolves and builds on the three platforms in CI; if it does not, leave it out, say so in
  seams.md, and H6 stays unbuilt.
- The cargo features this file names: `provenance` (off by default). Lane E adds `twin`.
- Each crate's licence is added to the notices the packages ship, where the others are listed.

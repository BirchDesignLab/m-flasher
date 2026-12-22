# Emulators, the RAM toolchain and attestations, as found on 2026-12-22

Found by a research session from public pages and repositories. Nothing here was built or run.
"GH" is https://github.com.

## Emulators

- **fm1-emu** (Joakim Eriksson, MIT, Rust; v0.6.1 of 2026-12-21). GH/joakimeriksson/fm1-emu.
  Emulates the pi32v2 processor, the chip, the flash, the screen, keys, sound and USB, and runs
  unchanged firmware. Builds natively, Windows included, and to WASM.
  - `fm1-emu` is a batch runner with no window: `--fwsc`, or `--bin app.bin [--flash
    decrypted.bin] [--raw-flash chip.bin]`, with `--ms`, `--snap`, `--wav`, `--keys`. It exits 1
    on a halt and 0 when it lasts the step budget (`crates/fm1-emu/src/main.rs`).
  - `fm1-live --headless --remote` gives the halt state, the count of screen writes and sound
    figures over JSON-RPC.
  - Its crates `fm1-soc`, `fm1-core` and `fm1-isa` are separate and can be used from Rust.
  - It starts at the application with made-up hand-over values. No mask ROM or bootloader path
    was seen.
  - Stock V13, V15 and V16 are said to run. It is more lenient than hardware unless
    `FM1_STRICT=1`.
- **fm1-emulator** (Simon Johansson, GPL-2.0, C, a QEMU target). GH/simonjohansson/fm1-emulator.
  macOS and Linux only. Its CI confirms stock 015 and Felucca 1.5.
- The hub's Web Player and the simulators on its pages are firmware source compiled to WASM.
  They cannot start an image.
- The instruction set: GH/jvitkauskas/pi32v2-isa (MIT-0), the most complete, with 1085 of 1171
  instruction forms confirmed on a chip.

**What it means.** A boot check built on fm1-emu is realistic. The smallest honest one: load a
package, run a few emulated seconds, and say "no processor fault, the screen was drawn, sound
is running", with a picture of the screen. For a 1 MB dump the application area is decrypted
first (`src/formats.rs` has the chip-key code) and given as `--bin`, `--flash` and
`--raw-flash`. It cannot prove a unit starts.

**Not known.** Whether `--fwsc` takes every community package. Whether a real dump works end to
end. How fast it is. Whether the crates are published or must be taken from the repository.

## The RAM toolchain (for a self-test)

- m-bootloader (MIT) is Rust with some assembly, built with GNU Make, bash and Python. It uses
  no JieLi toolchain: GH/jvitkauskas/pi32v2-llvm and GH/jvitkauskas/pi32v2-rust (releases for
  Linux, Windows and macOS). Its CI builds on Ubuntu and checks the build is reproducible.
- A RAM program (m-bootloader's SPEC, section 11.8) is a flat binary linked at `0x01C30000`,
  ending below `0x01C7FD80`, with an 8-byte `APP1` trailer. Under `run-ram` its entry argument
  is the ROM's callback pointer. It must turn off interrupts and the watchdog, move the stack,
  drop USB, set the clocks, and end by a reset.
- m-bootloader has drivers for the screen of both boards, keys, lights, clocks, the flash and
  polled USB-MIDI. No knob, ADC or sound code was found.
- pi32v2-isa's `tools/hwtest` tests processor instructions, not the board.

**What it means.** A self-test could be built in CI with the same pinned toolchains. Screen,
keys, lights and the flash ID can lean on m-bootloader. Knobs and sound must be written or
taken from a firmware whose licence allows it. Only a real unit proves any of it.

## Attestations ("built from source")

- GH/zvenson/fm1-build (MIT) is the shared workflow. It attests with
  `actions/attest-build-provenance`. Tags `v1` and `v2` are both in use.
- `GET /repos/{owner}/{repo}/attestations/sha256:<digest>` answered without a token for three
  of the hub's repositories, with the bundle in the answer. GitHub does not promise that, and
  it is rate limited.
- Rust: `sigstore-verify` 0.18 (Apache-2.0, about 22 direct dependencies) and
  `attestation-verify` 0.1.2 (MIT, GitHub only, offline, new). `sigstore` 0.16 says it does not
  verify attestations. None was compiled or tried on one of these bundles.
- With the command line: `gh attestation verify FILE --repo O/R --signer-workflow
  zvenson/fm1-build/.github/workflows/build.yml`.

**What it means.** A check in the app is practical: hash the package, fetch the bundle, verify
it, and hold the signer to fm1-build at a known tag. It proves where a package came from, not
that it is safe.

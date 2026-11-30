# Unit-test host coverage

`npm test` runs the unit suites applicable to the current host. The policy is in
`tests/helpers/test-platform-suites.ts` and is checked by
`tests/unit/test-platform-suites.test.ts`.

| Host | Runs | Does not run |
| --- | --- | --- |
| Linux | Shared tests and Linux descriptor/file-system contracts | Windows-native selected-file, EXE reader, and junction-race tests |
| Windows | Shared tests and Windows-native selected-file, EXE reader, and junction-race tests | Linux descriptor/file-system and individual POSIX-only process cases |
| Other | Shared tests | Both host-specific sets (no native reader backend verified) |

The test-runner serializes test **files** on every host because legacy
performance assertions use tight elapsed-time bounds. This avoids competing
filesystem/CPU tests generating unrelated timing failures. Vitest still runs
individual tests inside a file according to that file's own settings.

## Windows requirements

Use Node 22 and the Visual Studio C++ x64 build tools plus Windows SDK.
`npm test` invokes `scripts/prepare-unit-tests.mjs`, which rebuilds **both**
`georama-win-asset-read.exe` and `georama-win-selected-read.exe` from source.
A missing MSVC/SDK, failed build, or missing executable is a **test failure**,
never a skip. Native tests call `fs.access` in `beforeAll` and include an
adversarial junction-substitution regression. Focused `npx vitest` runs also
fail if the required helper is absent.

```powershell
npm ci
npm run build
npm test
```

## Linux requirements

```bash
npm ci
npm run build
npm test
```

The Electron E2E tests remain separate (`npm run e2e`); this policy does not
affect the corpus gate (`npm run corpus`), the GPU gate, or focused
`npx vitest run path/to/test.ts` invocations.

## Deliberate limitations and review policy

The exclusion lists are **file-granular**; they do not permit silently ignoring
failing Windows tests. Some excluded files still have shared assertions; the
portable suites below recover explicit cross-platform coverage. A new
exclusion requires an actual platform assumption, not merely a CI failure.
The Linux `/proc/self/fd` PCK archive reader is not implemented on Windows;
the host-aware policy does not implement or claim Windows PCK support.

### Exactly which files are excluded, and why

| File in `tests/unit/` | Not run on | Required platform assumption |
| --- | --- | --- |
| `assets-config-strength.test.ts` | Windows | Unix home/root discovery and symlink path-security fixtures |
| `assets-config.test.ts` | Windows | XDG, `~/.wine`, Unix absolute roots and symlink discovery fixtures |
| `assets-open.test.ts` | Windows | Linux `/proc/self/fd`, `O_NOFOLLOW`, and FIFO descriptor reads; public admission cases extracted |
| `assets-pck-file-strength.test.ts` | Windows | POSIX descriptor lifetime, filesystem metadata and PCK snapshot identity |
| `assets-pck-file.test.ts` | Windows | POSIX `O_NOFOLLOW` and FIFO descriptor behavior |
| `assets-store-strength.test.ts` | Windows | Linux PCK and descriptor-backed asset-store behavior; pure options extracted |
| `assets-store.test.ts` | Windows | Linux `/proc/self/fd` and FIFO-backed store sessions; user-only contracts extracted |
| `assets-symbol-store-strength.test.ts` | Windows | Linux PCK-backed symbol metadata and descriptor concurrency |
| `assets-symbol-store.test.ts` | Windows | Linux PCK descriptor and metadata source semantics; user-only contracts extracted |
| `assets-theme-store-strength.test.ts` | Windows | Linux user-theme admission with injected POSIX FileHandle.read gating |
| `assets-theme-store.test.ts` | Windows | Linux PCK-backed theme metadata sources and descriptor concurrency; user-only contracts extracted |
| `check-map-assets-cli.test.ts` | Windows | XDG config, Unix selected paths and Linux asset checker backend |
| `map-asset-check-strength.test.ts` | Windows | Linux selected-file/asset backend and XDG configuration |
| `map-asset-check.test.ts` | Windows | Linux asset-check integration through selected file and PCK backends |
| `selected-data-file-strength.test.ts` | Windows | POSIX `O_NOFOLLOW` and selected-map close semantics |
| `selected-data-file.test.ts` | Windows | Remaining POSIX `O_NOFOLLOW`, FIFO, descriptor faults and exact allocation contracts; public API cases extracted |
| `windows-asset-races.test.ts` | Linux | Win32 HANDLE and NTFS junction/reparse race behavior |
| `windows-asset-reader.test.ts` | Linux | Compiled Windows reader, HANDLE, reparse and Win32 paths |
| `windows-selected-files.test.ts` | Linux | Compiled Windows selected-file reader and held HANDLE policy |

All other unit files run on both native platforms. `core-boundary.test.ts`
contains one **individual Windows skip**: symlink creation can require Windows
Developer Mode or elevated privileges. Native junction/reparse rejection is
tested in `windows-asset-races.test.ts`. The policy unit test requires that
every excluded filename appear explicitly in this documentation.

The shared `selected-config-errors-portable.test.ts` configures the real
selected-file helper on Windows and uses canonical temporary paths. It fails
if that helper is unavailable; decoder/parser assertions then run on bytes
returned by the actual host-specific reader. Linux uses held POSIX reads.

The Linux full-suite timing failures observed under file parallelism
initially reproduced green (163/163 across the four affected files) with
`--no-file-parallelism`. Another sparse-array test counted allocation/GC pauses
in its parser timing; it now constructs its fixture outside the timed section
and traps element access and enumeration, retaining a no-iteration guarantee.
This config runs files serially by default.

A newly created unit test is included on both platforms by default. Only add a
file to a host-specific exclusion after reviewing and documenting its actual
platform assumptions. Do not skip failing cross-platform regressions.

The shared `network.test.ts` mocks Electron's unused `session` export, and the
launcher wiring unit test points Electron package resolution at a fake
distribution while its child-process spawn is mocked. Neither unit test needs
to download or execute the Electron runtime; actual Electron startup remains
in the separate E2E/packaged gates.

## Portable assertions moved out of Linux-only files

The following contracts are now tested on **both** hosts through explicit
`*-portable.test.ts` files. Their originals no longer duplicate those checks
in the Linux-only suite:

| Shared suite | Source previously excluded on Windows | Coverage |
| --- | --- | --- |
| `assets-config-parser-portable` | `assets-config.test.ts` | Native absolute-path policy, frozen JSON parsing, bad types/paths, proto-pollution, UTF-8 size cap and seeded fuzz |
| `assets-config-limits-portable` | `assets-config-strength.test.ts` | Exact config byte boundaries and maximum number of roots |
| `selected-config-errors-portable` | `selected-config-file-strength.test.ts` | Reader, decoder and parser error type/identity across actual selected JSON files |
| `corpus-verdict-portable` | `corpus-runner.test.ts` | Opaque corpus-output parsing and fail-closed pass/fail verdicts |
| `assets-store-options-portable` | `assets-store-strength.test.ts` | Frozen limits, cap validation before I/O, rejection of non-record options |

Host-specific files retain the filesystem traversal, POSIX symlink/FIFO,
Linux descriptor and backend-specific behaviors. The shared `protocol.test.ts` runs on Linux and Windows. On Windows it uses
real NTFS directory junctions for the in-root, outside-root and sibling-prefix
containment fixtures, with filesystem-read positive controls; Linux retains
its original file symlinks. The case/trailing-dot aliases use the host's
actual canonical resolution and must return the exact trusted bytes or a
path-free 404. Only its two FIFO tests are Linux-only individual skips.
No production protocol behavior is changed. The shared `selected-data-file-portable.test.ts` exercises public selected-file
admission, typed errors, literal path forms, caps, actual byte reads and result
independence through both real host backends. Windows uses the configured
compiled helper; a missing executable fails setup. The pre-I/O cases observe
both Node file opens and helper spawn. Two Windows-only lexical cases skip on
Linux; the existing Linux descriptor injection, sparse hard-cap, FIFO, exact
backing-buffer and snapshot/close tests remain host-specific. Windows returned
views may use pooled Buffer backing storage, so independent visible regions,
not exact underlying ArrayBuffer size, are the cross-host contract. The
remaining asset reader cases are split below by backend.

Both `selected-config-file.test.ts` and `selected-config-file-strength.test.ts`
now run on both native hosts through their actual selected-data backends.
Windows uses canonical temporary paths, literal drive-qualified config values,
and a verified ancestor-junction rejection in place of a file symlink. Linux
retains its original opaque punctuation and file-symlink cases. The two
POSIX descriptor-close tests and one FIFO test are individually Linux-only;
shared composition tests verify decoding waits for the reader promise,
including a real backend read. Windows `PATH` rather than `EXTENSION` is
expected for noncanonical trailing separators/spaces. No production policy
or reader code changes.

The shared `assets-user-store-portable.test.ts` moves 29 existing user-only image,
symbol metadata and theme metadata cases from the three Linux-only store files.
On Windows it configures and requires the compiled native asset helper; on Linux
it uses the held-descriptor reader. Canonical temporary paths avoid inherited
TEMP aliases. It additionally exercises four mixed-method admissions, BUSY,
missing-root precedence, and close drain using actual user reads on both hosts.
The original PCK cases and injected FileHandle.read/descriptor lifetime tests
remain Linux-only, including user-only memory-region instrumentation that
cannot observe Win32 helper IO. No production code or Windows PCK change.

The shared `assets-open-portable.test.ts` moves platform-independent asset
reader admission, typed errors, cap/segment boundaries, allowed data suffixes,
Unicode and literal percent names, and actual byte reads to both native hosts.
The pre-I/O assertions observe Node open/realpath and helper spawn; the helper
is required on Windows and its spawn wrapper calls the real process function.
Linux-specific root symlink semantics, descriptor anchoring, FIFO, injected
fstat/read/close faults and exact POSIX flag observations remain in
`assets-open.test.ts`. Windows-specific junction/reparse and HANDLE races
remain in their native suites. No native reader policy changes.

The shared `corpus-runner.test.ts` exercises recursive discovery, sorting,
deduplication and actual child-process round-trip checks on generated maps.
Windows uses a real directory junction (with a filesystem-read positive
control); file symlink creation skips only on Windows EPERM. POSIX filenames
containing CR/LF and FIFO fixtures are individually host-limited. The existing
colon-separated corpus-list parser is tested as a pure POSIX contract on both
hosts; this does not add Windows drive-list syntax or production map support.
The gate receives explicit root arrays/strings and reads only synthetic maps.

The `launcher-display.test.ts` suite uses a simulated Linux socket filesystem
with explicit POSIX paths even on Windows, and a mocked spawn for actual
launcher wiring. The native launcher chooses its own platform signal list.
These are unit tests, not evidence of Wayland or real signal delivery on Windows.
The shared `assets-discovery-portable.test.ts` uses temporary native paths and
real stat calls for explicit/conventional discovery, with host-specific
configuration location and a Windows negative scan control. Linux Wine and
bounded mount-traversal tests remain in their original suites. Discovery of a
PCK filename is not permission to read the archive or Windows PCK support.

The shared `map-asset-check-portable.test.ts` configures both real
Windows helpers and uses user-only synthetic maps with no PCK archive. It
exercises the native selected-file/asset pipeline, valid/empty/unresolved
report rows and phase/close orchestration. The original Linux archive-positive
suite remains unchanged. The shared CLI syntax probe runs only help and usage
cases; it does not claim Windows positive CLI support or bind helpers in the
production CLI. No production code changes.

The shared `gl-runner-lifecycle.test.ts` executes the real runner
source with deterministic bundle/launcher/debugger stubs in a Node child.
Its eight non-signal cases are portable; the two POSIX signal-delivery/exit
status cases remain Linux-only individual skips on Windows. These tests
verify runner orchestration, not actual Windows process containment or GPU
behavior. The runner is the upstream synthetic-only #60 implementation.

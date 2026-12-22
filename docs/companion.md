# Companion and installer

The companion is a Node.js program on the tester's computer. It replays recordings and runs test suites with Playwright, and can run Deep scans. Chrome extensions cannot start programs, so Chrome starts a **native messaging host**, and the host starts the companion.

For an overview and a performance improvement plan, see [The Bhramastra Companion](./infrastructure/companion-complete-guide.md).

## Parts

```mermaid
flowchart LR
  subgraph Chrome
    Panel["Side panel"] --> Worker["Extension worker"]
  end
  Worker <-->|"native messaging"| Host["nativeHost.mjs"]
  Worker <-->|"HTTP on 127.0.0.1<br/>bearer token"| Companion["companion.mjs"]
  Host -->|"start, stop, health"| Companion
  Companion --> Browser["Installed Chrome or Edge<br/>(Playwright)"]
  Installer["install.mjs"] -->|"writes launcher and<br/>browser registration"| Host
```

## How a connection is made

```mermaid
sequenceDiagram
  participant Worker as Extension worker
  participant Chrome
  participant Host as Native host
  participant Companion
  Worker->>Companion: GET /v1/health (saved address)
  Note over Worker,Companion: not running, or token no longer valid
  Worker->>Chrome: sendNativeMessage ensure_running
  alt host not registered
    Chrome-->>Worker: host not found
    Worker-->>Worker: show the install command
  else registered
    Chrome->>Host: start launcher script
    Host->>Companion: reuse, replace if older, or start on a free port
    Host-->>Worker: address and pairing token
    Worker->>Companion: POST /v1/pair
  end
```

A running companion reports a fingerprint of its own file. When it differs from the file on disk (after an update), the host replaces it, unless it is in the middle of a run.

## Installed layout

| Path under `~/.bhramastra` | Contents |
| --- | --- |
| `app/node` (`node.exe`) | Official Node.js binary |
| `app/server/` | `companion.mjs`, `nativeHost.mjs`, `install.mjs` |
| `app/node_modules/` | `playwright` and `@playwright/test`, at the repository's version |
| `app/bhramastra-native-host.sh` (`.cmd`) | Launcher Chrome runs; sets the settings below |
| `app/com.bhramastra.companion.json` | Windows only: the host manifest the registry points to |
| `companion-state.json`, `allowed-origins.json`, `auth/`, `runs/` | State, allowed addresses, saved logins, reports |

## Installer design

Source: `server/install/`. Each file has one job, and the install steps depend on interfaces, not on the file system or an operating system.

```mermaid
classDiagram
  class InstallService { install() uninstall() }
  class HostPlatform { <<interface>> dataDir nodeFileName browsers }
  class LauncherScript { <<interface>> build() readOrigins() }
  class HostRegistrar { <<interface>> register() unregister() }
  class InstallerFiles { <<interface>> read() write() copyDir() remove() }
  InstallService --> HostPlatform
  InstallService --> InstallerFiles
  HostPlatform --> LauncherScript
  HostPlatform --> HostRegistrar
  LauncherScript <|.. posixLauncher
  LauncherScript <|.. windowsLauncher
  HostRegistrar <|.. manifestFileRegistrar
  HostRegistrar <|.. registryRegistrar
```

| File | Responsibility |
| --- | --- |
| `args.ts`, `origins.ts` | Read and check what was typed |
| `launchers.ts` | The launcher script for each shell |
| `registrars.ts` | Telling a browser about the host |
| `platforms.ts` | One object per operating system. A new system is a new entry; the service does not change. |
| `service.ts` | The order of the install and uninstall steps |
| `ports.ts`, `cli.ts` | The interfaces for files and commands, and their real implementations |

## Packaging

`pnpm companion:package [target...]` writes `release/`.

```mermaid
flowchart LR
  Build["pnpm build:server"] --> Payload
  Deps["npm install playwright"] --> Payload["Payload folder per target"]
  Node["Node.js from nodejs.org<br/>checksum verified"] --> Payload
  Payload --> Archive["bhramastra-companion-TARGET.tar.gz"]
  Archive --> Sums["SHA256SUMS"]
  Scripts["packaging/install.sh, install.ps1"] --> Release["release/"]
  Archive --> Release
  Sums --> Release
```

Targets are listed in `scripts/installer/targets.mjs` (macOS arm64 and x64, Linux x64, Windows x64). The download address comes from `packaging/release-url.txt`; `BHRAMASTRA_RELEASE_URL` overrides it for the install scripts, and `WXT_COMPANION_RELEASE_URL` for the command the extension shows.

`pnpm companion:smoke` installs this computer's package with the real script into a temporary home folder, starts the companion through the native host and replays one step. CI runs it on Linux, macOS and Windows. On Windows it writes registry keys, so run it there only on a CI machine.

## Run it from source

```sh
pnpm install
pnpm exec playwright install chromium
pnpm companion:install-host <extension id>     # macOS, Linux and Windows
```

This registers the files in `dist-server/` with your own Node.js and Playwright's Chromium. Or start the companion by hand and paste its address and token into Scan settings:

```sh
pnpm scan:companion
```

## Settings

| Variable | Meaning |
| --- | --- |
| `BHRAMASTRA_BROWSER_CHANNEL` | `chrome` or `msedge`: drive an installed browser. Set by a packaged install. Unset: Playwright's Chromium. |
| `BHRAMASTRA_ALLOWED_ORIGIN` | Public addresses the companion may test, comma separated. Local addresses are always allowed. People normally allow an address from the panel instead. |
| `BHRAMASTRA_COMPANION_TOKEN`, `BHRAMASTRA_COMPANION_PORT`, `BHRAMASTRA_EXTENSION_ORIGIN` | For a companion started by hand |

`pnpm companion:install-host <id> --add-origin <address>`, `--allow-origin` and `--clear-allowed-origins` manage the addresses written into the launcher.

## Security

- The companion listens on `127.0.0.1` only and requires the pairing token on its routes.
- The browser registration names the extension ids that may talk to the host.
- The companion builds every test file itself from validated data. The extension never sends code.
- Downloads are checked against `SHA256SUMS` from the same release. This detects damage, not a replaced release: protect the GitHub account and release permissions accordingly.
- The package is not code-signed. The command-line install is not subject to the macOS and Windows download warnings that a double-click installer would show.

## Known limits

- The `/v1/health` capabilities are `table-checks` and `long-recordings`. A companion without the second keeps the panel to 500 steps, 20,000 characters per typed value and one-request replays. Long replays run as polled jobs (`/v1/replays/:id`), kept in memory: a companion restart ends them, and the panel says "Replay was interrupted".
- Checked end to end on macOS (Apple silicon). Linux and Windows are covered by the CI smoke test, which starts the host directly, not through Chrome. On Windows, confirm once with real Chrome that the companion keeps running after the host exits.
- Linux on ARM has no package.
- A browser installed outside its usual folder is not detected.

## API Workbench: the Computer runner

The companion can send API Workbench requests from this computer (`/v1/api/*`). It uses Node's undici, so it can send any header (Host, Cookie), follows redirects hop by hop, keeps a cookie jar per environment (requests sent at the same time queue their cookie writes, so none is lost), uses HTTP/2 and reports DNS, TCP, TLS, first-byte and transfer time. The browser runner cannot do these things; the runner picker in the Console shows both side by side before Send.

| Route | Use |
| --- | --- |
| `POST /v1/api/execute` | Body: `{ protocol, environmentId, approvedOrigins, execute }` (the same request the extension received from the Console). The answer is NDJSON: one `ExecutionEvent` per line, ending with `completed` or `error`. |
| `POST /v1/api/cancel` | `{ protocol, executionId }`. Closing the connection also cancels. |
| `GET /v1/api/status` | Capabilities of the runner and whether the keyring is usable. |

Rules the companion enforces, because the Console is not trusted:

- The usual token, origin and `127.0.0.1` checks apply. These routes also need the paired extension (the token alone is refused with 403).
- `approvedOrigins` come from the extension, which asks the person before a new address. The companion refuses any destination outside them, and checks every redirect hop again (`redirect_not_approved`).
- No private-network guard here: it is the person's own machine. Size limits, deadlines and redaction match the browser runner.
- Cookies are kept in `~/.bhramastra/api/cookies/` (files mode `0600`, one per account, workspace and environment). Secret values are read from the keyring by name and never appear in events.

**Secrets:** the keyring library is not chosen yet ([spike S5](./Workbench/spikes/s5-keyring.md)). Until it is, `GET /v1/api/status` says `keyring: unavailable` and a request that needs a secret is refused as a missing secret. Secrets saved in the extension are not sent to the companion.

**Troubleshooting**

| You see | Do |
| --- | --- |
| The picker has no "This computer" choice | The companion is not running or not paired. Start it (or let the extension start it), then choose **Check again**. |
| "Tool error" in the middle of a send | The companion stopped. Nothing is known about the API's answer; start the companion and send again. |
| `destination_denied` or `redirect_not_approved` | The address, or a redirect target, was not approved in the extension. |
| Cookies seem stuck | Delete `~/.bhramastra/api/cookies/` while the companion is stopped. |

The packaged install adds the `undici` package next to Playwright. The companion bundle includes the workspace packages (`api-core`, `api-node`).

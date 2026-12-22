# Spike S5: Keyring for the Computer runner

Date: 2026-12-22
Status: **Open: a person must choose.** The code depends on the `Keyring` interface only, so the choice can be made later without touching the runner.
Plan: [08 Companion runner](../../plans/workbench/08-companion-runner.md)

## Question

Which library lets the companion keep secret values (API tokens, client secrets) in the operating system's keyring on
macOS, Windows and Linux, with a licence and install cost the product can accept?

## What is built

`packages/api-node/src/keyring.ts` has the `Keyring` interface (`get`, `set`, `delete` by service and account), an
in-memory fake for tests, and a stub (`createUnavailableKeyring`) that answers "keyring unavailable" to every call.
`createKeyringSecretResolver` turns a keyring into the runner's `SecretResolver`. Until a library is chosen the
companion uses the stub, so a request that needs a secret is refused with a missing secret; nothing is written to disk.

## Candidates (not verified here; check each before choosing)

| Candidate | How it reaches the keyring | Points to check |
| --- | --- | --- |
| `@napi-rs/keyring` | Prebuilt native module over the Rust `keyring` crate | Prebuilt binaries for all three platforms and arm64; licence (MIT expected); size in the installer |
| `keytar` | Native module (libsecret, Keychain, Credential Vault) | Archived upstream; needs a native build or prebuilds; libsecret on Linux |
| Shell out to `security` (macOS), `secret-tool` (Linux), PowerShell `CredentialManager` (Windows) | The platform's own command line | No dependency, but three code paths, secrets pass through process arguments or stdin, and `secret-tool` may be missing |
| Encrypted file with a key held by the user (passphrase) | Our own code | Not an OS keyring; the person types a passphrase; weakest on convenience, no native code |

## What a person must decide

1. Which candidate, after checking its licence, its prebuilt binaries for the targets in `scripts/installer/targets.mjs`,
   and that the installer's `npm install --ignore-scripts --omit=optional` can still deliver it (a native module with
   optional per-platform packages needs the optional packages that match the target).
2. What the companion does on a Linux machine with no secret service: keep the stub (refuse secrets), or offer the
   encrypted file.
3. Whether the Console may show the keyring name ("macOS Keychain") in the runner capability table.

## What was not verified

No keyring was called on any operating system here. Real verification on macOS, Windows and Linux is still to do.

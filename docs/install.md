# Install Bhramastra

For testers. You need Google Chrome 116 or later (Microsoft Edge also works). No Node.js, no developer tools and no administrator rights.

```mermaid
flowchart LR
  A["1. Add the extension<br/>from the Chrome Web Store"] --> B["Record, review, export, scan"]
  A --> C["2. One-time command<br/>for running test suites"]
  C --> D["Run suite"]
```

## 1. Add the extension

Open the Bhramastra page in the Chrome Web Store and click **Add to Chrome**. Then click the Bhramastra toolbar icon to open the side panel. Updates arrive on their own.

If your team has not published it to the store yet, use a [build from source](./testing-and-deployment.md) instead.

Recording, review, export, Quick audit and Deep scan work now.

## 2. Set up test runs (once)

Running a test suite or replaying a recording needs the **companion**: a small program on your computer that drives your own Chrome. The panel shows a card with one command when the companion is missing.

| Computer | Open | Then |
| --- | --- | --- |
| Mac | **Terminal** (press ⌘ Space, type "Terminal") | Paste the command, press Enter |
| Linux | A terminal | Paste the command, press Enter |
| Windows | **PowerShell** (press Start, type "PowerShell") | Paste the command, press Enter |

Always copy the command from the panel: it contains your extension's id. It looks like this:

```sh
curl -fsSL <release address>/install.sh | sh -s -- <extension id>
```

```powershell
$env:BHRAMASTRA_EXTENSION_ID='<extension id>'; irm <release address>/install.ps1 | iex
```

The download is about 40 MB. When it finishes, go back to Chrome: the panel connects by itself within a few seconds.

```mermaid
sequenceDiagram
  actor You
  participant Panel as Side panel
  participant Terminal
  participant Release as GitHub release
  participant Chrome
  Panel->>You: Card with the install command
  You->>Terminal: Paste and press Enter
  Terminal->>Release: Download package and checksum
  Terminal->>Terminal: Verify, install into your home folder
  loop every 4 seconds
    Panel->>Chrome: Is the companion there?
  end
  Chrome->>Panel: Yes, connected
```

## What gets installed

Everything goes into the `.bhramastra` folder in your home folder. Nothing is added to system folders.

| Item | Where |
| --- | --- |
| Program (Node.js, Playwright, companion) | `~/.bhramastra/app` |
| Saved logins, run reports, allowed addresses | `~/.bhramastra` |
| A small file that tells Chrome the program exists | The browser's `NativeMessagingHosts` folder (macOS, Linux) or a registry key under `HKCU` (Windows) |

## Update or repair

Run the same command again. Addresses you allowed stay, and a running companion is replaced.

## Remove

```sh
curl -fsSL <release address>/install.sh | sh -s -- --uninstall
```

```powershell
$env:BHRAMASTRA_UNINSTALL='1'; irm <release address>/install.ps1 | iex
```

Add `--purge` (macOS, Linux) to also delete saved logins and reports.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `Install Google Chrome (or Microsoft Edge) first` | Install one of them in the usual place, then run the command again. |
| `The download is damaged` | Run the command again. |
| `curl: (22) ... 404` | No release has been published yet. Ask whoever gave you the extension. |
| The card stays after the command finished | Check the command came from this panel (the id must match), then close and reopen the panel. |
| `Linux on ARM is not supported yet` | Use an x64 computer, or run the [companion from source](./companion.md#run-it-from-source). |
| Your company blocks scripts | Ask IT to run the command, or to allow the release address. |

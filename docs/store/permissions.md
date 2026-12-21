# Permission justifications

For the Web Store dashboard's privacy tab. Update this when `wxt.config.ts` changes.

| Permission | Justification |
| --- | --- |
| `sidePanel` | The whole interface is a side panel next to the app being tested. |
| `storage` | Saves recordings state, settings and sign-in session on the computer. |
| `tabs` | Finds the tab being tested, follows tabs it opens and reads its address. |
| `scripting` | Adds the recorder to the tab being tested when it is not there yet. |
| `webNavigation` | Records page changes and frames during a session. |
| `webRequest` | Only notices that the tested site asked for a browser sign-in dialog (HTTP basic auth), so the export can ask for the login at run time. It does not block, change or read requests, and Chrome shows no warning for it. |
| `downloads` | Saves exported test scripts and reports to the computer. |
| `identity` | Signs in with Google, Microsoft or GitHub through Chrome's sign-in window, and signs in to an API's OAuth 2.0 provider when the person asks for a token in API Workbench. |
| `nativeMessaging` | Starts the optional companion program that runs test suites on the same computer. |
| `debugger` | Used only when the person starts a Deep scan or the AI Tester, to read console errors, network failures and performance, and to simulate slow or failing connections. Chrome shows its debugging bar while attached. |
| Host access (`http://*/*`, `https://*/*`) | Testers test their own applications on any address, including internal and staging hosts that cannot be listed in advance. |

Builds that opt into the Workbench connection check declare `externally_connectable` for the configured Admin
Console host and port. The extension checks the exact origin and accepts only a top-level readiness message with
the account and workspace IDs, and, for Console Send, a request the person wrote in the Console. A request is sent only
to a destination the person approved in a window the extension opens itself, and without the browser's cookies. The
approval list (origins only) stays in the extension's local storage. Secret values the person types for
API Workbench (for example an API token) are kept in the same local storage, per account, workspace and address, and
are read only by the extension to send a request to that address. OAuth 2.0 tokens are kept only in the extension's
session storage (memory, never written to the Chrome profile) and are gone when the browser closes. This manifest restriction adds no Chrome
permission grants.

**Remote code:** No. All code is in the package.

**Data usage** (declare in the dashboard, matching the [privacy policy](../privacy-policy.md)): personally identifiable information (account email and name, only with sign-in), authentication information (sign-in session; an AI provider key if the person adds one), web history and user activity (pages and actions recorded during a session), website content (text and screenshots in test results). Not sold, not used for advertising or credit decisions.

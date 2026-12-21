# Privacy policy

Bhramastra is a browser extension for testing web applications. This page says what it handles and where it goes.

## Without an account

Everything stays on your computer, in the browser's storage and in the `.bhramastra` folder of the optional companion program. We receive nothing. There is no analytics or advertising.

## What is recorded

Only while you record, scan or run tests: the addresses of pages, the elements you use, text you type and text shown on the page, timings, errors, and screenshots of failed test steps. Recording starts and stops when you say.

Pages of other sites that the recording tab visits are recorded too, unless the setting "Keep recording when the tab goes to another site" is off or you stop recording on that site. The panel lists each such site while you record.

Values that look like passwords, one-time codes and card numbers are replaced before they are saved in steps. This detection is not perfect: check exports before sharing them, and use test data rather than real personal data.

A stroke drawn on a canvas, such as a signature, is kept with the step on this computer. When a case is shared with the team, a stroke on something that looks like a signature pad is replaced by a plain line.

Table checks keep the values the tester chose (a row key, an expected value or pattern, column names). The table contents read while choosing are not stored. When a case is shared with the team, values that look personal (emails, phone numbers, long numbers, tokens) are replaced in the check and in its summary.

PDF checks read the PDF on this computer; only the expected values are shared. The PDF's text is never stored or uploaded, and is not sent to AI descriptions. When a case is shared with the team, expected values that look personal are replaced in the check and in its summary.

## If you sign in to a team workspace

Your name, email and profile picture from the sign-in provider are stored by our backend provider, Supabase (region: Tokyo). Finished work is shared with your workspace's members: submitted test cases and their recordings (where the workspace allows it), suites, run results and failure screenshots, scan reports, shared elements and steps, environment and page names, and page performance measurements. Typed values that look personal are removed before upload.

Invite emails are sent through Resend, to the address the inviter typed.

Workspace owners and admins control how long runs, recordings and activity logs are kept. To delete your account or data, ask your workspace owner or contact us.

## If you use the AI Tester with your own key

The "experienced" tester sends what it sees on the tested page, and your instructions, to the provider of the key you added (Anthropic, OpenAI or Google), under that provider's terms. The key stays in your browser. Typed usernames and passwords are not sent; the model sees placeholders. The "junior" tester uses Chrome's on-device model.

## Connectors a workspace admin turns on

- **Jira.** When someone presses Create Jira issue and sends the preview, the report (title, expected and actual result, steps, environment, error text, their name, and the failure screenshot if the admin allows it) goes to the workspace's Atlassian site. The Atlassian tokens stay on our server, encrypted.
- **AI tools (MCP).** Off until an admin turns it on. A member can then create a personal token, and the AI tool holding it reads the workspace's test cases, suites, runs, scan reports and, if allowed, failure screenshots. What the tool reads goes to that AI tool's provider, under its terms.

## Other connections

- Signing in opens your chosen provider (Google, Microsoft, GitHub).
- Installing the companion downloads files from GitHub.
- Scans and test runs connect to the sites you test.
- API Workbench sends the requests you write in the Admin Console from your browser, only to addresses you approve in the extension. The request and the response stay between your browser and that address. If you save a request, its definition and its variables, without credential values, are stored in your team's workspace in Supabase and are visible to its members; responses are never saved. Secret values you set for API Workbench (such as an API token) stay in the extension on your computer, for one account, workspace and address, and are sent only to that address with requests you send; Bhramastra's servers never receive them, and a saved request keeps only the secret's name. If you use OAuth 2.0, the extension asks the token address you entered for a token with the client ID and secret you set; the token stays in the extension's memory only (it is not written to disk and is gone when you close the browser), is sent only to the API address it was issued for, and Bhramastra's servers never receive it. A saved request keeps the OAuth 2.0 settings (addresses, client ID, scopes) but no secret or token. The list of approved addresses stays in the extension on your computer.

## What we do not do

We do not sell data, use it for advertising or credit decisions, or let people read it except to run the service at your request, for security, or where the law requires it.

## Contact

Open an issue at <https://github.com/ravichandola/Bhramstra-New-Age-Ultron/issues>.

## Feature access

Owners and admins of a workspace can switch features off for a person. The workspace stores which features,
who changed them and when.

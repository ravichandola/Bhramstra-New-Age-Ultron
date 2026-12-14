# Privacy policy

Bhramastra is a browser extension for testing web applications. This page says what it handles and where it goes.

## Without an account

Everything stays on your computer, in the browser's storage and in the `.bhramastra` folder of the optional companion program. We receive nothing. There is no analytics or advertising.

## What is recorded

Only while you record, scan or run tests: the addresses of pages, the elements you use, text you type and text shown on the page, timings, errors, and screenshots of failed test steps. Recording starts and stops when you say.

Values that look like passwords, one-time codes and card numbers are replaced before they are saved in steps. This detection is not perfect: check exports before sharing them, and use test data rather than real personal data.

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

## What we do not do

We do not sell data, use it for advertising or credit decisions, or let people read it except to run the service at your request, for security, or where the law requires it.

## Contact

Open an issue at <https://github.com/ravichandola/Bhramstra-New-Age-Ultron/issues>.

## API suites

When you run an imported API suite, the extension sends requests to the addresses you set (the API and its
sign-in address) with the credentials you type. Credentials stay in the browser's memory until Chrome closes.
Suites and results are stored on this computer.

If you press **Share with team**, the suite is stored in your workspace on the Bhramastra backend: addresses,
request bodies, checks and recorded baseline values, without your credentials. Runs of a shared suite add a
summary to the workspace: case title, outcome, status code and time, and who ran it. Response bodies are not
sent. Members of the workspace can read them.

Owners and admins can switch features off for a person; the workspace stores which, and who changed it.

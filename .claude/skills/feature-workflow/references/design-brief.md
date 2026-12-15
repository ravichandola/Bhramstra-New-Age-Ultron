# Design brief template

Use this for M and L changes. Decide; do not list options without a choice. Leave out a section only by writing
"Not affected" and why. An M brief fits on one screen; an L brief is saved as `docs/plans/<yyyy-mm-dd>-<slug>.md`.

```markdown
# <Feature name>: design

Size: M | L · Author: Claude, for <user> · Status: proposed

## Problem
Who has the problem, what they do today, why it matters. One paragraph.

## Goals and non-goals
- Goal: <observable outcome, testable>
- Non-goal: <what this deliberately does not do>

## Constraints and assumptions
MV3 service worker lifetime, offline use, team versus local mode, feature access, existing data, browser support.
Each assumption made without asking the user is listed here.

## Approach
How it works, in the order things happen. A small mermaid diagram if more than two parts talk to each other.
Name the modules: new ones, and existing ones that change.

## Alternatives considered
| Option | Why not |
| --- | --- |
| <option> | <reason> |

## Data and interfaces
Types, store shape, message formats between panel, worker, content script and companion, REST or Edge Function
contracts, and database tables with their row-level security. Say how existing data keeps working (migration,
default values, version field).

## Failure modes
What happens when: the worker restarts, the network drops, the user is signed out, the companion is missing,
input is huge or malformed, two people edit the same thing. The user sees <what>, and the data stays <how>.

## Security and privacy
Who can read and write what. Where tokens live. What leaves the computer. Input that must be validated.
Anything the privacy policy must mention.

## Testing
Unit: <modules and the behaviour each test proves>. Database: <PGlite tests for the policies>.
E2E: <spec, or why not>. Manual: <steps>.

## Rollout and rollback
Order of deployment (migration first?), feature switch if any, and how to undo it.

## Open questions
Only those the user must answer, each with your recommended answer.
```

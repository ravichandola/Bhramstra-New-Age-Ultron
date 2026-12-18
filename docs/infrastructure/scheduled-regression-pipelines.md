# Scheduled regression pipelines

**Status:** Proposed architecture. Today the Console can send a run to the tester’s side panel and local companion. The CI export runs independently on a server. The design below adds scheduled server execution directly to the Console.

A workspace admin opens **Pipelines**, chooses an approved automation suite, selects an environment and an execution provider, then saves a schedule. At the scheduled time, Bhramastra takes a fixed copy of the approved tests and starts the run. The Admin Console shows progress and the final report. Each night can pick up newly approved changes automatically. The tester’s computer can be off.

## 1. What admins configure

The setup has four steps. An owner or admin can create, test, enable, pause and edit a pipeline. An authorized member can view its runs and reports and, if granted permission, start or stop a run. The service checks permissions on every request.

| Step | Fields | Example |
| --- | --- | --- |
| Suite | Name, automation suite, enabled tests and data sets. Show how many tests are ready and flag cases that cannot run. | **Nightly Regression**, **Full Regression** |
| Environment | Registered target URL, allowed origins, credential profile and test data profile. | **Staging**, internal app, per-worker test accounts |
| Execution | Azure DevOps Pipelines, Jenkins, GitHub Actions or **Private server**. Select the saved connection and fill in its provider settings. | **Private server**, pool **QA Linux** |
| Schedule | Local time, IANA time zone, days, overlap policy, maximum queue wait and run timeout. | Daily at **02:00 Asia/Kolkata**, skip if already running |

Advanced settings include shard count, workers per shard, maximum active shards, retry limit and evidence retention. The review step shows the next scheduled runs, available runner capacity when known, and the maximum requested test concurrency. **Test connection** checks identity and provider access. **Run smoke test** runs a small approved subset to check actual browser access, sign-in and report delivery. A connection check alone cannot prove the target app is reachable. **Run now** uses the same execution path as a scheduled run.

For example, the admin selects **Full Regression**, **Staging**, **Private server → QA Linux**, and **02:00 Asia/Kolkata**. They set 10 shards, 2 workers per shard and a maximum of 5 active shards. That run can use up to 10 simultaneous tests. If the same team chooses **Azure DevOps Pipelines**, the suite and schedule stay the same, and the Azure pipeline supplies the jobs.

## 2. System architecture

The Console manages configuration and reports. A server-side scheduler and dispatcher start jobs. Playwright runners execute the tests on the selected infrastructure.

```mermaid
flowchart LR
  Admin["Admin Console"] --> API["Bhramastra API"]
  API --> DB["Postgres: pipelines, runs and shard status"]
  Scheduler["Scheduler"] --> DB
  DB --> Orchestrator["Snapshot builder and dispatcher"]
  Orchestrator --> Storage["Private storage: snapshots and evidence"]
  Orchestrator --> Azure["Azure DevOps Pipelines"]
  Orchestrator --> Jenkins["Jenkins"]
  Orchestrator --> GitHub["GitHub Actions"]
  Orchestrator --> Queue["Private runner queue"]
  Azure --> CI["Provider jobs and agents"]
  Jenkins --> CI
  GitHub --> CI
  Private["Private server runner"] -->|"Claim jobs over outbound HTTPS"| Queue
  CI --> Target["Approved test environment"]
  Private --> Target
  CI --> Ingest["Run and result API"]
  Private --> Ingest
  Ingest --> Storage
  Ingest --> DB
  DB --> Reports["Admin Console: history and reports"]
```

| Component | Responsibility |
| --- | --- |
| Pipeline API | Stores workspace configuration, validates provider and environment references, and checks access. |
| Scheduler | Finds due pipelines, creates runs once per occurrence and applies limits on overlap. |
| Snapshot builder | Reads approved revisions, resolves blocks, shared elements and test data, then saves one versioned manifest and its shard assignments. |
| Dispatcher | Starts one provider run or enqueues shards for a private pool. Tracks provider status and handles retry, cancellation and missing updates. |
| Runner | Reads its assignment, verifies the snapshot, resolves app credentials, generates specs with the pinned Bhramastra generator and runs Playwright. |
| Results service | Accepts status and evidence, validates test counts and produces a single paginated report for the whole run. |

Store configuration and durable queue state in Postgres. Store snapshots and large evidence in private object storage. Run snapshot preparation and dispatch in a server worker that can be restarted safely. Browser processes and large report processing run outside the request path of the Console.

## 3. Execution providers

A connection tells Bhramastra **how to start a job**. An environment tells a runner **which application to test**. A company can use GitHub Actions as the provider and still run its jobs on agents inside its private network.

| Provider | What the admin enters | One-time setup | How a run starts |
| --- | --- | --- | --- |
| **Azure DevOps Pipelines** | Organization, project, pipeline ID, approved ref, connection identity and expected agent pool. | Add a Bhramastra job template to the Azure pipeline. Register an authorized Microsoft Entra service identity for Azure DevOps Services. Set the agent pool in the reviewed YAML. | Bhramastra calls the Run Pipeline API with a run ID and connection-safe inputs. Track the Azure run ID. The Azure pipeline creates the shard jobs. |
| **Jenkins** | Approved controller URL, job path, connection identity and expected agent label. | Install a parameterized Jenkins pipeline and give a dedicated account permission to start and read that job. For an internal controller, install a connection agent inside the network and keep its Jenkins credential there. | Bhramastra or the connection agent calls the parameterized build endpoint. Follow the queue item to the build number. The Jenkins job creates the shard jobs. |
| **GitHub Actions** | App installation, repository, workflow file and approved branch or tag. | Install a GitHub App with Actions write access on the selected repository. Add a reviewed workflow with `workflow_dispatch` inputs and a runner matrix. Job runner labels are set in that workflow. | Bhramastra dispatches the workflow with a run ID. The workflow registers its provider run ID and starts the matrix jobs. |
| **Private server** | Registered runner pool and expected slots. An optional private hostname or IP identifies the server in the Console. | Install the Bhramastra runner service on one or more always-on Linux machines or containers. Register it with a short-lived enrollment token and assign it to a workspace pool. | Each runner connects to Bhramastra over outbound HTTPS, claims an available shard and reports progress. A private IP alone cannot start a job. |

Azure DevOps Services is the initial Azure scope. An on-premises Azure DevOps Server needs a separate compatibility check and a private connection path. A private Jenkins controller can use the connection agent to claim dispatch requests for one approved controller and job. The connection agent starts the Jenkins job. Jenkins agents still execute its browser tests. A fully disconnected network would require a separately deployed control plane.

For provider-specific API and access details, see [Azure Run Pipeline](https://learn.microsoft.com/en-us/rest/api/azure/devops/pipelines/runs/run-pipeline?view=azure-devops-rest-7.1), [Azure authentication guidance](https://learn.microsoft.com/en-us/azure/devops/organizations/security/authentication-guidance?view=azure-devops), [Jenkins Remote Access API](https://www.jenkins.io/doc/book/using/remote-access-api/), [GitHub workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) and [GitHub self-hosted runners](https://docs.github.com/en/actions/reference/runners/self-hosted-runners).

### Provider job contract

Azure DevOps, Jenkins and GitHub Actions each need a small job template installed once in the provider. The template accepts a Bhramastra run ID and starts a pinned runner version. It uses the provider's permissions and approved job definition. Test approvals can change the test snapshot on the next run without changing provider YAML or pushing generated tests to Git.

1. The provider starts a coordinator job. It authenticates to Bhramastra and receives the shard plan.
2. The coordinator starts one job per assigned shard, subject to provider and pipeline concurrency limits. Each job claims its own assignment and bootstraps the pinned runner. A statically configured matrix can read the plan and use only the assigned indexes where dynamic fan-out is unavailable.
3. Every job sends status and results back to Bhramastra. The provider job also returns its normal exit status for people who monitor that CI system.
4. The dispatcher associates the provider run with the Bhramastra run using provider IDs and the run ID passed in the request. It reconciles missing callbacks through supported provider status APIs. Cancellation uses the provider's supported operation and the runner's own stop signal.

The dispatch request carries identifiers and settings such as the run ID. App passwords, snapshot access tokens and login files stay out of provider inputs and logs. For provider jobs, use verified workload identity when supported. Otherwise use a connection-scoped credential stored as a provider secret and exchange it for short-lived access to the assigned run. The private runner authenticates with its registered identity.

## 4. One night, from schedule to report

```mermaid
sequenceDiagram
  actor Admin as Workspace admin
  participant Console as Admin Console
  participant Scheduler
  participant Snapshot as Snapshot builder
  participant Dispatch as Dispatcher
  participant Runner as CI job or private runner
  participant Results as Results service
  Admin->>Console: Save and enable nightly pipeline
  Scheduler->>Snapshot: Create run for scheduled occurrence
  Snapshot->>Snapshot: Freeze approved revisions, data and shard plan
  Snapshot->>Dispatch: Snapshot ready
  Dispatch->>Runner: Trigger provider job or make shard available
  Runner->>Results: Claim assignment and report start
  Runner->>Runner: Read assigned tests and run Playwright
  Runner->>Results: Send results and evidence
  Results->>Results: Reconcile all shards and finalize report
  Console->>Results: Read run status and report
```

The snapshot records the selected suite, revision of each case and reusable dependency, expanded test and data-row IDs, environment policy, runner version and an integrity hash. It holds immutable copies or immutable object references. Resolve short-lived recording links during snapshot preparation so a delayed shard can still run. Each shard receives access to its assigned files when it starts. Every shard uses the same snapshot ID. **Rerun this snapshot** uses the same tests and options while the snapshot exists. **Run latest** takes a new snapshot.

The scheduler stores the local schedule and IANA time zone plus the next due time in UTC. A proposed default is one run per local scheduled time, even in a repeated daylight-saving hour. A time that does not exist on a daylight-saving change is recorded as skipped. The scheduler can pick up a missed occurrence within a configured grace period. Older occurrences appear as missed. The initial overlap policy is to skip and record a scheduled run when the same pipeline is still active.

## 5. Scheduling and reliability

| Record | What it holds |
| --- | --- |
| Pipeline and version | Workspace, suite, environment, provider connection, schedule and execution settings. Changes apply to future runs. |
| Environment and connection | Approved destinations, credential references, provider configuration or runner pool, and access rules. |
| Run | Trigger, scheduled or requested time, pipeline version, snapshot hash, provider run ID, deadline and outcome. |
| Shard and attempt | Assigned test IDs, lease holder, heartbeat, attempt number and result counts. |
| Result and evidence | Stable test ID, result, attempts, timings and access-controlled artifact references. |

- **Once per occurrence.** Use a unique database key for the pipeline and scheduled time. Create the run and dispatch work together. For manual triggers, use a request ID to handle repeated clicks or requests.
- **Dispatch uncertainty.** A network timeout may occur after the provider accepted a job. Check provider state before retrying. When a duplicate job reaches Bhramastra, its shard claim is refused if another job already holds the lease. If the provider outcome stays uncertain, show that state to the operator.
- **Leases and heartbeats.** Every shard attempt has a lease and an attempt ID. Reject completion from expired or superseded attempts. On lost contact, mark the affected shard incomplete. Only retry automatically when the job never started or the tests are explicitly safe to rerun. Completed browser actions can change the application even when result upload fails.
- **End states.** Show queued, preparing, waiting for runner, running and cancelling as work progresses. Use passed, failed, incomplete, cancelled or skipped for final outcomes. A run passes only after all expected test IDs have a terminal result and none failed. Known test failures remain visible when the run is incomplete. Retried passes are reported as flaky.
- **Cancellation.** Stop pending claims and notify active runners. Report a confirmed cancellation when the jobs stop. If a provider or runner cannot confirm the stop by the deadline, show incomplete with its last known status.
- **Access and storage.** Workspace isolation applies to connections, runner pools, snapshots and reports. Runner credentials expire or can be revoked. Keep provider credentials, test app credentials and enrollment credentials separately scoped. Enforce approved destinations where browser and runner traffic leave the execution environment, including redirects, with explicit private network rules. Encrypt evidence, restrict downloads, expire artifacts and audit pipeline edits, triggers and access changes.

### Service interfaces

| Caller | Operations | Access |
| --- | --- | --- |
| Admin Console | Save pipeline, check connection, run now, cancel, list run history and read a report. | Workspace membership and permission for each action. |
| Provider coordinator or connection agent | Read a run plan, acknowledge dispatch and register the provider's job ID. | A verified provider identity or registered agent identity bound to the configured connection. |
| Runner | Claim a shard, fetch its snapshot files, send heartbeats and results, request scoped evidence upload links, then finish. | A short-lived grant bound to the workspace, run, shard and attempt. |

Repeated result messages must leave counts unchanged. Provider callbacks must be verified before they can update status. A runner losing access to the service should stop accepting work and retry updates only while its attempt is current.

## 6. Running 5,000 tests

A shard is a group of tests assigned to one job. A Playwright worker runs one test at a time inside that job. With **10 shards and 2 workers per shard**, the requested capacity is **20 simultaneous tests** when ten jobs can run together. For 5,000 executions of similar duration, each shard gets about 500. Data rows can increase the execution count. Shard assignment must use the count after data expansion.

At 30 seconds per execution, 20 fully occupied workers have an ideal runtime of about 125 minutes. Add time for setup, queues, retries and uneven test lengths. Start with a small load test. Measure total time, slowest shard, flaky rate, browser CPU and memory, app load and artifact volume before raising limits. Provider limits and available runner slots determine how many jobs can start. Enforce the environment's concurrency cap when shards claim permission to begin browser execution so two pipelines cannot each consume the full staging capacity.

For the first release, assign independent test IDs deterministically and keep order-dependent work in a separate serial group. Later, use historical test durations to build more evenly timed shards. Use isolated accounts, tenants or data namespaces where tests write to the app. Show the planned and completed test counts side by side. Page the report and store failure evidence separately so a large run can be viewed without downloading the whole report.


## 7. Delivery and acceptance

| Stage | Deliverable | Acceptance |
| --- | --- | --- |
| 1. Private server pilot | Admin pipeline setup, server scheduler, immutable snapshots, private runner pool and consolidated reporting. | A scheduled staging run completes while the tester's computer and side panel are off. Later approvals appear on the next run. An offline runner leaves a clear waiting or incomplete state. |
| 2. CI integrations | Azure DevOps, Jenkins and GitHub Actions adapters, parameter validation, provider status and a reusable job template for each. | **Run now** and a scheduled run work for every provider. Private Jenkins works through its connection agent. Cancel, bad credentials and lost callbacks have visible outcomes. |
| 3. Scale and operations | Capacity controls, artifact retention, metrics, shard reconciliation and rollout runbook. | A seeded 5,000-execution suite finishes across multiple runners with no missing or duplicate test IDs. Simulated duplicate trigger, lost runner, expired lease and report upload failure each produce the expected status. |

Reuse the existing approved-case model, preparation stages and Playwright generation. The current Console request flow stays available for local runs. Scheduled runs need a separate service identity and durable shard records. The current CI read token grants suite access and a new, scoped result API is required for server writes. Generated code export remains available for teams that want a portable project.

Related reading: [Companion architecture and performance](./companion-complete-guide.md), [Nightly runs with today's CI export](./nightly-cloud-regression.md), [Current Console runs](../web-runs-design.md), [Test preparation](../test-maintenance.md).


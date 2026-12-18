# Azure execution provider for Bhramastra

Azure can run a large Bhramastra suite without keeping a tester's computer online. The Admin Console stores an Azure connection and execution policy. When a pipeline starts, Bhramastra freezes the approved suite, creates a shard plan and submits browser tasks to Azure Batch. Azure Batch provides virtual machine capacity, runs the Node.js and Playwright runner and scales the pool as work changes.

Azure DevOps Pipelines and Azure Batch are two different execution choices. Azure DevOps starts and monitors a pipeline. Azure Batch supplies a managed pool of virtual machines for browser jobs. This document describes Azure Batch as the primary Azure cloud runner. Azure DevOps remains available as a separate provider in the [scheduled pipeline design](./scheduled-regression-pipelines.md).

## Architecture

```mermaid
flowchart LR
  Console["Admin Console"] --> API["Bhramastra run API"]
  API --> Plan["Snapshot and shard planner"]
  Plan --> Blob["Private Azure Blob Storage"]
  Plan --> Batch["Azure Batch account and job"]
  Batch --> Pool["Autoscaled VM pool"]
  Pool --> N1["Runner node"]
  Pool --> N2["Runner node"]
  Pool --> Nn["Runner node"]
  N1 & N2 & Nn --> Browser["Chromium, Firefox, WebKit or Edge"]
  N1 & N2 & Nn --> Results["Result and evidence API"]
  Results --> Reports["Admin Console report"]
  Pool --> Monitor["Azure Monitor and Log Analytics"]
```

| Component | Responsibility |
| --- | --- |
| Admin Console | Saves the suite, environment, Azure connection, browser matrix, capacity and schedule. |
| Snapshot builder | Copies approved revisions and reusable dependencies into one immutable run snapshot. |
| Shard planner | Expands data rows, applies browsers, balances work and creates stable shard assignments. |
| Azure adapter | Validates the Azure connection, creates a Batch job and submits tasks. |
| Azure Batch pool | Adds and removes VM nodes, starts the runner image and assigns tasks. |
| Runner | Downloads one shard, runs Playwright, sends heartbeats and uploads results and evidence. |
| Result service | Reconciles every execution and creates one report across all nodes and browsers. |
| Azure Monitor | Keeps task logs, node health and capacity metrics for troubleshooting. |

Azure Batch pools provide VM nodes, health monitoring and automatic adjustment of node count. Configure the pool with an autoscale policy and a minimum target of zero when a warm pool is unnecessary. Batch can remove idle nodes after their tasks finish. [Azure Batch nodes and pools](https://learn.microsoft.com/en-us/azure/batch/nodes-and-pools)

## What an administrator configures

| Area | Fields |
| --- | --- |
| Azure connection | Subscription, tenant, resource group, Region, Batch account and authentication method. |
| Batch execution | Job pool, task image or custom VM image, VM size, maximum nodes, per-node workers and task timeout. |
| Storage | Storage account, snapshot container, evidence container and retention period. |
| Browser matrix | Chromium, Firefox, WebKit or Microsoft Edge, browser versions and matrix or partition mode. |
| Network | VNet, subnet, private DNS, security group rules and access to the application under test. |
| Secrets | Key Vault references or managed identity references for test accounts and application secrets. |
| Scheduling | Local time, time zone, overlap policy, retry policy and maximum run duration. |
| Operations | Run now, stop, rerun failed shards, rerun this snapshot, drain the pool and view node logs. |

The Console should offer **Test connection** and **Run smoke test**. The connection test checks Azure identity, Batch permissions and storage access. The smoke test starts one short test and proves that a VM node can reach the application, retrieve its snapshot and upload a result.

## Azure identity and storage

Use a user-assigned or system-assigned managed identity for the Bhramastra service and the Batch pool. Grant the minimum roles needed for the selected Batch account, Blob containers, Container Registry and Key Vault. Keep client secrets and storage account keys out of the browser and ordinary pipeline data. Azure Batch supports managed identities for retrieving resource files from Blob Storage. [Azure Batch resource files and managed identity](https://learn.microsoft.com/en-us/azure/batch/resource-files)

The Bhramastra service can use an Azure service principal or managed identity to submit jobs. An Azure-hosted Bhramastra worker should prefer its managed identity. A customer-controlled deployment can use a federated service principal with a narrow scope. The connection row should hold the identity reference and resource IDs, with secret material stored in Key Vault.

Put the suite snapshot and large evidence in private Blob containers. The runner can use a managed identity or a short-lived SAS URL for the exact snapshot and result path. The snapshot ID and hash are included in every task so a task cannot silently run a newer suite.

## Runner image

Build a versioned Linux VM image or container-based Batch task with:

- Node.js and the pinned Bhramastra runner
- The exact Playwright version used by the snapshot
- Chromium, Firefox and WebKit, or an installed Edge channel when Edge is selected
- Azure Monitor agent or task log forwarding
- A small bootstrap script that downloads the assigned manifest and starts the runner

The runner receives a short-lived run grant, snapshot ID, shard ID, browser project and result location. It does not receive the whole 5,000-test suite in a command line or environment variable. The runner downloads only the files assigned to its shard.

If your application is private, place the Batch pool in a VNet subnet that can reach the application. Configure private DNS and routes for internal hostnames. Allow outbound access to Bhramastra APIs, Blob Storage, Container Registry, Key Vault and Azure Monitor through approved private endpoints or controlled egress. A public VM pool cannot reach an internal application until the network path is configured.

## Turning 5,000 tests into work

The planner expands the approved suite before Azure tasks are created. It includes reusable blocks, shared elements and enabled data rows. It then applies the browser policy.

| Browser policy | Total executions | Meaning |
| --- | ---: | --- |
| Partition | 5,000 | Each test is assigned to one browser. Other browsers do not run that test. |
| Full matrix | 15,000 | Every test runs on Chromium, Firefox and WebKit or Edge. |

For every execution, store a stable execution ID, test case ID, data row ID, browser and estimated duration. Group executions into balanced shards using historical duration. Each shard points to the same snapshot ID. Submit one Azure Batch task for each shard or a task group generated by the planner. Keep task payloads small by passing a manifest reference instead of the full test data.

The task name should contain the Bhramastra run ID, browser lane and shard index. The runner reports the same ID in every progress and result event. This makes retries and duplicate messages safe.

## Three VMs and three browsers

There are two common designs.

**Fixed browser lanes** use three Batch pools or three job queues. One lane is Chromium, one is Firefox and one is WebKit or Edge. This guarantees browser placement and allows different VM images or capacity limits.

**Shared capacity** uses one pool with browser-specific task definitions. Azure can place any task on an available node. This uses capacity more efficiently, but the scheduler must not depend on a particular VM name or IP address.

If the requirement is exactly three VM nodes, set the pool maximum to three nodes and limit the number of workers per node. If the requirement is three browser types with demand-based scaling, separate browser pools can each scale from zero to their own maximum. The Console should show requested nodes and effective nodes because Azure may be waiting for quota, capacity or image allocation.

For example, a pipeline may request 15 shards with two workers per shard and allow only six active shards. Azure runs six shards at a time. The browser concurrency is active shards multiplied by workers per shard, limited by the pool, the target environment and the application's test data capacity.

## Run lifecycle

```mermaid
sequenceDiagram
  actor Admin
  participant Console
  participant Planner
  participant Azure as Azure Batch
  participant VM as Batch VM node
  participant Results
  Admin->>Console: Start or schedule pipeline
  Console->>Planner: Create immutable snapshot
  Planner->>Azure: Create job and submit shard tasks
  Azure->>VM: Allocate nodes and start tasks
  VM->>VM: Download snapshot and launch Playwright
  VM->>Results: Send heartbeat and test results
  VM->>Azure: Mark task complete
  Results->>Console: Update progress and final report
  Azure->>VM: Remove idle nodes according to pool policy
```

The scheduler creates a unique run for each schedule occurrence. The snapshot records suite revision, test revisions, browser matrix, runner image, environment policy and shard hash. A pipeline edit applies to the next snapshot. **Rerun this snapshot** keeps the same tests and browser versions.

Every task has a lease and attempt ID. Result submission is idempotent. If a node disappears, Bhramastra marks its task incomplete and creates a retry only when the retry policy allows it. Evidence from the earlier attempt remains available. Do not retry a test automatically when it may have changed shared application data unless the test data is isolated or the operation is idempotent.

When all expected execution IDs reach terminal states, Bhramastra finalizes the report. A run is complete only when every expected test has a result. A missing task or missing upload produces an incomplete run instead of a passing run.

## Azure Container Apps Jobs alternative

Azure Container Apps Jobs can run finite container tasks manually, on a schedule or from a queue. Event-driven jobs use KEDA rules and can start one execution for each queue event. This is a good option for a smaller runner service or a queue-driven design with short-lived containers. [Azure Container Apps Jobs](https://learn.microsoft.com/en-us/azure/container-apps/jobs) · [Event-driven job scaling](https://learn.microsoft.com/en-us/azure/container-apps/tutorial-event-driven-jobs)

Azure Batch is the better primary choice when the requirement includes explicit VM pools, browser capacity, private VNet placement, per-node worker limits and predictable task allocation. Container Apps Jobs can be offered as a second Azure provider when the team prefers container-level scaling and does not need VM-level browser control.

## Admin Console screens

| Screen | Controls |
| --- | --- |
| Azure connection | Subscription, resource group, Batch account, managed identity and **Test connection**. |
| Batch pool | Pool name, VM image, VM size, minimum nodes, maximum nodes and workers per node. |
| Browser matrix | Browser projects, versions, fixed lanes or shared pool, and full matrix or partition. |
| Network | VNet, subnet, private DNS profile, private endpoints and allowed target environments. |
| Storage and secrets | Blob containers, Key Vault references, retention and evidence policy. |
| Schedule | Local time, time zone, overlap behavior, retries and run deadline. |
| Run details | Snapshot hash, expected executions, task IDs, node count, browser lanes, task states and evidence. |

The report should show results grouped by test and browser. A failure on Firefox should remain distinguishable from a pass on Chromium. A task that never started should be visible separately from a test that failed inside the browser.

## Security and cost controls

- Use managed identities and least-privilege Azure role assignments.
- Keep Batch pools in private subnets when the target application is private.
- Restrict the runner image to approved versions and scan it before use.
- Give each task only the snapshot and result permissions it needs.
- Expire SAS tokens and evidence links.
- Add per-workspace maximum nodes, maximum active browser sessions and maximum run duration.
- Show estimated node minutes and actual usage in the run details.
- Use Spot or low-priority VM capacity only when the retry policy and test data can tolerate interruption.
- Keep Azure Activity Logs, Batch task logs and Bhramastra audit events linked by run ID.

## Delivery plan

| Stage | Deliverable | Acceptance |
| --- | --- | --- |
| 1. Azure pilot | Azure connection, managed identity, one Batch pool, Node.js runner image and result upload. | A manual run completes while the tester's computer is offline. |
| 2. Browser matrix | Chromium, Firefox and WebKit projects, browser-specific result grouping and retry handling. | A seeded suite produces the expected number of browser executions and no duplicate IDs. |
| 3. Autoscale and private network | Pool autoscale, VNet routing, private application access and idle-node cleanup. | Capacity starts from zero, reaches the configured limit and returns to the idle policy after completion. |
| 4. Production operations | Scheduling, snapshot reruns, cost limits, task reconciliation and monitoring. | A 5,000-execution run handles a lost node, duplicate callback, expired secret, task timeout and missing artifact with clear final states. |

This provider reuses Bhramastra's approved test model, preparation stages and Playwright generator. It requires a server-side snapshot service, an Azure adapter, durable task records and a scoped result ingestion API. The current local companion and current Azure DevOps provider remain separate execution paths.


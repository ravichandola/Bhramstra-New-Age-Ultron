# AWS execution provider for Bhramastra

The AWS design can run a large suite without keeping a tester's computer online. The Admin Console stores an AWS connection and an execution policy. When a pipeline starts, Bhramastra creates one immutable snapshot, calculates the shard plan, submits jobs to AWS Batch and waits for the results. AWS Batch launches EC2 capacity when the queue has work and can scale the managed environment back down after the queue is empty. Set the minimum capacity to zero when the environment is allowed to have no warm machines. AWS Batch manages the EC2 and ECS resources in a managed compute environment, so the application should submit Batch jobs instead of manually changing the Auto Scaling Group that Batch owns. [AWS Batch compute environments](https://docs.aws.amazon.com/batch/latest/userguide/batch_components.html) · [AWS managed compute environments](https://docs.aws.amazon.com/en_en/batch/latest/userguide/managed_compute_environments.html)

```mermaid
flowchart LR
  Console["Admin Console"] --> API["Bhramastra run API"]
  API --> Plan["Snapshot and shard planner"]
  Plan --> S3["Snapshot in private object storage"]
  Plan --> Batch["AWS Batch job queue"]
  Batch --> CE["Managed EC2 compute environment"]
  CE --> C1["Runner container"]
  CE --> C2["Runner container"]
  CE --> Cn["Runner container"]
  C1 & C2 & Cn --> Browsers["Chromium, Firefox or WebKit"]
  C1 & C2 & Cn --> Results["Result and evidence API"]
  Results --> Reports["Admin Console report"]
```

### What the AWS connection contains

An administrator selects an AWS Region and supplies an IAM role ARN that Bhramastra may assume. The role should be limited to the selected Batch job definition, job queue, compute environment, snapshot bucket and result paths. Store a role reference and connection metadata in Bhramastra. Do not store a long-lived AWS access key in browser storage or in an ordinary pipeline row. A hosted Bhramastra service can use a trusted cross-account role. A Bhramastra service running in AWS can use its task or instance role. AWS recommends temporary credentials through OIDC or IAM roles instead of long-lived credentials. [AWS OIDC federation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_oidc.html)

The connection setup should let the administrator choose the Batch queue, job definition, maximum vCPUs, permitted instance types, VPC subnets, security groups and the runner image version. A connection test checks AWS identity and Batch permissions. A smoke run also checks that the runner can reach the target application and the Bhramastra API.

### Runner image and network

Publish a versioned Node.js runner image to Amazon ECR. The image contains the pinned Bhramastra runner, Playwright and the selected browser binaries. The runner receives only a short-lived run grant, snapshot ID, shard ID and browser project. It downloads its assigned manifest, runs the tests and uploads results and evidence. A private S3 bucket can provide snapshot and artifact storage. Time-limited presigned URLs let a runner access one object without receiving general S3 credentials. [Amazon S3 presigned uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/PresignedUrlUploadObject.html)

Place the compute environment in the VPC that can reach the application under test. Private subnets need the required private routes and a NAT path or VPC endpoints for AWS services such as ECR, S3, CloudWatch and Batch. Security groups should allow only the target application and required Bhramastra endpoints. If the application is private, a public AWS runner will not be able to reach it without a private network connection.

### Turning 5,000 tests into jobs

The planner first expands the suite. It counts approved cases, reusable blocks, shared elements and enabled data rows. It then applies the browser policy.

There are two different meanings of “5,000 tests on three browsers”.

| Browser policy | Executions created | Meaning |
| --- | ---: | --- |
| Partition | 5,000 total | Each test is assigned to one browser. This does not give every test coverage on all browsers. |
| Full browser matrix | 15,000 total | Every test runs once on Chromium, once on Firefox and once on WebKit or Edge. |

For each execution, the planner stores a stable execution ID, browser, test ID, data-row ID and an estimated duration. It groups executions into shards using the configured maximum shard size and historical duration. Each shard receives the same snapshot ID, so all machines run the same approved version. The planner submits a Batch array job when the work is uniform. AWS Batch array jobs can contain up to 10,000 child jobs, so 5,000 shard or test jobs fit in one array. A full 15,000-execution matrix should use separate arrays or a higher-level orchestration step. [AWS Batch array jobs and quotas](https://docs.aws.amazon.com/en_en/batch/latest/userguide/array_jobs.html) · [AWS Batch service quotas](https://docs.aws.amazon.com/batch/latest/userguide/service_limits.html)

The Batch child index identifies the shard. The container does not receive the complete suite in an environment variable. It requests its assigned manifest from the Bhramastra API or a signed object URL. This keeps job payloads small and prevents a large suite from being copied into logs.

### Three EC2 machines and three browsers

If the requirement is exactly three machines, configure a maximum of three instances and set the desired browser capacity for each instance. If the requirement is three browser types, use three browser queues or three compute environments when each browser must be pinned to its own machine type. A single shared compute environment may place any browser job on any available instance, so the scheduler must not depend on a particular EC2 instance number.

The preferred arrangement is usually a shared managed capacity pool with browser-specific job definitions. It gives AWS room to place work where capacity exists. Use separate queues when Chromium, Firefox and WebKit need different instance images, operating systems or limits. Use a separate environment for real Microsoft Edge if the image needs the installed Edge channel.

The Console should show both requested and effective capacity. For example, a pipeline may request 15 shards with two Playwright workers per shard, while the AWS policy permits only six active shards. The queue then runs six shards at a time and starts more when capacity becomes available. The total browser concurrency is the number of active shards multiplied by workers per shard, limited by the environment and application caps.

### Lifecycle and cleanup

The runner reports a heartbeat for its shard and sends a terminal result exactly once. The result API accepts repeated messages without double-counting. When all expected shards are terminal, Bhramastra finalizes the report. AWS Batch scales the managed environment down when jobs finish. Do not make a test container responsible for terminating the EC2 instance that hosts it. If a custom Auto Scaling Group is used instead of Batch, a lifecycle hook and a runner drain signal are required before termination. [EC2 Auto Scaling lifecycle](https://docs.aws.amazon.com/en_en/autoscaling/ec2/userguide/ec2-auto-scaling-lifecycle.html)

If a machine is interrupted or a job loses its lease, Bhramastra marks the shard incomplete and retries only according to the pipeline policy. The retry creates a new attempt ID and keeps the original evidence. A browser action may have changed application data even when its result upload failed, so automatic retries require isolated or idempotent test data.

### Admin Console screens

Add these screens to the pipeline configuration.

| Screen | Controls |
| --- | --- |
| AWS connection | Region, IAM role, Batch queue, job definition, runner image and **Test connection**. |
| Browser matrix | Chromium, Firefox, WebKit or Edge, browser versions and whether the selection is a full matrix or a partition. |
| Capacity | Maximum instances, vCPUs per instance, workers per shard, maximum active shards and environment concurrency cap. |
| Data and secrets | Target environment, credential references, test accounts and private network profile. Secret values stay in AWS Secrets Manager or the configured secret store. |
| Schedule | Local time, time zone, overlap behavior, timeout, retries and artifact retention. |
| Run details | Snapshot hash, expected executions, expected shards, AWS job IDs, active instances, browser lanes, results and cost metadata. |

The Console can offer **Run now**, **Stop**, **Rerun failed shards** and **Rerun this snapshot**. A pipeline edit affects future snapshots. A running snapshot keeps its original suite, browser matrix, runner image and shard plan.

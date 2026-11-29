# Terraform PR commands

In this infrastructure repository, comment exactly `terraform plan` or
`terraform apply` on the PR conversation. Ordinary issues, edited comments and
all other text do not run Terraform. Both the commenter and PR author must have
current repository write, maintain or admin permission. Only open, non-draft,
same-repository PRs targeting `main`, containing current `main`, are accepted.

## Bootstrap (administrator)

The workflow must first be merged onto `main`: `issue_comment` loads its
definition from the default branch. The Azure-only shared platform root is
`deployments/platform`, with reusable modules under `modules/`. The workflow
checks that root in the authorized PR snapshot, not `main`. Missing/empty root
files fail before init. The platform uses one shared resource group and ACR for
all services, without a GitHub provider or writes to other repos.
Do not merge/retain the old `terraform-plan.yml` and `terraform-apply.yml`
manual workflows: they bypass this saved-plan, commit-status and platform-lock
protocol. The comment workflow rejects PR snapshots containing either old manual
workflow; retire any such execution paths before plan/apply.

Create the Azure Blob state account/container separately; the state key is
`platform.tfstate` for dev. The workflow does not bootstrap its own backend.
Non-secret configuration is checked in under `deployments/platform/environments/`,
not GitHub repository-settings variables:

| Configuration field | Purpose |
| --- | --- |
| `azure_client_id` | Terraform managed identity/application client ID |
| `azure_tenant_id` | Azure tenant |
| `subscription_id` | Backend/provider subscription |
| `backend_storage_account` | Existing Blob state storage account |
| `backend_container` | Existing private state container |
| `backend_key` | Environment's state blob key |

Resource inputs belong in standard Terraform variable files:
`dev.tfvars.json` and `prod.tfvars.json` alongside the runner JSON files.
Their top-level keys are Terraform root variable names. Terraform owns the types,
defaults and resource-specific validation; the workflow has no ACR, Cosmos or AKS
input schema. Add future module settings to the selected variable file and declare
the corresponding Terraform root variables without updating the workflow.

The workflow selects `dev.json` and `dev.tfvars.json` with its checked-in
`TF_ENVIRONMENT: dev`. Production files are unconfigured future templates: replace their
placeholders and configure a distinct state key and resource names before
changing the selector through a reviewed main-branch workflow update. Production
cannot reuse dev's backend state; Terraform validates that it cannot reuse the
dev subscription/resource group pair. Existing dev backend identity
and resource addresses are unchanged. The global platform queue/label continues
to serialize all execution; no new concurrency, deployment environment or
automatic production rollout is introduced.

The authorized immutable PR checkout supplies the selected configuration, which
is parsed before backend initialization. Only runner/backend settings are exported
through an explicit environment-variable allowlist. The variable file must be a
regular JSON object with valid Terraform variable names and no unresolved
`REPLACE_WITH_` placeholders, including inside nested objects/arrays.
`subscription_id` and `environment` are runner-owned and cannot be overridden
in that file. Resource inputs are not exported as `TF_VAR_*`: plan receives the
selected file through `-var-file`, and Terraform validates its resource inputs
during planning. A missing or invalid variable file fails explicitly.
The manifest binds the file path and SHA-256 of its exact bytes, along with the
runner settings and selected environment. Apply uses only the saved binary plan;
it rejects changed input files and never replans.
Repository-settings variables are unused by this workflow; legacy entries may be
removed separately after the updated workflow reaches main. Keep secrets out of
both JSON files: Azure authentication uses OIDC, so no client secret is needed.
The generic loader does not infer whether arbitrary Terraform inputs are secrets;
review variable files accordingly. Runtime application secrets remain outside
checked-in configuration.

### Migrating the default-branch workflow

This support change intentionally leaves the legacy resource fields in `dev.json`
and `prod.json`, matching the new variable files. The old main-branch workflow
still needs those fields to plan/apply the support PR before it can merge.
The new loader accepts these matching duplicates generically; it does not use
them to supply Terraform inputs.

After this workflow reaches `main`, remove the duplicate resource fields from
the runner JSON files in a follow-up configuration change. Retain only the six
runner/backend fields in the table above. From then on, change resource settings
only in `*.tfvars.json`. Add AKS resources/settings after the generic workflow has
merged, not in this bootstrap change. Do not add module-specific validation back
to the workflow or bypass the existing plan/apply requirements.
The [AKS development guide](aks-dev.md) shows the next configuration PR,
including legacy-field cleanup, Terraform module code and application deployment.

See [Cosmos DB setup](cosmosdb.md) for firewall rules, free-tier quota/cost checks,
the stockroom container contract and runtime-secret handling. The configuration
loader and its manifest checks were introduced on `main` by prerequisite PR #7.
PR commands load that default-branch workflow rather than a PR's changed
definition. Keep infrastructure branches updated with current `main` before
requesting a fresh plan.

Configure Azure OIDC with issuer `https://token.actions.githubusercontent.com`,
audience `api://AzureADTokenExchange` and subject
`repo:tkooladimeji/platform-engineering-learing-resources:ref:refs/heads/main`.
Keep this main-branch subject: there is no deployment environment or client
secret. Grant the identity the necessary Azure resource-management permissions,
provider registration permissions if the configuration registers providers,
and **Storage Blob Data Contributor** on the state container/account. Use
least-privilege scopes and ensure the hosted runner can reach the Blob endpoint.
The backend uses Azure AD/OIDC, not storage account keys, with native Terraform
state locking. The automatic `GITHUB_TOKEN` operates only in this repository;
no custom PAT or cross-repository token is required.
Jobs that change PR labels request `pull-requests: write` as well as
`issues: write`: shared Issues API endpoints still need write permission for
the pull-request resource. The independent result-comment job requests only
`pull-requests: write`, with no checkout, Azure/OIDC or state access. These jobs
do not merge PRs or modify branch protections.

Terraform runs on GitHub-hosted Ubuntu with pinned actions and Terraform
`1.17.2`; the existing AzureRM constraint is `5.15.0`. No local Terraform run is
needed. Set `ARM_USE_OIDC=true`, `ARM_USE_CLI=false`, `ARM_USE_AZUREAD=true`
(already supplied by the workflow). The selected JSON configuration supplies the
Azure/backend inputs. Only the subscription and selected environment are supplied
as runner-owned Terraform environment values; resource inputs come from the
selected `*.tfvars.json` file, not an alternate manual apply.

Create the reserved repository label **`terraform-platform-lock`** before
the first command. Do not casually edit it: labels are a cooperative lock, not
a protection against administrators or trusted writers deliberately bypassing
the workflow. PR code executes with Azure privileges only after live writer
authorization. Review all Terraform code/provider/module changes accordingly.

## Plan, apply, then merge

An unprivileged admission job rejects untrusted commands before they can enter
the shared concurrency queue or receive Azure OIDC permission. The serialized
job checks live authorization again after waiting.
Every recognized exact PR command receives an `eyes` reaction when admission
starts processing it, including commands that are subsequently rejected. This
acknowledges processing, not Azure execution or success. Reaction API failures
are reported explicitly. Apply is rejected before entering the platform queue
unless the latest plan status and originating workflow have completed successfully;
the serialized job still performs the full artifact, base, lock and input checks.
Authorized commands invalidate merge eligibility before joining the platform queue.
A queued replan also invalidates the old plan, so an apply cannot overtake it using
an earlier successful plan. A changed PR head while queued requires a fresh command;
failed admission/status writes are reported explicitly.

Planning acquires and retains the label, blocking every other PR (including
closed, unmerged PRs holding it). Qualified command jobs and metadata-only merge
cleanup use the same `terraform-platform` concurrency group with
`cancel-in-progress: false`. GitHub may replace an older pending concurrency job
with a newer one; it is not a FIFO queue. Re-submit a command if a pending job
is cancelled. A cancelled active run reports failure when its final step can
run; otherwise required statuses remain pending, never success.

A new command first invalidates `Terraform merge gate`. A new plan also marks
**both** `Terraform plan` and `Terraform apply` pending on the
actual PR head commit, invalidating a previous apply even on that same commit.
Review the Terraform plan in the linked workflow log before requesting apply.
Apply accepts only the latest successful plan status from this workflow, verifies
the successful originating run and exact artifact ID, and applies its binary
plan with its matching provider lockfile (`init -lockfile=readonly`). An uploaded
manifest binds the PR, immutable head, current main base, root, backend identity,
variable-file path/content hash, Terraform version and run attempt. Artifact SHA-256
validation is fatal; manifest hashes also protect the plan, lockfile and safe
resource-change summary.

Binary saved plans may contain sensitive provider/state values. They are stored
only in the existing **private Azure Blob container**, under
`terraform-plans/pr-<number>/<head-sha>/<run-id>-<attempt>.tfplan`, never uploaded
to GitHub Actions. The workflow uses Azure OIDC and `--auth-mode login`, not
storage keys, and verifies anonymous container access is disabled before plan/apply.
The check validates structured container metadata with an explicit null
`properties.publicAccess`; Azure CLI suppresses scalar null query output.
Empty/malformed responses, missing properties and public access all fail closed.
Uploads cannot overwrite an existing plan blob.
Backend state keys cannot use the reserved `terraform-plans/` namespace.

Only the provider lockfile, manifest and whitelisted `changes.json` are uploaded
to GitHub Actions for one day. These are deliberately non-sensitive metadata:
the manifest includes configuration identifiers/hashes, a private blob name and
the plan digest, never the plan contents or credentials. Apply downloads the
exact trusted metadata artifact, validates its bindings, downloads only its
expected namespaced private blob, then verifies the binary SHA-256 before init
or execution. It cannot substitute a state blob or an arbitrary blob path.

No state files or working directory are uploaded. Public repositories have public
logs/metadata: do not put secrets in Terraform resource names, non-sensitive
outputs or configuration files. Keep computed secrets marked sensitive and review
provider/module changes. Old binary-plan artifact formats require a fresh plan.
Expiry, new code, changed main/variables/backend, failed or rerun plans
require a fresh successful plan. The PR head/base/authorization/label are
rechecked before execution; changes during execution never credit a new SHA.
Terraform's saved-plan/state checks reject stale remote state.

The existing state identity's **Storage Blob Data Contributor** permission also
covers private plan upload/download. No new storage account/container or PAT is
created. Metadata expires after one day; private blobs remain until separately
cleaned up and incur normal Blob storage charges. Remove only expired/unneeded
blobs under `terraform-plans/` after reconciling any partial apply. Never delete
state blobs or the state container as plan cleanup.

## Result comments

Every recognized command has an independent `always()` result job, including
commands rejected at admission/authorization and failures before Terraform
starts. It posts one bot comment for the run, or updates that run's existing
comment when retried. The comment includes success/failure/rejection, the
selected/observed immutable PR commit, failing-stage reason and workflow link.
If no snapshot or valid saved-plan summary exists, it says so explicitly,
never inventing zero changes. GitHub comment API failures fail the reporting
job with an explicit delivery error in Actions. Delivery cannot be guaranteed
after a dead/cancelled runner, cancelled workflow or GitHub platform outage.

The workflow derives counts and resource addresses/actions from
`terraform show -json` of the actual saved binary plan. Raw JSON is captured
only in memory, never logged or uploaded. The whitelist contains counts and
resource identifiers/actions, not before/after values, outputs, state,
provider data or secrets. Plans with unsupported machine-readable formats or
actions fail explicitly rather than silently omitting mutations.

Comments show creates, updates, destroys, reads and replacements (including
replacement order). Each replacement counts as one add and one destroy.
Read-only and no-op plans explicitly report no infrastructure mutations;
state-only removals are distinguished from destroys. For apply, these are
**intended saved-plan changes**, not an audit of completed operations, especially
after a partial failure. Apply uses the same hash-verified summary packaged
with the plan, not a new speculative plan. Plans produced before this summary
format was introduced require a fresh plan.

Resource lists are bounded to 80 entries, resource addresses to 240 characters
and failure reasons to 1,200 characters, with truncation indicated. Counts
always include the entire plan; Markdown/control characters are escaped.
Do not place secrets in resource names or instance keys: resource addresses
are intentionally visible in the PR summary.

## Merge requirements

The trusted-main `terraform-pr-gate.yml` workflow evaluates every open PR into
`main`, without checking out PR code or receiving Azure/OIDC access. It runs on
PR creation/updates, main pushes and command-workflow progress/completion. Its
queue is separate from the Azure platform queue.

Infrastructure-affecting files include `deployments/`, `modules/`, Terraform
source/variable/lock files anywhere, GitHub workflow definitions and the
tracked merge-ruleset definition. Renamed-away and removed files count too.
Workflow definitions count regardless of their name so a differently named
infrastructure-execution workflow cannot skip the gate.
An incomplete GitHub file list fails closed. Documentation-only PRs pass without
plan/apply; this includes documentation-only fork PRs. Infrastructure fork PRs
must be moved to a same-repository branch for the authorized command protocol.
If a PR holds the platform lock after an explicit Terraform command, it must
complete plan/apply even when its files are documentation-only. Merging must not
release a lock protecting an incomplete operation.

Infrastructure PRs require a successful trusted plan **first**, followed by a
successful trusted apply for that commit and current main. Pending/failed phases,
untrusted statuses, stale main, an earlier apply or a new replan cannot satisfy
the gate. Even no-op plans require an explicit successful apply for an
infrastructure-affecting PR. The workflow intentionally applies **before merge**.
The gate checks file changes conservatively; it does not run a speculative plan
or automatically provision anything.

After both workflows reach `main`, configure the tracked
`.github/terraform-merge-ruleset.json` as an active repository ruleset. It requires
only **`Terraform merge gate`**, with **GitHub Actions** (integration ID 15368) as
its source, up-to-date branches, PRs and no bypass actors. Do not additionally
require `Terraform plan` and `Terraform apply` unconditionally: that would block
documentation-only PRs. Preserve existing unrelated rulesets/checks.

Bootstrap the workflows through a reviewed workflow-only PR before enabling the
required gate. Enabling it first would require a status that the default-branch
workflow cannot yet produce. Rule configuration is an administrator operation,
not an action using a PAT or elevated workflow token. Public repositories support
these rules; private repositories may require a paid GitHub plan. Statuses alone
do not enforce merging until the rule is active.

The label is removed only after a confirmed merge into `main`. Closing an
unmerged PR, failures and partial applies never unlock or roll back resources.
For an abandoned lock, an administrator must first reconcile actual Azure
resources and remote Terraform state with the intended configuration, then
manually remove the label. Never simply unlock to let another PR overwrite
potentially applied infrastructure. If merge cleanup was cancelled/failed,
confirm the merge and reconcile before removing a lingering lock.

## Offline workflow checks

Run `node --test tests/terraform-comments.test.cjs tests/terraform-pr-gate.test.cjs`
with Node 22+ and Ruby (standard-library YAML parser), and
`actionlint .github/workflows/terraform-comments.yml .github/workflows/terraform-pr-gate.yml`.
These checks exercise the actual embedded workflow JavaScript with mocked GitHub
APIs and temporary plan files; they never contact Azure or execute Terraform.

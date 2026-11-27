# Terraform PR commands

In this private infrastructure repository, comment exactly `terraform plan` or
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
| `resource_group_name` | Shared platform resource group in this environment |
| `acr_name` | Globally unique shared registry name |
| `location` | Deployment region, e.g. `eastus` |
| `cosmos_account_name` | Globally unique Cosmos DB for NoSQL account name |
| `cosmos_allowed_ip_ranges` | Required nonempty JSON array of explicit public IPv4 addresses/CIDRs |

The workflow selects `dev.json` with its checked-in `TF_ENVIRONMENT: dev`.
`prod.json` is an unconfigured future production template: replace its
placeholders and configure a distinct state key and resource names before
changing the selector through a reviewed main-branch workflow update. Production
cannot reuse dev's backend state or resource group. Existing dev backend identity
and resource addresses are unchanged. The global platform queue/label continues
to serialize all execution; no new concurrency, deployment environment or
automatic production rollout is introduced.

The authorized immutable PR checkout supplies the selected configuration, which
is parsed and validated before backend initialization. The workflow exports only
an explicit field allowlist to Azure/Terraform and rejects unsupported fields,
invalid JSON, placeholders, missing inputs and multiline values. All values and
the selected environment/configuration path are bound to the saved-plan manifest.
Repository-settings variables are unused by this workflow; legacy entries may be
removed separately after the updated workflow reaches main. Keep secrets out of
the configuration: Azure authentication uses OIDC, so no client secret is needed.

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
Azure/backend inputs and Terraform `TF_VAR_*` environment values; other Terraform
inputs must be committed in the reviewed configuration, not provided through an
alternate manual apply.

Create the reserved repository label **`terraform-platform-lock`** before
the first command. Do not casually edit it: labels are a cooperative lock, not
a protection against administrators or trusted writers deliberately bypassing
the workflow. PR code executes with Azure privileges only after live writer
authorization. Review all Terraform code/provider/module changes accordingly.

## Plan, apply, then merge

An unprivileged admission job rejects untrusted commands before they can enter
the shared concurrency queue or receive Azure OIDC permission. The serialized
job checks live authorization again after waiting.

Planning acquires and retains the label, blocking every other PR (including
closed, unmerged PRs holding it). Qualified command jobs and metadata-only merge
cleanup use the same `terraform-platform` concurrency group with
`cancel-in-progress: false`. GitHub may replace an older pending concurrency job
with a newer one; it is not a FIFO queue. Re-submit a command if a pending job
is cancelled. A cancelled active run reports failure when its final step can
run; otherwise required statuses remain pending, never success.

A new plan marks **both** `Terraform plan` and `Terraform apply` pending on the
actual PR head commit, invalidating a previous apply even on that same commit.
Review the Terraform plan in the linked workflow log before requesting apply.
Apply accepts only the latest successful plan status from this workflow, verifies
the successful originating run and exact artifact ID, and applies its binary
plan with its matching provider lockfile (`init -lockfile=readonly`). An uploaded
manifest binds the PR, immutable head, current main base, root, backend identity,
deployment variables, Terraform version and run attempt. Artifact SHA-256
validation is fatal; manifest hashes also protect the plan, lockfile and safe
resource-change summary.

Only four explicit files (plan, lockfile, manifest, whitelisted `changes.json`)
are uploaded for one
day. No state files or working directory are uploaded. Plans may include
sensitive values: keep the repository private and restrict Actions/log/artifact
access. Expiry, new code, changed main/variables/backend, failed or rerun plans
require a fresh successful plan. The PR head/base/authorization/label are
rechecked before execution; changes during execution never credit a new SHA.
Terraform's saved-plan/state checks reject stale remote state.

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

After the workflow is on `main`, an administrator must configure a branch rule
or ruleset requiring **`Terraform plan`** and **`Terraform apply`**, selecting
**GitHub Actions** as their expected source, on every PR into `main`. Require
branches to be up to date, require PRs, disallow direct pushes and configure
**no bypass** (including administrators). If necessary, use an approved real
infrastructure PR to register the status names first. This setup is not performed
by the workflow. Private-repository branch protections/rulesets depend on the
account's GitHub plan (typically Pro/Team/Enterprise); without supported and
configured enforcement, successful statuses are visibility, not a merge gate.
The workflow intentionally applies **before merge**, not after.

The label is removed only after a confirmed merge into `main`. Closing an
unmerged PR, failures and partial applies never unlock or roll back resources.
For an abandoned lock, an administrator must first reconcile actual Azure
resources and remote Terraform state with the intended configuration, then
manually remove the label. Never simply unlock to let another PR overwrite
potentially applied infrastructure. If merge cleanup was cancelled/failed,
confirm the merge and reconcile before removing a lingering lock.

## Offline workflow checks

Run `node --test tests/terraform-comments.test.cjs` with Node 22+ and Ruby
(standard-library YAML parser), and `actionlint .github/workflows/terraform-comments.yml`.
These checks exercise the actual embedded workflow JavaScript with mocked GitHub
APIs and temporary plan files; they never contact Azure or execute Terraform.

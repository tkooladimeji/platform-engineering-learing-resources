# Stockroom Cosmos DB

`deployments/platform` adds `module.cosmosdb` alongside the existing shared
resource group and ACR, retaining their resource addresses and `platform.tfstate`.
The reusable module uses the existing AzureRM `5.15.0` provider. No application
repository, GitHub provider, cross-repository PAT or separate apply workflow is
involved.

## Account, costs and quota

The account is Azure Cosmos DB for NoSQL (`GlobalDocumentDB`), with free tier
explicitly enabled at creation, Session consistency, one region (`centralus`) and a
manual **400 RU/s shared-throughput database**. Neither container has dedicated
throughput. There is no serverless, autoscale, extra region, private endpoint or
paid networking addition.

The platform root sets the Cosmos module location independently to `centralus`
after Azure rejected account creation in East US due to regional capacity.
The environment JSON `location` remains the shared resource group/ACR region
(`eastus` for dev); changing the database region does not relocate those resources.
Central US capacity and subscription access must still be confirmed by Azure
during deployment.

**Before applying**, check in the Azure portal that the selected subscription has
no existing free-tier Cosmos account, and that Cosmos DB is available in the
selected region. Azure allows only one free-tier account per subscription; the
discount must be selected at account creation. If unavailable, stop and resolve
the quota/base decision; do not disable `free_tier_enabled` as a workaround.
The workflow does not check your live quota.

The lifetime allowance covers the first **1,000 RU/s and 25 GB** across the
account. Storage or throughput beyond that allowance is billed at regular rates.
Data growth can raise Azure's minimum shared throughput, even when configured at
400 RU/s. Additional databases, containers, regions, backup retention/restore,
data transfer or other paid features can incur charges. Existing ACR, Blob state
storage and application hosting have separate charges. Free tier is not a blanket
zero-cost guarantee; review Azure pricing and set subscription budgets/alerts.

## Checked-in environment configuration

Non-secret deployment inputs live in
`deployments/platform/environments/`, rather than GitHub repository settings.
`dev.json` and `prod.json` select Azure OIDC identities and state backends.
`dev.tfvars.json` and `prod.tfvars.json` supply resource group, ACR, region,
Cosmos account name and public IP allowlist directly to Terraform.
Dev uses the requested `platform-engineering-dev` Cosmos account.
The user-supplied IP is committed with the
user's explicit consent; it remains in Git history. Confirm the account name is
globally available before applying.

The main-branch workflow's `TF_ENVIRONMENT: dev` selects the dev configuration.
Production uses account name `platform-engineering-prd` in a separate,
otherwise unconfigured template; the workflow rejects unresolved placeholders,
and Terraform rejects an empty allowlist during planning. It does not deploy a
second environment. To enable production later, fill in its own configuration and
change the selector through a reviewed main-branch workflow update. Dev retains
the existing `platform.tfstate`; production uses `prod/platform.tfstate` and
different resource names. The workflow rejects production reusing dev's backend
state; Terraform rejects sharing the dev subscription/resource group pair.
Production also needs its own OIDC permissions and an
eligible free-tier subscription: two free-tier accounts cannot share one
subscription. No extra regions, networking or environments are provisioned now.

Edit `cosmos_account_name` and the `cosmos_allowed_ip_ranges` JSON array in
`dev.tfvars.json` through reviewed commits when needed. During the workflow
bootstrap, matching legacy duplicates remain in `dev.json`; remove those
duplicates after the generic workflow reaches main as described in
[the migration instructions](terraform-comments.md#migrating-the-default-branch-workflow).
For multiple clients, supply multiple explicit
entries. Include
the actual runtime host's public egress address when deploying the services.
Future AKS-hosted pods require the cluster's actual outbound public IPs in this
allowlist; your local public IP alone does not permit AKS traffic. Determine those
addresses from the cluster's configured egress before deploying the services.
This configuration does not create or change AKS, NAT gateways or other networking.
Dynamic residential IPs require committing an update to this configuration and
obtaining a fresh plan before applying the firewall change.

Missing inputs, invalid/empty JSON and private/reserved/unrestricted IPv4 ranges
fail explicitly. `0.0.0.0` (Azure-services bypass) and `0.0.0.0/0` are rejected;
Azure services cannot bypass the firewall. No portal IPs or GitHub-hosted runner
ranges are automatically added. Terraform uses Azure's management plane to
provision the account/database/containers; runners do not need Cosmos data-plane
access. Firewall changes can take up to 15 minutes to propagate.

All cloud execution uses the existing exact `terraform plan` / `terraform apply`
PR comments. The checked-in configuration loader and environment inputs reached
`main` in prerequisite PR #7. Because `issue_comment` executes the main-branch
workflow rather than a changed PR workflow, keep the infrastructure branch
updated with current `main` and request a fresh plan after updates. Do not bypass
the workflow with a local/manual apply or silently relax existing
apply-before-merge requirements.

The environment, runner configuration and selected variable-file path/content hash are bound to the
saved-plan manifest along with the existing SHA/base/backend/run bindings.
Changing any configuration requires a fresh plan. Repository-settings variables
are not read by the new workflow and cannot override the checked-in values.
The workflow validates only runner settings and generic variable-file integrity;
Terraform owns Cosmos input types and firewall validation. Do not put
account keys or other secrets in these JSON files, tfvars or outputs.

## Application contract

| Owner | Database | Container | Partition key | Unique key |
| --- | --- | --- | --- | --- |
| Catalog | `stockroom` | `products` | `/catalogId` | `/sku` |
| Inventory | `stockroom` | `inventory` | `/productId` | None |

Every product uses the constant `catalogId` value `catalog`, so uppercase-normalized
SKUs are unique globally within that one logical catalog partition. Do not switch
products to `/id` or use per-product catalog partitions: Cosmos unique keys are
scoped to a logical partition. Each inventory document's `id` equals its UUID
`productId`. Gateway and frontend own no database. Partition and unique-key policy
changes require recreating containers; review destructive changes and migrate
data first.

Terraform pre-provisions these resources. Application startup creates containers
only for the local emulator; in Azure it reads and verifies the existing policies.
Use the non-secret outputs `cosmos_endpoint`, `cosmos_database` and
`cosmos_container_ids` for endpoint, database name and container identifiers.

The backend services require HTTPS `COSMOS_ENDPOINT`, `COSMOS_DATABASE=stockroom`
and a runtime-secret `COSMOS_KEY`. Key-based local authentication remains enabled
for compatibility. Account-key metadata writes are disabled: runtime keys can
access documents but cannot create/alter databases, containers or throughput.
An authorized operator supplies the key directly to the deployment platform's
runtime secret facility after provisioning. Never print/export keys, commit them,
put them in tfvars or expose them to the browser/frontend.

AzureRM stores computed account credentials in Terraform state even without key
outputs. Keep the remote backend private with tightly scoped Azure AD access;
saved plans can also contain secrets and require restricted artifact/log access.
This configuration does not read live state or retrieve keys during setup.

## References and offline checks

- [Azure lifetime free tier and shared throughput](https://learn.microsoft.com/en-us/azure/cosmos-db/free-tier)
- [Azure firewall configuration](https://learn.microsoft.com/en-us/azure/cosmos-db/how-to-configure-firewall)
- [AzureRM 5.15.0 account schema](https://github.com/hashicorp/terraform-provider-azurerm/blob/v5.15.0/website/docs/r/cosmosdb_account.html.markdown)
- [AzureRM 5.15.0 SQL container schema](https://github.com/hashicorp/terraform-provider-azurerm/blob/v5.15.0/website/docs/r/cosmosdb_sql_container.html.markdown)

Formatting and `init -backend=false` / `validate` can check configuration without
cloud execution. Run `node --test tests/*.test.cjs` with Node 22+, Ruby and
Terraform installed. Firewall tests use Terraform console on only the actual
module variables/locals in a temporary directory, without providers, resources,
backend, plan/apply or cloud access. The offline workflow tests are described in
[Terraform PR commands](terraform-comments.md). Do not run local plan/apply.

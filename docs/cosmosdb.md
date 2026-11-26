# Stockroom Cosmos DB

`deployments/platform` adds `module.cosmosdb` alongside the existing shared
resource group and ACR, retaining their resource addresses and `platform.tfstate`.
The reusable module uses the existing AzureRM `5.15.0` provider. No application
repository, GitHub provider, cross-repository PAT or separate apply workflow is
involved.

## Account, costs and quota

The account is Azure Cosmos DB for NoSQL (`GlobalDocumentDB`), with free tier
explicitly enabled at creation, Session consistency, one platform region and a
manual **400 RU/s shared-throughput database**. Neither container has dedicated
throughput. There is no serverless, autoscale, extra region, private endpoint or
paid networking addition.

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

## Required configuration before a PR command

An administrator supplies these non-secret repository variables in this resources
repository, in addition to the existing workflow inputs:

| Variable | Value |
| --- | --- |
| `COSMOS_ACCOUNT_NAME` | A globally unique 3-44 character lowercase account name using letters, numbers or hyphens |
| `COSMOS_ALLOWED_IP_RANGES` | A nonempty JSON array of your explicit public IPv4 addresses or CIDRs |

The allowlist format is `["<YOUR_PUBLIC_IPV4>/32"]`; replace the placeholder with
your actual outbound public IP before saving it. No actual user IP is committed
or discovered. For multiple clients, supply multiple explicit entries. Include
the actual runtime host's public egress address when deploying the services.
Future AKS-hosted pods require the cluster's actual outbound public IPs in this
allowlist; your local public IP alone does not permit AKS traffic. Determine those
addresses from the cluster's configured egress before deploying the services.
This configuration does not create or change AKS, NAT gateways or other networking.
Dynamic residential IPs require updating this configuration and obtaining a
fresh plan before applying the firewall change.

Missing inputs, invalid/empty JSON and private/reserved/unrestricted IPv4 ranges
fail explicitly. `0.0.0.0` (Azure-services bypass) and `0.0.0.0/0` are rejected;
Azure services cannot bypass the firewall. No portal IPs or GitHub-hosted runner
ranges are automatically added. Terraform uses Azure's management plane to
provision the account/database/containers; runners do not need Cosmos data-plane
access. Firewall changes can take up to 15 minutes to propagate.

All cloud execution uses the existing exact `terraform plan` / `terraform apply`
PR comments. The workflow definition must be on `main` before the new repository
inputs are supplied to Terraform: `issue_comment` executes the main-branch
workflow, not a changed PR workflow. If this infrastructure PR must apply before
merge, first land a workflow-only change containing the two Cosmos environment
inputs and their configuration/manifest checks (with its tests), then update this
branch from main. Do not bypass the workflow with a local/manual apply or silently
relax existing apply-before-merge requirements.

Both Cosmos inputs are bound to the saved-plan manifest along with the existing
SHA/base/backend/run bindings. Changing either requires a fresh plan. Do not put
account keys in repository variables, committed tfvars or outputs.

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

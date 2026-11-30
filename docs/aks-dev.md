# AKS development setup: Terraform, ACR and Helm

AKS and generic workflow support are already represented on `main`; that does not
prove Azure provisioning succeeded. Sections 2-5 retain the original scaffold
walkthrough for reference: do not overwrite current files with those excerpts.
If you stopped at step 5, continue with offline review in step 6, then the
GitHub Actions delivery setup in step 9. Local Docker builds are no longer the
delivery path. Application chart changes live in the application PR.

Infrastructure repository: `tkooladimeji/platform-engineering-learing-resources`.
Application repository: `tkooladimeji/platform-engineering-learning`, checked out
locally as `learning-kubernetes`. The spelling `learing` in the resources repository
is intentional.

## 1. Architecture, boundaries and costs

| Tool | Owns |
| --- | --- |
| Terraform | AKS, runner VM/network, OIDC identities, Azure roles and Cosmos firewall |
| Helm | Catalog, inventory, gateway and frontend Deployments/Services |
| Runtime secret setup | Cosmos account key, outside Git and Terraform inputs |
| Azure Cosmos DB | Persistent application data, outside Kubernetes |

The learning design uses a Free-tier AKS control plane in Central US, two
`Standard_D4s_v5` Linux system nodes, Azure CNI Overlay, a Standard load balancer
and a dedicated static outbound public IP. Applications share the system pool
for this dev setup. Services stay `ClusterIP`; start with local port-forwarding,
not a public application endpoint.

The Free tier covers control-plane management, not worker VMs, OS disks,
load-balancer charges, public IPs or other Azure services. Set an Azure budget
alert and review the pricing calculator before applying. Two D4s_v5 nodes require
eight vCPUs; upgrades need additional capacity for the surge node.

Current system-pool guidance requires at least two nodes and a SKU with at least
four vCPUs and 4 GB memory. B-series VMs are not supported for system pools.
Do not replace the example SKU with a smaller/unsupported SKU merely to make a
quota error disappear. Check regional and VM-family quota first.

Use these read-only checks:

```bash
az login
az account set --subscription 8f58b4ac-8139-46bd-bc70-11316d609d8b

az vm list-skus \
  --location centralus \
  --size Standard_D4s_v5 \
  --all \
  --query "[?name=='Standard_D4s_v5'].{name:name,restrictions:restrictions}" \
  --output json

az vm list-usage --location centralus --output table
az aks get-versions --location centralus --output table
```

No local Terraform plan/apply is part of this guide. All infrastructure execution
uses the existing PR-comment workflow, including its authorization, saved-plan
verification and platform lock.
Infrastructure PRs into main are gated on plan followed by apply; documentation-
only PRs do not require Azure execution. Exact command comments receive an
`eyes` reaction when processing starts. Binary plans are stored in private Azure
Blob storage; GitHub Actions artifacts contain only safe metadata.

## 2. Merge the generic workflow support first

`issue_comment` executes the workflow definition on `main`, not the PR branch.
Merge the generic workflow-support PR before adding AKS settings/resources.
Otherwise the old loader will not supply the new Terraform inputs.

The new workflow uses two files per environment:

| File | Purpose |
| --- | --- |
| `environments/dev.json` | Azure authentication and backend settings |
| `environments/dev.tfvars.json` | Terraform resource inputs |
| `environments/prod.json` | Future production authentication/backend settings |
| `environments/prod.tfvars.json` | Future production resource inputs |

Paths in this table are relative to `deployments/platform`.

After support is merged, create the infrastructure branch:

```bash
cd /Users/tobioladimeji/dev/platform-engineering/platform-engineering-learing-resources
git fetch origin main
git worktree add ../aks-dev -b feat/aks-dev origin/main
cd ../aks-dev
```

This leaves the original checkout and unrelated changes untouched.

As part of this AKS configuration PR, remove the legacy duplicate resource fields
from both runner JSON files. Keep only the six runner fields. Dev becomes:

```json
{
  "azure_client_id": "ca3c2316-6830-4b8e-afdf-9c006f488609",
  "azure_tenant_id": "f4322251-5033-4ece-bf2a-4ffd384584da",
  "subscription_id": "8f58b4ac-8139-46bd-bc70-11316d609d8b",
  "backend_storage_account": "platengineeringtfstate",
  "backend_container": "tfstate",
  "backend_key": "platform.tfstate"
}
```

Keep production's existing six runner values/placeholders and its distinct
`prod/platform.tfstate` key; remove its duplicate resource fields too. Production
remains unconfigured and is not deployed by this guide.

The duplicate fields existed only to let the old main-branch workflow process the
support PR. Once removed, resource changes belong only in `*.tfvars.json`.
Do not add an AKS schema, `TF_VAR_aks` mapping or any module-specific logic to
`terraform-comments.yml`.

## 3. Configure the development Terraform inputs

Find your Entra user object ID:

```bash
az ad signed-in-user show --query id --output tsv
```

This is a non-secret identity identifier. For this learning setup it receives
cluster administrator permissions. Production should use administrative groups
and narrower deployment roles.

Edit `deployments/platform/environments/dev.tfvars.json`. Its complete shape is:

```json
{
  "resource_group_name": "rg-platform-engineering",
  "location": "eastus",
  "acr_name": "platformengineeringlearningacr",
  "cosmos_account_name": "platform-engineering-dev",
  "cosmos_allowed_ip_ranges": ["REPLACE_WITH_EXISTING_COSMOS_CLIENT_PUBLIC_IP/32"],
  "aks": {
    "name": "platform-engineering-aks-dev",
    "location": "centralus",
    "vm_size": "Standard_D4s_v5",
    "node_count": 2,
    "admin_principal_id": "REPLACE_WITH_YOUR_ENTRA_OBJECT_ID",
    "api_allowed_ip_ranges": ["REPLACE_WITH_ADMIN_PUBLIC_IP/32"]
  }
}
```

Preserve the current real Cosmos allowlist from your existing file; do not
overwrite it with the example placeholder. Replace the administrator IP placeholder
with your actual current public IPv4 address. To check it yourself:

```bash
ou
```

Use `/32` for an individual IP, not your laptop's private LAN address.
The generic loader rejects unresolved `REPLACE_WITH_` placeholders, including
nested ones.

The administrator API allowlist is deliberately separate from the Cosmos client
allowlist. AKS's actual outbound IP will be added to Cosmos by Terraform, not
manually copied here. An ingress IP is not the cluster's outbound IP.

The platform `location` remains East US for the existing resource group/ACR;
the AKS object selects Central US for AKS. The existing Cosmos module also stays
in Central US. Do not relocate or replace the existing shared resources.

Append this variable to `deployments/platform/variables.tf`, keeping the existing
runner-owned `environment` variable and production-isolation validation:

```hcl
variable "aks" {
  description = "Optional AKS configuration for the selected environment."
  type = object({
    name                  = string
    location              = string
    vm_size               = string
    node_count            = number
    admin_principal_id    = string
    api_allowed_ip_ranges = set(string)
  })
  default = null
}
```

Why: an environment without an `aks` input does not create a cluster. The
workflow treats the variable file generically; Terraform owns this object type.
Do not put runner-owned `subscription_id` or `environment` in the variable file.

## 4. Write the reusable AKS module

Create `modules/aks/` with the following four files.

### `modules/aks/providers.tf`

```hcl
terraform {
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = ">= 5.15.0"
    }
  }
}
```

The root keeps its exact AzureRM 5.15.0 pin. The code uses that provider version's
`auto_scaling_enabled` field and required manual node-provisioning profile.

### `modules/aks/variables.tf`

```hcl
variable "configuration" {
  description = "AKS settings and explicit administrator API access."
  type = object({
    name                  = string
    location              = string
    vm_size               = string
    node_count            = number
    admin_principal_id    = string
    api_allowed_ip_ranges = set(string)
  })

  validation {
    condition = (
      var.configuration.node_count >= 2 &&
      floor(var.configuration.node_count) == var.configuration.node_count
    )
    error_message = "The system pool requires an integer node count of at least two."
  }

  validation {
    condition = (
      can(regex("^[a-z0-9][a-z0-9-]{1,52}[a-z0-9]$", var.configuration.name)) &&
      can(regex("^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$", var.configuration.admin_principal_id))
    )
    error_message = "Use a valid lowercase DNS prefix and an Entra administrator object UUID."
  }

  validation {
    condition = length(var.configuration.api_allowed_ip_ranges) > 0 && alltrue([
      for cidr in var.configuration.api_allowed_ip_ranges :
      can(cidrnetmask(cidr)) &&
      can(regex("/32$", cidr)) &&
      cidr != "0.0.0.0/32"
    ])
    error_message = "Supply explicit administrator IPv4 /32 addresses, never unrestricted API access."
  }
}

variable "resource_group_name" {
  description = "Existing shared platform resource group."
  type        = string
}

variable "acr_id" {
  description = "Existing shared ACR resource ID."
  type        = string
}
```

Why: the module validates its own inputs, rather than putting resource rules in
GitHub Actions. The API rules must contain your real public addresses; private
addresses cannot authorize your internet connection.

### `modules/aks/main.tf`

```hcl
data "azurerm_client_config" "current" {}

resource "azurerm_user_assigned_identity" "cluster" {
  name                = "${var.configuration.name}-identity"
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
}

resource "azurerm_virtual_network" "this" {
  name                = "${var.configuration.name}-vnet"
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
  address_space       = ["10.42.0.0/16"]
}

resource "azurerm_subnet" "nodes" {
  name                 = "aks-nodes"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["10.42.0.0/24"]
}

resource "azurerm_public_ip" "egress" {
  name                = "${var.configuration.name}-egress"
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_role_assignment" "cluster_network" {
  for_each = {
    network = azurerm_virtual_network.this.id
    egress  = azurerm_public_ip.egress.id
  }

  scope                            = each.value
  role_definition_name             = "Network Contributor"
  principal_id                     = azurerm_user_assigned_identity.cluster.principal_id
  skip_service_principal_aad_check = true
}

resource "azurerm_kubernetes_cluster" "this" {
  name                = var.configuration.name
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
  dns_prefix          = var.configuration.name

  node_resource_group = "${var.resource_group_name}-${var.configuration.name}-nodes"

  sku_tier                          = "Free"
  role_based_access_control_enabled = true
  local_account_disabled            = true
  private_cluster_enabled           = false
  run_command_enabled               = false

  automatic_upgrade_channel = "patch"
  node_os_upgrade_channel   = "NodeImage"

  node_provisioning_profile {
    mode = "Manual"
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.cluster.id]
  }

  azure_active_directory_role_based_access_control {
    tenant_id          = data.azurerm_client_config.current.tenant_id
    azure_rbac_enabled = true
  }

  api_server_access_profile {
    authorized_ip_ranges = setunion(
      var.configuration.api_allowed_ip_ranges,
      toset(["${azurerm_public_ip.egress.ip_address}/32"])
    )
  }

  default_node_pool {
    name                         = "system"
    vm_size                      = var.configuration.vm_size
    node_count                   = var.configuration.node_count
    auto_scaling_enabled         = false
    type                         = "VirtualMachineScaleSets"
    os_sku                       = "Ubuntu"
    os_disk_type                 = "Managed"
    os_disk_size_gb              = 64
    max_pods                     = 30
    node_public_ip_enabled       = false
    only_critical_addons_enabled = false
    vnet_subnet_id               = azurerm_subnet.nodes.id
    temporary_name_for_rotation = "systemtemp"

    upgrade_settings {
      max_surge = "1"
    }
  }

  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    load_balancer_sku   = "standard"
    outbound_type       = "loadBalancer"
    pod_cidr            = "10.244.0.0/16"
    service_cidr        = "10.96.0.0/16"
    dns_service_ip      = "10.96.0.10"

    load_balancer_profile {
      outbound_ip_address_ids = [azurerm_public_ip.egress.id]
    }
  }

  depends_on = [
    azurerm_role_assignment.cluster_network,
  ]
}

resource "azurerm_role_assignment" "acr_pull" {
  scope                            = var.acr_id
  role_definition_name             = "AcrPull"
  principal_id                     = azurerm_kubernetes_cluster.this.kubelet_identity[0].object_id
  skip_service_principal_aad_check = true
}

resource "azurerm_role_assignment" "cluster_user" {
  scope                = azurerm_kubernetes_cluster.this.id
  role_definition_name = "Azure Kubernetes Service Cluster User Role"
  principal_id         = var.configuration.admin_principal_id
}

resource "azurerm_role_assignment" "cluster_admin" {
  scope                = azurerm_kubernetes_cluster.this.id
  role_definition_name = "Azure Kubernetes Service RBAC Cluster Admin"
  principal_id         = var.configuration.admin_principal_id
}
```

| Piece | Why |
| --- | --- |
| User-assigned control-plane identity | Network permissions can exist before cluster creation |
| Dedicated VNet/subnet | Separates this cluster's node networking |
| Static Standard outbound IP | Gives Cosmos a predictable, explicit client address |
| Scoped Network Contributor roles | Let AKS use the VNet and outbound IP |
| CNI Overlay | Pod addresses do not consume node-subnet addresses |
| Entra/Azure RBAC and disabled local accounts | Avoid permanent local administrator credentials |
| Kubelet AcrPull | Pulls images without registry passwords |
| Cluster User role | Allows obtaining the user's connection configuration |
| RBAC Cluster Admin role | Allows this selected dev administrator to manage Kubernetes |
| Manual provisioning and fixed node count | Keeps initial capacity predictable |
| Patch/NodeImage updates and surge | Updates Kubernetes patches and node images with spare capacity |

Check that these network ranges do not overlap networks you will connect by
peering or VPN. Change them before creation if necessary.
The Entra tenant is read from the authenticated Azure provider. AzureRM 5.15.0
requires an explicit tenant or administrator-group input in this block; using
the provider tenant avoids adding a duplicate tenant setting to the AKS inputs.

The existing ACR uses legacy registry permissions, so `AcrPull` is appropriate.
An ABAC-enabled registry needs its applicable repository-reader permissions.

The workflow identity needs AKS/network/resource creation permissions, provider
registration permissions and scoped Azure role-assignment permissions.
Contributor alone does not grant role-assignment creation. Do not grant the
application pods your infrastructure identity or cluster-administrator role.

### `modules/aks/outputs.tf`

```hcl
output "id" {
  description = "AKS resource ID."
  value       = azurerm_kubernetes_cluster.this.id
}

output "name" {
  description = "AKS cluster name."
  value       = azurerm_kubernetes_cluster.this.name
}

output "node_resource_group" {
  description = "AKS-managed node resource group."
  value       = azurerm_kubernetes_cluster.this.node_resource_group
}

output "egress_ip_address" {
  description = "Static outbound public IPv4 address."
  value       = azurerm_public_ip.egress.ip_address
}
```

Do not output kubeconfig, certificates, administrator credentials or Cosmos keys.
Providers can still store sensitive computed attributes in Terraform state.
Restrict state/private plan Blob access even without secret outputs. Never
upload binary plans to a public repository's Actions artifacts.

## 5. Integrate with the existing platform

Replace `deployments/platform/main.tf` with this complete configuration, preserving
the existing resource addresses and Cosmos policies:

```hcl
resource "azurerm_resource_group" "this" {
  name     = var.resource_group_name
  location = var.location
}

module "acr" {
  source = "../../modules/acr"

  name                = var.acr_name
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
}

module "aks" {
  for_each = var.aks == null ? {} : { cluster = var.aks }

  source = "../../modules/aks"

  configuration       = each.value
  resource_group_name = azurerm_resource_group.this.name
  acr_id              = module.acr.id
}

module "cosmosdb" {
  source = "../../modules/cosmosdb"

  name                = var.cosmos_account_name
  resource_group_name = azurerm_resource_group.this.name
  location            = "centralus"
  allowed_ip_ranges = setunion(
    var.cosmos_allowed_ip_ranges,
    toset([
      for cluster in module.aks :
      "${cluster.egress_ip_address}/32"
    ])
  )
  database_name = "stockroom"
  containers = {
    products = {
      partition_key_path = "/catalogId"
      unique_key_paths   = ["/sku"]
    }
    inventory = {
      partition_key_path = "/productId"
    }
  }
}
```

Why: the shared group and ACR keep their addresses. Cosmos gets exactly the
actual outbound IP, without an Azure-services bypass or unrestricted access.
AKS and Cosmos use Central US; the existing shared location is untouched.

Append to `deployments/platform/outputs.tf`:

```hcl
output "aks_clusters" {
  description = "AKS identifiers and outbound addresses."
  value = {
    for key, cluster in module.aks : key => {
      id                  = cluster.id
      name                = cluster.name
      node_resource_group = cluster.node_resource_group
      egress_ip_address   = cluster.egress_ip_address
    }
  }
}
```

In `deployments/platform/providers.tf`, keep the existing provider/authentication
settings and replace only the registration list with:

```hcl
resource_providers_to_register = [
  "Microsoft.ContainerRegistry",
  "Microsoft.DocumentDB",
  "Microsoft.ContainerService",
  "Microsoft.Compute",
  "Microsoft.Network",
  "Microsoft.ManagedIdentity",
]
```

Do not edit `terraform-comments.yml` for any of these AKS inputs. The generic
workflow already passes the selected variable file to plan and verifies its hash
before saved-plan apply.

## 6. Validate, review and apply through PR comments

Run these offline configuration checks:

```bash
terraform fmt -recursive
terraform -chdir=deployments/platform init \
  -backend=false -input=false -lockfile=readonly
terraform -chdir=deployments/platform validate
node --test tests/*.test.cjs
actionlint .github/workflows/terraform-comments.yml
git diff --check
```

Use Node 22+. If `actionlint` is not installed, the existing alternative is:

```bash
go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12 \
  .github/workflows/terraform-comments.yml
```

Open the resources AKS PR into current `main`. Comment exactly:

```text
terraform plan
```

Expect new AKS/network/identity/role resources and a Cosmos firewall update.
There must be no replacement of the existing resource group, ACR or Cosmos
account/database/containers. Investigate unexpected replacements before applying.
Treat unknown-variable warnings as configuration mistakes, not acceptable defaults.

After reviewing the actual saved plan, comment:

```text
terraform apply
```

Wait for success before deploying applications or merging according to the
repository's protections. If Azure reports a failed/partial operation, reconcile
it rather than casually releasing the platform lock or retrying a stale plan.

Do not run local plan/apply, read live state to obtain credentials, change the
backend key or delete the shared resource group.

## 7. Prepare the application Helm charts

Create an application worktree:

```bash
cd /Users/tobioladimeji/dev/platform-engineering/learning-kubernetes
git fetch origin main
git worktree add ../learning-kubernetes-aks-dev -b feat/aks-dev origin/main
cd ../learning-kubernetes-aks-dev
```

### Fix Deployment strategy

In both `helm/inventory/templates/deployment.yaml` and
`helm/gateway/templates/deployment.yaml`, change `trategy:` to `strategy:`.
Keep the existing `type: Recreate` for this dev walkthrough; it intentionally
accepts downtime during updates rather than promising production availability.

### Render data-service environment variables

In `helm/catalog/templates/deployment.yaml` and
`helm/inventory/templates/deployment.yaml`, immediately after `imagePullPolicy`,
insert this block at the container-field indentation:

```yaml
          {{- with .Values.env }}
          env:
            {{- toYaml . | nindent 12 }}
          {{- end }}
```

Add `env: []` to each chart's default `values.yaml` if absent.
Gateway already renders `.Values.env`. Frontend does not need Cosmos variables.

### Render optional startup probes

In all four Deployment templates, immediately before the liveness-probe block,
insert:

```yaml
          {{- with .Values.startupProbe }}
          startupProbe:
            {{- toYaml . | nindent 12 }}
          {{- end }}
```

Add `startupProbe: {}` to each chart's default `values.yaml` if absent.
This permits startup time without premature liveness restarts. It does not fix
invalid secrets, missing containers or blocked network access.

## 8. Write AKS Helm overlays

Keep the existing local overlays. Create `helm/values/aks/` with these files.

### `helm/values/aks/backend.yaml`

```yaml
replicaCount: 1

startupProbe:
  httpGet:
    path: /health
    port: http
  periodSeconds: 5
  failureThreshold: 30
  timeoutSeconds: 2

readinessProbe:
  httpGet:
    path: /ready
    port: http
  periodSeconds: 5
  timeoutSeconds: 5

resources:
  requests:
    cpu: 100m
    memory: 128Mi
  limits:
    cpu: 500m
    memory: 512Mi
```

Why: `/health` is process health; `/ready` checks service readiness, including
storage/downstream availability. The original backend overlay supplies
ClusterIP, disabled autoscaling and the liveness probe.

### `helm/values/aks/catalog.yaml`

```yaml
image:
  repository: platformengineeringlearningacr.azurecr.io/stockroom-catalog
  pullPolicy: IfNotPresent
```

### `helm/values/aks/inventory.yaml`

```yaml
image:
  repository: platformengineeringlearningacr.azurecr.io/stockroom-inventory
  pullPolicy: IfNotPresent
```

### `helm/values/aks/gateway.yaml`

```yaml
image:
  repository: platformengineeringlearningacr.azurecr.io/stockroom-gateway
  pullPolicy: IfNotPresent
```

### `helm/values/aks/frontend.yaml`

```yaml
replicaCount: 1

image:
  repository: platformengineeringlearningacr.azurecr.io/stockroom-frontend
  pullPolicy: IfNotPresent

startupProbe:
  httpGet:
    path: /
    port: http
  periodSeconds: 2
  failureThreshold: 30
  timeoutSeconds: 2
```

### `helm/values/aks/cosmos.yaml`

```yaml
env:
  - name: COSMOS_ENDPOINT
    value: "https://platform-engineering-dev.documents.azure.com:443/"
  - name: COSMOS_DATABASE
    value: stockroom
  - name: COSMOS_KEY
    valueFrom:
      secretKeyRef:
        name: stockroom-cosmos
        key: account-key
```

Confirm the endpoint against your non-secret Terraform output or:

```bash
az cosmosdb show \
  --resource-group rg-platform-engineering \
  --name platform-engineering-dev \
  --query documentEndpoint \
  --output tsv
```

Apply the Cosmos overlay only to catalog/inventory, not gateway/frontend.
Gateway's existing overlay sets `CATALOG_URL=http://catalog:4001` and
`INVENTORY_URL=http://inventory:4002`. Frontend's Nginx proxy uses
`http://stockroom-gateway:4000`; preserve that Service name.

The data contract remains database `stockroom`, products partition `/catalogId`
with unique key `/sku`, and inventory partition `/productId`. Product SKUs are
uppercase-normalized within the single constant `catalog` partition. Inventory
document IDs equal their UUID product IDs. Do not use `/id` partitioning for
products, and do not deploy the local Cosmos emulator or its PVC to AKS.

## 9. Set up GitHub Actions build and deployment

The private application repository owns the build/deploy workflow. Hosted Linux
AMD64 jobs build `stockroom-catalog`, `stockroom-inventory`, `stockroom-gateway`
and `stockroom-frontend` with repository-root context and push to the existing
`platformengineeringlearningacr.azurecr.io`. A trusted current-main deployment
job uses `runs-on: [self-hosted, linux, x64, aks-dev]` and Helm 3. The deployment
VM needs **no Docker daemon**. AKS continues pulling with kubelet `AcrPull`.
Use the application's workflow and immutable image references, not local builds.

### 9a. Supply bootstrap inputs and review the resources PR

In `deployments/platform/environments/dev.tfvars.json`, fill only the new
`aks_delivery.ssh_public_key` and `aks_delivery.ssh_allowed_ip_ranges` inputs.
Use the contents of an existing RSA 2048+ bit or Ed25519 **public** `.pub` key
and your actual current public IPv4 `/32` addresses. Never use the private key,
example IPs, `0.0.0.0/0`, or a placeholder. Existing AKS administrator and Cosmos
allowlists remain unchanged. The generic loader intentionally rejects the
checked-in `REPLACE_WITH_` values before Azure authentication/plan execution.

The runner is `platform-engineering-actions-dev`, a `Standard_B2s` Ubuntu 24.04
x64 VM with a 64 GiB Standard SSD in Central US. It uses a separate
`10.42.1.0/24` subnet in the existing `10.42.0.0/16` AKS VNet (nodes remain in
`10.42.0.0/24`). Check overlap before changing these ranges. Its NIC-attached
Standard static public IPv4 supplies explicit outbound connectivity; Terraform
adds exactly that `/32` to the AKS API allowlist alongside existing administrator
IPs and AKS egress. It does not modify the AKS-managed load balancer or add runner
egress to Cosmos. NSG inbound access permits SSH only from your supplied `/32`
addresses and denies all other inbound traffic, including default VNet access.
Outbound connections use the Azure NSG defaults for HTTPS downloads, GitHub,
Azure APIs, and the AKS API. GitHub connects via runner-initiated outbound traffic;
there is no inbound GitHub webhook port.

This adds VM compute, managed-disk and Standard public-IP charges plus outbound
bandwidth; it is not covered by AKS Free/Cosmos free tier. B2s is burstable: a
single non-Docker deployment job is the intended load. Review regional SKU
availability, quota and pricing before applying. No NAT Gateway, Bastion or new
load balancer is required. Deallocating the runner stops jobs/compute charges,
not retained disk/public-IP charges.

Use step 6's offline checks and the **existing resources PR-comment plan/apply**
path after providing these inputs. No automatic merge/apply is requested.
The plan should add the runner subnet/NSG/NIC/VM/static IP, two identities,
their main-ref federations and three role assignments, plus an in-place AKS API
allowlist update. It must not replace existing AKS, ACR, Cosmos or shared RG.
Do not copy historical main.tf excerpts over the new delivery module.

### 9b. Identities and non-secret cross-repository contract

| Identity | Azure role | Scope |
| --- | --- | --- |
| Build | `AcrPush` | Existing ACR only |
| Deploy | `Azure Kubernetes Service Cluster User Role` | Existing AKS only |
| Deploy | `Azure Kubernetes Service RBAC Writer` | AKS `/namespaces/stockroom` only |

Both federations have issuer `https://token.actions.githubusercontent.com`,
audience `api://AzureADTokenExchange` and exact subject
`repo:tkooladimeji@117646304/platform-engineering-learning@1473236534:ref:refs/heads/main`.
This repository uses GitHub's immutable OIDC subjects, including the numeric
owner and repository IDs. The legacy name-only subject does not match its tokens
and causes Azure login error `AADSTS700213`. The non-secret
`aks_delivery.application_oidc_subject_prefix` input records the verified prefix;
the reusable module validates its names/positive ID syntax and appends only
`:ref:refs/heads/main` for both identities. Verify the actual IDs/prefix with
`gh api repos/tkooladimeji/platform-engineering-learning/actions/oidc/customization/sub`
before changing it; syntax validation cannot establish ownership of numeric IDs.
Do not disable immutable subjects or broaden Azure trust to fix a mismatch.
Apply this correction through the existing resources PR-comment workflow:
expect only the two existing federated credentials' subjects to update in place.
Identities/client IDs, role scopes, issuer and audience stay unchanged; review
the actual plan and investigate any unrelated changes before authorizing apply.
PR refs, other branches and the public resources repository do not match.
The VM has **no managed identity**; arbitrary processes cannot get these Azure
privileges from IMDS. Trusted Actions jobs log in using OIDC, not a Terraform
identity, Azure credential secret or VM identity.

**Same-main-ref trust is not job-level identity isolation.** Any suitably
permissioned workflow on application `main` can request either identity.
Review/protect changes to application workflows/main and use job-level
`id-token: write` only where required. Do not depend on paid GitHub environment
approval gates or organization runner groups for this private/free-plan setup.
Namespace Writer can read/write namespace secrets and run pods; it is not a
secret-blind role. Do not broaden it to Cluster Admin. Pre-create the namespace
and runtime Secret as the administrator in steps 10-11.

After the authorized apply, obtain only these non-secret fields from the
Terraform workflow's outputs (or the following read-only identity/IP queries):

```bash
az identity show -g rg-platform-engineering \
  -n platform-engineering-actions-dev-build --query clientId -o tsv
az identity show -g rg-platform-engineering \
  -n platform-engineering-actions-dev-deploy --query clientId -o tsv
az network public-ip show -g rg-platform-engineering \
  -n platform-engineering-actions-dev-egress --query ipAddress -o tsv
```

Terraform output `aks_delivery.dev` contains `build_client_id`,
`deploy_client_id`, `runner_vm_name`, `runner_public_ip_address`,
`runner_admin_username`, `runner_labels`, `application_repo`,
`resource_group_name`, `cluster_name`, `acr_name`, and `namespace`.
It contains no tokens, keys or kubeconfig.

In the application PR's `.github/deploy/aks-dev.json`, retain:

```json
{
  "tenantId": "f4322251-5033-4ece-bf2a-4ffd384584da",
  "subscriptionId": "8f58b4ac-8139-46bd-bc70-11316d609d8b",
  "resourceGroup": "rg-platform-engineering",
  "acrName": "platformengineeringlearningacr",
  "clusterName": "platform-engineering-aks-dev",
  "namespace": "stockroom",
  "buildClientId": "REPLACE_WITH_APPLIED_BUILD_CLIENT_ID",
  "deployClientId": "REPLACE_WITH_APPLIED_DEPLOY_CLIENT_ID"
}
```

Replace the last two placeholders with the applied output UUIDs, commit and
review that change. IDs are not secrets. Do not invent them or reuse the broad
Terraform runner client ID. Allow time for Azure role/federation propagation.

### 9c. Install deployment tools once on the dedicated VM

After apply, connect as `runneradmin` using your private key kept **locally**:

```bash
ssh runneradmin@RUNNER_PUBLIC_IP_FROM_OUTPUT
```

Verify the VM SSH host fingerprint through your trusted Azure administrator
channel before accepting it. Do not disable host-key checking. From the resources
worktree on your laptop, copy the reviewed installer to the VM:

```bash
scp scripts/bootstrap-aks-runner.sh runneradmin@RUNNER_PUBLIC_IP_FROM_OUTPUT:bootstrap-aks-runner.sh
```

Before installation, use your administrator's Azure CLI to check the cluster
version:

```bash
az aks show -g rg-platform-engineering -n platform-engineering-aks-dev \
  --query currentKubernetesVersion -o tsv
```

Choose an exact published `KUBECTL_VERSION` within one minor of that server.
Choose an exact Azure CLI package version from
<https://packages.microsoft.com/repos/azure-cli/dists/noble/main/binary-amd64/Packages>.
On the VM run (replace both version markers):

```bash
sudo env KUBECTL_VERSION=v1.MINOR.PATCH AZURE_CLI_VERSION=EXACT_PACKAGE_VERSION \
  bash ./bootstrap-aks-runner.sh
```

The script fails on missing/malformed versions, incorrect OS/architecture,
missing packages, failed downloads and checksum errors. It installs git, Bash
runtime dependencies including Ubuntu's ICU/SSL libraries for `setup-node` and
Node 22, Azure CLI from Microsoft's signed apt repository, checksum-verified
kubectl, Helm **3.19.2** and kubelogin **0.2.22** from their publishers.
Node 22 itself is installed by the application's pinned `setup-node` action.
It does not register a runner, authenticate to Azure, deploy, or install Docker.
Helm/kubelogin checksums are pinned in the reviewed script; kubectl verifies the
selected release's publisher checksum. Revisit these pins for security updates;
record installed versions and rerun with reviewed releases when necessary.
Ubuntu platform-managed guest patching is enabled, but does not update these
standalone binaries. Arrange maintenance/reboots outside deployments.

### 9d. Register only to the private application repository

On the application's GitHub **Settings > Actions > Runners > New self-hosted
runner**, select Linux x64. Verify the repository is still private. Do not
register to the public resources repository or an organization-wide runner.
Create an unprivileged service user on the VM:

```bash
sudo useradd --create-home --shell /bin/bash actions
sudo install -d -o actions -g actions -m 0750 /home/actions/actions-runner
sudo -iu actions
cd /home/actions/actions-runner
```

Download the exact runner release GitHub's setup screen recommends; verify its
SHA-256 from that screen or the corresponding
[official runner release](https://github.com/actions/runner/releases) **before**
extracting. For example, if that screen offers 2.338.2:

```bash
curl --fail --show-error --location \
  https://github.com/actions/runner/releases/download/v2.338.2/actions-runner-linux-x64-2.338.2.tar.gz \
  -o actions-runner-linux-x64-2.338.2.tar.gz
printf '%s  %s\n' \
  baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40 \
  actions-runner-linux-x64-2.338.2.tar.gz | sha256sum --check
tar xzf actions-runner-linux-x64-2.338.2.tar.gz
set +x
./config.sh --url https://github.com/tkooladimeji/platform-engineering-learning \
  --name platform-engineering-actions-dev --labels aks-dev --work _work
```

Paste the short-lived registration token into the **interactive token prompt**,
not a command argument, shell variable, script, Terraform input/custom_data or
log. Do not add a PAT. Keep runner auto-updates enabled; GitHub may reject an
outdated runner. If registration requests missing OS dependencies, exit to
`runneradmin`, run the verified runner's `bin/installdependencies.sh` with sudo,
then return to `actions` and register.

Exit back to `runneradmin` and install/start the service **as actions** (the
root shell can enter the restricted service-user directory):

```bash
exit
sudo bash -c 'cd /home/actions/actions-runner && ./svc.sh install actions && ./svc.sh start && ./svc.sh status'
```

The `actions` account must have no sudo privileges, Docker-group membership or
administrator Azure login. Check GitHub shows it online with labels
`self-hosted`, `linux`, `x64`, `aks-dev`. Default labels are assigned by the runner;
`aks-dev` is the added custom label. Permit outbound GitHub Actions endpoints
and downloads; see [runner network requirements](https://docs.github.com/en/actions/reference/runners/self-hosted-runners#communication-requirements).
Do not expose new inbound ports to fix runner connectivity.
The runner creates local registration credentials on its own disk; preserve
service-user-only access and do not copy these files to Git, Terraform or logs.

Persistent self-hosted runners retain files between jobs. Keep untrusted PR
checks on hosted runners, never run `pull_request` or `pull_request_target` code
on this runner, and deploy only trusted current application main. Private
visibility alone is not isolation: restrict collaborators/workflow changes,
clean per-job kubeconfig/Azure login files, and rebuild the VM if compromised.

### 9e. Enable application delivery after bootstrap

Use your Entra administrator from an existing AKS-authorized `/32` for steps
10-11 to create `stockroom` and `stockroom-cosmos`/`account-key`. Do not obtain a
Cosmos key on the runner or put it in GitHub secrets/Helm command arguments.
The deploy identity cannot create namespaces/cluster-scoped resources.
Review the application PR, configure its two client IDs, then follow its
current-main-only workflow after the user chooses to merge. Verify all four
image pushes and ordered Helm readiness in Actions. No local Docker build or
manual Helm deployment is needed for the normal path.

Until real SSH inputs are supplied, the resources PR has a reviewed authorized
plan/apply, the VM is installed/registered, the application client IDs are filled,
and namespace/Secret bootstrap is verified, **the runner/pipeline is not
operational**. Never post command comments, apply, register, deploy or merge
automatically to bypass this boundary.

## 10. Connect with your Entra identity

Install `kubectl`, Helm and `kubelogin` if missing. Continue in Bash; use a
dedicated kubeconfig to avoid deploying to another cluster:

```bash
mkdir -p "$HOME/.kube"
export KUBECONFIG="$HOME/.kube/platform-engineering-aks-dev"
export AKS_CONTEXT="platform-engineering-aks-dev"

az aks get-credentials \
  --resource-group rg-platform-engineering \
  --name platform-engineering-aks-dev \
  --file "$KUBECONFIG" \
  --context "$AKS_CONTEXT"

kubelogin convert-kubeconfig -l azurecli
kubectl config current-context
kubectl --context "$AKS_CONTEXT" get nodes
```

Do not use `--admin`. Azure role assignments may take time to propagate; check
the selected principal and allow propagation before broadening permissions.
Do not commit kubeconfig or its authentication material.

## 11. Supply the Cosmos runtime secret without exposing it

First verify Cosmos provisioning succeeded and the database/containers exist.
Current clients use key authentication; Workload Identity alone does not change
that client. Do not disable Cosmos key auth.

In a fresh Bash terminal with the above kubeconfig/context selected:

```bash
set +x
set -euo pipefail
unset COSMOS_KEY

kubectl --context "$AKS_CONTEXT" create namespace stockroom \
  --dry-run=client -o yaml |
  kubectl --context "$AKS_CONTEXT" apply -f -

trap 'unset COSMOS_KEY' EXIT
read -rs -p "Cosmos account key: " COSMOS_KEY
printf '\n'
test -n "$COSMOS_KEY"

printf '%s' "$COSMOS_KEY" |
  kubectl --context "$AKS_CONTEXT" \
    --namespace stockroom \
    create secret generic stockroom-cosmos \
    --from-file=account-key=/dev/stdin \
    --dry-run=client -o yaml |
  kubectl --context "$AKS_CONTEXT" \
    --namespace stockroom \
    apply --server-side \
    --field-manager=stockroom-secret-bootstrap \
    -f -

unset COSMOS_KEY
```

Paste the key from Azure Portal into the hidden prompt. It is not echoed,
exported or included in command-line arguments. Secret YAML flows through a pipe
instead of a file. Server-side apply avoids the client-side last-applied
annotation containing another copy of the secret.

Keep shell tracing off. Never print the Secret YAML, place the key in tfvars,
retrieve it into Terraform outputs or commit it. Kubernetes Secret values are
base64-encoded, not made safe by encoding; restrict Secret-reading permissions.

## 12. Manual Helm diagnostics/recovery (not normal delivery)

GitHub Actions owns normal build/deployment after step 9. The commands below
are an explicit operator recovery/reference path, not another setup requirement.
If you deliberately use it, select the exact image reference from the successful
Actions build as `IMAGE_TAG`; do not rebuild or silently switch to `latest`.

From the application worktree root, with `IMAGE_TAG`, `KUBECONFIG` and
`AKS_CONTEXT` still set, run this complete ordered deployment:

```bash
set -euo pipefail

for service in catalog inventory gateway; do
  values=(
    -f helm/values/backend.yaml
    -f "helm/values/$service.yaml"
    -f helm/values/aks/backend.yaml
    -f "helm/values/aks/$service.yaml"
  )
  if [[ "$service" == "catalog" || "$service" == "inventory" ]]; then
    values+=(-f helm/values/aks/cosmos.yaml)
  fi

  helm lint "helm/$service" "${values[@]}" \
    --set-string image.tag="$IMAGE_TAG"

  helm template "$service" "helm/$service" \
    --namespace stockroom "${values[@]}" \
    --set-string image.tag="$IMAGE_TAG" |
    kubectl --context "$AKS_CONTEXT" --namespace stockroom \
      apply --dry-run=server -f -

  helm upgrade --install "$service" "helm/$service" \
    --kube-context "$AKS_CONTEXT" --namespace stockroom \
    "${values[@]}" --set-string image.tag="$IMAGE_TAG" \
    --wait --timeout 10m
done

helm lint helm/frontend \
  -f helm/values/frontend.yaml \
  -f helm/values/aks/frontend.yaml \
  --set-string image.tag="$IMAGE_TAG"

helm template frontend helm/frontend \
  --namespace stockroom \
  -f helm/values/frontend.yaml \
  -f helm/values/aks/frontend.yaml \
  --set-string image.tag="$IMAGE_TAG" |
  kubectl --context "$AKS_CONTEXT" --namespace stockroom \
    apply --dry-run=server -f -

helm upgrade --install frontend helm/frontend \
  --kube-context "$AKS_CONTEXT" --namespace stockroom \
  -f helm/values/frontend.yaml \
  -f helm/values/aks/frontend.yaml \
  --set-string image.tag="$IMAGE_TAG" \
  --wait --timeout 10m
```

Later values files override earlier ones. Including the existing service
overlays preserves names and ports: catalog 4001, inventory 4002,
stockroom-gateway 4000 and frontend 8080. Chart defaults alone deploy the wrong
images/ports. Frontend stays ClusterIP; no ingress IP is needed yet.

These Helm commands deploy workloads; the preceding lint/server dry-run commands
do not. A timeout can leave an unsuccessful release; diagnose it before retrying.

## 13. Verify the application and persistence

```bash
kubectl --context "$AKS_CONTEXT" --namespace stockroom get pods,svc
helm list --kube-context "$AKS_CONTEXT" --namespace stockroom

kubectl --context "$AKS_CONTEXT" --namespace stockroom \
  port-forward svc/frontend 8080:8080
```

Open `http://localhost:8080`. In a second terminal:

```bash
curl --fail --show-error http://localhost:8080/api/products
```

Create a product and change its inventory in the UI. With the kubeconfig/context
selected in that second terminal, restart the data-service pods:

```bash
kubectl --context "$AKS_CONTEXT" --namespace stockroom \
  rollout restart deployment/catalog deployment/inventory

kubectl --context "$AKS_CONTEXT" --namespace stockroom \
  rollout status deployment/catalog --timeout=120s

kubectl --context "$AKS_CONTEXT" --namespace stockroom \
  rollout status deployment/inventory --timeout=120s
```

Refresh the UI. Data should remain because it lives in Cosmos, not the pods.
No Kubernetes database volume is needed for these services.

| Symptom | First checks |
| --- | --- |
| ImagePullBackOff | Exact image/tag exists; kubelet has AcrPull; image architecture |
| CrashLoopBackOff | Application error, secret reference, endpoint/database |
| Cosmos access denied | AKS outbound IP in Cosmos allowlist; firewall propagation |
| Unready backend | `/ready`, expected container policies and downstream connectivity |
| Frontend API failure | Gateway readiness, Service name and proxy target |
| Kubernetes authorization failure | Entra principal, roles, kubeconfig and API allowlist |

Use pod events and application logs to diagnose failures, but never print keys
or Secret data. Cosmos firewall changes can take up to 15 minutes to propagate.
Do not solve access failures by enabling all networks or the Azure-services
wildcard.

## 14. Stop the dev cluster and understand remaining costs

When not using it:

```bash
az aks stop \
  --resource-group rg-platform-engineering \
  --name platform-engineering-aks-dev
```

Restart:

```bash
az aks start \
  --resource-group rg-platform-engineering \
  --name platform-engineering-aks-dev
```

Stopping reduces worker compute costs; disks, public IPs and other retained
resources can still be billed. Do not stop a cluster during a Terraform operation.
Before another infrastructure operation, start it and wait for readiness.
Removing the cluster permanently requires a reviewed Terraform configuration
change through the same plan/apply workflow, not deletion of the shared resource
group. Removing the AKS module also removes its outbound IP from the Terraform-
managed Cosmos allowlist.

The deployment runner is separate from AKS and keeps costing money when AKS is
stopped. After stopping its runner service and ensuring no jobs are active,
an administrator can deallocate `platform-engineering-actions-dev` to stop
runner compute billing; the managed disk and static public IP remain billed.
Start it again and check the service/GitHub runner is online before delivery.
Permanent removal belongs in a reviewed Terraform PR, preserving shared AKS,
ACR and Cosmos resources.

## 15. Production is a separate design

| Area | Production direction |
| --- | --- |
| Isolation | Separate cluster, state, identities and preferably subscription |
| Control plane | Standard tier with uptime SLA; Premium only for applicable LTS needs |
| Nodes | Dedicated resilient system pool and separate application user pools |
| Scaling | Bounded node autoscaling, workload-specific scaling and quota headroom |
| API/network | Private API or controlled administration network; consider Cosmos private networking |
| Secrets | Key Vault delivery and a planned transition to identity-based Cosmos access |
| Public exposure | Supported Gateway API/ingress implementation, DNS and TLS |
| Delivery | Reviewed CI/CD, immutable images, staged rollout and recovery procedures |
| Operations | Monitoring, alerts, maintenance windows, backups and restore exercises |

Do not blindly scale the current gateway above one replica or enable its HPA.
Its coordination is a process-local queue, not a distributed transaction or lock.
Multiple replicas require an explicit distributed concurrency/idempotency and
partial-operation recovery design.

Workload Identity annotations do not remove `COSMOS_KEY` from the current client.
Identity-based Cosmos authentication needs application changes plus Cosmos
data-plane role assignments. Keep that refactor separate from this dev cluster.

The existing Cosmos account remains explicitly free-tier enabled, single-region,
with shared manual 400 RU/s. One free-tier account is allowed per subscription;
do not silently disable free tier for production if the quota is unavailable.
AKS, ACR and state storage are not covered by Cosmos's allowance.

## References

- [AKS system node pools](https://learn.microsoft.com/en-us/azure/aks/use-system-pools)
- [AKS Free/Standard pricing tiers](https://learn.microsoft.com/en-us/azure/aks/free-standard-pricing-tiers)
- [Azure CNI Overlay](https://learn.microsoft.com/en-us/azure/aks/azure-cni-overlay)
- [Standard load balancer and outbound networking](https://learn.microsoft.com/en-us/azure/aks/load-balancer-standard)
- [AzureRM 5.15.0 AKS resource schema](https://github.com/hashicorp/terraform-provider-azurerm/blob/v5.15.0/website/docs/r/kubernetes_cluster.html.markdown)
- [Generic Terraform workflow and migration](terraform-comments.md)
- [Cosmos DB configuration and application contract](cosmosdb.md)

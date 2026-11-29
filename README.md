# Platform Engineering Learning Resources

Learning resources and infrastructure examples for platform engineering.

## Shared Azure platform

The Azure-only Terraform root is `deployments/platform`, using reusable modules
under `modules/`. It provisions one shared resource group, ACR and a single-region
free-tier Cosmos DB for NoSQL account for the stock-management services.

Use the existing [Terraform PR command workflow](docs/terraform-comments.md) for
all cloud plans and applies, with the shared `platform.tfstate` backend.
The conditional `Terraform merge gate` requires plan then apply for infrastructure
PRs, while documentation-only PRs pass without Azure execution. Exact command
comments receive an `eyes` reaction when processing starts. Binary saved plans
stay in private Azure Blob storage; only safe metadata is published to Actions.
The repository-root Terraform files are legacy examples, not the deployment root.

See [Cosmos DB setup](docs/cosmosdb.md) for the required account name, explicit
public IP allowlist, free-tier quota checks and runtime connection contract.
Non-secret deployment inputs are checked in under
`deployments/platform/environments/`: `dev.json` configures the runner/backend,
and `dev.tfvars.json` supplies resource inputs directly to Terraform. The matching
production files are unconfigured templates. The generic workflow selects dev;
there are no required repository-settings variables.
Future modules add Terraform variables and entries in the variable file, not
module-specific workflow code. See the workflow documentation for the temporary
legacy-field migration needed while this support change reaches `main`.
For the next infrastructure change, follow the complete
[AKS development setup guide](docs/aks-dev.md), including Terraform code,
application Helm overlays and deployment commands. The guide does not mean
AKS has been provisioned.

## Security

Do not commit credentials, secrets, Terraform state files, or sensitive variable
files. Use GitHub OIDC for Azure authentication rather than long-lived credentials.

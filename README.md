# Platform Engineering Learning Resources

Learning resources and infrastructure examples for platform engineering.

## Shared Azure platform

The Azure-only Terraform root is `deployments/platform`, using reusable modules
under `modules/`. It provisions one shared resource group, ACR and a single-region
free-tier Cosmos DB for NoSQL account for the stock-management services.

Use the existing [Terraform PR command workflow](docs/terraform-comments.md) for
all cloud plans and applies, with the shared `platform.tfstate` backend.
The repository-root Terraform files are legacy examples, not the deployment root.

See [Cosmos DB setup](docs/cosmosdb.md) for the required account name, explicit
public IP allowlist, free-tier quota checks and runtime connection contract.
Non-secret deployment inputs are checked in under
`deployments/platform/environments/`: `dev.json` configures the current platform
and `prod.json` is an unconfigured production template. The workflow selects dev;
there are no required repository-settings variables.

## Security

Do not commit credentials, secrets, Terraform state files, or sensitive variable
files. Use GitHub OIDC for Azure authentication rather than long-lived credentials.

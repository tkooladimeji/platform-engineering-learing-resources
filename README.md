# Platform Engineering Learning Resources

Learning resources and infrastructure examples for platform engineering.

## Planned scope

- Terraform configuration for Azure Container Registry (ACR).
- GitHub Actions authentication to Azure using OpenID Connect (OIDC).

Infrastructure configuration has not been added yet.

## Security

Do not commit credentials, secrets, Terraform state files, or sensitive variable
files. Use GitHub OIDC for Azure authentication rather than long-lived credentials.

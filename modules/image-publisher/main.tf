resource "azurerm_user_assigned_identity" "this" {
  name                = var.name
  resource_group_name = var.resource_group_name
  location            = var.location
}

resource "azurerm_federated_identity_credential" "github" {
  name = "github-image-publisher"

  user_assigned_identity_id = azurerm_user_assigned_identity.this.id

  issuer   = "https://token.actions.githubusercontent.com"
  audience = ["api://AzureADTokenExchange"]

  subject = "repo:${var.github_owner}/${var.application_repository}:ref:refs/heads/${var.github_branch}"
}

resource "azurerm_role_assignment" "registry_access" {
  for_each = toset([
    "AcrPush",
    "Reader",
  ])

  scope                = var.registry_id
  role_definition_name = each.value
  principal_id         = azurerm_user_assigned_identity.this.principal_id
  principal_type       = "ServicePrincipal"

  skip_service_principal_aad_check = true
}
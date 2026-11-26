resource "azurerm_resource_group" "this" {
  name     = var.resource_group_name
  location = var.location
}

module "acr" {
  source = "./modules/acr"

  name                = var.acr_name
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
}

module "image_publisher" {
  source = "./modules/image-publisher"

  name                   = var.publisher_identity_name
  resource_group_name    = azurerm_resource_group.this.name
  location               = azurerm_resource_group.this.location
  github_owner           = var.github_owner
  application_repository = var.application_repository
  github_branch          = "main"
  registry_id            = module.acr.id
}

module "github_actions" {
  source = "./modules/github-actions"

  repository = var.application_repository

  variables = {
    AZURE_CLIENT_ID       = module.image_publisher.client_id
    AZURE_TENANT_ID       = module.image_publisher.tenant_id
    AZURE_SUBSCRIPTION_ID = var.subscription_id

    ACR_NAME           = module.acr.name
    ACR_LOGIN_SERVER   = module.acr.login_server
    ACR_RESOURCE_GROUP = azurerm_resource_group.this.name
  }
}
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

module "cosmosdb" {
  source = "../../modules/cosmosdb"

  name                = var.cosmos_account_name
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  allowed_ip_ranges   = var.cosmos_allowed_ip_ranges
  database_name       = "stockroom"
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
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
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
  delivery_api_ip_ranges = toset([
    for address in azurerm_public_ip.delivery : "${address.ip_address}/32"
  ])
}

resource "azurerm_public_ip" "delivery" {
  for_each = var.aks_delivery == null ? {} : { dev = var.aks_delivery }

  name                = "${each.value.name}-egress"
  resource_group_name = azurerm_resource_group.this.name
  location            = var.aks.location
  allocation_method   = "Static"
  sku                 = "Standard"
  ip_version          = "IPv4"
}

module "aks_delivery" {
  for_each = var.aks_delivery == null ? {} : { dev = var.aks_delivery }

  source = "../../modules/aks-delivery"

  configuration                   = each.value
  resource_group_name             = azurerm_resource_group.this.name
  location                        = var.aks.location
  virtual_network_name            = module.aks["cluster"].virtual_network_name
  public_ip_id                    = azurerm_public_ip.delivery[each.key].id
  cluster_id                      = module.aks["cluster"].id
  acr_id                          = module.acr.id
  application_repo                = "tkooladimeji/platform-engineering-learning"
  application_oidc_subject_prefix = each.value.application_oidc_subject_prefix
  namespace                       = "stockroom"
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
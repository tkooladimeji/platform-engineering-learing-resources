resource "azurerm_cosmosdb_account" "this" {
  name                = var.name
  resource_group_name = var.resource_group_name
  location            = var.location
  offer_type          = "Standard"
  kind                = "GlobalDocumentDB"

  free_tier_enabled                     = true
  public_network_access_enabled         = true
  ip_range_filter                       = var.allowed_ip_ranges
  network_acl_bypass_for_azure_services = false
  local_authentication_enabled          = true
  access_key_metadata_writes_enabled    = false
  automatic_failover_enabled            = false
  multiple_write_locations_enabled      = false
  minimal_tls_version                   = "Tls12"

  consistency_policy {
    consistency_level = "Session"
  }

  geo_location {
    location          = var.location
    failover_priority = 0
    zone_redundant    = false
  }
}

resource "azurerm_cosmosdb_sql_database" "this" {
  name                = var.database_name
  resource_group_name = var.resource_group_name
  account_name        = azurerm_cosmosdb_account.this.name
  throughput          = 400
}

resource "azurerm_cosmosdb_sql_container" "this" {
  for_each = var.containers

  name                  = each.key
  resource_group_name   = var.resource_group_name
  account_name          = azurerm_cosmosdb_account.this.name
  database_name         = azurerm_cosmosdb_sql_database.this.name
  partition_key_paths   = [each.value.partition_key_path]
  partition_key_kind    = "Hash"
  partition_key_version = 2

  # Omitting container throughput keeps both containers on the shared 400 RU/s.
  dynamic "unique_key" {
    for_each = length(each.value.unique_key_paths) == 0 ? [] : [each.value.unique_key_paths]
    content {
      paths = unique_key.value
    }
  }
}

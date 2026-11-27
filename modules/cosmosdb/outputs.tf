output "id" {
  description = "Azure resource ID of the Cosmos DB account."
  value       = azurerm_cosmosdb_account.this.id
}

output "endpoint" {
  description = "HTTPS Cosmos DB endpoint; does not include credentials."
  value       = azurerm_cosmosdb_account.this.endpoint
}

output "database_name" {
  description = "Shared-throughput database name."
  value       = azurerm_cosmosdb_sql_database.this.name
}

output "container_ids" {
  description = "Container names mapped to Azure resource IDs."
  value       = { for name, container in azurerm_cosmosdb_sql_container.this : name => container.id }
}

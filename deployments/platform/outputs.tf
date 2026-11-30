output "resource_group_name" {
  description = "Resource group containing shared platform resources."
  value       = azurerm_resource_group.this.name
}

output "acr_id" {
  description = "Azure resource ID of the shared registry."
  value       = module.acr.id
}

output "acr_name" {
  description = "Shared registry name."
  value       = module.acr.name
}

output "acr_login_server" {
  description = "Shared registry hostname used for image tags."
  value       = module.acr.login_server
}

output "cosmos_account_id" {
  description = "Azure resource ID of the stockroom Cosmos DB account."
  value       = module.cosmosdb.id
}

output "cosmos_endpoint" {
  description = "HTTPS endpoint for the application's COSMOS_ENDPOINT."
  value       = module.cosmosdb.endpoint
}

output "cosmos_database" {
  description = "Database name for the application's COSMOS_DATABASE."
  value       = module.cosmosdb.database_name
}

output "cosmos_container_ids" {
  description = "Service container names mapped to Azure resource IDs."
  value       = module.cosmosdb.container_ids
}

output "aks_clusters" {
  description = "AKS identifiers and outbound addresses."
  value = {
    for key, cluster in module.aks : key => {
      id                  = cluster.id
      name                = cluster.name
      node_resource_group = cluster.node_resource_group
      egress_ip_address   = cluster.egress_ip_address
    }
  }
}

output "aks_delivery" {
  description = "Non-secret application Actions configuration and runner bootstrap identifiers."
  value = {
    for key, delivery in module.aks_delivery : key => {
      build_client_id          = delivery.build_client_id
      deploy_client_id         = delivery.deploy_client_id
      runner_vm_name           = delivery.runner_vm_name
      runner_public_ip_address = azurerm_public_ip.delivery[key].ip_address
      runner_admin_username    = "runneradmin"
      runner_labels            = ["self-hosted", "linux", "x64", "aks-dev"]
      application_repo         = "tkooladimeji/platform-engineering-learning"
      resource_group_name      = azurerm_resource_group.this.name
      cluster_name             = module.aks["cluster"].name
      acr_name                 = module.acr.name
      namespace                = "stockroom"
    }
  }
}
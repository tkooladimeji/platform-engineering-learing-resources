output "resource_group_name" {
  description = "Resource group managed by this configuration."
  value       = azurerm_resource_group.this.name
}

output "acr_id" {
  description = "Azure resource ID of the registry."
  value       = module.acr.id
}

output "acr_name" {
  description = "Registry name."
  value       = module.acr.name
}

output "acr_login_server" {
  description = "Registry hostname used for image tags."
  value       = module.acr.login_server
}

output "publisher_client_id" {
  description = "Managed identity client ID."
  value       = module.image_publisher.client_id
}

output "publisher_principal_id" {
  description = "Managed identity principal ID."
  value       = module.image_publisher.principal_id
}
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
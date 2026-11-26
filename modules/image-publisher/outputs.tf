output "client_id" {
  description = "Client ID GitHub Actions uses for Azure login."
  value       = azurerm_user_assigned_identity.this.client_id
}

output "principal_id" {
  description = "Object ID used in Azure role assignments."
  value       = azurerm_user_assigned_identity.this.principal_id
}

output "tenant_id" {
  description = "Azure tenant containing the identity."
  value       = azurerm_user_assigned_identity.this.tenant_id
}
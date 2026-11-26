output "id" {
  description = "Azure resource ID of the registry."
  value       = azurerm_container_registry.this.id
}

output "name" {
  description = "Registry name."
  value       = azurerm_container_registry.this.name
}

output "login_server" {
  description = "Hostname used when tagging and pushing images."
  value       = azurerm_container_registry.this.login_server
}
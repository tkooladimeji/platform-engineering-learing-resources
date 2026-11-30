output "build_client_id" {
  description = "Non-secret application-main build OIDC client ID."
  value       = azurerm_user_assigned_identity.actions["build"].client_id
}

output "deploy_client_id" {
  description = "Non-secret application-main deployment OIDC client ID."
  value       = azurerm_user_assigned_identity.actions["deploy"].client_id
}

output "runner_vm_name" {
  description = "VM to bootstrap and register as a private application repository runner."
  value       = azurerm_linux_virtual_machine.runner.name
}

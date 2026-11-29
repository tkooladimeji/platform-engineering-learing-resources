output "id" {
  description = "AKS resource ID."
  value       = azurerm_kubernetes_cluster.this.id
}

output "name" {
  description = "AKS cluster name."
  value       = azurerm_kubernetes_cluster.this.name
}

output "node_resource_group" {
  description = "AKS-managed node resource group."
  value       = azurerm_kubernetes_cluster.this.node_resource_group
}

output "egress_ip_address" {
  description = "Static outbound public IPv4 address."
  value       = azurerm_public_ip.egress.ip_address
}
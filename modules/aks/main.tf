data "azurerm_client_config" "current" {}

resource "azurerm_user_assigned_identity" "cluster" {
  name                = "${var.configuration.name}-identity"
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
}

resource "azurerm_virtual_network" "this" {
  name                = "${var.configuration.name}-vnet"
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
  address_space       = ["10.42.0.0/16"]
}

resource "azurerm_subnet" "nodes" {
  name                 = "aks-nodes"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["10.42.0.0/24"]
}

resource "azurerm_public_ip" "egress" {
  name                = "${var.configuration.name}-egress"
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_role_assignment" "cluster_network" {
  for_each = {
    network = azurerm_virtual_network.this.id
    egress  = azurerm_public_ip.egress.id
  }

  scope                            = each.value
  role_definition_name             = "Network Contributor"
  principal_id                     = azurerm_user_assigned_identity.cluster.principal_id
  skip_service_principal_aad_check = true
}

resource "azurerm_kubernetes_cluster" "this" {
  name                = var.configuration.name
  resource_group_name = var.resource_group_name
  location            = var.configuration.location
  dns_prefix          = var.configuration.name

  node_resource_group = "${var.resource_group_name}-${var.configuration.name}-nodes"

  sku_tier                          = "Free"
  role_based_access_control_enabled = true
  local_account_disabled            = true
  private_cluster_enabled           = false
  run_command_enabled               = false

  automatic_upgrade_channel = "patch"
  node_os_upgrade_channel   = "NodeImage"

  node_provisioning_profile {
    mode = "Manual"
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.cluster.id]
  }

  azure_active_directory_role_based_access_control {
    tenant_id          = data.azurerm_client_config.current.tenant_id
    azure_rbac_enabled = true
  }

  api_server_access_profile {
    authorized_ip_ranges = setunion(
      var.configuration.api_allowed_ip_ranges,
      var.delivery_api_ip_ranges,
      toset(["${azurerm_public_ip.egress.ip_address}/32"])
    )
  }

  default_node_pool {
    name                         = "system"
    vm_size                      = var.configuration.vm_size
    node_count                   = var.configuration.node_count
    auto_scaling_enabled         = false
    type                         = "VirtualMachineScaleSets"
    os_sku                       = "Ubuntu"
    os_disk_type                 = "Managed"
    os_disk_size_gb              = 64
    max_pods                     = 30
    node_public_ip_enabled       = false
    only_critical_addons_enabled = false
    vnet_subnet_id               = azurerm_subnet.nodes.id
    temporary_name_for_rotation  = "systemtemp"

    upgrade_settings {
      max_surge = "1"
    }
  }

  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    load_balancer_sku   = "standard"
    outbound_type       = "loadBalancer"
    pod_cidr            = "10.244.0.0/16"
    service_cidr        = "10.96.0.0/16"
    dns_service_ip      = "10.96.0.10"

    load_balancer_profile {
      outbound_ip_address_ids = [azurerm_public_ip.egress.id]
    }
  }

  depends_on = [
    azurerm_role_assignment.cluster_network,
  ]
}

resource "azurerm_role_assignment" "acr_pull" {
  scope                            = var.acr_id
  role_definition_name             = "AcrPull"
  principal_id                     = azurerm_kubernetes_cluster.this.kubelet_identity[0].object_id
  skip_service_principal_aad_check = true
}

resource "azurerm_role_assignment" "cluster_user" {
  scope                = azurerm_kubernetes_cluster.this.id
  role_definition_name = "Azure Kubernetes Service Cluster User Role"
  principal_id         = var.configuration.admin_principal_id
}

resource "azurerm_role_assignment" "cluster_admin" {
  scope                = azurerm_kubernetes_cluster.this.id
  role_definition_name = "Azure Kubernetes Service RBAC Cluster Admin"
  principal_id         = var.configuration.admin_principal_id
}
resource "azurerm_subnet" "runner" {
  name                 = "actions-runner"
  resource_group_name  = var.resource_group_name
  virtual_network_name = var.virtual_network_name
  address_prefixes     = ["10.42.1.0/24"]
}

resource "azurerm_network_security_group" "runner" {
  name                = "${var.configuration.name}-nsg"
  resource_group_name = var.resource_group_name
  location            = var.location

  security_rule {
    name                       = "AdministratorSSH"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "22"
    source_address_prefixes    = var.configuration.ssh_allowed_ip_ranges
    destination_address_prefix = "*"
  }

  security_rule {
    name                       = "DenyOtherInbound"
    priority                   = 110
    direction                  = "Inbound"
    access                     = "Deny"
    protocol                   = "*"
    source_port_range          = "*"
    destination_port_range     = "*"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "runner" {
  subnet_id                 = azurerm_subnet.runner.id
  network_security_group_id = azurerm_network_security_group.runner.id
}

resource "azurerm_network_interface" "runner" {
  name                = "${var.configuration.name}-nic"
  resource_group_name = var.resource_group_name
  location            = var.location

  ip_configuration {
    name                          = "primary"
    subnet_id                     = azurerm_subnet.runner.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = var.public_ip_id
  }
}

resource "azurerm_linux_virtual_machine" "runner" {
  name                            = var.configuration.name
  resource_group_name             = var.resource_group_name
  location                        = var.location
  size                            = var.configuration.vm_size
  admin_username                  = "runneradmin"
  disable_password_authentication = true
  network_interface_ids           = [azurerm_network_interface.runner.id]
  patch_mode                      = "AutomaticByPlatform"
  provision_vm_agent              = true

  admin_ssh_key {
    username   = "runneradmin"
    public_key = trimspace(var.configuration.ssh_public_key)
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "StandardSSD_LRS"
    disk_size_gb         = 64
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }

  depends_on = [azurerm_subnet_network_security_group_association.runner]
}

resource "azurerm_user_assigned_identity" "actions" {
  for_each = toset(["build", "deploy"])

  name                = "${var.configuration.name}-${each.key}"
  resource_group_name = var.resource_group_name
  location            = var.location
}

resource "azurerm_federated_identity_credential" "main" {
  for_each = azurerm_user_assigned_identity.actions

  name                      = "application-main"
  user_assigned_identity_id = each.value.id
  issuer                    = "https://token.actions.githubusercontent.com"
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = "repo:${var.application_repo}:ref:refs/heads/main"
}

resource "azurerm_role_assignment" "build_acr_push" {
  scope                            = var.acr_id
  role_definition_name             = "AcrPush"
  principal_id                     = azurerm_user_assigned_identity.actions["build"].principal_id
  skip_service_principal_aad_check = true
}

resource "azurerm_role_assignment" "deploy_cluster_user" {
  scope                            = var.cluster_id
  role_definition_name             = "Azure Kubernetes Service Cluster User Role"
  principal_id                     = azurerm_user_assigned_identity.actions["deploy"].principal_id
  skip_service_principal_aad_check = true
}

resource "azurerm_role_assignment" "deploy_namespace_writer" {
  scope                            = "${var.cluster_id}/namespaces/${var.namespace}"
  role_definition_name             = "Azure Kubernetes Service RBAC Writer"
  principal_id                     = azurerm_user_assigned_identity.actions["deploy"].principal_id
  skip_service_principal_aad_check = true
}

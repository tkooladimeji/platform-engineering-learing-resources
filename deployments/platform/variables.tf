variable "subscription_id" {
  description = "Azure subscription for shared platform resources."
  type        = string
}

variable "environment" {
  description = "Environment selected by the trusted Terraform runner."
  type        = string
  default     = "dev"

  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Environment must be dev or prod."
  }
}

variable "location" {
  description = "Azure region for shared platform resources."
  type        = string
  default     = "eastus"
}

variable "resource_group_name" {
  description = "Resource group for shared platform resources."
  type        = string
  default     = "rg-platform-engineering"

  validation {
    condition = (
      var.environment != "prod" ||
      var.subscription_id != jsondecode(file("${path.module}/environments/dev.json")).subscription_id ||
      var.resource_group_name != jsondecode(file("${path.module}/environments/dev.tfvars.json")).resource_group_name
    )
    error_message = "Production must not reuse the dev subscription/resource group pair."
  }
}

variable "acr_name" {
  description = "Globally unique name of the shared registry."
  type        = string
}

variable "cosmos_account_name" {
  description = "Required globally unique account name for the stockroom Cosmos database."
  type        = string
  nullable    = false
}

variable "cosmos_allowed_ip_ranges" {
  description = "Required public IPv4/CIDR allowlist for Cosmos data-plane access."
  type        = set(string)
  nullable    = false
}

variable "aks" {
  description = "Optional AKS configuration for the selected environment."
  type = object({
    name                  = string
    location              = string
    vm_size               = string
    node_count            = number
    admin_principal_id    = string
    api_allowed_ip_ranges = set(string)
  })
  default = null
}

variable "aks_delivery" {
  description = "Optional dedicated private-application deployment runner; supply real non-secret SSH bootstrap inputs."
  type = object({
    name                            = string
    vm_size                         = string
    ssh_public_key                  = string
    ssh_allowed_ip_ranges           = set(string)
    application_oidc_subject_prefix = string
  })
  default = null

  validation {
    condition     = var.aks_delivery == null ? true : var.environment == "dev" && var.aks != null
    error_message = "AKS delivery requires the dev AKS cluster; production needs a separate delivery design."
  }
}
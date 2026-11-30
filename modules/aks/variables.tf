variable "configuration" {
  description = "AKS settings and explicit administrator API access."
  type = object({
    name                  = string
    location              = string
    vm_size               = string
    node_count            = number
    admin_principal_id    = string
    api_allowed_ip_ranges = set(string)
  })

  validation {
    condition = (
      var.configuration.node_count >= 2 &&
      floor(var.configuration.node_count) == var.configuration.node_count
    )
    error_message = "The system pool requires an integer node count of at least two."
  }

  validation {
    condition = (
      can(regex("^[a-z0-9][a-z0-9-]{1,52}[a-z0-9]$", var.configuration.name)) &&
      can(regex("^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$", var.configuration.admin_principal_id))
    )
    error_message = "Use a valid lowercase DNS prefix and an Entra administrator object UUID."
  }

  validation {
    condition = length(var.configuration.api_allowed_ip_ranges) > 0 && alltrue([
      for cidr in var.configuration.api_allowed_ip_ranges :
      can(cidrnetmask(cidr)) &&
      can(regex("/32$", cidr)) &&
      cidr != "0.0.0.0/32"
    ])
    error_message = "Supply explicit administrator IPv4 /32 addresses, never unrestricted API access."
  }
}

variable "resource_group_name" {
  description = "Existing shared platform resource group."
  type        = string
}

variable "acr_id" {
  description = "Existing shared ACR resource ID."
  type        = string
}

variable "delivery_api_ip_ranges" {
  description = "Additional static public IPv4 /32 addresses of dedicated deployment runners."
  type        = set(string)
  default     = []

  validation {
    condition = alltrue([
      for cidr in var.delivery_api_ip_ranges :
      can(cidrnetmask(cidr)) && can(regex("/32$", cidr)) && cidr != "0.0.0.0/32"
    ])
    error_message = "Deployment runner API access must use explicit IPv4 /32 addresses."
  }
}
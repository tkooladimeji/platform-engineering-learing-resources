variable "name" {
  description = "Globally unique Cosmos DB account name (3-44 lowercase letters, numbers or hyphens)."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9-]{3,44}$", var.name))
    error_message = "Supply a Cosmos DB account name containing 3-44 lowercase letters, numbers or hyphens."
  }
}

variable "resource_group_name" {
  description = "Existing shared platform resource group."
  type        = string
}

variable "location" {
  description = "Single Azure region for the account."
  type        = string
}

variable "database_name" {
  description = "Name of the shared-throughput NoSQL database."
  type        = string
}

variable "containers" {
  description = "Service-owned containers and their partition and unique-key policies."
  type = map(object({
    partition_key_path = string
    unique_key_paths   = optional(list(string), [])
  }))
}

variable "allowed_ip_ranges" {
  description = "Required explicit public IPv4 addresses or CIDRs; no private, reserved or wildcard ranges."
  type        = set(string)
  nullable    = false

  validation {
    condition = length(var.allowed_ip_ranges) > 0 && alltrue([
      for address in var.allowed_ip_ranges :
      can(cidrnetmask(strcontains(address, "/") ? address : "${address}/32"))
    ])
    error_message = "Supply a nonempty allowlist of valid public IPv4 addresses or CIDRs."
  }

  validation {
    condition = length(var.allowed_ip_ranges) > 0 && alltrue([
      for address in var.allowed_ip_ranges : alltrue([
        for reserved in local.reserved_bounds :
        try(
          sum([for i, octet in split(".", cidrhost(strcontains(address, "/") ? address : "${address}/32", -1)) : tonumber(octet) * pow(256, 3 - i)]) < reserved.first ||
          sum([for i, octet in split(".", cidrhost(strcontains(address, "/") ? address : "${address}/32", 0)) : tonumber(octet) * pow(256, 3 - i)]) > reserved.last,
          false
        )
      ])
    ])
    error_message = "Cosmos access must use public IPv4 ranges only, excluding private/reserved networks, 0.0.0.0 (Azure-services bypass), and unrestricted CIDRs."
  }
}

locals {
  # Reject any overlap, not just a private starting address (e.g. 8.0.0.0/6).
  reserved_ip_ranges = [
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
    "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
    "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
    "224.0.0.0/3",
  ]
  reserved_bounds = [
    for cidr in local.reserved_ip_ranges : {
      first = sum([for i, octet in split(".", cidrhost(cidr, 0)) : tonumber(octet) * pow(256, 3 - i)])
      last  = sum([for i, octet in split(".", cidrhost(cidr, -1)) : tonumber(octet) * pow(256, 3 - i)])
    }
  ]
}

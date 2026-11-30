variable "configuration" {
  description = "Dedicated runner VM and non-secret SSH bootstrap access."
  type = object({
    name                  = string
    vm_size               = string
    ssh_public_key        = string
    ssh_allowed_ip_ranges = set(string)
  })

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,48}[a-z0-9]$", var.configuration.name))
    error_message = "Use a lowercase runner name containing 4-50 letters, digits or hyphens."
  }

  validation {
    condition     = can(regex("^(ssh-ed25519|ssh-rsa) [A-Za-z0-9+/]{64,}={0,3}( [^\\r\\n]+)?$", trimspace(var.configuration.ssh_public_key)))
    error_message = "Supply a real OpenSSH RSA (2048+ bits) or Ed25519 public key, never a placeholder or private key."
  }

  validation {
    condition = length(var.configuration.ssh_allowed_ip_ranges) > 0 && alltrue([
      for cidr in var.configuration.ssh_allowed_ip_ranges :
      can(cidrnetmask(cidr)) && can(regex("/32$", cidr)) && alltrue([
        for reserved in local.reserved_bounds :
        try(
          sum([for i, octet in split(".", cidrhost(cidr, 0)) : tonumber(octet) * pow(256, 3 - i)]) < reserved.first ||
          sum([for i, octet in split(".", cidrhost(cidr, 0)) : tonumber(octet) * pow(256, 3 - i)]) > reserved.last,
          false
        )
      ])
    ])
    error_message = "Supply explicit public IPv4 /32 SSH administrator addresses, not placeholders, private/reserved IPs or unrestricted CIDRs."
  }
}

locals {
  reserved_bounds = [
    for cidr in [
      "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
      "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
      "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
      "203.0.113.0/24", "224.0.0.0/3",
      ] : {
      first = sum([for i, octet in split(".", cidrhost(cidr, 0)) : tonumber(octet) * pow(256, 3 - i)])
      last  = sum([for i, octet in split(".", cidrhost(cidr, -1)) : tonumber(octet) * pow(256, 3 - i)])
    }
  ]
}

variable "resource_group_name" {
  type        = string
  description = "Shared platform resource group."
}

variable "location" {
  type        = string
  description = "AKS region, also used by the runner NIC and public IP."
}

variable "virtual_network_name" {
  type        = string
  description = "Existing AKS VNet; runner uses a distinct subnet."
}

variable "public_ip_id" {
  type        = string
  description = "Independent static outbound public IP, also permitted by the AKS API."
}

variable "cluster_id" {
  type        = string
  description = "AKS resource ID for scoped deployment roles."
}

variable "acr_id" {
  type        = string
  description = "Existing ACR ID for the build identity's AcrPush role."
}

variable "application_repo" {
  type        = string
  description = "Private application repository in owner/name form."
}

variable "application_oidc_subject_prefix" {
  type        = string
  nullable    = false
  description = "Verified GitHub immutable subject prefix: repo:OWNER@OWNER_ID/REPO@REPO_ID, without a ref suffix."

  validation {
    condition = try(
      join("/", [
        regex("^repo:([A-Za-z0-9][A-Za-z0-9-]*)@([1-9][0-9]*)/([A-Za-z0-9_.-]+)@([1-9][0-9]*)$", var.application_oidc_subject_prefix)[0],
        regex("^repo:([A-Za-z0-9][A-Za-z0-9-]*)@([1-9][0-9]*)/([A-Za-z0-9_.-]+)@([1-9][0-9]*)$", var.application_oidc_subject_prefix)[2],
      ]) == var.application_repo,
      false
    )
    error_message = "Supply the application's verified immutable OIDC prefix with matching owner/repository names and positive owner/repository IDs, without a ref or environment suffix."
  }
}

locals {
  application_main_subject = "${var.application_oidc_subject_prefix}:ref:refs/heads/main"
}

variable "namespace" {
  type        = string
  description = "Pre-created application namespace; Terraform does not create Kubernetes resources."
}

variable "name" {
  description = "Globally unique Azure Container Registry name."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9]{5,50}$", var.name))
    error_message = "Use 5-50 lowercase letters or numbers."
  }
}

variable "resource_group_name" {
  description = "Resource group containing the registry."
  type        = string
}

variable "location" {
  description = "Azure region for the registry."
  type        = string
}
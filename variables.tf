variable "subscription_id" {
  description = "Azure subscription in which to create the resources."
  type        = string
}

variable "location" {
  description = "Azure region for the resources."
  type        = string
  default     = "eastus"
}

variable "resource_group_name" {
  description = "Name of the resource group managed by this configuration."
  type        = string
  default     = "rg-platform-engineering-learning"
}

variable "acr_name" {
  description = "Globally unique registry name."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9]{5,50}$", var.acr_name))
    error_message = "Use 5–50 lowercase letters or numbers."
  }
}

variable "publisher_identity_name" {
  description = "Name of the managed identity used to publish images."
  type        = string
  default     = "id-stockroom-image-publisher"
}

variable "github_owner" {
  type    = string
  default = "tkooladimeji"
}

variable "application_repository" {
  type    = string
  default = "platform-engineering-learning"
}
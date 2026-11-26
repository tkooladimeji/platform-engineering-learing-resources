variable "subscription_id" {
  description = "Azure subscription for shared platform resources."
  type        = string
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
}

variable "acr_name" {
  description = "Globally unique name of the shared registry."
  type        = string
}
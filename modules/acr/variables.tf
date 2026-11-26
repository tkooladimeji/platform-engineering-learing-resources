variable "name" {
  description = "Globally unique registry name."
  type        = string
}

variable "resource_group_name" {
  description = "Resource group in which to create the registry."
  type        = string
}

variable "location" {
  description = "Azure region for the registry."
  type        = string
}
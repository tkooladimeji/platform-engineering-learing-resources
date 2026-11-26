variable "name" {
  description = "Managed identity name."
  type        = string
}

variable "resource_group_name" {
  description = "Resource group in which to create the identity."
  type        = string
}

variable "location" {
  description = "Azure region for the identity."
  type        = string
}

variable "github_owner" {
  description = "Owner of the trusted GitHub repository."
  type        = string
}

variable "application_repository" {
  description = "Name of the trusted GitHub repository."
  type        = string
}

variable "github_branch" {
  description = "Branch whose workflows may authenticate as this identity."
  type        = string
}

variable "registry_id" {
  description = "Azure resource ID of the registry this identity can access."
  type        = string
}
terraform {
  required_version = ">= 1.9.0, < 2.0.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.15.0"
    }

    github = {
      source  = "integrations/github"
      version = "~> 6.13.0"
    }
  }
}

provider "azurerm" {
  features {}

  subscription_id = var.subscription_id

  resource_provider_registrations = "none"

  resource_providers_to_register = [
    "Microsoft.ContainerRegistry",
    "Microsoft.ManagedIdentity",
  ]
}

provider "github" {
  owner = var.github_owner
}
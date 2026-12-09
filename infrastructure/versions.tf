terraform {
  required_version = ">= 1.12.2, < 2.0.0"
  # Bucket is defined in state.tf; backend blocks can't reference it.
  backend "gcs" {
    bucket = "josephcicalese-com-tfstate"
    prefix = "prod"
  }
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.27.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.29.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}
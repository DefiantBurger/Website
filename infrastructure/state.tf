# Terraform's own state (backend "gcs" in versions.tf). Holds the tunnel secret, so
# it's private and readable only through project-level storage roles. Versioned so
# restoring an older generation undoes a bad apply ("Restore Terraform state" in RUNBOOK.md).
# The name is a literal because backend blocks can't use variables; keep the two in sync.
resource "google_storage_bucket" "tfstate" {
  name          = "josephcicalese-com-tfstate"
  location      = upper(var.project_region) # free-tier region, like releases
  storage_class = "STANDARD"
  labels        = { purpose = "terraform-state" }

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  versioning {
    enabled = true
  }

  # Also caps the noncurrent .tflock versions every plan leaves behind.
  lifecycle_rule {
    condition {
      num_newer_versions = 10
      with_state         = "ARCHIVED"
    }
    action {
      type = "Delete"
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

# A GPU server priced up front with an hourly cap and automatic stop. Needs APIDLY_API_KEY in the environment.
# `terraform validate` makes no API call; `plan` and `apply` use the API, and `apply` creates a billed server.
terraform {
  required_providers {
    apidly = {
      source = "apidly-ltd/apidly"
    }
  }
}

provider "apidly" {}

variable "ssh_public_key_path" {
  type    = string
  default = "~/.ssh/id_ed25519.pub"
}

resource "apidly_ssh_key" "laptop" {
  name       = "laptop"
  public_key = file(var.ssh_public_key_path)
}

data "apidly_plans" "cheapest_24gb" {
  min_vram_gb  = 24
  availability = "available"
  sort         = "price"
}

data "apidly_template" "pytorch" {
  id = "pytorch"
}

resource "apidly_server" "trainer" {
  label       = "trainer"
  plan_id     = data.apidly_plans.cheapest_24gb.plans[0].id
  template_id = data.apidly_template.pytorch.id
  disk_gb     = 80
  ssh_key_ids = [apidly_ssh_key.laptop.id]

  # Refuse to create anything that costs more than this per hour.
  max_hourly_usd = "0.50"

  # Stop after 8 hours of running.
  automation = {
    max_runtime_hours = 8
  }

  lifecycle {
    # Prices move; keep the plan chosen at create time.
    ignore_changes = [plan_id]
  }
}

# connection_info is sensitive (it can carry sign-in details), so an output of it must say so.
output "ssh" {
  value     = try(jsondecode(apidly_server.trainer.connection_info).ssh, null)
  sensitive = true
}

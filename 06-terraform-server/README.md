# 06 - Terraform: a priced, capped GPU server

[`main.tf`](./main.tf) creates an SSH key and a server on the cheapest available 24 GB plan, with `max_hourly_usd` (refuses
anything dearer than $0.50 per hour) and `automation.max_runtime_hours` (automatic stop after 8 hours).

## Install the provider (local)

The provider is not in the Terraform Registry yet. Get the zip for your platform from the
[releases](https://github.com/apidly-ltd/terraform-provider-apidly/releases) (check it against the signed `SHA256SUMS`), or build it:

```bash
git clone https://github.com/apidly-ltd/terraform-provider-apidly && cd terraform-provider-apidly
go build -o bin/terraform-provider-apidly .      # Go 1.26 or newer
```

Then point Terraform (or OpenTofu) at the folder holding the binary with a dev override. Copy
[`dev.tfrc.example`](./dev.tfrc.example) to `dev.tfrc`, set the path, and:

```bash
export TF_CLI_CONFIG_FILE=$PWD/dev.tfrc
export APIDLY_API_KEY=...
terraform validate      # no `terraform init` needed with an override; makes no API call
terraform plan          # reads the API
terraform apply         # creates a billed server
terraform destroy       # deletes it
```

Terraform prints a "development overrides are in effect" warning; that is expected. Reference and more resources
(endpoints, volumes, budget, webhooks): https://apidly.com/docs/terraform

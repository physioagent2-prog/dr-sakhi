# prod environment. Run from this folder:
#   terraform init
#   terraform apply
# State is kept in this folder (terraform.tfstate). Back it up; never commit it (it holds the JWT secret).

terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "drsakhi", Environment = "prod", ManagedBy = "terraform" }
  }
}

variable "region" {
  type    = string
  default = "ap-southeast-2"
}

variable "budget_email" {
  description = "Where AWS sends cost alerts"
  type        = string
}

variable "monthly_budget_usd" {
  description = "Alert when the whole AWS account is expected to cost more than this per month"
  type        = number
  default     = 1
}

variable "point_in_time_recovery" {
  description = "PAID: about USD 0.20 per GB per month. Turn on once real patient data is stored."
  type        = bool
  default     = false
}

variable "google_client_id" {
  type    = string
  default = ""
}

variable "google_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

variable "groq_api_key" {
  description = "Free Groq key for voice assessments (https://console.groq.com/keys). Put it in terraform.tfvars."
  type        = string
  default     = ""
  sensitive   = true
}

module "app" {
  source                 = "../../modules/app"
  environment            = "prod"
  lambda_zip             = "${path.module}/../../build/lambda.zip"
  allow_signup           = false # create staff accounts with backend/scripts/create_user.py
  deletion_protection    = true
  point_in_time_recovery = var.point_in_time_recovery
  groq_api_key           = var.groq_api_key
}

# Account-wide cost alert. The first two AWS budgets are free.
resource "aws_budgets_budget" "monthly" {
  name         = "drsakhi-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_email]
  }
}

output "url" {
  value = module.app.url
}

output "table_name" {
  value = module.app.table_name
}

output "google_redirect_uri" {
  value = module.app.google_redirect_uri
}

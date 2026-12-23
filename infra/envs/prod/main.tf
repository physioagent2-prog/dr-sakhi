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

variable "ses_from_email" {
  description = "Address that invoice emails come from (docs/BILLING.md). Empty = email off."
  type        = string
  default     = ""
}

variable "ses_domain" {
  description = "Optional: verify this whole domain instead of the single address"
  type        = string
  default     = ""
}

variable "ses_create_identity" {
  description = "false where the other environment already created the same sender in this AWS account"
  type        = bool
  default     = true
}

module "app" {
  source                 = "../../modules/app"
  environment            = "prod"
  lambda_zip             = "${path.module}/../../build/lambda.zip"
  allow_signup           = true # doctors register their own clinic from the app, as on test
  deletion_protection    = true
  # More room for many doctors at once: 5 units x (table + 2 indexes) = 15, plus test 6 = 21 of the free 25.
  read_capacity          = 5
  write_capacity         = 5
  point_in_time_recovery = var.point_in_time_recovery
  google_client_id       = var.google_client_id
  google_client_secret   = var.google_client_secret
  groq_api_key           = var.groq_api_key
  # Same AI setup as test: the app stops AI calls at this estimate, Groq's free plan answers when Bedrock refuses.
  ai_enabled             = true
  ai_monthly_budget_usd  = 1.5
  ai_fallback_model      = "openai.gpt-oss-120b-1:0"
  ai_fallback_region     = "us-west-2"
  ai_groq_fallback_model = "openai/gpt-oss-120b"
  # Invoice emails with Amazon SES
  ses_from_email      = var.ses_from_email
  ses_domain          = var.ses_domain
  ses_create_identity = var.ses_create_identity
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

output "ses_dns_records" {
  value = module.app.ses_dns_records
}

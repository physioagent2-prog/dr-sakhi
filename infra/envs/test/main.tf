# test environment. Run from this folder:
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
    tags = { Project = "drsakhi", Environment = "test", ManagedBy = "terraform" }
  }
}

variable "region" {
  type    = string
  default = "ap-southeast-2"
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

variable "budget_email" {
  description = "Where AWS sends the USD 1 and USD 2 cost alerts. Put it in terraform.tfvars (not committed)."
  type        = string
  default     = ""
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
  source                = "../../modules/app"
  google_client_id      = var.google_client_id
  google_client_secret  = var.google_client_secret
  groq_api_key          = var.groq_api_key
  environment           = "test"
  lambda_zip            = "${path.module}/../../build/lambda.zip"
  allow_signup          = true  # anyone with the link can make a test account
  deletion_protection   = false # test data is disposable
  ai_enabled            = true
  # The app stops AI calls at this estimate; the AWS budget below emails at USD 1 and USD 2 actual spend.
  ai_monthly_budget_usd = 1.5
  # While this new AWS account is still being verified, Claude in Sydney is refused; gpt-oss-120b in Oregon
  # answers instead (de-identified context only: age, no name/phone/DOB). Claude takes over by itself once allowed.
  ai_fallback_model  = "openai.gpt-oss-120b-1:0"
  ai_fallback_region = "us-west-2"
  # If Bedrock refuses everything (account verification hold), Groq's free plan answers (no cost), using the
  # same key as voice notes. Same de-identified context only.
  ai_groq_fallback_model = "openai/gpt-oss-120b"
  # Invoice emails with Amazon SES
  ses_from_email      = var.ses_from_email
  ses_domain          = var.ses_domain
  ses_create_identity = var.ses_create_identity
}

# Account-wide cost alert (the first two AWS budgets are free): emails at USD 1 (50%) and USD 2 (100%)
# of actual spend, and when the month's forecast passes USD 2.
resource "aws_budgets_budget" "ai_test" {
  count        = var.budget_email == "" ? 0 : 1
  name         = "drsakhi-test-ai-2usd"
  budget_type  = "COST"
  limit_amount = "2"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 50
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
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

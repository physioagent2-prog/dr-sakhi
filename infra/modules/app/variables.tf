variable "environment" {
  description = "test or prod"
  type        = string
  validation {
    condition     = contains(["test", "prod"], var.environment)
    error_message = "environment must be test or prod."
  }
}

variable "lambda_zip" {
  description = "Path to the zip built by infra/build_lambda.py"
  type        = string
}

variable "lambda_architecture" {
  description = "arm64 is about 20% cheaper than x86_64 once past the free tier"
  type        = string
  default     = "arm64"
}

variable "lambda_memory_mb" {
  description = "512 MB keeps cold starts quick and gives 800,000 free seconds a month"
  type        = number
  default     = 512
}

variable "read_capacity" {
  description = "DynamoDB read units for the table and each index. Always-free tier: 25 in total per region."
  type        = number
  default     = 2
}

variable "write_capacity" {
  description = "DynamoDB write units for the table and each index. Always-free tier: 25 in total per region."
  type        = number
  default     = 2
}

variable "deletion_protection" {
  description = "Block deleting the table by accident (free)"
  type        = bool
  default     = true
}

variable "point_in_time_recovery" {
  description = "Continuous backups for 35 days. PAID: about USD 0.20 per GB per month (a few cents for a clinic)."
  type        = bool
  default     = false
}

variable "allow_signup" {
  description = "Let anyone create an account from the web page. Keep false in prod and use scripts/create_user.py."
  type        = bool
  default     = false
}

variable "extra_cors_origins" {
  description = "Other web origins allowed to call the API (the app itself is same-origin and needs none)"
  type        = list(string)
  default     = ["http://localhost:5173"]
}

variable "log_retention_days" {
  type    = number
  default = 14
}

variable "google_client_id" {
  description = "Google OAuth client ID for 'Continue with Google' (free, from Google Cloud Console). Empty = off."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  description = "Google OAuth client secret. Keep it in terraform.tfvars, never in git."
  type        = string
  default     = ""
  sensitive   = true
}

variable "groq_api_key" {
  description = "Free Groq API key for voice assessments (Whisper + clinical notes). From https://console.groq.com/keys. Keep it in terraform.tfvars, never in git. Empty = voice off."
  type        = string
  default     = ""
  sensitive   = true
}

variable "tenant_isolation" {
  description = "Run each clinic's database calls with a per-clinic IAM session, so DynamoDB itself refuses other clinics' rows (free: STS has no charge)"
  type        = bool
  default     = true
}

variable "session_idle_days" {
  description = "Sign a device out after this many days without using the app"
  type        = number
  default     = 7
}

variable "session_max_days" {
  description = "Always ask for the password again this many days after signing in"
  type        = number
  default     = 30
}

variable "ai_enabled" {
  description = "AI treatment planning with Claude on Amazon Bedrock (billed per request, capped by ai_monthly_budget_usd)"
  type        = bool
  default     = false
}

variable "ai_model" {
  description = "Bedrock model or inference profile id. au. = Australia-only routing."
  type        = string
  default     = "au.anthropic.claude-haiku-5-5"
}

variable "ai_monthly_budget_usd" {
  description = "Hard cap enforced by the app: AI calls stop for the month once the estimated spend reaches it"
  type        = number
  default     = 1.5
}

variable "ai_daily_generations_per_clinic" {
  type    = number
  default = 15
}

variable "ai_daily_chats_per_clinic" {
  type    = number
  default = 60
}

variable "ai_price_input_per_m" {
  description = "USD per million input tokens for ai_model, set a little above list price (used by the spend cap)"
  type        = number
  default     = 0.15
}

variable "ai_price_output_per_m" {
  description = "USD per million output tokens for ai_model, set a little above list price (used by the spend cap)"
  type        = number
  default     = 0.75
}

variable "ai_max_output_tokens" {
  description = "Output token limit of ai_model (0 = no extra cap)"
  type        = number
  default     = 0
}

variable "ai_fallback_model" {
  description = "Bedrock model used only while ai_model is refused for access reasons (e.g. account verification). Empty = none."
  type        = string
  default     = ""
}

variable "ai_fallback_region" {
  description = "Region for ai_fallback_model (empty = the main Bedrock region)"
  type        = string
  default     = ""
}

variable "ai_groq_fallback_model" {
  description = "Last-resort model on Groq's free plan (uses groq_api_key) when Bedrock refuses every model. Empty = off."
  type        = string
  default     = ""
}

variable "ses_from_email" {
  description = "Address that invoice emails come from. It (or ses_domain) must be verified in Amazon SES. Empty = email off."
  type        = string
  default     = ""
}

variable "ses_domain" {
  description = "Verify this whole domain instead of the single address, e.g. example.com (better delivery, needs 3 DNS records)"
  type        = string
  default     = ""
  validation {
    condition     = var.ses_domain == "" || endswith(var.ses_from_email, "@${var.ses_domain}")
    error_message = "ses_from_email must be an address at ses_domain."
  }
}

variable "ses_create_identity" {
  description = "Create the SES identity here. Set false where the same address or domain is already verified (e.g. by the other environment)."
  type        = bool
  default     = true
}

variable "ses_clinic_senders" {
  description = "Optional: a verified sender of its own for a clinic, as { clinic_id = \"billing@clinic.example\" }"
  type        = map(string)
  default     = {}
}

variable "email_daily_per_clinic" {
  description = "Most invoice emails one clinic can send in a day (cost and abuse guard)"
  type        = number
  default     = 50
}

variable "email_daily_limit" {
  description = "Most invoice emails all clinics together can send in a day. The SES sandbox itself allows 200."
  type        = number
  default     = 200
}

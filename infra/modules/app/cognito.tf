# ---------------------------------------------------------------------------
# Amazon Cognito: sign-up with email verification links, password reset by email,
# and optional Google sign-in. Free up to 10,000 monthly active users (Lite/Essentials tier).
# Emails go out from Cognito's built-in sender: free, about 50 emails a day.
# Phone OTP is not set up (SMS costs money per message).
# ---------------------------------------------------------------------------
data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

resource "random_string" "auth_domain" {
  length  = 6
  special = false
  upper   = false
}

locals {
  auth_domain_prefix = "${local.name}-${random_string.auth_domain.result}"
  auth_domain_url    = "https://${local.auth_domain_prefix}.auth.${data.aws_region.current.region}.amazoncognito.com"
  google_enabled     = var.google_client_id != "" && var.google_client_secret != ""
}

resource "aws_cognito_user_pool" "main" {
  name                     = local.name
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  deletion_protection      = var.deletion_protection ? "ACTIVE" : "INACTIVE"
  user_pool_tier           = "ESSENTIALS"

  password_policy {
    minimum_length                   = 8
    require_numbers                  = true
    require_lowercase                = false
    require_uppercase                = false
    require_symbols                  = false
    temporary_password_validity_days = 7
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }

  # The API writes the verification and reset emails, with links back to the app.
  lambda_config {
    custom_message = aws_lambda_function.api.arn
  }

  schema {
    name                = "name"
    attribute_data_type = "String"
    mutable             = true
    required            = false
    string_attribute_constraints {
      min_length = 0
      max_length = 120
    }
  }
}

resource "aws_lambda_permission" "cognito" {
  statement_id  = "CognitoCustomMessage"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.main.arn
}

resource "aws_cognito_user_pool_domain" "main" {
  domain       = local.auth_domain_prefix
  user_pool_id = aws_cognito_user_pool.main.id
}

resource "aws_cognito_identity_provider" "google" {
  count         = local.google_enabled ? 1 : 0
  user_pool_id  = aws_cognito_user_pool.main.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"
  }

  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    name           = "name"
    username       = "sub"
  }
}

resource "aws_cognito_user_pool_client" "main" {
  name                          = local.name # the API finds the client by this name
  user_pool_id                  = aws_cognito_user_pool.main.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"

  supported_identity_providers         = local.google_enabled ? ["COGNITO", "Google"] : ["COGNITO"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = ["${aws_lambda_function_url.api.function_url}api/auth/google/callback"]

  depends_on = [aws_cognito_identity_provider.google]
}

locals {
  name = "drsakhi-${var.environment}"
}

# ---------------------------------------------------------------------------
# DynamoDB: one table for everything (see backend/app/db.py for the key layout)
# ---------------------------------------------------------------------------
resource "aws_dynamodb_table" "main" {
  name           = local.name
  billing_mode   = "PROVISIONED" # fixed capacity = fixed, free-tier cost; on-demand has no always-free tier
  read_capacity  = var.read_capacity
  write_capacity = var.write_capacity
  hash_key       = "PK"
  range_key      = "SK"

  attribute {
    name = "PK"
    type = "S"
  }
  attribute {
    name = "SK"
    type = "S"
  }
  attribute {
    name = "GSI1PK"
    type = "S"
  }
  attribute {
    name = "GSI1SK"
    type = "S"
  }
  attribute {
    name = "GSI2PK"
    type = "S"
  }
  attribute {
    name = "GSI2SK"
    type = "S"
  }

  global_secondary_index {
    name            = "GSI1"
    hash_key        = "GSI1PK"
    range_key       = "GSI1SK"
    projection_type = "ALL"
    read_capacity   = var.read_capacity
    write_capacity  = var.write_capacity
  }

  global_secondary_index {
    name            = "GSI2"
    hash_key        = "GSI2PK"
    range_key       = "GSI2SK"
    projection_type = "ALL"
    read_capacity   = var.read_capacity
    write_capacity  = var.write_capacity
  }

  # Cancelled appointments are deleted automatically (free).
  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  # Encrypted at rest with an AWS-owned key (free). A customer KMS key would cost USD 1/month.
  server_side_encryption {
    enabled = false
  }

  point_in_time_recovery {
    enabled = var.point_in_time_recovery
  }

  deletion_protection_enabled = var.deletion_protection
}

# ---------------------------------------------------------------------------
# Lambda running FastAPI + the built web app, reached through a free function URL
# (API Gateway's free tier ends after 12 months; function URLs have no extra charge)
# ---------------------------------------------------------------------------
resource "random_password" "jwt" {
  length  = 64
  special = false
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${local.name}-api"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

locals {
  table_resources = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/*"]
  item_actions = [
    "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem",
    "dynamodb:Query", "dynamodb:ConditionCheckItem",
  ]
  # Identity data the API reads with its own role. Clinic data (CLINIC#...) is NOT in this list when
  # tenant isolation is on: the API can only reach it through the per-clinic role below.
  identity_key_prefixes = ["USER#*", "MEMBER#*", "INVITE#*", "SESSION#*", "USERSESSIONS#*", "RATE#*"]
  clinic_data_role_arn  = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${local.name}-clinic-data"
}

data "aws_iam_policy_document" "lambda" {
  statement {
    sid       = "TableInfo"
    actions   = ["dynamodb:DescribeTable"]
    resources = local.table_resources
  }
  statement {
    sid       = "IdentityItems"
    actions   = local.item_actions
    resources = local.table_resources
    dynamic "condition" {
      for_each = var.tenant_isolation ? [1] : []
      content {
        test     = "ForAllValues:StringLike"
        variable = "dynamodb:LeadingKeys"
        values   = local.identity_key_prefixes
      }
    }
  }
  dynamic "statement" {
    for_each = var.tenant_isolation ? [1] : []
    content {
      sid       = "BecomeOneClinic"
      actions   = ["sts:AssumeRole", "sts:TagSession"]
      resources = [local.clinic_data_role_arn]
    }
  }
  # Cognito sign-in. ARNs are spelled out (not resource references) because the user pool
  # uses this Lambda as its email trigger, and a reference would make a dependency loop.
  statement {
    sid       = "FindUserPool"
    actions   = ["cognito-idp:ListUserPools"]
    resources = ["*"]
  }
  statement {
    sid = "UserPool"
    actions = [
      "cognito-idp:ListUserPoolClients", "cognito-idp:AdminCreateUser", "cognito-idp:AdminSetUserPassword",
      "cognito-idp:AdminGetUser",
      # Verification links: confirm the sign-up without Cognito's one-time code (see routes/auth.py verify_email)
      "cognito-idp:AdminConfirmSignUp", "cognito-idp:AdminUpdateUserAttributes",
    ]
    resources = ["arn:aws:cognito-idp:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:userpool/*"]
  }
  statement {
    sid       = "OwnUrl"
    actions   = ["lambda:GetFunctionUrlConfig"]
    resources = ["arn:aws:lambda:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:function:${local.name}-api"]
  }
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }
  # AI treatment planning: only Anthropic models, only through Australian inference profiles (data stays in AU).
  dynamic "statement" {
    for_each = var.ai_enabled ? [1] : []
    content {
      sid     = "TreatmentAIOnBedrock"
      actions = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]
      # Only the low-cost model families the app can use (Claude, Amazon Nova, OpenAI gpt-oss), and only in
      # Australia / Asia-Pacific routing.
      resources = [
        "arn:aws:bedrock:*:${data.aws_caller_identity.current.account_id}:inference-profile/au.anthropic.*",
        "arn:aws:bedrock:*:${data.aws_caller_identity.current.account_id}:inference-profile/au.amazon.nova*",
        "arn:aws:bedrock:*:${data.aws_caller_identity.current.account_id}:inference-profile/apac.amazon.nova*",
        "arn:aws:bedrock:*::foundation-model/anthropic.*",
        "arn:aws:bedrock:*::foundation-model/amazon.nova*",
        "arn:aws:bedrock:*::foundation-model/openai.gpt-oss*",
      ]
    }
  }
}

# ---------------------------------------------------------------------------
# Per-clinic data role. The API assumes it with the session tag clinic_id=<id>; DynamoDB then only
# accepts items whose partition key is CLINIC#<id> or starts with CLINIC#<id># (row-level isolation).
# STS and IAM are free.
# ---------------------------------------------------------------------------
data "aws_iam_policy_document" "clinic_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]
    principals {
      type        = "AWS"
      identifiers = [aws_iam_role.lambda.arn]
    }
    condition {
      test     = "StringLike"
      variable = "aws:RequestTag/clinic_id"
      values   = ["?*"]
    }
  }
}

resource "aws_iam_role" "clinic_data" {
  count                = var.tenant_isolation ? 1 : 0
  name                 = "${local.name}-clinic-data"
  assume_role_policy   = data.aws_iam_policy_document.clinic_trust.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "clinic_data" {
  statement {
    sid       = "OwnClinicItemsOnly"
    actions   = local.item_actions
    resources = local.table_resources
    condition {
      test     = "ForAllValues:StringLike"
      variable = "dynamodb:LeadingKeys"
      values   = ["CLINIC#$${aws:PrincipalTag/clinic_id}", "CLINIC#$${aws:PrincipalTag/clinic_id}#*"]
    }
    condition {
      test     = "Null"
      variable = "dynamodb:LeadingKeys"
      values   = ["false"]
    }
  }
}

resource "aws_iam_role_policy" "clinic_data" {
  count  = var.tenant_isolation ? 1 : 0
  name   = "${local.name}-clinic-data"
  role   = aws_iam_role.clinic_data[0].id
  policy = data.aws_iam_policy_document.clinic_data.json
}

resource "aws_iam_role_policy" "lambda" {
  name   = "${local.name}-api"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.lambda.json
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.name}-api"
  retention_in_days = var.log_retention_days
}

resource "aws_lambda_function" "api" {
  function_name    = "${local.name}-api"
  role             = aws_iam_role.lambda.arn
  runtime          = "python3.12"
  handler          = "app.lambda_handler.handler"
  architectures    = [var.lambda_architecture]
  memory_size      = var.lambda_memory_mb
  timeout          = 180 # a full AI treatment plan can take 60-120 s; voice assessments ~30 s
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)

  environment {
    variables = {
      APP_ENV           = var.environment
      DYNAMODB_TABLE    = aws_dynamodb_table.main.name
      JWT_SECRET        = random_password.jwt.result
      ALLOW_SIGNUP      = tostring(var.allow_signup)
      CORS_ORIGINS      = join(",", var.extra_cors_origins)
      AI_ENABLED        = tostring(var.ai_enabled)
      # AI treatment planning: model and spend guard (backend/app/treatment/llm.py)
      TREATMENT_AI_MODEL              = var.ai_model
      AI_MONTHLY_BUDGET_USD           = tostring(var.ai_monthly_budget_usd)
      AI_DAILY_GENERATIONS_PER_CLINIC = tostring(var.ai_daily_generations_per_clinic)
      AI_DAILY_CHATS_PER_CLINIC       = tostring(var.ai_daily_chats_per_clinic)
      AI_PRICE_INPUT_PER_M            = tostring(var.ai_price_input_per_m)
      AI_PRICE_OUTPUT_PER_M           = tostring(var.ai_price_output_per_m)
      AI_MAX_OUTPUT_TOKENS            = tostring(var.ai_max_output_tokens)
      AI_FALLBACK_MODEL               = var.ai_fallback_model
      AI_FALLBACK_REGION              = var.ai_fallback_region
      AI_GROQ_FALLBACK_MODEL          = var.ai_groq_fallback_model
      GROQ_API_KEY      = var.groq_api_key
      SERVE_WEB         = "true"
      AUTO_CREATE_TABLE = "false"
      # Sign-in through Cognito (see cognito.tf). The API looks up the pool, app client and its own URL by name.
      AUTH_PROVIDER          = "cognito"
      COGNITO_POOL_NAME      = local.name
      COGNITO_DOMAIN         = local.auth_domain_url
      GOOGLE_SIGN_IN_ENABLED = tostring(local.google_enabled)
      # Clinic isolation in the database and session lengths (backend/app/tenancy.py, sessions.py)
      TENANT_ROLE_ARN   = var.tenant_isolation ? local.clinic_data_role_arn : ""
      SESSION_IDLE_DAYS = tostring(var.session_idle_days)
      SESSION_MAX_DAYS  = tostring(var.session_max_days)
      # Invoice emails (ses.tf). SES_REGION is this region.
      SES_FROM_EMAIL         = var.ses_from_email
      SES_CONFIGURATION_SET  = var.ses_from_email == "" ? "" : "${local.name}-invoices"
      SES_CLINIC_SENDERS     = jsonencode(var.ses_clinic_senders)
      EMAIL_DAILY_PER_CLINIC = tostring(var.email_daily_per_clinic)
      EMAIL_DAILY_LIMIT      = tostring(var.email_daily_limit)
    }
  }

  depends_on = [aws_iam_role_policy.lambda, aws_iam_role_policy.clinic_data, aws_cloudwatch_log_group.api]
}

resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE" # the app checks its own JWT tokens
}

# Public function URLs need both permissions (AWS rule since late 2025).
resource "aws_lambda_permission" "url" {
  statement_id           = "PublicFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "url_invoke" {
  statement_id             = "PublicFunctionUrlInvoke"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  principal                = "*"
  invoked_via_function_url = true
}

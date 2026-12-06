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

data "aws_iam_policy_document" "lambda" {
  statement {
    sid = "TableAccess"
    actions = [
      "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem",
      "dynamodb:Query", "dynamodb:DescribeTable", "dynamodb:ConditionCheckItem",
    ]
    resources = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/*"]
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
  timeout          = 60 # voice assessments: transcription + clinical notes can take up to ~30 s
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)

  environment {
    variables = {
      APP_ENV           = var.environment
      DYNAMODB_TABLE    = aws_dynamodb_table.main.name
      JWT_SECRET        = random_password.jwt.result
      ALLOW_SIGNUP      = tostring(var.allow_signup)
      CORS_ORIGINS      = join(",", var.extra_cors_origins)
      AI_ENABLED        = "false"
      GROQ_API_KEY      = var.groq_api_key
      SERVE_WEB         = "true"
      AUTO_CREATE_TABLE = "false"
      # Sign-in through Cognito (see cognito.tf). The API looks up the pool, app client and its own URL by name.
      AUTH_PROVIDER          = "cognito"
      COGNITO_POOL_NAME      = local.name
      COGNITO_DOMAIN         = local.auth_domain_url
      GOOGLE_SIGN_IN_ENABLED = tostring(local.google_enabled)
    }
  }

  depends_on = [aws_iam_role_policy.lambda, aws_cloudwatch_log_group.api]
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

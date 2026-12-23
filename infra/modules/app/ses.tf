# ---------------------------------------------------------------------------
# Invoice emails through Amazon SES. Everything here is off until ses_from_email is set.
# SES has no monthly fee on the plans this app needs; each email costs a fraction of a US cent (docs/BILLING.md).
# ---------------------------------------------------------------------------
locals {
  ses_on     = var.ses_from_email != ""
  ses_domain = var.ses_domain != ""
  ses_arn    = "arn:aws:ses:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}"
}

# The sender. AWS emails a confirmation link to a single address; a domain is confirmed with 3 DNS records (output
# ses_dns_records). test and prod share one AWS account, so only one of them may create it.
resource "aws_sesv2_email_identity" "sender" {
  count          = local.ses_on && var.ses_create_identity ? 1 : 0
  email_identity = local.ses_domain ? var.ses_domain : var.ses_from_email
}

# Delivery, bounce and complaint reports: SES -> SNS topic -> the API's Lambda (see backend/app/billing/mailer.py).
resource "aws_sesv2_configuration_set" "invoices" {
  count                  = local.ses_on ? 1 : 0
  configuration_set_name = "${local.name}-invoices"

  delivery_options {
    tls_policy = "REQUIRE" # invoices are private: never send them over an unencrypted connection
  }
  reputation_options {
    reputation_metrics_enabled = false # publishes paid CloudWatch metrics
  }
  suppression_options {
    suppressed_reasons = ["BOUNCE", "COMPLAINT"]
  }
}

resource "aws_sns_topic" "email_events" {
  count = local.ses_on ? 1 : 0
  name  = "${local.name}-email-events"
}

data "aws_iam_policy_document" "email_events" {
  count = local.ses_on ? 1 : 0
  statement {
    sid       = "OnlySesOfThisAccount"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.email_events[0].arn]
    principals {
      type        = "Service"
      identifiers = ["ses.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = ["${local.ses_arn}:configuration-set/${local.name}-invoices"]
    }
  }
}

resource "aws_sns_topic_policy" "email_events" {
  count  = local.ses_on ? 1 : 0
  arn    = aws_sns_topic.email_events[0].arn
  policy = data.aws_iam_policy_document.email_events[0].json
}

resource "aws_sesv2_configuration_set_event_destination" "email_events" {
  count                  = local.ses_on ? 1 : 0
  configuration_set_name = aws_sesv2_configuration_set.invoices[0].configuration_set_name
  event_destination_name = "delivery-status"

  event_destination {
    enabled              = true
    matching_event_types = ["DELIVERY", "DELIVERY_DELAY", "BOUNCE", "COMPLAINT", "REJECT"]
    sns_destination {
      topic_arn = aws_sns_topic.email_events[0].arn
    }
  }

  depends_on = [aws_sns_topic_policy.email_events]
}

resource "aws_lambda_permission" "email_events" {
  count         = local.ses_on ? 1 : 0
  statement_id  = "SesDeliveryEvents"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.email_events[0].arn
}

resource "aws_sns_topic_subscription" "email_events" {
  count      = local.ses_on ? 1 : 0
  topic_arn  = aws_sns_topic.email_events[0].arn
  protocol   = "lambda"
  endpoint   = aws_lambda_function.api.arn
  depends_on = [aws_lambda_permission.email_events]
}

# The API may send only from the configured addresses, and may read whether they are verified. No keys are stored.
data "aws_iam_policy_document" "ses" {
  count = local.ses_on ? 1 : 0
  statement {
    sid     = "SendInvoices"
    actions = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = [
      "${local.ses_arn}:identity/*", # in the sandbox SES also checks the recipient's identity
      "${local.ses_arn}:configuration-set/${local.name}-invoices",
    ]
    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = distinct(concat([var.ses_from_email], values(var.ses_clinic_senders)))
    }
  }
  statement {
    sid       = "ReadSenderStatus"
    actions   = ["ses:GetEmailIdentity"]
    resources = ["${local.ses_arn}:identity/*"]
  }
  statement {
    sid       = "ReadSandboxStatus"
    actions   = ["ses:GetAccount"]
    resources = ["*"] # GetAccount has no resource to name
  }
}

resource "aws_iam_role_policy" "ses" {
  count  = local.ses_on ? 1 : 0
  name   = "${local.name}-ses"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.ses[0].json
}

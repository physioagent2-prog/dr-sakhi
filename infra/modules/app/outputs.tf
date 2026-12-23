output "url" {
  description = "Open this in a browser"
  value       = aws_lambda_function_url.api.function_url
}

output "table_name" {
  value = aws_dynamodb_table.main.name
}

output "function_name" {
  value = aws_lambda_function.api.function_name
}

output "google_redirect_uri" {
  description = "Add this as an Authorized redirect URI in the Google OAuth client"
  value       = "${local.auth_domain_url}/oauth2/idpresponse"
}

output "ses_dns_records" {
  description = "Only with ses_domain: add these CNAME records at your domain provider to verify it"
  value = local.ses_on && local.ses_domain && var.ses_create_identity ? [
    for token in flatten(aws_sesv2_email_identity.sender[0].dkim_signing_attributes[*].tokens) :
    "${token}._domainkey.${var.ses_domain} CNAME ${token}.dkim.amazonses.com"
  ] : []
}

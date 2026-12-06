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

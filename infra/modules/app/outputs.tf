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

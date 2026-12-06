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

module "app" {
  source               = "../../modules/app"
  google_client_id     = var.google_client_id
  google_client_secret = var.google_client_secret
  environment          = "test"
  lambda_zip           = "${path.module}/../../build/lambda.zip"
  allow_signup         = true  # anyone with the link can make a test account
  deletion_protection  = false # test data is disposable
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

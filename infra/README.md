# AWS deployment (Terraform)

Each environment is one Lambda function (FastAPI + the built web app) behind a free
**function URL**, plus one DynamoDB table. Nothing else runs, so there is nothing to pay for while idle.

```
browser / Android WebView ──https──> Lambda function URL ──> Lambda (python 3.12, arm64) ──> DynamoDB table
```

| Folder | Creates |
|---|---|
| `envs/test` | `drsakhi-test` table + Lambda, sign up open, no deletion protection |
| `envs/prod` | `drsakhi-prod` table + Lambda, sign up closed, deletion protection, monthly cost alert |
| `modules/app` | shared definition used by both |

## What it costs

| Item | Free allowance | This app uses |
|---|---|---|
| DynamoDB provisioned capacity | 25 read + 25 write units per region, always free | 6 + 6 per environment (table + 2 indexes × 2), 12 + 12 for both |
| DynamoDB storage | 25 GB, always free | megabytes |
| Lambda | 1M requests + 400,000 GB-seconds a month, always free | a clinic uses a tiny fraction |
| Function URL | no extra charge | — |
| CloudWatch Logs | 5 GB a month | 14-day retention |
| AWS Budgets | first 2 budgets free | 1 |
| Encryption at rest | AWS-owned key, free | on |
| SNS (email delivery reports) | generous monthly allowance | only with invoice emails |

**Paid options, off by default:** point-in-time recovery for prod (`point_in_time_recovery = true`,
about USD 0.20 per GB per month, so cents for a clinic) the Bedrock AI assistant (per request),
and invoice emails with Amazon SES (`ses_from_email`, about USD 0.10 to 0.16 per 1,000 emails; setup in
[docs/BILLING.md](../docs/BILLING.md)).

Notes: the free tier is shared across the whole AWS account in a region, so other tables in
`ap-southeast-2` count against the same 25 units. If traffic ever exceeds the capacity, DynamoDB
slows requests down instead of charging more, which caps the cost.

## Deploy (from your computer)

You need Terraform 1.6+, Python 3.11+, Node 20+, and AWS credentials for an IAM user that can
manage DynamoDB, Lambda, IAM roles, CloudWatch Logs and Budgets, plus SES and SNS for invoice emails (`aws configure`).

```powershell
# 1. Build the web app and the Lambda zip (repo root)
cd web; npm ci; npm run build; cd ..
python infra/build_lambda.py

# 2. Test environment
cd infra/envs/test
terraform init
terraform apply            # review the plan, type yes
terraform output url       # open this link

# 3. Production (after checking test)
cd ../prod
copy terraform.tfvars.example terraform.tfvars   # put your email in it
terraform init
terraform apply
```

AWS emails a confirmation link for the budget alert; click it.

### First prod login

Sign up is off in prod. Create staff accounts from `backend/` with the same AWS credentials:

```powershell
cd backend
$env:APP_ENV="prod"; $env:DYNAMODB_TABLE="drsakhi-prod"; $env:AWS_REGION="ap-southeast-2"
$env:JWT_SECRET="only-needed-to-start-the-settings-loader-0000"
python -m scripts.create_user --email you@clinic.com --name "Your Name" --role Admin
```

### Clinic isolation and sessions

See [docs/SECURITY.md](../docs/SECURITY.md) for how clinics are kept apart (per-clinic IAM role,
free) and the one-time data migration to run when upgrading an existing table.

### Releasing a new version

1. Bump `VERSION` (for example `1.1.0`) and note it in `CHANGELOG.md`.
2. Rebuild (`npm run build`, `python infra/build_lambda.py`) and `terraform apply` in `envs/test`.
3. Check the test URL. Then `terraform apply` in `envs/prod` with the same zip.
4. Tag the commit: `git tag v1.1.0 && git push --tags`.

### State files

Terraform keeps what it created in `envs/<env>/terraform.tfstate`. It holds the JWT secret, so it is
git-ignored. Back it up (for example to a private drive). Moving it to an S3 bucket later costs cents a month.

### Removing everything

`terraform destroy` in an environment folder. Prod's table has deletion protection: set
`deletion_protection = false` in `envs/prod/main.tf` and apply first, on purpose.

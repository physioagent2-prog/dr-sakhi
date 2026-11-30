# AWS COST OPTIMIZATION REPORT (LOW-BUDGET ARCHITECTURE)

## Infrastructure Cost Analysis

The authentication architecture was specifically engineered to adhere to strict low-budget and AWS Free Tier constraints:

| Service | Component | Usage Tier | Estimated Monthly Cost |
|---|---|---|---|
| Amazon Cognito | User Pool & Auth | Up to 50,000 Monthly Active Users (MAU) | **$0.00 / month (Free Tier)** |
| Amazon RDS | PostgreSQL `db.t4g.micro` | 750 hours/month (Free Tier eligible) | **$0.00 / month** (or ~$12/mo post-free-tier) |
| AWS Lambda | Serverless API Backend | 1 Million requests/month free | **$0.00 / month** |
| Amazon API Gateway | HTTP API v2 | 1 Million requests/month free | **$0.00 / month** |
| Amazon SES | Transactional Email | Free or $0.10 per 1,000 emails | **<$0.10 / month** |
| AWS SNS | SMS OTP Delivery | Pay-per-message (testing/low-volume) | **~$0.006 per SMS** |
| Amazon S3 | Media & Asset Storage | 5 GB standard free tier | **~$0.00 / month** |

### Recommendations for Immediate Cost Savings:
1. **Terminate Unused Aurora Serverless Instance:**
   - Delete `database-1-instance-1` (Aurora Serverless) from the AWS RDS Console to prevent unexpected capacity unit charges.
2. **Cognito Advanced Security Mode:**
   - Kept `OFF` to avoid $0.05/MAU additional fees.

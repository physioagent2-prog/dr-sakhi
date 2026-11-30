# ARCHITECTURE AUDIT: AWS COGNITO & RDS POSTGRESQL AUTHENTICATION

## System Overview
The Move Better Physiotherapy Clinic application utilizes a modern, serverless, cost-optimized AWS architecture for identity management, access control, and application data persistence.

```mermaid
flowchart TD
    Client[Web & Android App] -->|HTTPS REST| APIGW[Amazon API Gateway HTTP API v2]
    APIGW --> Lambda[AWS Lambda FastAPI]
    
    subgraph Identity & Authentication
        Lambda -->|Boto3 / USER_PASSWORD_AUTH| Cognito[Amazon Cognito User Pool]
        Cognito -->|JWKS Public Keys| JWTVerifier[Token Verifier Middleware]
    end
    
    subgraph Data Persistence
        Lambda -->|SQLAlchemy / Psycopg2 Pool| RDS[(Amazon RDS PostgreSQL\nphysiodb-primary)]
        Lambda -.->|Async Fallback| Supabase[(Supabase Legacy Sync)]
    end
    
    subgraph Notifications
        Cognito -->|Email Verification & Password Reset| SES[Amazon SES / Built-in Mailer]
        Cognito -->|SMS OTP| SNS[AWS SNS / Mobile SMS]
    end
```

## Security & Identity Separation
1. **Zero Password Storage in Database:** Amazon RDS PostgreSQL never stores plaintext or hashed passwords. All credential hashing and identity challenges are delegated to Amazon Cognito.
2. **Immutable Subject Identifiers:** User profiles in PostgreSQL are bound to Cognito accounts via the immutable `cognito_sub` UUID.
3. **Dual Verification Pipeline:** Email and SMS phone numbers can be verified independently via Cognito's built-in confirmation challenges.
4. **Token Hierarchy:**
   - **Access Token:** Short-lived JWT (60 mins) used to authorize backend REST API endpoints.
   - **ID Token:** JWT holding user profile claims (`email`, `full_name`, `role`).
   - **Refresh Token:** Long-lived token (30 days) used to seamlessly refresh expired access tokens.

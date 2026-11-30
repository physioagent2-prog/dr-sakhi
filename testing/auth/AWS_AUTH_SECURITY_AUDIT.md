# AUTHENTICATION SECURITY AUDIT & THREAT MODEL

## Security Controls Implemented

1. **Anti-Enumeration Protection:**
   - Both `/api/auth/forgot-password` and Cognito User Pool App Client (`PreventUserExistenceErrors="ENABLED"`) return generic messages regardless of whether an email exists in the system.
   - Prevents malicious actors from discovering registered clinical staff or patient emails.

2. **Strict Password Complexity Enforcement:**
   - Evaluated both client-side and server-side:
     - Minimum 8 characters
     - At least 1 uppercase letter
     - At least 1 lowercase letter
     - At least 1 numeric digit
     - At least 1 special character (`[!@#$%^&*...]`)

3. **Database Isolation & Least Privilege:**
   - PostgreSQL RDS security group restricted to specific authorized IPs.
   - Password hashes are never accessible to database administrators, preventing credential compromise even in the event of an SQL leak.

4. **Cryptographic Token Verification:**
   - Tokens verified against official AWS Cognito JWKS endpoints (`https://cognito-idp.{region}.amazonaws.com/{pool_id}/.well-known/jwks.json`).
   - Signature algorithm: `RS256` with rotating RSA public keys.
   - Audience and Token Use (`access` vs `id`) strictly verified in `auth_middleware.py`.

5. **Rate Limiting & Abuse Prevention:**
   - Cognito built-in DDoS and rate limit shields protect against brute-force password guessing and SMS pumping attacks.

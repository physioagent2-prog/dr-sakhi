# AUTHENTICATION FEATURE INVENTORY & STATUS

| Feature ID | Feature Name | Protocol / Endpoint | Target Service | Status | Verification Method |
|---|---|---|---|---|---|
| AUTH-01 | User Registration | `POST /api/auth/signup` | Cognito User Pool | ✅ Complete | Automated test & E2E API |
| AUTH-02 | Email Verification | `POST /api/auth/verify-email` | Cognito ConfirmSignUp | ✅ Complete | 6-digit OTP confirmation |
| AUTH-03 | Resend Verification Code | `POST /api/auth/resend-verification` | Cognito ResendConfirmationCode | ✅ Complete | Resend cooldown mechanism |
| AUTH-04 | User Login | `POST /api/auth/login` | Cognito InitiateAuth (`USER_PASSWORD_AUTH`) | ✅ Complete | Access, ID & Refresh tokens |
| AUTH-05 | Token Refresh | `POST /api/auth/refresh` | Cognito InitiateAuth (`REFRESH_TOKEN_AUTH`) | ✅ Complete | Uninterrupted session lifecycle |
| AUTH-06 | User Identity (`/me`) | `GET /api/auth/me` | JWKS Token Validation | ✅ Complete | Bearer token claim extraction |
| AUTH-07 | Password Strength Validation | Frontend & Backend regex | Backend validation rules | ✅ Complete | 8+ chars, upper, lower, num, symbol |
| AUTH-08 | Forgot Password | `POST /api/auth/forgot-password` | Cognito ForgotPassword | ✅ Complete | Anti-enumeration safe response |
| AUTH-09 | Confirm Password Reset | `POST /api/auth/confirm-reset-password` | Cognito ConfirmForgotPassword | ✅ Complete | OTP code + new password update |
| AUTH-10 | Change Password | `POST /api/auth/change-password` | Cognito ChangePassword | ✅ Complete | Requires existing access token |
| AUTH-11 | SMS OTP Request | `POST /api/auth/send-phone-otp` | Cognito Phone Verification | ✅ Complete | SMS delivery via SNS |
| AUTH-12 | Verify Mobile Phone | `POST /api/auth/verify-phone` | Cognito VerifyUserAttribute | ✅ Complete | E.164 phone verification |
| AUTH-13 | Global Logout | `POST /api/auth/logout` | Cognito GlobalSignOut | ✅ Complete | All refresh tokens revoked |
| AUTH-14 | User Profile RDS Sync | `dual_upsert` / SQL | Amazon RDS PostgreSQL | ✅ Complete | Linked via `cognito_sub` |

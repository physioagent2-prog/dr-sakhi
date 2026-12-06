# RDS POSTGRESQL SCHEMA & IDENTITY LINKAGE REPORT

## Database Instance
- **Endpoint:** `physiodb-primary.crku2uwm8auw.ap-southeast-2.rds.amazonaws.com`
- **Engine:** PostgreSQL 16.3
- **Instance Type:** `db.t4g.micro`
- **Security:** Private IP / Restricted CIDR SG rules

## Identity Synchronization Schema
The `profiles` table has been extended with native Cognito integration attributes:

```sql
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS cognito_sub VARCHAR(255);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS account_status VARCHAR(30) NOT NULL DEFAULT 'active';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email VARCHAR(320);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_cognito_sub ON profiles(cognito_sub) WHERE cognito_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);
```

## Schema Verification Audit
| Column Name | Data Type | Nullable | Default | Constraints / Purpose |
|---|---|---|---|---|
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | Primary Key |
| `cognito_sub` | `varchar(255)` | NULL | None | **Unique Index**, Immutable Cognito Subject Link |
| `email` | `varchar(320)` | NULL | None | Indexed, Clinical communication address |
| `full_name` | `text` | NULL | None | Doctor/Patient display name |
| `phone` | `text` | NULL | None | Contact number in E.164 format |
| `email_verified`| `boolean` | NOT NULL | `false` | Mirrored from Cognito state |
| `phone_verified`| `boolean` | NOT NULL | `false` | Mirrored from Cognito SMS OTP verification |
| `account_status`| `varchar(30)` | NOT NULL | `'active'` | Account state (`active`, `suspended`) |
| `role` | `text` | NOT NULL | `'Admin'` | Role-based authorization (`Admin`, `Patient`) |
| `created_at` | `timestamptz` | NULL | `now()` | Timestamp |
| `updated_at` | `timestamptz` | NULL | `now()` | Timestamp |

#!/usr/bin/env python3
"""
apply_rds_migration.py — Safe, idempotent migration for Cognito columns.
"""
import os, sys

def main():
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass

    import psycopg2

    host     = os.environ.get("AWS_RDS_ENDPOINT", "")
    port     = int(os.environ.get("AWS_RDS_PORT", 5432))
    db       = os.environ.get("AWS_RDS_DB_NAME", "postgres")
    user     = os.environ.get("AWS_RDS_USER", "postgres")
    password = os.environ.get("AWS_RDS_PASSWORD", "")

    if not host or not password:
        print("❌ Missing AWS_RDS_ENDPOINT or AWS_RDS_PASSWORD in .env"); sys.exit(1)

    print(f"Connecting to RDS: {host}:{port}/{db}")
    conn = psycopg2.connect(
        host=host, port=port, dbname=db,
        user=user, password=password,
        connect_timeout=10, sslmode="require"
    )
    conn.autocommit = True
    cur = conn.cursor()
    print("✅ Connected to RDS\n")

    def run(label, sql):
        try:
            cur.execute(sql)
            print(f"  ✅ {label}")
        except Exception as e:
            print(f"  ⚠️  {label}: {e}")

    print("── Profiles table migration ─────────────────────────")

    run("Add cognito_sub column",
        "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS cognito_sub VARCHAR(255)")

    run("Add account_status column",
        "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS account_status VARCHAR(30) NOT NULL DEFAULT 'active'")

    run("Add email column",
        "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email VARCHAR(320)")

    run("Add email_verified column",
        "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE")

    run("Add phone_verified column",
        "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE")

    run("Create unique index on cognito_sub",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_cognito_sub ON profiles(cognito_sub) WHERE cognito_sub IS NOT NULL")

    run("Create index on email",
        "CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email)")

    print("\n── Final profiles schema ────────────────────────────")
    cur.execute("""
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_name = 'profiles'
        ORDER BY ordinal_position
    """)
    for row in cur.fetchall():
        default = f" DEFAULT {row[3]}" if row[3] else ""
        print(f"  {row[0]:30s} {row[1]:25s} {'NULL' if row[2]=='YES' else 'NOT NULL'}{default}")

    cur.close(); conn.close()
    print("\n✅ RDS migration complete!")

if __name__ == "__main__":
    main()

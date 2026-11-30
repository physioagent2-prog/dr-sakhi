-- Migration: Add cognito_sub to profiles table
-- Run via: python apply_rds_schema.py --migrate cognito
-- Safe to run multiple times (idempotent)

-- Add cognito_sub column if it doesn't exist
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='profiles' AND column_name='cognito_sub'
    ) THEN
        ALTER TABLE profiles ADD COLUMN cognito_sub VARCHAR(255);
        COMMENT ON COLUMN profiles.cognito_sub IS 'Cognito user sub (immutable identity key)';
    END IF;
END $$;

-- Add account_status column if it doesn't exist
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='profiles' AND column_name='account_status'
    ) THEN
        ALTER TABLE profiles ADD COLUMN account_status VARCHAR(30) NOT NULL DEFAULT 'active';
    END IF;
END $$;

-- Add email_verified column if it doesn't exist
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='profiles' AND column_name='email_verified'
    ) THEN
        ALTER TABLE profiles ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT FALSE;
    END IF;
END $$;

-- Add phone_verified column if it doesn't exist
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='profiles' AND column_name='phone_verified'
    ) THEN
        ALTER TABLE profiles ADD COLUMN phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
    END IF;
END $$;

-- Create unique index on cognito_sub (after nulls are handled)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE tablename='profiles' AND indexname='idx_profiles_cognito_sub'
    ) THEN
        CREATE UNIQUE INDEX idx_profiles_cognito_sub ON profiles(cognito_sub)
        WHERE cognito_sub IS NOT NULL;
    END IF;
END $$;

-- Create index on email for fast lookup
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE tablename='profiles' AND indexname='idx_profiles_email'
    ) THEN
        CREATE INDEX idx_profiles_email ON profiles(email);
    END IF;
END $$;

SELECT 
    column_name, 
    data_type, 
    is_nullable,
    column_default
FROM information_schema.columns
WHERE table_name = 'profiles'
ORDER BY ordinal_position;

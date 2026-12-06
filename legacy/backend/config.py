import os
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List

class Settings(BaseSettings):
    APP_NAME: str = "Move Better Physiotherapy Clinic"
    DEBUG: bool = True
    
    # SUPABASE (Pydantic will automatically look for these in .env)
    SUPABASE_URL: str = ""
    SUPABASE_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""
    APP_URL: str = "http://localhost:8000"
    
    # STORAGE
    AUDIO_BUCKET: str = "physio-audio"
    
    # AWS RDS POSTGRESQL (Primary Database)
    AWS_RDS_ENDPOINT: str = ""
    AWS_RDS_PORT: int = 5432
    AWS_RDS_DB_NAME: str = "postgres"
    AWS_RDS_USER: str = "postgres"
    AWS_RDS_PASSWORD: str = ""
    AWS_RDS_REGION: str = "ap-southeast-2"

    # AWS SERVICES (S3, Bedrock, Lambda, API Gateway)
    AWS_ACCESS_KEY_ID: str = ""
    AWS_SECRET_ACCESS_KEY: str = ""
    AWS_REGION: str = "ap-southeast-2"
    AWS_S3_BUCKET_NAME: str = "movebetter-physio-media-410182619337"
    BEDROCK_MODEL_ID: str = "us.anthropic.claude-sonnet-4-20250514-v1:0"

    # AMAZON COGNITO (Primary Identity Provider)
    COGNITO_USER_POOL_ID: str = ""
    COGNITO_CLIENT_ID: str = ""
    COGNITO_REGION: str = "ap-southeast-2"
    COGNITO_JWKS_URL: str = ""   # Auto-built from pool+region if empty
    
    # WHISPER (Local Transcription)
    WHISPER_MODEL: str = "base" # base, small, medium, large
    
    # CORS
    ALLOWED_ORIGINS: List[str] = ["*"]
    
    # Configure Pydantic to load from .env file automatically
    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore"
    )

settings = Settings()

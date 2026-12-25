"""Application settings, loaded from environment variables or a .env file."""

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Dict, List, Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# Repo root locally (backend/app/config.py -> repo). In the Lambda zip VERSION and web/ sit next to app/.
_APP_PARENT = Path(__file__).resolve().parents[1]
ROOT_DIR = _APP_PARENT if (_APP_PARENT / "VERSION").exists() else _APP_PARENT.parent
DEFAULT_JWT_SECRET = "local-dev-only-secret-change-me-before-deploying"


def _read_version() -> str:
    try:
        return (ROOT_DIR / "VERSION").read_text().strip()
    except OSError:
        return "0.0.0"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    APP_NAME: str = "Dr. Sakhi API"
    # local = your computer, test = AWS test environment, prod = AWS production
    APP_ENV: Literal["local", "test", "prod"] = "local"

    # DynamoDB
    AWS_REGION: str = "ap-southeast-2"
    DYNAMODB_TABLE: str = "drsakhi-local"
    # Set to http://localhost:8001 to use DynamoDB Local (docker compose up -d)
    DYNAMODB_ENDPOINT_URL: str = ""
    # true = in-memory fake DynamoDB (no Docker, no AWS). Data resets on restart.
    USE_IN_MEMORY_DB: bool = False
    # Create the table on startup if it does not exist (local only)
    AUTO_CREATE_TABLE: bool = True
    # Add a demo login and sample patients on startup (local only)
    SEED_DEMO_DATA: bool = False

    # Auth
    JWT_SECRET: str = DEFAULT_JWT_SECRET
    JWT_EXPIRE_MINUTES: int = 8 * 60  # no longer used; kept so old deploy settings still load
    # Sessions: a short access token plus a rotating refresh token (HttpOnly cookie on the web).
    ACCESS_TOKEN_MINUTES: int = 15
    # Sign out after this many days without using the app, and always this long after signing in.
    SESSION_IDLE_DAYS: float = 7
    SESSION_MAX_DAYS: float = 30
    # Sensitive actions (team changes, log out everywhere) ask for the password again after this long.
    REAUTH_MINUTES: int = 10
    # IAM role assumed per clinic so DynamoDB itself only allows that clinic's keys. Empty = app checks only.
    TENANT_ROLE_ARN: str = ""
    ALLOW_SIGNUP: bool = True

    # Sign-in provider. local = passwords checked by this API (dev and tests).
    # cognito = Amazon Cognito user pool: email verification links, password reset by email
    # and Google sign-in (free up to 10,000 monthly users). This API still issues its own JWT.
    AUTH_PROVIDER: Literal["local", "cognito"] = "local"
    # Cognito settings. In AWS only COGNITO_POOL_NAME is set; the rest is looked up at runtime.
    COGNITO_POOL_NAME: str = ""
    COGNITO_USER_POOL_ID: str = ""
    COGNITO_CLIENT_ID: str = ""
    # e.g. https://drsakhi-test-ab12cd.auth.ap-southeast-2.amazoncognito.com (needed for Google sign-in)
    COGNITO_DOMAIN: str = ""
    GOOGLE_SIGN_IN_ENABLED: bool = False
    # Public https address of this API, used in email links. Looked up from the Lambda function URL if empty.
    PUBLIC_URL: str = ""

    # Comma separated list of web origins allowed to call the API
    CORS_ORIGINS: Annotated[List[str], NoDecode] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # Optional AI assistant via Amazon Bedrock (costs money per request, off by default)
    AI_ENABLED: bool = False
    BEDROCK_MODEL_ID: str = ""
    # AI treatment planning (Claude on Amazon Bedrock). Haiku is the cheapest Claude model and does the whole
    # job (plans, sessions, chat). "au." = Australia-only inference profile, so data stays in Australia.
    TREATMENT_AI_MODEL: str = "au.anthropic.claude-haiku-5-5"
    BEDROCK_REGION: str = ""  # empty = AWS_REGION
    # Used only when the main model is refused for access reasons (e.g. account verification pending).
    AI_FALLBACK_MODEL: str = ""
    AI_FALLBACK_REGION: str = ""
    # Last resort when Bedrock refuses every model: Groq's free plan (needs GROQ_API_KEY). Empty = off.
    AI_GROQ_FALLBACK_MODEL: str = ""
    AI_GROQ_TPM: int = 8000  # free-plan tokens per minute for that model (prompt + answer)
    # true = canned, deterministic answers (tests and local dev; no AWS calls, no cost)
    AI_MOCK: bool = False
    # Sign-up looks up whether the email domain takes mail. Off only where there is no internet (browser tests)
    EMAIL_DNS_CHECK: bool = True
    # Spend guard. Prices are USD per million tokens, set a little above the list price so the
    # estimate errs high. The hard cap stops all AI calls for the month once reached.
    AI_PRICE_INPUT_PER_M: float = 0.15
    AI_PRICE_OUTPUT_PER_M: float = 0.75
    AI_MONTHLY_BUDGET_USD: float = 1.50
    # Per clinic per day (UTC)
    AI_DAILY_GENERATIONS_PER_CLINIC: int = 15
    AI_DAILY_CHATS_PER_CLINIC: int = 60
    # Output token ceilings per call
    AI_MAX_TOKENS_PLAN: int = 14000
    AI_MAX_TOKENS_CHAT: int = 1800  # short answers; also leaves room for a plan in the same minute on the free plan
    AI_MAX_OUTPUT_TOKENS: int = 0  # 0 = no extra cap; set to the model's output limit (e.g. Nova Lite 10000)

    # Voice assessments (record or upload audio -> transcript -> clinical notes).
    # Uses Groq's free plan (no card): Whisper for speech-to-text and a Llama model for the notes.
    # Off until GROQ_API_KEY is set. Get a free key at https://console.groq.com/keys
    GROQ_API_KEY: str = ""
    GROQ_BASE_URL: str = "https://api.groq.com/openai/v1"
    VOICE_STT_MODEL: str = "whisper-large-v3-turbo"
    VOICE_NOTES_MODEL: str = "openai/gpt-oss-120b"  # llama-3.3-70b-versatile was retired by Groq
    # Lambda function URLs accept about 6 MB per request (base64 inside), so keep uploads under 4 MB.
    VOICE_MAX_UPLOAD_MB: float = 4.0
    # Recordings per signed-in user per hour (keeps a shared free Groq key from being used up)
    VOICE_HOURLY_LIMIT: int = 60

    # Scanned assessment sheets: the original pages are kept in DynamoDB (free tier, 400 KB per item at most).
    SCAN_MAX_PAGES: int = 10
    SCAN_MAX_PAGE_KB: int = 300
    # Page pictures per signed-in user per hour. A page uses about 180 write units, so this protects the free capacity.
    SCAN_HOURLY_PAGES: int = 60

    # Invoice emails through Amazon SES (about USD 0.10-0.16 per 1,000 emails). Empty SES_FROM_EMAIL = email off.
    # The address, or its domain, must be verified in SES first: see docs/BILLING.md.
    SES_FROM_EMAIL: str = ""
    SES_REGION: str = ""  # empty = AWS_REGION
    SES_CONFIGURATION_SET: str = ""  # reports delivered / bounced back to this app
    # Clinics with their own verified address, as JSON: {"<clinic id>": "billing@their-clinic.in"}. Set by the AWS account owner.
    SES_CLINIC_SENDERS: Dict[str, str] = {}
    # Emails per day (UTC) for one clinic and for the whole server: a ceiling on cost and on misuse
    EMAIL_DAILY_PER_CLINIC: int = 50
    EMAIL_DAILY_LIMIT: int = 200
    # Clinic logo on invoices, stored in DynamoDB

    # Serve the built web app (web/dist) from the API on the same port
    SERVE_WEB: bool = True

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def _split_origins(cls, value):
        if isinstance(value, str) and not value.strip().startswith("["):
            return [o.strip() for o in value.split(",") if o.strip()]
        return value

    @model_validator(mode="after")
    def _check_production_safety(self):
        if self.APP_ENV != "local":
            if self.JWT_SECRET == DEFAULT_JWT_SECRET or len(self.JWT_SECRET) < 32:
                raise ValueError("JWT_SECRET must be set to a random value of 32+ characters outside local")
            if self.USE_IN_MEMORY_DB:
                raise ValueError("USE_IN_MEMORY_DB is only allowed when APP_ENV=local")
            if "*" in self.CORS_ORIGINS:
                raise ValueError("CORS_ORIGINS must list real origins outside local")
        return self

    @property
    def version(self) -> str:
        return _read_version()


@lru_cache
def get_settings() -> Settings:
    return Settings()

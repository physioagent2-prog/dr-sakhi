import pytest
from pydantic import ValidationError

from app.config import Settings


def test_prod_requires_real_secret():
    with pytest.raises(ValidationError):
        Settings(APP_ENV="prod", _env_file=None)


def test_prod_rejects_in_memory_db():
    with pytest.raises(ValidationError):
        Settings(APP_ENV="prod", JWT_SECRET="x" * 40, USE_IN_MEMORY_DB=True, _env_file=None)


def test_cors_from_comma_list():
    s = Settings(CORS_ORIGINS="https://a.com, https://b.com", _env_file=None)
    assert s.CORS_ORIGINS == ["https://a.com", "https://b.com"]

"""
app/config.py
Reads settings from environment / .env file. Matches the keys already in your .env:
ENVIRONMENT, LOG_LEVEL, HOST, PORT, LLM_PROVIDER, GOOGLE_API_KEY, BACKEND_URL,
AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, S3_BUCKET_NAME.
"""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    environment: str = "development"
    log_level: str = "info"
    host: str = "0.0.0.0"
    port: int = 8000

    llm_provider: str = "google"
    google_api_key: str = ""

    backend_url: str = "http://localhost:3001"

    aws_region: str = "ap-south-1"
    aws_access_key_id: str = ""
    aws_secret_access_key: str = ""
    s3_bucket_name: str = ""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )


settings = Settings()

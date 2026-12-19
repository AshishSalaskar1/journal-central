import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")

    azure_openai_endpoint: str = ""
    azure_openai_api_key: str = ""
    azure_ocr_deployment: str = "gpt-4o"
    azure_segment_deployment: str = "gpt-4o"

    render_dpi: int = 200
    ocr_concurrency: int = 4
    segment_window_pages: int = 15

    # Where the app remembers which vault is open. Never holds journal data.
    config_dir: Path = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "journal-central"
    # Pre-vault location of the old database, offered for migration once.
    legacy_data_dir: Path = ROOT / "data"


settings = Settings()

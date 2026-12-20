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

    azure_speech_key: str = ""
    azure_speech_region: str = ""
    azure_speech_endpoint: str = ""  # optional; overrides the region-based URL
    azure_speech_locales: str = ""  # e.g. "en-US,hi-IN"; empty lets Azure detect the language

    render_dpi: int = 200
    ocr_concurrency: int = 4
    segment_window_pages: int = 10

    # Where the app remembers which vault is open. Never holds journal data.
    config_dir: Path = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "journal-central"
    # Pre-vault location of the old database, offered for migration once.
    legacy_data_dir: Path = ROOT / "data"


settings = Settings()

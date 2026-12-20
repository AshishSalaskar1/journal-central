"""Speech to text with Azure AI Speech fast transcription.

Fast transcription takes the file in one request, so nothing has to be uploaded to
cloud storage first (batch transcription is cheaper per hour but needs a blob URL).
"""
import json
from urllib.parse import urlsplit
from pathlib import Path
from typing import Protocol

import httpx

from ..config import settings

API_VERSION = "2025-10-15"


class SpeechError(Exception):
    pass


class Speech(Protocol):
    def transcribe(self, audio: Path, content_type: str) -> str: ...


class AzureSpeech:
    def __init__(self):
        if not settings.azure_speech_key or not (settings.azure_speech_region or settings.azure_speech_endpoint):
            raise SpeechError("Azure AI Speech is not configured. Set AZURE_SPEECH_KEY and AZURE_SPEECH_ENDPOINT in .env.")
        if settings.azure_speech_endpoint:
            u = urlsplit(settings.azure_speech_endpoint.strip())  # drop any path the portal copied along
            base = f"{u.scheme}://{u.netloc}"
        else:
            base = f"https://{settings.azure_speech_region}.api.cognitive.microsoft.com"
        self.url = f"{base}/speechtotext/transcriptions:transcribe"

    def transcribe(self, audio: Path, content_type: str) -> str:
        definition: dict = {}
        locales = [x.strip() for x in settings.azure_speech_locales.split(",") if x.strip()]
        if locales:
            definition["locales"] = locales
        try:
            with audio.open("rb") as f:
                r = httpx.post(
                    self.url,
                    params={"api-version": API_VERSION},
                    headers={"Ocp-Apim-Subscription-Key": settings.azure_speech_key},
                    files={"audio": (audio.name, f, content_type)},
                    data={"definition": json.dumps(definition)},
                    timeout=httpx.Timeout(30, read=900),
                )
        except httpx.HTTPError as e:
            raise SpeechError(f"Could not reach Azure AI Speech: {e}") from e
        if r.status_code >= 400:
            try:
                detail = r.json().get("message") or r.json().get("error", {}).get("message") or r.text
            except ValueError:
                detail = r.text
            raise SpeechError(f"Azure AI Speech rejected the audio ({r.status_code}): {detail[:300]}")
        body = r.json()
        text = " ".join(p.get("text", "") for p in body.get("combinedPhrases", [])).strip()
        if not text:
            raise SpeechError("No speech was found in this recording.")
        return text


def get_speech() -> Speech:
    try:
        return AzureSpeech()
    except SpeechError as e:
        from fastapi import HTTPException

        raise HTTPException(503, str(e))

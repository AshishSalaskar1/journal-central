import base64
import json
from typing import Protocol

from openai import OpenAI

from ..config import settings

OCR_PROMPT = (
    "Transcribe this scanned handwritten diary page verbatim. Preserve line breaks. "
    "Keep dates exactly as written. Write [?] for illegible words. "
    "Do not summarize, correct, or add commentary. Output only the transcription.\n"
    "Marked text: only if the writer visibly emphasized words in the scan, by underlining them by hand, "
    "highlighting them, or writing them in a different ink color, wrap exactly those words in ==double equals==. "
    "Close and reopen the markers on every line a marked phrase spans. "
    "Ignore the notebook's printed ruled lines, boxes or ovals around the date or mood, and anything you are unsure about. "
    "Never mark text because you think it is important; if the page has no such marks, add no markers."
)

FORMAT_PROMPT = """Reformat this diary entry as clean Markdown. Never change, add, remove, correct or reorder any words; only change layout and emphasis.
- Join lines that were only wrapped by the page width into normal sentences.
- Turn arrow-led or otherwise separate thoughts ("->", "→", "•", "-") into a bullet list, one thought per bullet.
- Put a leading mood or rating line (e.g. "Mood: 8/10") in **bold** on its own line.
- Use **bold** for short topic labels that introduce a thought (e.g. "why 8/10?", "Trigger :-").
- Text already wrapped in ==double equals== was highlighted by the writer: keep those markers exactly. Never add ==highlights== yourself.
- Keep "[?]" markers exactly as they are.
- Do not add headings, commentary, code fences or a date line.
Output only the Markdown."""

TRANSCRIPT_PROMPT = """You are given the raw speech-to-text output of a personal voice note. Turn it into a clean, readable Markdown transcript.
- Keep the speaker's own words and meaning. Do not summarize, add, or invent anything.
- Fix punctuation and capitalization, and remove filler sounds (um, uh) and accidental repeats.
- Split it into short paragraphs at natural topic changes. Use a bullet list only where the speaker clearly lists items.
- If several speakers are obvious, start each turn with **Speaker 1:**, **Speaker 2:** and so on. Otherwise write no speaker labels.
- Use [?] for words that look garbled. Do not add headings, commentary, code fences or a title.
Output only the Markdown."""


class LLM(Protocol):
    def ocr_page(self, png: bytes) -> str: ...

    def format_markdown(self, text: str) -> str: ...

    def format_transcript(self, text: str) -> str: ...

    def chat_json(self, system: str, user: str) -> dict: ...


class FoundryLLM:
    def __init__(self):
        if not settings.azure_openai_endpoint or not settings.azure_openai_api_key:
            raise RuntimeError("Azure OpenAI endpoint/key not configured (see .env.example)")
        # Azure's v1 API needs no api-version query parameter. Accept the endpoint
        # with or without a trailing /openai/v1 so both portal formats work.
        base = settings.azure_openai_endpoint.rstrip("/")
        base = base.removesuffix("/openai/v1").removesuffix("/openai")
        self.client = OpenAI(
            base_url=f"{base}/openai/v1/",
            api_key=settings.azure_openai_api_key,
            max_retries=5,
        )

    def ocr_page(self, png: bytes) -> str:
        b64 = base64.b64encode(png).decode()
        resp = self.client.chat.completions.create(
            model=settings.azure_ocr_deployment,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": OCR_PROMPT},
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/png;base64,{b64}", "detail": "high"},
                        },
                    ],
                }
            ],
        )
        return (resp.choices[0].message.content or "").strip()

    def format_markdown(self, text: str) -> str:
        resp = self.client.chat.completions.create(
            model=settings.azure_segment_deployment,
            messages=[{"role": "system", "content": FORMAT_PROMPT}, {"role": "user", "content": text}],
        )
        out = (resp.choices[0].message.content or "").strip()
        return out or text

    def format_transcript(self, text: str) -> str:
        resp = self.client.chat.completions.create(
            model=settings.azure_segment_deployment,
            messages=[{"role": "system", "content": TRANSCRIPT_PROMPT}, {"role": "user", "content": text}],
        )
        out = (resp.choices[0].message.content or "").strip()
        if not out:
            raise RuntimeError("The model returned an empty transcript")
        return out

    def chat_json(self, system: str, user: str) -> dict:
        resp = self.client.chat.completions.create(
            model=settings.azure_segment_deployment,
            response_format={"type": "json_object"},
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        )
        return json.loads(resp.choices[0].message.content or "{}")


def get_llm() -> LLM:
    return FoundryLLM()

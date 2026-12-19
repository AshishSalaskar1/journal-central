"""Split concatenated page text into dated entries.

The LLM only extracts (month, day, text, start_page); the year is resolved
deterministically here so rollover logic is testable.
"""
import re
from dataclasses import dataclass, field
from datetime import date

from .foundry import LLM

SYSTEM = """You split a transcribed handwritten diary into daily entries.
Each entry begins with a date the writer wrote, like "March 5", "5th Mar", "5/3" (day/month).
Input contains page markers like <<PAGE 3>>. Return JSON:
{"entries":[{"date_raw":"as written","month":1-12,"day":1-31,"start_page":N,"confidence":0-1,"text":"full entry text, verbatim, without the date line"}]}
Rules: keep entries in order; an entry may continue across page markers (join the text, omit markers);
never invent or summarize text; keep any ==double-equals== markers exactly as they appear; if text appears before the first date, return it with month and day null."""


@dataclass
class Segment:
    text: str
    start_page: int | None
    date_raw: str | None = None
    month: int | None = None
    day: int | None = None
    confidence: float | None = None


@dataclass
class ResolvedEntry:
    text: str
    start_page: int | None
    date_raw: str | None
    date: str | None
    confidence: float | None
    flags: list[str] = field(default_factory=list)


def _as_int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def segment_pages(llm: LLM, pages: list[tuple[int, str]], window: int) -> list[Segment]:
    """pages: [(page_no, text)] in order. Windows overlap by one page; entries
    starting only on the overlap page are taken from the earlier window."""
    window = max(window, 2)
    segs: list[Segment] = []
    i = 0
    while i < len(pages):
        chunk = pages[i : i + window]
        text = "\n".join(f"<<PAGE {n}>>\n{t}" for n, t in chunk)
        data = llm.chat_json(SYSTEM, text)
        last_page = chunk[-1][0]
        more = i + window < len(pages)
        for e in data.get("entries", []):
            sp = _as_int(e.get("start_page"))
            if i > 0 and segs and sp == chunk[0][0] and e.get("month") is None:
                continue
            if more and sp == last_page and len(chunk) > 1:
                continue  # re-seen in the next window with full context
            segs.append(
                Segment(
                    text=(e.get("text") or "").strip(),
                    start_page=sp,
                    date_raw=e.get("date_raw"),
                    month=_as_int(e.get("month")),
                    day=_as_int(e.get("day")),
                    confidence=e.get("confidence"),
                )
            )
        i += window - 1 if more else window
    return _dedupe_overlap(segs)


def _dedupe_overlap(segs: list[Segment]) -> list[Segment]:
    out: list[Segment] = []
    for s in segs:
        if out and s.month and (s.month, s.day) == (out[-1].month, out[-1].day) and s.text == out[-1].text:
            continue
        out.append(s)
    return out


def resolve_dates(segs: list[Segment], year_hint: int) -> list[ResolvedEntry]:
    year = year_hint
    prev: date | None = None
    out: list[ResolvedEntry] = []
    for s in segs:
        flags: list[str] = []
        iso = None
        if s.month is None or s.day is None:
            flags.append("no_date")
        else:
            y = year
            # Dec -> Jan style rollover
            if prev and s.month < prev.month and prev.month >= 11 and s.month <= 2:
                y = year + 1
            try:
                d = date(y, s.month, s.day)
            except ValueError:
                d = None
                flags.append("invalid_date")
            if d:
                if prev and d < prev:
                    flags.append("out_of_order")
                year = y
                prev = d
                iso = d.isoformat()
        if s.confidence is not None and s.confidence < 0.7:
            flags.append("low_confidence")
        if re.search(r"\[\?\]", s.text):
            flags.append("illegible")
        out.append(ResolvedEntry(s.text, s.start_page, s.date_raw, iso, s.confidence, flags))
    return out

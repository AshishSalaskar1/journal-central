from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

Resolution = Literal["skip", "overwrite", "append"]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PageOut(ORM):
    id: int
    page_no: int
    ocr_status: str
    ocr_error: str | None
    ocr_text: str | None


class ImportOut(ORM):
    id: int
    filename: str
    year_hint: int
    status: str
    error: str | None
    created_at: datetime
    pages: list[PageOut] = []


class DraftOut(ORM):
    id: int
    position: int
    date: str | None
    date_raw: str | None
    text: str
    start_page: int | None
    confidence: float | None
    flags: str
    conflict: bool
    resolution: str | None


class DraftPatch(BaseModel):
    date: str | None = None
    text: str | None = None
    resolution: Resolution | None = None

    @field_validator("date")
    @classmethod
    def _valid_date(cls, v):
        if v:
            date.fromisoformat(v)
        return v


class PagePatch(BaseModel):
    ocr_text: str


class CommitOut(BaseModel):
    created: list[str]
    overwritten: list[str]
    appended: list[str]
    skipped: list[str]


class EntryOut(BaseModel):
    date: str
    text: str
    source: str
    import_name: str | None
    scan_dir: str | None
    scan_pages: int
    pages: list[int]
    updated_at: str | None


class EntryIn(BaseModel):
    text: str


class EntryCreate(BaseModel):
    date: str
    text: str


class DeleteMany(BaseModel):
    dates: list[str]


class FormatIn(BaseModel):
    text: str


class FormatOut(BaseModel):
    text: str


class RecordingOut(BaseModel):
    id: str
    date: str
    title: str
    filename: str
    content_type: str
    size: int
    created: str
    transcript: str | None
    has_raw: bool
    transcript_source: str | None

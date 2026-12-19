from datetime import datetime

from sqlalchemy import ForeignKey, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def now() -> datetime:
    return datetime.now()


class Import(Base):
    __tablename__ = "imports"

    id: Mapped[int] = mapped_column(primary_key=True)
    filename: Mapped[str]
    year_hint: Mapped[int]
    # Vault-relative paths so the whole vault folder can be moved or copied.
    folder: Mapped[str] = mapped_column(default="")
    pdf_path: Mapped[str] = mapped_column(default="")
    # pending | rendering | ocr | segmenting | formatting | review | review_ocr | done | failed
    status: Mapped[str] = mapped_column(default="pending")
    error: Mapped[str | None] = mapped_column(Text, default=None)
    created_at: Mapped[datetime] = mapped_column(default=now)

    pages: Mapped[list["Page"]] = relationship(
        back_populates="import_", cascade="all, delete-orphan", order_by="Page.page_no"
    )
    drafts: Mapped[list["DraftEntry"]] = relationship(
        back_populates="import_", cascade="all, delete-orphan", order_by="DraftEntry.position"
    )


class Page(Base):
    __tablename__ = "pages"

    id: Mapped[int] = mapped_column(primary_key=True)
    import_id: Mapped[int] = mapped_column(ForeignKey("imports.id"))
    page_no: Mapped[int]
    image_path: Mapped[str]  # vault-relative
    ocr_text: Mapped[str | None] = mapped_column(Text, default=None)
    # pending | done | failed
    ocr_status: Mapped[str] = mapped_column(default="pending")
    ocr_error: Mapped[str | None] = mapped_column(Text, default=None)

    import_: Mapped[Import] = relationship(back_populates="pages")


class DraftEntry(Base):
    __tablename__ = "draft_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    import_id: Mapped[int] = mapped_column(ForeignKey("imports.id"))
    position: Mapped[int]
    date: Mapped[str | None] = mapped_column(default=None)  # ISO yyyy-mm-dd
    date_raw: Mapped[str | None] = mapped_column(default=None)
    text: Mapped[str] = mapped_column(Text)
    start_page: Mapped[int | None] = mapped_column(default=None)
    confidence: Mapped[float | None] = mapped_column(default=None)
    flags: Mapped[str] = mapped_column(default="")  # comma-separated
    conflict: Mapped[bool] = mapped_column(default=False)
    # skip | overwrite | append (None = create new)
    resolution: Mapped[str | None] = mapped_column(default=None)

    import_: Mapped[Import] = relationship(back_populates="drafts")

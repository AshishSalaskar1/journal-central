import logging
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from sqlalchemy.orm import Session

from ..config import settings
from ..models import DraftEntry, Import, Page
from ..vault import RUNNING, Vault
from .foundry import LLM
from .importer import mark_conflicts
from .pdf import render_pdf
from .segment import resolve_dates, segment_pages

log = logging.getLogger(__name__)


def _ocr_one(llm: LLM, page_id: int, image_path: Path):
    try:
        return page_id, llm.ocr_page(image_path.read_bytes()), None
    except Exception as e:  # recorded per page so it can be retried
        log.exception("OCR failed for page %s", page_id)
        return page_id, None, str(e)


def ocr_pages(db: Session, vault: Vault, llm: LLM, imp: Import, only_failed: bool = False) -> None:
    """Reads pages in parallel and saves each result as it arrives, so progress is live
    and a crash never loses pages that were already read."""
    todo = [p for p in imp.pages if not only_failed or p.ocr_status != "done"]
    by_id = {p.id: p for p in todo}
    with ThreadPoolExecutor(settings.ocr_concurrency) as ex:
        futures = [ex.submit(_ocr_one, llm, p.id, vault.abs(p.image_path)) for p in todo]
        for fut in as_completed(futures):
            pid, text, err = fut.result()
            p = by_id[pid]
            if err:
                p.ocr_status, p.ocr_error = "failed", err
            else:
                p.ocr_status, p.ocr_text, p.ocr_error = "done", text, None
            db.commit()


def merge_marks(text: str) -> str:
    """Joins highlights that were split across lines: "==a== ==b==" -> "==a b==". """
    return re.sub(r"==([ \t]*)==", lambda m: m.group(1) or " ", text)


def _format_one(llm: LLM, text: str) -> str:
    try:
        return merge_marks(llm.format_markdown(text))
    except Exception:  # keep the raw transcription rather than failing the import
        log.exception("Markdown formatting failed")
        return text


def segment_import(db: Session, vault: Vault, llm: LLM, imp: Import) -> None:
    imp.status = "segmenting"
    db.commit()
    pages = [(p.page_no, p.ocr_text or "") for p in imp.pages]
    segs = segment_pages(llm, pages, settings.segment_window_pages)
    resolved = resolve_dates(segs, imp.year_hint)
    imp.status = "formatting"
    db.commit()
    with ThreadPoolExecutor(settings.ocr_concurrency) as ex:
        for r, text in zip(resolved, ex.map(lambda r: _format_one(llm, r.text), resolved)):
            r.text = text
    imp.drafts.clear()
    for i, r in enumerate(resolved):
        imp.drafts.append(
            DraftEntry(
                position=i,
                date=r.date,
                date_raw=r.date_raw,
                text=r.text,
                start_page=r.start_page,
                confidence=r.confidence,
                flags=",".join(r.flags),
            )
        )
    db.flush()
    mark_conflicts(imp, vault.store.dates())
    imp.status = "review"
    db.commit()


def _process(db: Session, vault: Vault, llm: LLM, imp: Import, only_failed: bool) -> None:
    imp.status, imp.error = "ocr", None
    db.commit()
    ocr_pages(db, vault, llm, imp, only_failed=only_failed)
    if any(p.ocr_status == "failed" for p in imp.pages):
        imp.status = "review_ocr"  # user retries failed pages
        db.commit()
        return
    segment_import(db, vault, llm, imp)


def _fail(db: Session, import_id: int, e: Exception) -> None:
    db.rollback()
    imp = db.get(Import, import_id)
    # With every page already read, keep the text so Retry only repeats the later steps.
    all_read = bool(imp.pages) and all(p.ocr_status == "done" for p in imp.pages)
    imp.status, imp.error = ("review_ocr" if all_read else "failed"), str(e)
    db.commit()


def run_import(vault: Vault, llm: LLM, import_id: int) -> None:
    key = (str(vault.root), import_id)
    RUNNING.add(key)
    try:
        with vault.session() as db:
            imp = db.get(Import, import_id)
            try:
                imp.status = "rendering"
                db.commit()
                out = vault.abs(imp.folder)
                for i, path in enumerate(render_pdf(vault.abs(imp.pdf_path), out, settings.render_dpi), start=1):
                    imp.pages.append(Page(page_no=i, image_path=vault.rel(path)))
                db.commit()
                _process(db, vault, llm, imp, only_failed=False)
            except Exception as e:
                log.exception("Import %s failed", import_id)
                _fail(db, import_id, e)
    finally:
        RUNNING.discard(key)


def retry_failed(vault: Vault, llm: LLM, import_id: int) -> None:
    key = (str(vault.root), import_id)
    RUNNING.add(key)
    try:
        with vault.session() as db:
            imp = db.get(Import, import_id)
            try:
                _process(db, vault, llm, imp, only_failed=True)
            except Exception as e:
                log.exception("Retry of import %s failed", import_id)
                _fail(db, import_id, e)
    finally:
        RUNNING.discard(key)

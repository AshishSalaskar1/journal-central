import shutil
from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..models import DraftEntry, Import, Page
from ..schemas import CommitOut, DraftOut, DraftPatch, ImportOut
from ..services import pipeline
from ..services.foundry import LLM, get_llm
from ..services.importer import commit_import, mark_conflicts
from ..vault import Vault, get_db, get_vault

router = APIRouter()


def _get(db: Session, import_id: int) -> Import:
    imp = db.get(Import, import_id)
    if not imp:
        raise HTTPException(404, "Import not found")
    return imp


@router.post("/imports", response_model=ImportOut, status_code=202)
def create_import(
    bg: BackgroundTasks,
    file: UploadFile = File(...),
    year_hint: int | None = Form(None),
    db: Session = Depends(get_db),
    llm: LLM = Depends(get_llm),
    vault: Vault = Depends(get_vault),
):
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "Only PDF uploads are supported")
    name = vault.new_folder_name(file.filename)
    pdf = vault.root / "originals" / f"{name}.pdf"
    pdf.parent.mkdir(parents=True, exist_ok=True)
    with pdf.open("wb") as f:
        shutil.copyfileobj(file.file, f)
    imp = Import(
        filename=file.filename,
        year_hint=year_hint or date.today().year,
        folder=f"scans/{name}",
        pdf_path=vault.rel(pdf),
    )
    db.add(imp)
    db.commit()
    bg.add_task(pipeline.run_import, vault, llm, imp.id)
    return imp


@router.get("/imports", response_model=list[ImportOut])
def list_imports(db: Session = Depends(get_db)):
    return db.query(Import).order_by(Import.id.desc()).all()


@router.get("/imports/{import_id}", response_model=ImportOut)
def get_import(import_id: int, db: Session = Depends(get_db)):
    return _get(db, import_id)


@router.post("/imports/{import_id}/retry", response_model=ImportOut, status_code=202)
def retry(
    import_id: int,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    llm: LLM = Depends(get_llm),
    vault: Vault = Depends(get_vault),
):
    imp = _get(db, import_id)
    if imp.status != "review_ocr":
        raise HTTPException(409, "No failed OCR pages to retry")
    bg.add_task(pipeline.retry_failed, vault, llm, import_id)
    return imp


@router.delete("/imports/{import_id}", status_code=204)
def delete_import(import_id: int, db: Session = Depends(get_db), vault: Vault = Depends(get_vault)):
    imp = _get(db, import_id)
    if imp.status in ("pending", "rendering", "ocr", "segmenting", "formatting"):
        raise HTTPException(409, "This import is still running")
    committed = imp.status == "done"
    folder, pdf = imp.folder, imp.pdf_path
    db.delete(imp)
    db.commit()
    if not committed:  # saved entries keep pointing at their scans
        if folder:
            shutil.rmtree(vault.abs(folder), ignore_errors=True)
        if pdf:
            vault.abs(pdf).unlink(missing_ok=True)


@router.get("/imports/{import_id}/drafts", response_model=list[DraftOut])
def drafts(import_id: int, db: Session = Depends(get_db)):
    return _get(db, import_id).drafts


@router.patch("/drafts/{draft_id}", response_model=DraftOut)
def patch_draft(draft_id: int, body: DraftPatch, db: Session = Depends(get_db), vault: Vault = Depends(get_vault)):
    d = db.get(DraftEntry, draft_id)
    if not d:
        raise HTTPException(404, "Draft not found")
    if d.import_.status != "review":
        raise HTTPException(409, "Import is not in review")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(d, k, v)
    if "date" in body.model_fields_set:
        d.flags = ",".join(f for f in d.flags.split(",") if f not in ("no_date", "invalid_date"))
    db.flush()
    mark_conflicts(d.import_, vault.store.dates())
    db.commit()
    return d


@router.delete("/drafts/{draft_id}", status_code=204)
def delete_draft(draft_id: int, db: Session = Depends(get_db), vault: Vault = Depends(get_vault)):
    d = db.get(DraftEntry, draft_id)
    if not d:
        raise HTTPException(404, "Draft not found")
    imp = d.import_
    db.delete(d)
    db.flush()
    db.refresh(imp)
    mark_conflicts(imp, vault.store.dates())
    db.commit()


@router.post("/imports/{import_id}/commit", response_model=CommitOut)
def commit(import_id: int, db: Session = Depends(get_db), vault: Vault = Depends(get_vault)):
    imp = _get(db, import_id)
    if imp.status != "review":
        raise HTTPException(409, f"Import is '{imp.status}', not ready to commit")
    try:
        return commit_import(db, imp, vault.store)
    except ValueError as e:
        db.rollback()
        raise HTTPException(422, str(e))


@router.get("/pages/{page_id}/image")
def page_image(page_id: int, db: Session = Depends(get_db), vault: Vault = Depends(get_vault)):
    p = db.get(Page, page_id)
    path = vault.abs(p.image_path) if p else None
    if not path or not path.exists():
        raise HTTPException(404, "Page image not found")
    return FileResponse(path, media_type="image/png")

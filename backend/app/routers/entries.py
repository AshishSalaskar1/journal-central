from fastapi import APIRouter, Depends, HTTPException

from ..schemas import DeleteMany, EntryCreate, EntryIn, EntryOut, FormatIn, FormatOut
from ..services.entries import Entry, check_date
from ..services.foundry import LLM, get_llm
from ..vault import Vault, get_vault

router = APIRouter()


def _out(e: Entry) -> EntryOut:
    return EntryOut(
        date=e.date,
        text=e.text,
        source=e.source,
        import_name=e.import_name,
        scan_dir=e.scan_dir,
        scan_pages=e.scan_pages,
        pages=e.pages,
        updated_at=e.updated,
    )


def _date(d: str) -> str:
    try:
        return check_date(d)
    except ValueError as err:
        raise HTTPException(422, str(err))


@router.post("/format", response_model=FormatOut)
def format_text(body: FormatIn, llm: LLM = Depends(get_llm)):
    if not body.text.strip():
        raise HTTPException(422, "Nothing to format")
    try:
        return FormatOut(text=llm.format_markdown(body.text))
    except Exception as e:
        raise HTTPException(502, f"Formatting failed: {e}")


@router.get("/entries", response_model=list[EntryOut])
def list_entries(from_: str | None = None, to: str | None = None, q: str | None = None, vault: Vault = Depends(get_vault)):
    return [_out(e) for e in vault.store.list(q, from_, to)]


@router.post("/entries", response_model=EntryOut, status_code=201)
def create_entry(body: EntryCreate, vault: Vault = Depends(get_vault)):
    d = _date(body.date)
    if vault.store.get(d):
        raise HTTPException(409, "You already have an entry for this date")
    return _out(vault.store.save(Entry(date=d, text=body.text)))


@router.post("/entries/delete")
def delete_entries(body: DeleteMany, vault: Vault = Depends(get_vault)):
    return {"deleted": vault.store.delete([_date(d) for d in body.dates])}


@router.get("/entries/{d}", response_model=EntryOut)
def get_entry(d: str, vault: Vault = Depends(get_vault)):
    e = vault.store.get(_date(d))
    if not e:
        raise HTTPException(404, "Entry not found")
    return _out(e)


@router.put("/entries/{d}", response_model=EntryOut)
def put_entry(d: str, body: EntryIn, vault: Vault = Depends(get_vault)):
    return _out(vault.store.update_text(_date(d), body.text))


@router.delete("/entries/{d}", status_code=204)
def delete_entry(d: str, vault: Vault = Depends(get_vault)):
    if not vault.store.delete([_date(d)]):
        raise HTTPException(404, "Entry not found")

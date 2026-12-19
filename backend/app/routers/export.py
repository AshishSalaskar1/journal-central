from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from ..services import export as exporter
from ..services.entries import check_date
from ..vault import Vault, get_vault

router = APIRouter()

KINDS = {
    "pdf": ("application/pdf", "pdf"),
    "pdf_side": ("application/pdf", "pdf"),
    "html": ("text/html; charset=utf-8", "html"),
}


@router.get("/export")
def export(
    format: Literal["pdf", "pdf_side", "html"],
    from_: str | None = None,
    to: str | None = None,
    scans: bool = True,
    vault: Vault = Depends(get_vault),
):
    try:
        entries = vault.store.list(None, check_date(from_) if from_ else None, check_date(to) if to else None)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if not entries:
        raise HTTPException(422, "There are no entries in that date range")
    first, last = entries[0].date, entries[-1].date
    if format == "html":
        data = exporter.build_html(entries, vault, scans, first, last)
    else:
        data = exporter.build_pdf(entries, vault, format == "pdf_side", first, last)
    mime, ext = KINDS[format]
    suffix = "-with-scans" if format == "pdf_side" else ""
    name = f"journal-{first}-to-{last}{suffix}.{ext}"
    return Response(data, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{name}"'})

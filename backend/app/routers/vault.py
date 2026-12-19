from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..services import legacy
from ..vault import NotAVault, Vault, get_vault, is_vault, manager

router = APIRouter()


class OpenIn(BaseModel):
    path: str
    create: bool = False
    migrate_legacy: bool = False


def _info() -> dict:
    v = manager.get()
    return {
        "open": v is not None,
        "path": str(v.root) if v else None,
        "name": v.name if v else None,
        "entries": len(v.store.dates()) if v else 0,
        "recent": [r for r in manager.recent() if not v or r["path"] != str(v.root)],
        "legacy_available": legacy.legacy_db() is not None,
        "home": str(Path.home()),
    }


@router.get("/vault")
def vault_info():
    return _info()


@router.post("/vault/open")
def open_vault(body: OpenIn):
    try:
        was_vault = is_vault(Path(body.path).expanduser())
        v = manager.open(body.path, create=body.create)
    except NotAVault:
        raise HTTPException(409, "not_a_vault")
    except (ValueError, OSError) as e:
        raise HTTPException(400, str(e))
    if body.migrate_legacy and not was_vault:
        legacy.migrate(v)
    return _info()


@router.post("/vault/close")
def close_vault():
    manager.close()
    return _info()


@router.get("/fs/list")
def list_dir(path: str | None = None):
    p = Path(path).expanduser() if path else Path.home()
    try:
        p = p.resolve()
        dirs = sorted(
            (c for c in p.iterdir() if c.is_dir() and not c.name.startswith(".")),
            key=lambda c: c.name.lower(),
        )
    except (OSError, ValueError) as e:
        raise HTTPException(400, f"Cannot open that folder: {e}")
    return {
        "path": str(p),
        "parent": str(p.parent) if p.parent != p else None,
        "is_vault": is_vault(p),
        "dirs": [{"name": c.name, "path": str(c), "is_vault": is_vault(c)} for c in dirs],
    }


@router.post("/fs/mkdir")
def make_dir(body: OpenIn):
    p = Path(body.path).expanduser()
    if not p.is_absolute():
        raise HTTPException(400, "Use a full folder path")
    try:
        p.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        raise HTTPException(400, str(e))
    return {"path": str(p)}


@router.get("/vault/file")
def vault_file(path: str, vault: Vault = Depends(get_vault)):
    try:
        p = vault.abs(path)
    except ValueError:
        raise HTTPException(400, "Invalid path")
    top = p.relative_to(vault.root).parts[:1]
    if top not in (("scans",), ("originals",)) or not p.is_file():
        raise HTTPException(404, "File not found")
    return FileResponse(p)

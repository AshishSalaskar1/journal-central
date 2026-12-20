"""A vault is a self-contained folder: entries, scans, original PDFs and a small index.

Everything inside uses vault-relative paths, so the folder can be copied or moved
and opened from any other installation.
"""
import json
import re
import uuid
from datetime import datetime
from pathlib import Path

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session, sessionmaker

from .config import settings
from .db import init_db, make_engine
from .services.entries import EntryStore
from .services.recordings import RecordingStore

META = ".journal-central"
# (vault root, import id) of imports being processed right now in this server
RUNNING: set[tuple[str, int]] = set()
ACTIVE = ("pending", "rendering", "ocr", "segmenting", "formatting")
SUBDIRS = ("entries", "scans", "originals", "recordings")


class NotAVault(Exception):
    pass


def is_vault(path: Path) -> bool:
    return (path / META / "vault.json").is_file()


class Vault:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.meta = self.root / META
        self.engine = make_engine(f"sqlite:///{self.meta / 'index.db'}")
        init_db(self.engine)
        self.factory = sessionmaker(self.engine, expire_on_commit=False)
        self.store = EntryStore(self.root)
        self.recordings = RecordingStore(self.root)
        self._recover_interrupted()

    def _recover_interrupted(self) -> None:
        """An import left mid-way by a stopped server would otherwise show progress forever."""
        from .models import Import

        with self.session() as db:
            for imp in db.query(Import).filter(Import.status.in_(ACTIVE)):
                if (str(self.root), imp.id) in RUNNING:
                    continue
                pages = imp.pages
                if pages:
                    for p in pages:
                        if p.ocr_status != "done":
                            p.ocr_status, p.ocr_error = "failed", "Interrupted when the app stopped"
                    imp.status = "review_ocr"
                    imp.error = None if any(p.ocr_status == "failed" for p in pages) else "Processing was interrupted. Retry to continue."
                else:
                    imp.status, imp.error = "failed", "Interrupted when the app stopped. Remove this import and upload the PDF again."
            db.commit()

    @property
    def name(self) -> str:
        return self.root.name

    def session(self) -> Session:
        return self.factory()

    def rel(self, p: Path) -> str:
        return p.resolve().relative_to(self.root).as_posix()

    def abs(self, rel: str) -> Path:
        p = (self.root / rel).resolve()
        if not p.is_relative_to(self.root):
            raise ValueError("Path is outside the vault")
        return p

    def new_folder_name(self, filename: str) -> str:
        slug = re.sub(r"[^a-z0-9]+", "-", Path(filename).stem.lower()).strip("-")[:40] or "import"
        return f"{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:4]}-{slug}"

    def close(self) -> None:
        self.engine.dispose()


def initialize(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    (path / META).mkdir(exist_ok=True)
    for d in SUBDIRS:
        (path / d).mkdir(exist_ok=True)
    manifest = path / META / "vault.json"
    if not manifest.exists():
        manifest.write_text(
            json.dumps({"app": "journal-central", "version": 1, "id": str(uuid.uuid4()), "created": datetime.now().isoformat(timespec="seconds")}, indent=2)
        )


class VaultManager:
    def __init__(self):
        self.current: Vault | None = None
        self._loaded = False

    @property
    def _file(self) -> Path:
        return settings.config_dir / "app.json"

    def _read(self) -> dict:
        try:
            return json.loads(self._file.read_text())
        except (OSError, ValueError):
            return {}

    def _write(self, data: dict) -> None:
        settings.config_dir.mkdir(parents=True, exist_ok=True)
        self._file.write_text(json.dumps(data, indent=2))

    def get(self) -> Vault | None:
        if not self._loaded:
            self._loaded = True
            last = self._read().get("current")
            if last and is_vault(Path(last)):
                self.current = Vault(Path(last))
        return self.current

    def recent(self) -> list[dict]:
        out = []
        for p in self._read().get("recent", []):
            out.append({"path": p, "name": Path(p).name, "exists": is_vault(Path(p))})
        return out

    def open(self, path: str, create: bool = False) -> Vault:
        root = Path(path).expanduser()
        if not root.is_absolute():
            raise ValueError("Use a full folder path, like /home/you/Journal")
        if not is_vault(root):
            if not create:
                raise NotAVault()
            initialize(root)
        if self.current:
            self.current.close()
        self.current = Vault(root)
        self._loaded = True
        data = self._read()
        recent = [p for p in data.get("recent", []) if p != str(self.current.root)]
        self._write({"current": str(self.current.root), "recent": [str(self.current.root), *recent][:8]})
        return self.current

    def close(self) -> None:
        if self.current:
            self.current.close()
        self.current = None
        self._loaded = True
        self._write({**self._read(), "current": None})


manager = VaultManager()


def get_vault() -> Vault:
    v = manager.get()
    if not v:
        raise HTTPException(409, "no_vault")
    return v


def get_db(vault: Vault = Depends(get_vault)):
    with vault.session() as db:
        yield db

"""One-time import of the pre-vault database (data/journal.db) into a vault."""
import shutil
import sqlite3
from pathlib import Path

from ..config import settings
from ..vault import Vault
from .entries import Entry


def legacy_db() -> Path | None:
    p = settings.legacy_data_dir / "journal.db"
    return p if p.is_file() else None


def migrate(vault: Vault) -> int:
    db = legacy_db()
    if not db:
        return 0
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    copied: dict[int, tuple[str, int, str]] = {}
    n = 0
    try:
        existing = vault.store.dates()
        for row in con.execute("SELECT date, text, source_import_id, source_pages FROM entries"):
            if row["date"] in existing:
                continue
            e = Entry(date=row["date"], text=row["text"])
            iid = row["source_import_id"]
            if iid:
                if iid not in copied:
                    imp = con.execute("SELECT filename FROM imports WHERE id=?", (iid,)).fetchone()
                    pages = con.execute("SELECT page_no, image_path FROM pages WHERE import_id=? ORDER BY page_no", (iid,)).fetchall()
                    folder = f"scans/{vault.new_folder_name(imp['filename'] if imp else 'legacy')}"
                    for pg in pages:
                        src = Path(pg["image_path"])
                        if src.is_file():
                            dst = vault.abs(folder) / f"page_{pg['page_no']:04d}.png"
                            dst.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copyfile(src, dst)
                    copied[iid] = (folder, len(pages), imp["filename"] if imp else "")
                folder, count, name = copied[iid]
                e.source, e.import_name, e.scan_dir, e.scan_pages = "scan", name, folder, count
                e.pages = [int(p) for p in str(row["source_pages"] or "").split(",") if p.strip().isdigit()]
            vault.store.save(e)
            n += 1
    finally:
        con.close()
    return n

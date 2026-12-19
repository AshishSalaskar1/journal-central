from sqlalchemy.orm import Session

from ..models import Import
from .entries import Entry, EntryStore


def mark_conflicts(imp: Import, existing: set[str]) -> None:
    seen: set[str] = set()
    for d in imp.drafts:
        flags = [f for f in d.flags.split(",") if f and f != "duplicate_in_import"]
        d.conflict = False
        if d.date:
            if d.date in existing:
                d.conflict = True
                d.resolution = d.resolution or "skip"
            elif d.date in seen:
                flags.append("duplicate_in_import")
                d.resolution = d.resolution or "append"
            seen.add(d.date)
        d.flags = ",".join(flags)


def commit_import(db: Session, imp: Import, store: EntryStore) -> dict:
    result = {"created": [], "overwritten": [], "appended": [], "skipped": []}
    for d in imp.drafts:
        if d.resolution == "skip":
            result["skipped"].append(d.date or f"draft:{d.id}")
            continue
        if not d.date:
            raise ValueError(f"Draft {d.id} has no valid date; set a date or mark it skipped")
    for d in imp.drafts:
        if d.resolution == "skip":
            continue
        scan = {
            "source": "scan",
            "import_name": imp.filename,
            "scan_dir": imp.folder,
            "scan_pages": len(imp.pages),
            "pages": [d.start_page] if d.start_page else [],
        }
        existing = store.get(d.date)
        if existing is None:
            store.save(Entry(date=d.date, text=d.text, **scan))
            result["created"].append(d.date)
        elif d.resolution == "overwrite":
            existing.text = d.text
            for k, v in scan.items():
                setattr(existing, k, v)
            store.save(existing)
            result["overwritten"].append(d.date)
        elif d.resolution == "append":
            existing.text = f"{existing.text}\n\n{d.text}"
            if not existing.scan_dir:
                for k, v in scan.items():
                    setattr(existing, k, v)
            store.save(existing)
            result["appended"].append(d.date)
        else:
            result["skipped"].append(d.date)
    imp.status = "done"
    db.commit()
    return result

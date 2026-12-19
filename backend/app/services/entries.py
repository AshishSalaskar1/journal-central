"""Journal entries as Markdown files with YAML front matter, one per day.

The files are the source of truth, so a vault is plain text Obsidian can open too.
"""
import os
import re
import shutil
from dataclasses import dataclass, field
from datetime import date as _date
from datetime import datetime
from pathlib import Path

import yaml

NAME = re.compile(r"^\d{4}-\d{2}-\d{2}\.md$")


@dataclass
class Entry:
    date: str
    text: str
    source: str = "manual"  # manual | scan
    import_name: str | None = None
    scan_dir: str | None = None
    scan_pages: int = 0
    pages: list[int] = field(default_factory=list)
    created: str | None = None
    updated: str | None = None
    extra: dict = field(default_factory=dict)  # unknown keys, preserved on save


KNOWN = {"date", "source", "import", "scan_dir", "scan_pages", "pages", "created", "updated"}


def _iso(v) -> str | None:
    if v is None:
        return None
    return v.isoformat() if hasattr(v, "isoformat") else str(v)


def parse(date: str, raw: str, mtime: float) -> Entry:
    meta: dict = {}
    body = raw
    if raw.startswith("---\n"):
        end = raw.find("\n---", 4)
        if end != -1:
            try:
                loaded = yaml.safe_load(raw[4:end])
                meta = loaded if isinstance(loaded, dict) else {}
                body = raw[end + 4 :].lstrip("\n")
            except yaml.YAMLError:
                meta = {}
    pages = meta.get("pages") or []
    return Entry(
        date=date,
        text=body.rstrip("\n"),
        source=meta.get("source") or "manual",
        import_name=meta.get("import"),
        scan_dir=meta.get("scan_dir"),
        scan_pages=int(meta.get("scan_pages") or 0),
        pages=[int(p) for p in pages if str(p).isdigit()],
        created=_iso(meta.get("created")),
        updated=_iso(meta.get("updated")) or datetime.fromtimestamp(mtime).isoformat(timespec="seconds"),
        extra={k: v for k, v in meta.items() if k not in KNOWN},
    )


def _line(k: str, v) -> str:
    if isinstance(v, list) and all(isinstance(i, int) for i in v):
        return f"{k}: [{', '.join(map(str, v))}]"
    return yaml.safe_dump({k: v}, allow_unicode=True, sort_keys=False).rstrip()


def render(e: Entry) -> str:
    meta = {"source": e.source}
    if e.import_name:
        meta["import"] = e.import_name
    if e.scan_dir:
        meta["scan_dir"] = e.scan_dir
        meta["scan_pages"] = e.scan_pages
    if e.pages:
        meta["pages"] = e.pages
    meta["created"] = e.created
    meta["updated"] = e.updated
    meta.update(e.extra)
    head = "\n".join(_line(k, v) for k, v in meta.items() if v is not None)
    return f"---\ndate: {e.date}\n{head}\n---\n\n{e.text.rstrip()}\n"


def check_date(d: str) -> str:
    try:
        _date.fromisoformat(d)
    except ValueError:
        raise ValueError("Date must be YYYY-MM-DD")
    return d


class EntryStore:
    def __init__(self, root: Path):
        self.dir = root / "entries"
        self.trash = root / ".journal-central" / "trash"

    def _path(self, d: str) -> Path:
        return self.dir / f"{check_date(d)}.md"

    def get(self, d: str) -> Entry | None:
        p = self._path(d)
        if not p.is_file():
            return None
        return parse(d, p.read_text(encoding="utf-8"), p.stat().st_mtime)

    def dates(self) -> set[str]:
        if not self.dir.is_dir():
            return set()
        return {p.stem for p in self.dir.iterdir() if NAME.match(p.name)}

    def list(self, q: str | None = None, from_: str | None = None, to: str | None = None) -> list[Entry]:
        out = []
        needle = q.lower() if q else None
        for d in sorted(self.dates()):
            if (from_ and d < from_) or (to and d > to):
                continue
            e = self.get(d)
            if e and (not needle or needle in e.text.lower()):
                out.append(e)
        return out

    def save(self, e: Entry) -> Entry:
        now = datetime.now().isoformat(timespec="seconds")
        e.created = e.created or now
        e.updated = now
        self.dir.mkdir(parents=True, exist_ok=True)
        p = self._path(e.date)
        tmp = p.with_name(f".{p.name}.tmp")
        tmp.write_text(render(e), encoding="utf-8")
        os.replace(tmp, p)  # atomic, so a crash never leaves half an entry
        return e

    def update_text(self, d: str, text: str) -> Entry:
        e = self.get(d) or Entry(date=d)
        e.text = text
        return self.save(e)

    def delete(self, dates: list[str]) -> int:
        """Moves entries into the vault's trash folder rather than erasing them."""
        n = 0
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        for d in dates:
            p = self._path(d)
            if p.is_file():
                self.trash.mkdir(parents=True, exist_ok=True)
                shutil.move(str(p), self.trash / f"{d}-{stamp}.md")
                n += 1
        return n

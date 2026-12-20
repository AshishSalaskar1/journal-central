"""Voice notes stored as plain files in the vault's recordings/ folder.

Each recording is a group of files sharing one id (the stem):
  <id>.<ext>            the audio exactly as uploaded
  <id>.json             title, date and upload details
  <id>.raw.txt          the speech-to-text output, kept so a failed formatting step can be retried for free
  <id>.transcript.md    the formatted transcript
"""
import json
import re
import shutil
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import BinaryIO

from .entries import check_date

AUDIO_TYPES = {
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".flac": "audio/flac",
    ".webm": "audio/webm",
    ".weba": "audio/webm",
    ".amr": "audio/amr",
    ".3gp": "audio/3gpp",
    ".wma": "audio/x-ms-wma",
    ".aif": "audio/aiff",
    ".aiff": "audio/aiff",
    ".caf": "audio/x-caf",
    ".mp4": "audio/mp4",
}
ID = re.compile(r"^\d{4}-\d{2}-\d{2}-\d{6}-[0-9a-f]{4}(?:-[a-z0-9-]*)?$")
MAX_BYTES = 500 * 1024 * 1024


class RecordingError(Exception):
    pass


@dataclass
class Recording:
    id: str
    date: str
    title: str
    filename: str  # the name the file had when uploaded
    audio: str  # file name inside recordings/
    content_type: str
    size: int
    created: str
    transcript: str | None = None
    has_raw: bool = False
    transcript_source: str | None = None  # ai | upload


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", Path(name).stem.lower()).strip("-")[:40]


def _title_from(name: str) -> str:
    return re.sub(r"[_\-]+", " ", Path(name).stem).strip() or "Voice note"


class RecordingStore:
    def __init__(self, root: Path):
        self.dir = root / "recordings"
        self.trash = root / ".journal-central" / "trash" / "recordings"

    def _meta_path(self, rid: str) -> Path:
        if not ID.match(rid):
            raise RecordingError("Recording not found")
        return self.dir / f"{rid}.json"

    def _read(self, meta: Path) -> Recording | None:
        try:
            m = json.loads(meta.read_text(encoding="utf-8"))
            rid = meta.stem
            audio = self.dir / m["audio"]
            if not audio.is_file():
                return None
            t = self.dir / f"{rid}.transcript.md"
            return Recording(
                id=rid,
                date=m["date"],
                title=m.get("title") or _title_from(m.get("filename", "")),
                filename=m.get("filename", audio.name),
                audio=audio.name,
                content_type=m.get("content_type") or AUDIO_TYPES.get(audio.suffix.lower(), "application/octet-stream"),
                size=audio.stat().st_size,
                created=m.get("created", ""),
                transcript=t.read_text(encoding="utf-8").strip() if t.is_file() else None,
                has_raw=(self.dir / f"{rid}.raw.txt").is_file(),
                transcript_source=(m.get("transcript_source") or "ai") if t.is_file() else None,
            )
        except (OSError, ValueError, KeyError):
            return None

    def get(self, rid: str) -> Recording | None:
        return self._read(self._meta_path(rid))

    def audio_path(self, rec: Recording) -> Path:
        return self.dir / rec.audio

    def list(self, from_: str | None = None, to: str | None = None, q: str | None = None) -> list[Recording]:
        if not self.dir.is_dir():
            return []
        needle = q.lower() if q else None
        out = []
        for meta in sorted(self.dir.glob("*.json")):
            if not ID.match(meta.stem):
                continue
            rec = self._read(meta)
            if not rec or (from_ and rec.date < from_) or (to and rec.date > to):
                continue
            if needle and needle not in f"{rec.title}\n{rec.transcript or ''}".lower():
                continue
            out.append(rec)
        return sorted(out, key=lambda r: (r.date, r.created, r.id))

    def add(self, date: str, filename: str, src: BinaryIO, title: str | None = None) -> Recording:
        date = check_date(date)
        ext = Path(filename).suffix.lower()
        if ext not in AUDIO_TYPES:
            raise RecordingError("That file type is not supported. Use MP3, M4A, WAV, OGG, FLAC, AAC, WebM, AMR or similar.")
        now = datetime.now()
        rid = f"{date}-{now:%H%M%S}-{uuid.uuid4().hex[:4]}"
        if slug := _slug(filename):
            rid += f"-{slug}"
        self.dir.mkdir(parents=True, exist_ok=True)
        audio = self.dir / f"{rid}{ext}"
        try:
            with audio.open("wb") as f:
                shutil.copyfileobj(src, f)
            size = audio.stat().st_size
            if size == 0:
                raise RecordingError("That file is empty")
            if size > MAX_BYTES:
                raise RecordingError("That file is larger than 500 MB")
        except Exception:
            audio.unlink(missing_ok=True)
            raise
        meta = {
            "date": date,
            "title": (title or "").strip() or _title_from(filename),
            "filename": filename,
            "audio": audio.name,
            "content_type": AUDIO_TYPES[ext],
            "created": now.isoformat(timespec="seconds"),
        }
        (self.dir / f"{rid}.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        return self.get(rid)  # type: ignore[return-value]

    def save_raw(self, rid: str, text: str) -> None:
        self._write_text(self.dir / f"{rid}.raw.txt", text)

    def read_raw(self, rid: str) -> str | None:
        p = self.dir / f"{rid}.raw.txt"
        return p.read_text(encoding="utf-8") if p.is_file() else None

    def save_transcript(self, rid: str, text: str, source: str) -> None:
        self._write_text(self.dir / f"{rid}.transcript.md", text.rstrip() + "\n")
        meta = self.dir / f"{rid}.json"
        m = json.loads(meta.read_text(encoding="utf-8"))
        m["transcript_source"] = source
        self._write_text(meta, json.dumps(m, indent=2, ensure_ascii=False))

    @staticmethod
    def decode_transcript(data: bytes) -> str:
        if len(data) > 2 * 1024 * 1024:
            raise RecordingError("That transcript file is larger than 2 MB")
        try:
            text = data.decode("utf-8-sig").strip()
        except UnicodeDecodeError:
            raise RecordingError("The transcript must be a UTF-8 text file (.txt or .md)")
        if not text:
            raise RecordingError("The transcript file is empty")
        return text

    def delete_transcript(self, rid: str) -> None:
        for suffix in ("transcript.md", "raw.txt"):
            (self.dir / f"{rid}.{suffix}").unlink(missing_ok=True)

    def _write_text(self, p: Path, text: str) -> None:
        tmp = p.with_name(f".{p.name}.tmp")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(p)

    def delete(self, rid: str) -> bool:
        """Moves every file of the recording into the vault's trash folder."""
        self._meta_path(rid)
        files = [p for p in self.dir.glob(f"{rid}.*")] if self.dir.is_dir() else []
        if not files:
            return False
        self.trash.mkdir(parents=True, exist_ok=True)
        for p in files:
            shutil.move(str(p), self.trash / p.name)
        return True

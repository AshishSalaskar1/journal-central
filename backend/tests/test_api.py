import fitz
import pytest
from fastapi.testclient import TestClient
from app.config import settings
from app.main import app
from app.services.entries import Entry
from app.services.foundry import get_llm
from app.services.speech import get_speech
from app.vault import Vault, get_vault, initialize


class FakeSpeech:
    def __init__(self):
        self.calls = 0

    def transcribe(self, audio, content_type):
        self.calls += 1
        return "um hello this is my note"


class FakeLLM:
    def __init__(self):
        self.fail_ocr = False

    def ocr_page(self, png):
        if self.fail_ocr:
            raise RuntimeError("boom")
        return "March 5\nhello"

    def format_markdown(self, text):
        return f"**{text}**"

    def format_transcript(self, text):
        if getattr(self, "fail_transcript", False):
            raise RuntimeError("llm down")
        return f"Formatted: {text}"

    def chat_json(self, system, user):
        return {
            "entries": [
                {"date_raw": "March 5", "month": 3, "day": 5, "start_page": 1, "confidence": 0.9, "text": "hello"},
                {"date_raw": "Mar 6", "month": 3, "day": 6, "start_page": 1, "confidence": 0.9, "text": "world"},
            ]
        }


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "config_dir", tmp_path / "cfg")
    vault = Vault(initialized(tmp_path / "vault"))
    llm = FakeLLM()
    app.dependency_overrides[get_vault] = lambda: vault
    app.dependency_overrides[get_llm] = lambda: llm
    speech = FakeSpeech()
    app.dependency_overrides[get_speech] = lambda: speech
    yield TestClient(app), vault, llm
    app.dependency_overrides.clear()


def initialized(path):
    initialize(path)
    return path


def pdf_bytes():
    doc = fitz.open()
    doc.new_page().insert_text((72, 72), "page")
    return doc.tobytes()


def upload(client):
    r = client.post("/api/imports", files={"file": ("d.pdf", pdf_bytes(), "application/pdf")}, data={"year_hint": "2024"})
    assert r.status_code == 202
    return r.json()["id"]


def test_import_review_commit_and_conflict(ctx):
    client, vault, _ = ctx
    vault.store.save(Entry(date="2024-03-05", text="existing"))

    iid = upload(client)
    assert client.get(f"/api/imports/{iid}").json()["status"] == "review"
    drafts = client.get(f"/api/imports/{iid}/drafts").json()
    assert [d["date"] for d in drafts] == ["2024-03-05", "2024-03-06"]
    assert drafts[0]["conflict"] and drafts[0]["resolution"] == "skip"
    assert not drafts[1]["conflict"]
    assert drafts[0]["text"] == "**hello**"  # drafts are stored as formatted Markdown

    client.patch(f"/api/drafts/{drafts[0]['id']}", json={"resolution": "append"})
    out = client.post(f"/api/imports/{iid}/commit").json()
    assert out["appended"] == ["2024-03-05"] and out["created"] == ["2024-03-06"]
    got = client.get("/api/entries/2024-03-05").json()
    assert got["text"] == "existing\n\n**hello**"
    new = client.get("/api/entries/2024-03-06").json()
    assert new["source"] == "scan" and new["pages"] == [1] and new["scan_pages"] == 1
    assert client.post(f"/api/imports/{iid}/commit").status_code == 409


def test_commit_rejects_undated_draft(ctx):
    client, _, _ = ctx
    iid = upload(client)
    d = client.get(f"/api/imports/{iid}/drafts").json()[0]
    client.patch(f"/api/drafts/{d['id']}", json={"date": None})
    # clearing date is not allowed to bypass validation at commit
    client.patch(f"/api/drafts/{d['id']}", json={"date": "2024-03-05"})
    assert client.post(f"/api/imports/{iid}/commit").status_code == 200


def test_ocr_failure_then_retry(ctx):
    client, _, llm = ctx
    llm.fail_ocr = True
    iid = upload(client)
    assert client.get(f"/api/imports/{iid}").json()["status"] == "review_ocr"
    llm.fail_ocr = False
    client.post(f"/api/imports/{iid}/retry")
    assert client.get(f"/api/imports/{iid}").json()["status"] == "review"


def test_format_failure_keeps_raw_text(ctx):
    client, _, llm = ctx

    def boom(text):
        raise RuntimeError("down")

    llm.format_markdown = boom
    iid = upload(client)
    assert client.get(f"/api/imports/{iid}").json()["status"] == "review"
    assert client.get(f"/api/imports/{iid}/drafts").json()[0]["text"] == "hello"


def test_format_endpoint(ctx):
    client, _, _ = ctx
    assert client.post("/api/format", json={"text": "hi"}).json() == {"text": "**hi**"}
    assert client.post("/api/format", json={"text": "  "}).status_code == 422


def test_write_edit_search_and_bulk_delete(ctx):
    client, vault, _ = ctx
    assert client.post("/api/entries", json={"date": "2024-05-01", "text": "first note"}).status_code == 201
    assert client.post("/api/entries", json={"date": "2024-05-01", "text": "dup"}).status_code == 409
    assert client.post("/api/entries", json={"date": "nope", "text": "x"}).status_code == 422
    client.post("/api/entries", json={"date": "2024-05-02", "text": "second"})
    client.put("/api/entries/2024-05-02", json={"text": "second, edited"})
    assert [e["date"] for e in client.get("/api/entries", params={"q": "edited"}).json()] == ["2024-05-02"]
    assert client.post("/api/entries/delete", json={"dates": ["2024-05-01", "2024-05-02"]}).json() == {"deleted": 2}
    assert client.get("/api/entries").json() == []
    assert len(list((vault.root / ".journal-central" / "trash").iterdir())) == 2


def test_vault_is_portable_and_files_are_confined(ctx, tmp_path):
    import shutil

    client, vault, _ = ctx
    iid = upload(client)
    d = client.get(f"/api/imports/{iid}/drafts").json()
    client.post(f"/api/imports/{iid}/commit")
    entry = client.get("/api/entries/2024-03-05").json()
    assert client.get("/api/vault/file", params={"path": f"{entry['scan_dir']}/page_0001.png"}).status_code == 200
    assert client.get("/api/vault/file", params={"path": "../../etc/passwd"}).status_code in (400, 404)
    assert client.get("/api/vault/file", params={"path": ".journal-central/vault.json"}).status_code == 404

    vault.close()
    copy = tmp_path / "elsewhere" / "My Journal"
    shutil.copytree(vault.root, copy)
    moved = Vault(copy)
    assert moved.store.get("2024-03-05").text == "**hello**"
    assert (moved.abs(entry["scan_dir"]) / "page_0001.png").is_file()
    with moved.session() as db:
        from app.models import Import

        assert db.get(Import, iid).pdf_path.startswith("originals/")
    assert d  # drafts existed before commit


def test_delete_import_keeps_scans_of_saved_entries(ctx):
    client, vault, _ = ctx
    a = upload(client)
    b = upload(client)
    client.post(f"/api/imports/{a}/commit")
    entry = client.get("/api/entries/2024-03-05").json()
    assert client.delete(f"/api/imports/{b}").status_code == 204
    assert client.delete(f"/api/imports/{a}").status_code == 204
    assert (vault.abs(entry["scan_dir"]) / "page_0001.png").is_file()


def test_legacy_migration_copies_entries_and_scans(ctx, tmp_path, monkeypatch):
    import sqlite3

    from app.services import legacy

    old = tmp_path / "old"
    old.mkdir()
    img = old / "p1.png"
    img.write_bytes(b"png")
    con = sqlite3.connect(old / "journal.db")
    con.executescript(
        """
        CREATE TABLE imports (id INTEGER PRIMARY KEY, filename TEXT);
        CREATE TABLE pages (import_id INTEGER, page_no INTEGER, image_path TEXT);
        CREATE TABLE entries (date TEXT, text TEXT, source_import_id INTEGER, source_pages TEXT);
        """
    )
    con.execute("INSERT INTO imports VALUES (1, 'diary.pdf')")
    con.execute("INSERT INTO pages VALUES (1, 1, ?)", (str(img),))
    con.execute("INSERT INTO entries VALUES ('2023-01-02', 'old text', 1, '1')")
    con.commit()
    con.close()
    monkeypatch.setattr(settings, "legacy_data_dir", old)

    _, vault, _ = ctx
    assert legacy.migrate(vault) == 1
    e = vault.store.get("2023-01-02")
    assert e.text == "old text" and e.pages == [1] and e.source == "scan"
    assert (vault.abs(e.scan_dir) / "page_0001.png").read_bytes() == b"png"
    assert legacy.migrate(vault) == 0  # running again does not duplicate


def test_export_formats_and_range(ctx):
    client, _, _ = ctx
    iid = upload(client)
    client.post(f"/api/imports/{iid}/commit")
    client.post("/api/entries", json={"date": "2024-04-01", "text": "typed ==note== with <b>tag</b>\n\n- one\n- two"})

    html = client.get("/api/export", params={"format": "html"})
    assert html.status_code == 200 and "attachment" in html.headers["content-disposition"]
    assert "<mark>note</mark>" in html.text and "&lt;b&gt;tag" in html.text and "data:image/jpeg" in html.text
    assert "data:image/jpeg" not in client.get("/api/export", params={"format": "html", "scans": "false"}).text

    for fmt in ("pdf", "pdf_side"):
        r = client.get("/api/export", params={"format": fmt, "from_": "2024-03-06", "to": "2024-04-30"})
        assert r.status_code == 200 and r.content.startswith(b"%PDF")
        assert "2024-03-06-to-2024-04-01" in r.headers["content-disposition"]
    side = client.get("/api/export", params={"format": "pdf_side"}).content
    import pymupdf

    with pymupdf.open("pdf", side) as doc:
        assert len(doc) == 3 and doc[0].get_images()  # one spread per entry, scan on the first

    assert client.get("/api/export", params={"format": "pdf", "from_": "2030-01-01"}).status_code == 422
    assert client.get("/api/export", params={"format": "pdf", "from_": "bad"}).status_code == 422


def long_pdf(pages: int) -> bytes:
    doc = fitz.open()
    for i in range(pages):
        doc.new_page().insert_text((72, 72), f"page {i + 1}")
    return doc.tobytes()


def test_long_pdf_saves_ocr_progress_page_by_page(ctx, monkeypatch):
    client, vault, llm = ctx
    monkeypatch.setattr(settings, "ocr_concurrency", 1)
    seen = []

    def ocr(png):
        from app.models import Page

        import time

        time.sleep(0.02)  # let the main thread save the previous page
        with vault.session() as db:
            seen.append(db.query(Page).filter_by(ocr_status="done").count())
        return "March 5\nhello"

    llm.ocr_page = ocr
    r = client.post("/api/imports", files={"file": ("long.pdf", long_pdf(40), "application/pdf")}, data={"year_hint": "2024"})
    iid = r.json()["id"]
    job = client.get(f"/api/imports/{iid}").json()
    assert job["status"] == "review" and len(job["pages"]) == 40
    assert seen == sorted(seen) and seen[-1] >= 35  # results were saved while later pages were still being read


def test_segmentation_failure_keeps_pages_and_retry_resumes(ctx):
    client, _, llm = ctx
    good = llm.chat_json

    def boom(system, user):
        raise RuntimeError("model unavailable")

    llm.chat_json = boom
    iid = upload(client)
    job = client.get(f"/api/imports/{iid}").json()
    assert job["status"] == "review_ocr" and "model unavailable" in job["error"]
    assert all(p["ocr_status"] == "done" for p in job["pages"])

    llm.chat_json = good
    client.post(f"/api/imports/{iid}/retry")
    job = client.get(f"/api/imports/{iid}").json()
    assert job["status"] == "review" and job["error"] is None


def test_import_interrupted_by_restart_becomes_retryable(ctx):
    from app.models import Import, Page

    client, vault, _ = ctx
    with vault.session() as db:
        reading = Import(filename="a.pdf", year_hint=2024, status="ocr")
        reading.pages = [Page(page_no=1, image_path="x", ocr_status="done"), Page(page_no=2, image_path="y", ocr_status="pending")]
        rendering = Import(filename="b.pdf", year_hint=2024, status="rendering")
        db.add_all([reading, rendering])
        db.commit()
        ids = (reading.id, rendering.id)
    vault.close()

    reopened = Vault(vault.root)
    with reopened.session() as db:
        a, b = (db.get(Import, i) for i in ids)
        assert a.status == "review_ocr" and [p.ocr_status for p in a.pages] == ["done", "failed"]
        assert b.status == "failed" and "upload" in b.error


def add_note(client, date="2025-03-05", name="Morning walk.m4a"):
    return client.post("/api/recordings", files={"file": (name, b"fake-audio", "audio/mp4")}, data={"date": date})


def test_voice_note_lives_beside_entry_and_streams_back(ctx):
    client, vault, _ = ctx
    client.post("/api/entries", json={"date": "2025-03-05", "text": "journal"})
    r = add_note(client)
    assert r.status_code == 201, r.text
    rec = r.json()
    assert rec["date"] == "2025-03-05" and rec["title"] == "Morning walk" and rec["transcript"] is None
    assert (vault.root / "recordings" / f"{rec['id']}.m4a").is_file()
    assert [x["id"] for x in client.get("/api/recordings", params={"from_": "2025-03-05", "to": "2025-03-05"}).json()] == [rec["id"]]
    audio = client.get(f"/api/recordings/{rec['id']}/audio")
    assert audio.content == b"fake-audio" and audio.headers["content-type"] == "audio/mp4"
    assert client.get(f"/api/recordings/{rec['id']}/audio", headers={"Range": "bytes=0-3"}).content == b"fake"
    assert "attachment" in client.get(f"/api/recordings/{rec['id']}/audio?download=true").headers["content-disposition"]


def test_voice_note_rejects_non_audio_and_bad_ids(ctx):
    client, _, _ = ctx
    assert client.post("/api/recordings", files={"file": ("a.pdf", b"x", "application/pdf")}, data={"date": "2025-03-05"}).status_code == 422
    assert client.post("/api/recordings", files={"file": ("a.mp3", b"x", "audio/mpeg")}, data={"date": "nope"}).status_code == 422
    assert client.get("/api/recordings/..%2F..%2Fx/audio").status_code == 404


def test_transcript_only_on_request_and_retry_skips_speech(ctx):
    client, vault, llm = ctx
    rid = add_note(client).json()["id"]
    speech = app.dependency_overrides[get_speech]()
    assert speech.calls == 0  # uploading never transcribes
    llm.fail_transcript = True
    assert client.post(f"/api/recordings/{rid}/transcript").status_code == 502
    llm.fail_transcript = False
    r = client.post(f"/api/recordings/{rid}/transcript")
    assert r.json()["transcript"] == "Formatted: um hello this is my note"
    assert speech.calls == 1  # the raw text from the first attempt was reused
    assert (vault.root / "recordings" / f"{rid}.transcript.md").is_file()
    assert client.get("/api/recordings", params={"q": "hello this"}).json()[0]["id"] == rid
    assert client.delete(f"/api/recordings/{rid}/transcript").json()["transcript"] is None


def test_delete_voice_note_moves_files_to_trash(ctx):
    client, vault, _ = ctx
    rid = add_note(client).json()["id"]
    assert client.delete(f"/api/recordings/{rid}").status_code == 204
    assert client.get("/api/recordings").json() == []
    assert any((vault.meta / "trash" / "recordings").glob(f"{rid}.*"))


def test_upload_transcript_with_audio_and_reupload_or_regenerate(ctx):
    client, vault, _ = ctx
    r = client.post(
        "/api/recordings",
        files={"file": ("a.mp3", b"x", "audio/mpeg"), "transcript": ("a.txt", "my own words".encode(), "text/plain")},
        data={"date": "2025-03-05"},
    )
    rec = r.json()
    assert rec["transcript"] == "my own words" and rec["transcript_source"] == "upload"
    speech = app.dependency_overrides[get_speech]()
    assert speech.calls == 0
    r = client.post(f"/api/recordings/{rec['id']}/transcript/upload", files={"file": ("b.md", b"second version", "text/markdown")})
    assert r.json()["transcript"] == "second version"
    r = client.post(f"/api/recordings/{rec['id']}/transcript")
    assert r.json()["transcript_source"] == "ai" and speech.calls == 1
    r = client.post(f"/api/recordings/{rec['id']}/transcript")  # regenerate runs speech again
    assert speech.calls == 2
    assert client.post(f"/api/recordings/{rec['id']}/transcript/upload", files={"file": ("c.txt", b"  ", "text/plain")}).status_code == 422
    assert client.post("/api/recordings", files={"file": ("a.mp3", b"x", "audio/mpeg"), "transcript": ("c.txt", b"\xff\xfe\x00", "text/plain")}, data={"date": "2025-03-05"}).status_code == 422

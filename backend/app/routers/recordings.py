from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from ..schemas import RecordingOut
from ..services.entries import check_date
from ..services.foundry import LLM, get_llm
from ..services.recordings import Recording, RecordingError
from ..services.speech import Speech, SpeechError, get_speech
from ..vault import Vault, get_vault

router = APIRouter()


def _out(r: Recording) -> RecordingOut:
    return RecordingOut(
        id=r.id,
        date=r.date,
        title=r.title,
        filename=r.filename,
        content_type=r.content_type,
        size=r.size,
        created=r.created,
        transcript=r.transcript,
        has_raw=r.has_raw,
        transcript_source=r.transcript_source,
    )


def _get(vault: Vault, rid: str) -> Recording:
    try:
        rec = vault.recordings.get(rid)
    except RecordingError:
        rec = None
    if not rec:
        raise HTTPException(404, "Recording not found")
    return rec


@router.get("/recordings", response_model=list[RecordingOut])
def list_recordings(from_: str | None = None, to: str | None = None, q: str | None = None, vault: Vault = Depends(get_vault)):
    return [_out(r) for r in vault.recordings.list(from_, to, q)]


@router.post("/recordings", response_model=RecordingOut, status_code=201)
def upload_recording(
    file: UploadFile = File(...),
    date: str = Form(...),
    title: str | None = Form(None),
    transcript: UploadFile | None = File(None),
    vault: Vault = Depends(get_vault),
):
    try:
        check_date(date)
        text = vault.recordings.decode_transcript(transcript.file.read(2 * 1024 * 1024 + 1)) if transcript and transcript.filename else None
        rec = vault.recordings.add(date, file.filename or "recording", file.file, title)
        if text:
            vault.recordings.save_transcript(rec.id, text, "upload")
            rec = _get(vault, rec.id)
        return _out(rec)
    except (ValueError, RecordingError) as e:
        raise HTTPException(422, str(e))


@router.get("/recordings/{rid}/audio")
def recording_audio(rid: str, download: bool = False, vault: Vault = Depends(get_vault)):
    rec = _get(vault, rid)
    path = vault.recordings.audio_path(rec)
    # FileResponse serves byte ranges, which lets the player seek without downloading everything
    if download:
        return FileResponse(path, media_type=rec.content_type, filename=f"{rec.date} {Path(rec.filename).stem}{path.suffix}")
    return FileResponse(path, media_type=rec.content_type)


@router.delete("/recordings/{rid}", status_code=204)
def delete_recording(rid: str, vault: Vault = Depends(get_vault)):
    _get(vault, rid)
    vault.recordings.delete(rid)


@router.post("/recordings/{rid}/transcript", response_model=RecordingOut)
def make_transcript(rid: str, vault: Vault = Depends(get_vault), speech: Speech = Depends(get_speech), llm: LLM = Depends(get_llm)):
    """Runs only when the user asks for it. Replaces any earlier transcript."""
    rec = _get(vault, rid)
    store = vault.recordings
    if rec.transcript:
        store.delete_transcript(rid)  # regenerating means a fresh speech pass
    raw = store.read_raw(rid)
    if raw is None:
        try:
            raw = speech.transcribe(store.audio_path(rec), rec.content_type)
        except SpeechError as e:
            raise HTTPException(502, str(e))
        store.save_raw(rid, raw)
    try:
        formatted = llm.format_transcript(raw)
    except Exception as e:
        raise HTTPException(502, f"The audio was transcribed, but formatting failed: {e}. Try again; the speech step will not be repeated.")
    store.save_transcript(rid, formatted, "ai")
    return _out(_get(vault, rid))


@router.post("/recordings/{rid}/transcript/upload", response_model=RecordingOut)
def upload_transcript(rid: str, file: UploadFile = File(...), vault: Vault = Depends(get_vault)):
    """Stores the user's own transcript as-is. No AI is involved."""
    _get(vault, rid)
    try:
        text = vault.recordings.decode_transcript(file.file.read(2 * 1024 * 1024 + 1))
    except RecordingError as e:
        raise HTTPException(422, str(e))
    vault.recordings.delete_transcript(rid)
    vault.recordings.save_transcript(rid, text, "upload")
    return _out(_get(vault, rid))


@router.delete("/recordings/{rid}/transcript", response_model=RecordingOut)
def delete_transcript(rid: str, vault: Vault = Depends(get_vault)):
    _get(vault, rid)
    vault.recordings.delete_transcript(rid)
    return _out(_get(vault, rid))

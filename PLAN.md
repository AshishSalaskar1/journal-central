# Journal Central – Implementation Plan (for review)

> [!NOTE]
> These are the original design notes. The app has since moved entries out of SQLite into Markdown files inside a vault folder. See the README for the current storage layout. The Phase 2 ideas below still apply.

Scope: Phase 1 (PDF → dated entries → SQLite, duplicate detection). Phase 2 (RAG chat) is designed for, not built.

## 1. Decisions to confirm

| # | Decision | Recommendation | Alternative |
|---|----------|----------------|-------------|
| D1 | OCR engine | Vision LLM on Azure AI Foundry (e.g. GPT-4o / 4.1) | Azure Document Intelligence Read; local Tesseract/EasyOCR (poor on handwriting) |
| D2 | Entry splitting | Text-based: OCR all pages, then LLM segments by date | Per-page image splitting (breaks on overflow) |
| D3 | PDF rendering | PyMuPDF at ~200 DPI (no system deps) | pdf2image + poppler |
| D4 | Backend | FastAPI + SQLite (SQLAlchemy 2.x), Pydantic schemas | Flask |
| D5 | Frontend | React + Vite + TypeScript | CRA (deprecated) |
| D6 | Background work | FastAPI BackgroundTasks + job table polled by UI | Celery (overkill locally) |
| D7 | Year handling | User supplies default year at upload; LLM infers rollover (Dec→Jan) | Ask per entry |
| D8 | Duplicate policy | Unique date; on collision, user picks skip / overwrite / append | Auto-skip |
| D9 | Config/secrets | `.env` (gitignored): endpoint, key, deployment names | Managed identity |
| D10 | Review step | Mandatory review/edit screen before commit to `entries` | Auto-save |

Open questions:
1. Is one date ever written twice (two entries same day)? Default: merge by append.
2. Handwriting legibility/language(s)? Affects model choice.
3. Is the PDF's page order always chronological?
4. Keep original page images on disk? (Recommended yes, `data/pages/`.)

## 2. Architecture

```
React UI ──HTTP──> FastAPI ──> services/
                                 ├─ pdf.py        (render pages)
                                 ├─ ocr.py        (vision LLM per page)
                                 ├─ segment.py    (LLM: text → dated entries)
                                 ├─ importer.py   (dup check, commit)
                                 └─ foundry.py    (Azure client wrapper)
                              SQLite (data/journal.db) + data/pages/*.png
```

Repo layout:
```
backend/app/{main.py,config.py,db.py,models.py,schemas.py,routers/,services/}
backend/tests/
frontend/src/{pages,components,api}
data/            (gitignored)
.env.example
```

## 3. Data model (SQLite)

- `imports(id, filename, year_hint, status, created_at, error)` status: pending|ocr|segmenting|review|done|failed
- `pages(id, import_id, page_no, image_path, ocr_text, ocr_status)`
- `draft_entries(id, import_id, date, text, start_page, end_page, confidence, flags, conflict)` – review-stage rows
- `entries(id, date UNIQUE, text, source_import_id, source_pages, created_at, updated_at)` – final
- Phase 2 (reserved): `entry_meta(entry_id, mood, themes, summary)`, `entry_chunks(id, entry_id, text)`, `vec_chunks` (sqlite-vec), FTS5 table on `entries.text`.

## 4. Pipeline details

1. **Upload** `POST /imports` (PDF + year_hint) → creates import, returns id.
2. **Render** each page to PNG (PyMuPDF), store paths in `pages`.
3. **OCR** per page, concurrency 3–5, retries with backoff. Prompt: transcribe verbatim, preserve line breaks, mark illegible as `[?]`, don't summarize. Save to `pages.ocr_text`. Per-page failures don't fail the import; they can be retried.
4. **Segment**: concatenate text with `<<PAGE n>>` markers. LLM returns JSON (structured output / schema-enforced):
   `[{date_raw, date_iso, text, start_page, confidence}]`.
   - Handles formats like "Mar 5", "5th March", "5/3".
   - Year: from `year_hint`; increment on month rollover.
   - Text before the first date → attached to a `needs_review` draft (continuation from prior import).
   - Long PDFs: segment in windows of ~15 pages with 1 page overlap, then stitch.
5. **Conflict check**: compare each draft `date_iso` with `entries.date` → set `conflict=true`; also flag duplicate dates inside the same import and out-of-order dates.
6. **Review UI**: side-by-side page image and editable text/date; conflict resolution per entry (skip / overwrite / append); merge/split entry controls.
7. **Commit** `POST /imports/{id}/commit` → transaction upserting per chosen resolutions; response summarizes created/skipped/overwritten (this is the "tell the user" requirement).

## 5. API

- `POST /imports`, `GET /imports/{id}` (status + progress), `GET /imports/{id}/drafts`
- `PATCH /drafts/{id}`, `POST /imports/{id}/pages/{n}/retry-ocr`
- `POST /imports/{id}/commit`
- `GET /entries?from=&to=&q=`, `GET/PUT/DELETE /entries/{date}`
- `GET /pages/{id}/image`

## 6. Frontend screens

1. Upload (file, year hint) + progress bar
2. Review (drafts list, page viewer, conflict badges, commit)
3. Journal browser (calendar/list, search, edit)
4. Phase 2: Chat

## 7. Milestones

- **M0 Spike (½ day):** run 5–10 real scanned pages through OCR (vision LLM vs Doc Intelligence), compare accuracy and cost. Gate for D1.
- **M1 Backend skeleton:** config, DB models, Foundry client, health check.
- **M2 Pipeline:** render → OCR → segment, with CLI test on a sample PDF.
- **M3 Import API + dup detection + commit**, with tests (segmentation on fixtures with mocked LLM; date/year rollover logic; conflict resolution).
- **M4 Frontend:** upload, review, browser.
- **M5 Polish:** error handling, retries, README/run instructions.
- **Phase 2:** per-entry metadata extraction (mood/themes/summary) at commit, embeddings (Foundry `text-embedding-3-*`) into sqlite-vec + FTS5; chat uses tool calls: date-range SQL filter for "last week", hybrid retrieval for "when did I feel low", with citations to entry dates.

## 8. Risks & mitigations

- **OCR accuracy on handwriting** → M0 spike, review step, keep page images.
- **Ambiguous/missing dates or year** → year hint, confidence flags, editable dates.
- **Privacy** (diary sent to Azure) → verify Foundry data-retention settings; keep keys in `.env`.
- **Cost/latency on big PDFs** → page-level concurrency, caching OCR results, resumable jobs.
- **LLM JSON errors** → schema-constrained output, validation, one retry.
- **Model non-determinism** → temperature 0; store raw OCR text for reprocessing.

## 9. Out of scope (Phase 1)
Auth, deployment, multi-user, mobile, handwriting fine-tuning.

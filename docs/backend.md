# Backend technical documentation

The backend is a FastAPI service in [backend/app](../backend/app). It stores a journal as plain Markdown files in a vault folder and uses Azure OpenAI to turn scanned diary PDFs into dated, formatted entries. This document covers the backend only, with the most detail on the AI import pipeline.

## Architecture

![Backend components: Web UI, FastAPI routers, import pipeline, FoundryLLM, Azure OpenAI, index.db, vault files and export service](backend/backend-architecture.svg)

| Module                                                      | Responsibility                                                             |
|-------------------------------------------------------------|----------------------------------------------------------------------------|
| [main.py](../backend/app/main.py)                           | App factory, CORS for the Vite dev origin, router mounting under `/api`    |
| [config.py](../backend/app/config.py)                       | Settings loaded from `.env` with pydantic-settings                         |
| [vault.py](../backend/app/vault.py)                         | Vault lifecycle, per-vault SQLite engine, crash recovery, path confinement |
| [models.py](../backend/app/models.py)                       | SQLAlchemy tables: `Import`, `Page`, `DraftEntry`                          |
| [routers/imports.py](../backend/app/routers/imports.py)     | Upload, status, retry, draft editing, commit                               |
| [routers/entries.py](../backend/app/routers/entries.py)     | Entry CRUD, search, and the AI `POST /api/format` endpoint                 |
| [services/foundry.py](../backend/app/services/foundry.py)   | The only code that calls Azure OpenAI, plus all prompts                    |
| [services/pipeline.py](../backend/app/services/pipeline.py) | Import orchestration: render, OCR, segment, format                         |
| [services/segment.py](../backend/app/services/segment.py)   | Windowed segmentation and deterministic date resolution                    |
| [services/importer.py](../backend/app/services/importer.py) | Conflict detection and commit of reviewed drafts                           |
| [services/entries.py](../backend/app/services/entries.py)   | `EntryStore`: Markdown files with YAML front matter                        |
| [services/export.py](../backend/app/services/export.py)     | HTML and PDF export, no AI                                                 |

The routers never import the Azure client directly. They receive an object that satisfies the `LLM` protocol through FastAPI's `Depends(get_llm)`:

```python
class LLM(Protocol):
    def ocr_page(self, png: bytes) -> str: ...
    def format_markdown(self, text: str) -> str: ...
    def chat_json(self, system: str, user: str) -> dict: ...
```

[tests/test_api.py](../backend/tests/test_api.py) replaces `get_llm` with a `FakeLLM`, so the whole pipeline runs in tests without network access.

## Storage model

A vault is a self-contained folder. Everything inside uses vault-relative paths, so the folder can be copied or moved.

```text
<vault>/
  entries/2026-03-05.md        journal entries, the source of truth
  scans/<import>/page_0001.png rendered scan pages
  originals/<import>.pdf       uploaded PDFs
  .journal-central/
    vault.json                 manifest (app, version, id)
    index.db                   SQLite: imports, pages, drafts
    trash/                     deleted entries, moved not erased
```

* Entries are Markdown with YAML front matter (`source`, `import`, `scan_dir`, `scan_pages`, `pages`, `created`, `updated`). Unknown keys are preserved on save.
* Saves write a temporary file and call `os.replace`, so a crash never leaves a half-written entry.
* `index.db` only tracks import progress and drafts. It uses `journal_mode=DELETE` so no WAL side files appear in a folder that users copy.
* `Vault.abs()` rejects paths outside the vault. `GET /api/vault/file` additionally serves only `scans/` and `originals/`.
* The currently open vault is remembered in `~/.config/journal-central/app.json`, which never holds journal data.

## AI usage at a glance

| Step           | Method                          | Deployment                 | Input                            | Output                       |
|----------------|---------------------------------|----------------------------|----------------------------------|------------------------------|
| OCR            | `ocr_page`                      | `AZURE_OCR_DEPLOYMENT`     | One page PNG, `detail: "high"`   | Verbatim transcription text  |
| Segmentation   | `chat_json`                     | `AZURE_SEGMENT_DEPLOYMENT` | Up to 10 pages with page markers | JSON list of dated entries   |
| Formatting     | `format_markdown`               | `AZURE_SEGMENT_DEPLOYMENT` | One entry's text                 | Markdown with the same words |
| Tidy up (live) | `format_markdown` via `/format` | `AZURE_SEGMENT_DEPLOYMENT` | Text from the editor             | Markdown with the same words |

Both deployments default to `gpt-4o`. They must accept image input and JSON output. No other part of the backend uses a model. Date resolution, conflict detection, commit and export are deterministic code.

### Client setup

`FoundryLLM` builds an `openai.OpenAI` client against Azure's v1 endpoint:

* `base_url` is `<endpoint>/openai/v1/`. The configured endpoint may end in `/openai` or `/openai/v1`, both are stripped first, so either portal format works.
* No `api-version` query parameter is needed with the v1 API.
* `max_retries=5` uses the SDK's built-in backoff for rate limits and transient errors.
* Missing endpoint or key raises `RuntimeError` when `get_llm` is resolved, which means every route that depends on it (upload, retry, format) fails until `.env` is filled in.
* No temperature or token limits are set, so the deployment defaults apply.

## Import pipeline

![Workflow of the PDF import: upload, render, OCR, segment, resolve dates, format, drafts, review and commit, with failure branches](backend/ai-import-pipeline.svg)

### 1. Upload

`POST /api/imports` accepts only `.pdf` files. The router copies the upload to `originals/`, creates an `Import` row (`year_hint` defaults to the current year) and queues `pipeline.run_import` with FastAPI's `BackgroundTasks`. It returns `202` immediately. The client polls `GET /api/imports/{id}`.

### 2. Render

[pdf.py](../backend/app/services/pdf.py) renders each page with PyMuPDF at `RENDER_DPI` (default 200) to `scans/<import>/page_NNNN.png`. One `Page` row is created per image. These PNGs are also what the UI shows next to the text and what exports embed.

### 3. OCR

`ocr_pages` submits every page to a `ThreadPoolExecutor` with `OCR_CONCURRENCY` workers (default 4). Each worker sends the PNG as a base64 `image_url` with `detail: "high"` plus the OCR prompt. Rules in the prompt:

* Transcribe verbatim, preserve line breaks, keep dates exactly as written.
* Write `[?]` for illegible words. Never summarize, correct or comment.
* Wrap words in `==double equals==` only when the writer visibly emphasized them (hand underline, highlight, different ink). Close and reopen the markers on every line a phrase spans. Never mark text just because it seems important.
* Ignore printed ruled lines and boxes or ovals around the date or mood.

Each result is committed to the database as soon as its future completes. Progress is live in the UI, and a crash never loses pages that were already read. A page that raises an exception is stored as `ocr_status = "failed"` with the error text, and the other pages continue.

If any page failed, the import moves to `review_ocr` and stops. Otherwise it continues.

### 4. Segmentation

[segment.py](../backend/app/services/segment.py) splits the concatenated page text into daily entries. The model only extracts structure. It does not decide the year.

The system prompt asks for JSON in this shape:

```json
{"entries": [{"date_raw": "as written", "month": 3, "day": 5, "start_page": 1,
              "confidence": 0.9, "text": "verbatim entry text without the date line"}]}
```

Pages are joined as `<<PAGE n>>\n<text>`. Windows of `SEGMENT_WINDOW_PAGES` pages (default 10, minimum 2) are sent in order with `response_format={"type": "json_object"}`. Windows overlap by one page so an entry that spans a window boundary is seen whole:

* An entry that starts on the last page of a non-final window is skipped there, because the next window sees it with full context.
* In later windows, an undated fragment (`month` is null) that starts on the first page is skipped, because it was already joined to the previous entry.
* `_dedupe_overlap` drops an adjacent segment with identical month, day and text.

Text before the first date is returned with `month` and `day` null and later flagged `no_date`.

### 5. Date resolution

`resolve_dates` is plain Python and is covered by unit tests in [test_segment.py](../backend/tests/test_segment.py). It turns `(month, day)` into an ISO date using the import's `year_hint`:

* A month drop from November or December to January or February increments the year, then keeps it for later entries.
* `date()` failures (for example 31 April) produce `invalid_date`.
* A date earlier than the previous valid date produces `out_of_order`.

| Flag                  | Meaning                                        |
|-----------------------|------------------------------------------------|
| `no_date`             | The model returned no month or day             |
| `invalid_date`        | The month and day do not form a real date      |
| `out_of_order`        | Earlier than the previous dated entry          |
| `low_confidence`      | Model confidence is below 0.7                  |
| `illegible`           | The text contains `[?]`                        |
| `duplicate_in_import` | Another draft in this import has the same date |

Flags are stored comma-separated on the draft and shown in the review screen.

### 6. Formatting

Each resolved entry is sent to `format_markdown` concurrently (same `OCR_CONCURRENCY` pool size). The prompt allows layout and emphasis changes only:

* Join lines that were only wrapped by the page width.
* Turn arrow-led or bulleted thoughts into a list, one thought per bullet.
* Put a leading mood or rating line in bold on its own line, and bold short topic labels.
* Keep `==marks==` and `[?]` exactly. Never add highlights. No headings, commentary, code fences or date line.

`merge_marks` then repairs highlights split across lines (`==a== ==b==` becomes `==a b==`).

If a formatting call fails, `_format_one` logs it and keeps the raw transcription. One bad call never fails the import.

### 7. Drafts and conflicts

The pipeline replaces the import's `DraftEntry` rows (position, date, raw date, text, start page, confidence, flags) and calls `mark_conflicts` against the dates already in the vault:

| Situation                               | `conflict` | Default resolution |
|-----------------------------------------|------------|--------------------|
| Date already exists in the vault        | true       | `skip`             |
| Date repeats earlier in the same import | false      | `append`           |
| New date                                | false      | none (create)      |

The status becomes `review`. While in `review`, `PATCH /api/drafts/{id}` can change `date`, `text` and `resolution` (`skip`, `overwrite`, `append`). Changing the date clears `no_date` and `invalid_date` and re-runs conflict marking. `DELETE /api/drafts/{id}` removes a draft.

### 8. Commit

`POST /api/imports/{id}/commit` requires status `review`. It first checks that every draft that is not skipped has a valid date, and returns `422` before writing anything if not. Then, per draft:

| Resolution     | Result                                         |
|----------------|------------------------------------------------|
| none, no entry | Create `entries/<date>.md` with `source: scan` |
| `overwrite`    | Replace the text and scan metadata             |
| `append`       | Add `\n\n<text>` to the existing entry         |
| `skip`         | Do nothing                                     |

The response lists `created`, `overwritten`, `appended` and `skipped` dates. The import becomes `done`. Created entries record the source PDF name, scan folder, page count and start page so the UI can show the original page beside the text.

### Live "Tidy up" formatting

`POST /api/format` runs the same `format_markdown` call on text from the editor, outside any import. Empty text returns `422`. Any model error returns `502` with the message, and nothing is saved until the user saves the entry.

## Import status and failure handling

![Lifecycle of an import status: rendering, OCR, segmenting, formatting, review and done, with Needs retry and Failed exits](backend/import-lifecycle.svg)

| Status       | Meaning                                            |
|--------------|----------------------------------------------------|
| `pending`    | Row created, background task queued                |
| `rendering`  | PDF is being rendered to PNGs                      |
| `ocr`        | Pages are being transcribed                        |
| `segmenting` | The model is splitting text into entries           |
| `formatting` | Entries are being formatted                        |
| `review`     | Drafts are ready for the user                      |
| `review_ocr` | Stopped with pages kept, waiting for Retry         |
| `done`       | Drafts committed to entries                        |
| `failed`     | Stopped before any page existed, nothing to resume |

Recovery rules, all in [pipeline.py](../backend/app/services/pipeline.py) and [vault.py](../backend/app/vault.py):

* Each page's OCR result is saved on arrival, so partial progress is never lost.
* After any exception, `_fail` keeps the OCR text when every page was read and sets `review_ocr`. Without pages it sets `failed`. The error text is stored on the import.
* `POST /api/imports/{id}/retry` is allowed only in `review_ocr` (otherwise `409`). It reruns the pipeline with `only_failed=True`: OCR repeats only for pages not marked `done`, then segmentation and formatting run on the full text. The same `Import` row is reused.
* `RUNNING` is an in-process set of `(vault root, import id)` pairs. When a vault opens, any import still in an active status that is not in `RUNNING` was interrupted by a restart. With pages it becomes `review_ocr` and unread pages are marked failed with "Interrupted when the app stopped". Without pages it becomes `failed`.
* `DELETE /api/imports/{id}` returns `409` while the import is active. For uncommitted imports it removes the scan folder and PDF. For committed imports it keeps them, because saved entries point at those scans.

## Configuration

Settings come from `.env` at the repository root. Variable names are the upper-case field names.

| Variable                   | Default  | Purpose                                                 |
|----------------------------|----------|---------------------------------------------------------|
| `AZURE_OPENAI_ENDPOINT`    | none     | Resource URL, with or without `/openai/v1`              |
| `AZURE_OPENAI_API_KEY`     | none     | API key for the resource                                |
| `AZURE_OCR_DEPLOYMENT`     | `gpt-4o` | Vision deployment for page OCR                          |
| `AZURE_SEGMENT_DEPLOYMENT` | `gpt-4o` | JSON-capable deployment for segmentation and formatting |
| `RENDER_DPI`               | 200      | Page image resolution                                   |
| `OCR_CONCURRENCY`          | 4        | Parallel OCR calls and parallel formatting calls        |
| `SEGMENT_WINDOW_PAGES`     | 10       | Pages per segmentation request                          |

Throughput is bounded by `OCR_CONCURRENCY` and your Azure quota. Raise it with quota headroom, or lower `RENDER_DPI` to reduce image size per request.

## Data handling

* Page images and entry text are sent only to the configured Azure OpenAI deployment, during import and live formatting.
* Nothing is sent to other services. Export, search, storage and date logic run locally.
* The model output is never written to the vault directly. Drafts are reviewed by the user, and commit is an explicit step.

## Design notes and limits

* Prompts require verbatim output, but no code compares model text with the source. Review is the safeguard, and flags (`low_confidence`, `illegible`, `out_of_order`) direct attention to likely errors.
* Segmentation windows run one after another, and the overlap rules compare each window with the segments already collected.
* The background task runs in the API process. A restart stops it, and the recovery rules above make the import resumable.
* `PagePatch` exists in [schemas.py](../backend/app/schemas.py), but no route currently edits OCR text.

## Testing

```text
make test
```

Backend tests run with `FakeLLM`, so no Azure credentials are needed:

* [test_segment.py](../backend/tests/test_segment.py): year rollover, flags, window overlap without duplicates, highlight merging.
* [test_api.py](../backend/tests/test_api.py): import to commit with conflicts, undated draft rejection, OCR failure and retry, format failure keeping raw text, segmentation failure and resume, restart recovery, long PDFs saving progress per page, vault portability, export.

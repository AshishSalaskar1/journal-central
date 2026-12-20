# Journal Central

![Journal Central: your scanned diary, now a journal you own](docs/hero.png)

Journal Central turns scanned pages from a handwritten diary into a searchable journal. Upload a PDF, let a vision model read the handwriting, check the result against the original page, and save one Markdown file per day into a plain folder you control.

It runs on your own computer. The only data that leaves it are the page images and text sent to your Azure OpenAI deployment during import.

## What you can do

### Keep everything in one folder

The first time you open the app you choose a folder. That folder is your vault. Entries, scanned pages, and the PDFs you uploaded all live inside it, so you can copy it to another computer, point a fresh install at it, and carry on.

![Choosing a vault folder on first launch](docs/screenshots/vault-picker.png)

### Read your journal as ruled paper

Each day is a sheet with a margin line and a large date. Entries render as Markdown, so bullets, bold labels, and highlights show up the way you wrote them. Press `/` anywhere to search, and matches light up in place.

![Searching the journal for the word pottery](docs/screenshots/journal-search.png)

### See the original next to the text

Turn on **Show original** to put the scanned page beside every entry. Step through pages, or click the scan to enlarge it. Entries you typed in the app say so instead of showing a scan.

![A journal entry beside the handwritten page it came from](docs/screenshots/journal-original.png)

### Write and edit with a Markdown editor

**New entry** opens the editor for any date. Edit an existing entry the same way. The toolbar covers bold, italic, highlight, bullet and numbered lists, and headings, with Write and Preview tabs. Press `Enter` in a list to continue it, `Ctrl+B` or `Ctrl+I` for emphasis, and `Ctrl+Enter` to save.

**Tidy up** reformats an entry into bullets and bold labels without changing a single word, and **Undo tidy** brings the old text back.

![The Markdown editor with its formatting toolbar](docs/screenshots/editor.png)

### Select several entries and delete them

Switch on **Select**, click the entries you want, and delete them in one step. Deleted entries move to a trash folder inside the vault, so a mistake is recoverable.

![Two entries selected with the delete bar showing](docs/screenshots/select-delete.png)

### Import scanned PDFs

Drop a PDF on the Import page and enter the year of the first entry, because diary dates rarely include one. Each import shows where it is: reading handwriting, splitting into days, waiting for your review, or saved. Imports stay in the list after a refresh, and failed pages can be retried on their own.

![The import list showing imports at different stages](docs/screenshots/import.png)

### Review before anything is saved

The review screen puts every detected entry next to its scanned page. Dates are editable, unclear handwriting is flagged, and an entry that clashes with a day you already have asks what to do: keep the existing one, replace it, or add below it. Nothing reaches the journal until you press **Save to journal**.

![Reviewing imported entries with the scanned page on the right](docs/screenshots/review.png)

Highlights follow a strict rule. An entry is only highlighted where the writer underlined, highlighted, or colored the words on the page. The app never decides for itself what is important.

### Attach voice notes

On the Import page, switch to **Voice note** and drop an audio file (MP3, M4A, WAV, OGG, FLAC, AAC, WebM, AMR and more) with a date, or use **Voice note** on the Journal page. The file is copied into the vault's `recordings` folder with no processing, and shows up under that day's entry with a player and a download button.

**Get transcript** on a voice note sends the audio to Azure AI Speech, then has your Azure OpenAI deployment turn the text into a formatted transcript, saved next to the audio. It only runs when you click it. Set `AZURE_SPEECH_KEY` and either `AZURE_SPEECH_ENDPOINT` or `AZURE_SPEECH_REGION` in `.env` first.

### Export a range of days

Pick a date range, then choose a format.

| Format             | What you get                                                                       |
|--------------------|------------------------------------------------------------------------------------|
| PDF, text only     | Clean A4 pages with your entries, oldest first                                     |
| PDF with originals | One landscape page per entry, text on the left and the scan on the right           |
| Web page           | A single HTML file that looks like the Journal page, with scans and fonts built in |

![The export dialog with PDF with originals selected](docs/screenshots/export-dialog.png)

The PDF with originals keeps your highlights and puts each scan beside its text.

![A page of the exported PDF with the entry and its scan side by side](docs/screenshots/export-pdf.png)

The web page needs no app to open it. Exports are always light themed, so they print and share cleanly.

![The exported web page with Show original switched on](docs/screenshots/export-html.png)

### Light and dark

The app follows your system theme, and the switch at the bottom of the sidebar lets you pin light or dark.

![The journal in dark mode](docs/screenshots/journal-dark.png)

## Try it with demo data

The repository includes a small fake journal, so you can look around before importing anything of your own.

* `examples/demo-vault` is a ready-made vault with six entries and four scanned pages. Start the app, choose **Pick a folder**, and select this folder.
* `examples/sample-diary.pdf` is a fake four-page scanned diary. Upload it on the Import page to run the full import (needs the Azure setup below).

All names, dates, and handwriting in these files are invented.

## Get started

You need Python 3.11 or newer, Node.js 20.19 or newer (or 22.12 and up), and an Azure OpenAI resource with a vision-capable chat deployment (for example `gpt-4o`).

1. Install dependencies and create your `.env` file.

   ```bash
   make setup
   ```

2. Open `.env` and fill in your Azure details.

   ```bash
   AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com/
   AZURE_OPENAI_API_KEY=<your key>
   AZURE_OCR_DEPLOYMENT=gpt-4o
   AZURE_SEGMENT_DEPLOYMENT=gpt-4o
   ```

3. Start the backend and frontend together.

   ```bash
   make dev
   ```

4. Open <http://localhost:5173> and choose a vault folder.

`make help` lists the other targets. The backend serves on port 8000 and the frontend proxies `/api` to it.

> [!WARNING]
> The backend is built for one person on one computer. Its folder browser can list directories on the machine, so do not expose port 8000 to a network.

### Configuration

Settings come from `.env` in the repository root or from environment variables.

| Variable                   | Default  | Purpose                                                           |
|----------------------------|----------|-------------------------------------------------------------------|
| `AZURE_OPENAI_ENDPOINT`    | none     | Your resource URL, with or without a trailing `/openai/v1`        |
| `AZURE_OPENAI_API_KEY`     | none     | API key for the resource                                          |
| `AZURE_OCR_DEPLOYMENT`     | `gpt-4o` | Deployment that reads page images, so it must accept image input  |
| `AZURE_SEGMENT_DEPLOYMENT` | `gpt-4o` | Deployment that splits days and formats entries, with JSON output |
| `RENDER_DPI`               | `200`    | Resolution used to render PDF pages                               |
| `OCR_CONCURRENCY`          | `4`      | Pages read in parallel                                            |
| `SEGMENT_WINDOW_PAGES`     | `10`     | Pages sent per request when splitting days                        |

The `.env` file is ignored by git. Keep your key out of the repository.

## How an import works

```text
PDF  ->  render pages  ->  read handwriting  ->  split into days  ->  format as Markdown  ->  review  ->  save
         (200 dpi PNG)     (vision model)        (dates + year)       (bullets, bold)         (you)      (one .md per day)
```

1. Each PDF page is rendered to an image and stored in the vault.
2. A vision model transcribes every page. It marks a phrase only when the page shows the writer underlined, highlighted, or colored it.
3. A second pass splits the transcription into entries at each written date. The year you entered is applied, and December to January rollovers are handled.
4. Each entry is reflowed into Markdown. Wording never changes, and the writer's marks are kept as they are.
5. You review the drafts, fix dates, resolve clashes, and save.

If a step fails, the import keeps what it has. Pages that could not be read can be retried without redoing the rest.

### Long PDFs

Page images are read in parallel and each page is saved the moment it finishes, so the progress bar moves page by page. Splitting into days works in overlapping windows of 10 pages, so a 30 or 100 page PDF never goes to the model in one request. If the app stops mid-import, the import reappears with a **Retry** button and continues from the pages already read.

Expect roughly 20 to 60 seconds per page for a large vision model, divided by `OCR_CONCURRENCY`. Lower `RENDER_DPI` or raise `OCR_CONCURRENCY` if your Azure quota allows it.

## The vault format

```text
MyJournal/
  entries/
    2026-03-05.md              one Markdown file per day
  scans/
    20260310-1000-march-diary/
      page_0001.png            scanned pages
  originals/
    20260310-1000-march-diary.pdf
  .journal-central/
    vault.json                 marks the folder as a vault
    index.db                   import progress and drafts
    trash/                     deleted entries
```

An entry is a plain file with a short header, and the body is Markdown:

```markdown
---
date: 2026-03-05
source: scan
import: march-diary.pdf
scan_dir: scans/20260310-1000-march-diary
scan_pages: 4
pages: [3]
---

**Mood: 8/10**

- Presentation went really well. Priya said ==the demo was the clearest she has seen==.
- Celebrated with samosas and chai after work.
```

Every path inside the vault is relative, so the folder is portable. Because entries are ordinary Markdown, Obsidian and any text editor can open them. `==text==` marks a highlight.

The app remembers which vault you opened in `~/.config/journal-central/app.json`. That file holds no journal content.

## Privacy

* Entries, scans, and exports stay on your computer.
* During import and **Tidy up**, page images and entry text go to the Azure OpenAI deployment you configured, and nowhere else.
* Secrets live in `.env`, which is ignored by git. The repository ships only `.env.example`.

## Tech stack

| Area      | Choice                                                           |
|-----------|------------------------------------------------------------------|
| Backend   | Python, FastAPI, SQLAlchemy with SQLite for import state         |
| Documents | PyMuPDF for rendering PDFs and building exports, Python-Markdown |
| AI        | Azure OpenAI chat completions with image input                   |
| Frontend  | React 19, TypeScript, Vite, react-markdown                       |
| Storage   | Markdown files and image files in a vault folder                 |

## Project layout

```text
backend/
  app/
    routers/          vault, entries, imports, export endpoints
    services/         entry files, import pipeline, exports, Azure client
    export_assets/    fonts and styles embedded in the web page export
  tests/
frontend/
  src/                Journal, Import, Review, editor, export dialog
docs/                 hero image and screenshots
examples/             fake demo vault and sample scanned PDF
```

## Development

```bash
make test    # backend tests
make lint    # frontend lint
make build   # type-check and build the frontend
```

To run a second copy against a different backend port, start the backend with `--port 8001` and the frontend with `API_PORT=8001 npx vite --port 5174`.

## Roadmap

* Chat with your journal: summarize a week, or ask when you felt low, using retrieval over your entries.
* Search that understands meaning, not only matching words.

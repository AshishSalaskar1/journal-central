"""Builds journal exports: standalone HTML and PDF (text only, or text beside the scan)."""
import base64
import io
import re
from datetime import date as _date
from pathlib import Path

import markdown
import pymupdf

from ..vault import Vault
from .entries import Entry

ASSETS = Path(__file__).resolve().parent.parent / "export_assets"


def _day(e: Entry) -> _date:
    return _date.fromisoformat(e.date)


def long_date(e: Entry) -> str:
    d = _day(e)
    return f"{d:%A}, {d.day} {d:%B %Y}"


def short_date(d: str) -> str:
    x = _date.fromisoformat(d)
    return f"{x.day} {x:%b %Y}"


def md_html(text: str) -> str:
    # Entries are the user's own text; escape tags so a stray "<" cannot become markup.
    text = text.replace("<", "&lt;")
    text = re.sub(r"==([^=\n]+?)==", r"<mark>\1</mark>", text)
    return markdown.markdown(text, extensions=["sane_lists", "nl2br"])


class Scans:
    """Scan pages as JPEG bytes, shrunk so an export stays a reasonable size."""

    def __init__(self, vault: Vault, width: int):
        self.vault, self.width = vault, width
        self.cache: dict[tuple[str, int], bytes | None] = {}

    def page_of(self, e: Entry) -> int | None:
        return (e.pages[0] if e.pages else 1) if e.scan_dir else None

    def get(self, e: Entry) -> bytes | None:
        page = self.page_of(e)
        if page is None:
            return None
        key = (e.scan_dir, page)
        if key not in self.cache:
            self.cache[key] = self._load(e.scan_dir, page)
        return self.cache[key]

    def _load(self, scan_dir: str, page: int) -> bytes | None:
        try:
            path = self.vault.abs(f"{scan_dir}/page_{page:04d}.png")
            with pymupdf.open(path) as im:
                pg = im[0]
                z = self.width / pg.rect.width
                pix = pg.get_pixmap(matrix=pymupdf.Matrix(z, z), alpha=False)
            return pix.tobytes("jpeg", jpg_quality=75)
        except Exception:
            return None  # a missing scan should not block the whole export


def _fonts_css() -> str:
    def face(family: str, file: str, style: str = "normal") -> str:
        data = base64.b64encode((ASSETS / file).read_bytes()).decode()
        return (
            f"@font-face{{font-family:'{family}';font-style:{style};font-weight:200 900;"
            f"src:url(data:font/woff2;base64,{data}) format('woff2');}}"
        )

    return "".join(
        [
            face("Hanken Grotesk Variable", "hanken-grotesk.woff2"),
            face("Literata Variable", "literata.woff2"),
            face("Literata Variable", "literata-italic.woff2", "italic"),
        ]
    )


def build_html(entries: list[Entry], vault: Vault, include_scans: bool, from_: str, to: str) -> bytes:
    scans = Scans(vault, 1400)
    css = (ASSETS / "export.css").read_text().replace("/*FONTS*/", _fonts_css())
    newest_first = sorted(entries, key=lambda e: e.date, reverse=True)
    any_scan = include_scans and any(e.scan_dir for e in entries)

    body: list[str] = []
    month = None
    for e in newest_first:
        d = _day(e)
        if (d.year, d.month) != month:
            if month:
                body.append("</section>")
            month = (d.year, d.month)
            body.append(f'<section><h2 class="month">{d:%B}<span>{d.year}</span></h2>')
        src = ""
        if e.source == "scan" and e.pages:
            src = f'<span class="src">page {e.pages[0]}</span>'
        elif e.source == "manual":
            src = '<span class="src">written</span>'
        scan_html = ""
        has_scan = False
        if any_scan:
            img = scans.get(e)
            has_scan = True
            if img:
                b64 = base64.b64encode(img).decode()
                page = scans.page_of(e)
                scan_html = (
                    f'<figure class="scan"><figcaption>Page {page} of {max(e.scan_pages, page)}</figcaption>'
                    f'<img alt="Scan of page {page}" src="data:image/jpeg;base64,{b64}"></figure>'
                )
            else:
                scan_html = '<figure class="scan scan-none"><p>Written in Journal Central.</p><p class="muted">There is no scan for this entry.</p></figure>'
        body.append(
            f'<article class="entry{" has-scan" if has_scan else ""}">'
            f'<div class="gutter"><time datetime="{e.date}"><span class="day">{d.day}</span>'
            f'<span class="dow">{d:%a}</span></time>{src}</div>'
            f'<div class="sheet"><div class="md">{md_html(e.text)}</div></div>{scan_html}</article>'
        )
    if month:
        body.append("</section>")

    n = len(entries)
    toggle = (
        '<label class="switch"><input type="checkbox" id="orig"><span class="track" aria-hidden="true"></span>Show original</label>'
        if any_scan
        else ""
    )
    doc = (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f"<title>Journal, {short_date(from_)} to {short_date(to)}</title><style>{css}</style></head><body><main>"
        f'<header><div><h1>Journal</h1><p class="muted">{n} {"entry" if n == 1 else "entries"}, '
        f"{short_date(from_)} to {short_date(to)}</p></div>{toggle}</header>"
        f'{"".join(body)}<footer>Exported from Journal Central</footer></main></body></html>'
    )
    return doc.encode()


PDF_CSS = """
body { font-family: serif; font-size: 10.5pt; line-height: 1.55; color: #1a2240; }
h1 { font-family: sans-serif; font-size: 22pt; margin: 0 0 2pt 0; }
h2 { font-family: sans-serif; font-size: 13pt; margin: 0 0 6pt 0; color: #1a2240; }
p { margin: 0 0 7pt 0; }
ul, ol { margin: 0 0 7pt 0; }
li { margin: 0 0 2pt 0; }
mark { background-color: #ffe58a; }
.sub { font-family: sans-serif; font-size: 9.5pt; color: #6f7898; margin: 0 0 14pt 0; }
.entry { margin: 0 0 16pt 0; }
"""


def _footer(doc: pymupdf.Document) -> None:
    total = len(doc)
    for i, page in enumerate(doc, start=1):
        r = page.rect
        page.insert_text(
            (r.width / 2 - 14, r.height - 22), f"{i} / {total}", fontsize=8, fontname="helv", color=(0.45, 0.48, 0.6)
        )


def _flow(story: pymupdf.Story, writer: pymupdf.DocumentWriter, mediabox: pymupdf.Rect, where: pymupdf.Rect, pages: int) -> int:
    more = 1
    while more:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(dev)
        writer.end_page()
        pages += 1
    return pages


def build_pdf(entries: list[Entry], vault: Vault, side_by_side: bool, from_: str, to: str) -> bytes:
    entries = sorted(entries, key=lambda e: e.date)
    n = len(entries)
    sub = f"{n} {'entry' if n == 1 else 'entries'}, {short_date(from_)} to {short_date(to)}"
    buf = io.BytesIO()
    writer = pymupdf.DocumentWriter(buf)

    if not side_by_side:
        mb = pymupdf.paper_rect("a4")
        where = pymupdf.Rect(54, 54, mb.width - 54, mb.height - 54)
        parts = [f'<h1>Journal</h1><p class="sub">{sub}</p>']
        for e in entries:
            parts.append(f'<div class="entry"><h2>{long_date(e)}</h2>{md_html(e.text)}</div>')
        _flow(pymupdf.Story(html="".join(parts), user_css=PDF_CSS), writer, mb, where, 0)
        writer.close()
        doc = pymupdf.open("pdf", buf.getvalue())
    else:
        mb = pymupdf.paper_rect("a4-l")
        half = mb.width / 2
        where = pymupdf.Rect(42, 42, half - 16, mb.height - 52)
        starts: list[int] = []
        pages = 0
        for e in entries:
            starts.append(pages)
            head = f'<h2>{long_date(e)}</h2>'
            pages = _flow(pymupdf.Story(html=head + md_html(e.text), user_css=PDF_CSS), writer, mb, where, pages)
        writer.close()
        doc = pymupdf.open("pdf", buf.getvalue())
        scans = Scans(vault, 1600)
        right = pymupdf.Rect(half + 16, 42, mb.width - 42, mb.height - 66)
        for e, start in zip(entries, starts):
            page = doc[start]
            img = scans.get(e)
            if img:
                p = scans.page_of(e)
                page.insert_image(right, stream=img, keep_proportion=True)
                page.insert_text(
                    (right.x0, mb.height - 52),
                    f"Original, page {p} of {max(e.scan_pages, p)}",
                    fontsize=8,
                    fontname="helv",
                    color=(0.45, 0.48, 0.6),
                )
            else:
                page.insert_textbox(
                    right, "Written in Journal Central.\nThere is no scan for this entry.", fontsize=10, fontname="helv", color=(0.45, 0.48, 0.6), align=1
                )
    _footer(doc)
    out = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return out

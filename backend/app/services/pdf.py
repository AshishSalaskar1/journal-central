from pathlib import Path

import fitz


def render_pdf(pdf_path: Path, out_dir: Path, dpi: int) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    with fitz.open(pdf_path) as doc:
        for i, page in enumerate(doc, start=1):
            p = out_dir / f"page_{i:04d}.png"
            page.get_pixmap(dpi=dpi).save(p)
            paths.append(p)
    return paths

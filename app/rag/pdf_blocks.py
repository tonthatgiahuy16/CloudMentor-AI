"""Local PDF extraction. Coordinates use a top-left origin in PDF points."""

from io import BytesIO
from pathlib import Path
from subprocess import SubprocessError, run
from threading import Lock

import pdfplumber
from PIL import ImageDraw
from pdfplumber.utils.exceptions import MalformedPDFException, PdfminerException

from app.core.logger import logger


_OCR_SCRIPT = Path(__file__).resolve().parents[2] / "scripts/pdf-ocr/read.cjs"
# PDFium is not thread safe. Bound simultaneous raster and OCR memory too.
_ocr_lock = Lock()


class PDFTextError(ValueError):
    """A safe error message for the upload API and processing history."""


def _inside(char, box):
    left, top, right, bottom = box
    return (
        left <= (char["x0"] + char["x1"]) / 2 < right
        and top <= (char["top"] + char["bottom"]) / 2 < bottom
    )


def _native_blocks(page):
    cells = []
    for table in page.find_tables():
        if len(table.rows) < 2 or len(table.columns) < 2:
            continue
        for row, values in zip(table.rows, table.extract(), strict=True):
            fields = [
                f"C{index}: {' '.join(value.split())}"
                for index, value in enumerate(values, 1) if value and value.strip()
            ]
            if fields:
                yield row.bbox[1], row.bbox[0], " | ".join(fields) + " ;"
        cells.extend(table.cells)

    # Use the same half-open cell boundaries as pdfplumber.Table.extract.
    def outside_tables(obj):
        return obj["object_type"] != "char" or not any(
            _inside(obj, cell) for cell in cells
        )

    body = page.filter(outside_tables) if cells else page
    for line in body.extract_text_lines(return_chars=False):
        yield line["top"], line["x0"], line["text"]


def _recognize(page):
    # Up to 200 dpi, capped at 3000 pixels on the longer edge.
    if min(page.width, page.height) <= 0:
        raise PDFTextError(f"Invalid dimensions on PDF page {page.page_number}")
    scale = min(200 / 72, 3000 / max(page.width, page.height))
    with _ocr_lock:
        raster = page.to_image(resolution=72 * scale, force_mediabox=True)
        image = raster.original.convert("L")
        del raster
        draw = ImageDraw.Draw(image)
        x0, y0 = page.bbox[:2]
        # Hide selectable text, including existing OCR overlays, before reading images.
        for char in page.chars:
            if char["text"].strip():
                draw.rectangle((
                    (char["x0"] - x0) * scale, (char["top"] - y0) * scale,
                    (char["x1"] - x0) * scale, (char["bottom"] - y0) * scale,
                ), fill=255)
        buf = BytesIO()
        image.save(buf, "PNG")
        try:
            result = run(
                ["node", str(_OCR_SCRIPT)], input=buf.getvalue(),
                capture_output=True, check=True, timeout=45,
            )
        except (OSError, SubprocessError) as exc:
            raise PDFTextError(f"PDF OCR failed on page {page.page_number}") from exc

    lines = {}
    for record in result.stdout.decode("utf-8").splitlines():
        fields = record.split("\t", 11)
        if len(fields) != 12 or fields[0] != "5" or not fields[11].strip():
            continue
        key = tuple(fields[1:5])
        x, y = int(fields[6]), int(fields[7])
        lines.setdefault(key, (y0 + y / scale, x0 + x / scale, []))[2].append(fields[11])
    return [(y, x, " ".join(words)) for y, x, words in lines.values()]


def read_pdf_pages(source_data: bytes) -> list[str]:
    try:
        return _extract_pages(source_data)
    except (MalformedPDFException, PdfminerException) as exc:
        raise PDFTextError("PDF is damaged or password protected") from exc


def _extract_pages(source_data: bytes) -> list[str]:
    pages = []
    with pdfplumber.open(BytesIO(source_data), unicode_norm="NFC") as pdf:
        for original in pdf.pages:
            page = original.dedupe_chars()
            blocks = list(_native_blocks(page))
            # Ignore tiny decorative icons on text pages. Always inspect scans.
            has_image = any(
                image["width"] >= 36 and image["height"] >= 12
                for image in page.images
            )
            if has_image or (not blocks and (page.images or page.curves or page.lines)):
                extra = _recognize(page)
                if not extra:
                    logger.warning("PDF OCR returned no additional text on page %s", page.page_number)
                blocks.extend(extra)
            text = "\n".join(value for _, _, value in sorted(blocks)).strip()
            if not text:
                logger.warning("PDF page %s has no extracted text", page.page_number)
            pages.append(text)
            page.close()
            original.close()
    if not any(pages):
        raise PDFTextError("PDF contains no readable text")
    return pages

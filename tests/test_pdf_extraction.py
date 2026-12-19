from io import BytesIO
import shutil

import pytest
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject

from app.rag.loader import PDFLoader
from app.rag.pdf_blocks import PDFTextError


def _text(x, y, value):
    return f"BT /F1 12 Tf {x} {y} Td ({value}) Tj ET "


def _page(writer, content="", image=None):
    page = writer.add_blank_page(width=400, height=300)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    resources = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})
    })
    if image is not None:
        obj = DecodedStreamObject()
        obj.update({
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(image.width),
            NameObject("/Height"): NumberObject(image.height),
            NameObject("/ColorSpace"): NameObject("/DeviceGray"),
            NameObject("/BitsPerComponent"): NumberObject(8),
        })
        obj.set_data(image.tobytes())
        resources[NameObject("/XObject")] = DictionaryObject({
            NameObject("/I"): writer._add_object(obj)
        })
        content += "q 360 0 0 80 20 80 cm /I Do Q"
    page[NameObject("/Resources")] = resources
    stream = DecodedStreamObject()
    stream.set_data(content.encode())
    page[NameObject("/Contents")] = writer._add_object(stream)


def _load(writer):
    buf = BytesIO()
    writer.write(buf)
    return PDFLoader().load(
        buf.getvalue(), filename="lesson.pdf", document_id="doc-1", subject_id="subject-1",
    )


def test_table_keeps_columns_and_reading_order_without_duplicate_body_text():
    writer = PdfWriter()
    grid = "20 120 240 120 re S 140 120 m 140 240 l S 20 160 m 260 160 l S 20 200 m 260 200 l S "
    cells = [
        _text(30 + c * 120, 215 - r * 40, value)
        for r, row in enumerate([["Role", "Days"], ["Staff", "12"], ["Manager", "15"]])
        for c, value in enumerate(row)
    ]
    for order in (cells, cells[::2] + cells[1::2]):
        _page(writer, _text(20, 270, "Before") + grid + "".join(order) + _text(20, 40, "After"))
    _page(writer)
    first, second, blank = _load(writer)
    assert (first.page, second.page, blank.page) == (1, 2, 3)
    assert first.source == "lesson.pdf" and first.subject_id == "subject-1"
    assert first.document_id == "doc-1" and blank.text == ""
    assert first.text == second.text
    assert first.text.count("Staff") == 1
    assert first.text.index("Before") < first.text.index("Staff") < first.text.index("After")
    assert "Staff | C2: 12" in first.text and "Manager | C2: 15" in first.text


def test_unreadable_pdf_is_rejected():
    writer = PdfWriter()
    _page(writer)
    with pytest.raises(PDFTextError, match="no readable text"):
        _load(writer)


def test_ocr_error_does_not_publish_only_the_title(monkeypatch):
    writer = PdfWriter()
    _page(writer, _text(20, 250, "Title"), Image.new("L", (900, 200), 255))
    monkeypatch.setenv("PATH", "")
    with pytest.raises(PDFTextError, match="OCR failed on page 1"):
        _load(writer)


def test_real_vietnamese_ocr_on_image_only_and_mixed_pages():
    from app.rag.pdf_blocks import _OCR_SCRIPT

    if not shutil.which("node") or not (_OCR_SCRIPT.parent / "node_modules").exists():
        pytest.skip("Install the local OCR worker with npm ci --prefix scripts/pdf-ocr")
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 52)
    except OSError:
        font = ImageFont.truetype("arial.ttf", 52)
    image = Image.new("L", (900, 200), 255)
    ImageDraw.Draw(image).text((35, 60), "Ch\u00ednh s\u00e1ch ngh\u1ec9 ph\u00e9p 2026", font=font, fill=0)
    writer = PdfWriter()
    _page(writer, image=image)
    _page(writer, _text(35, 230, "Policy Title"), image=image)
    scan, mixed = _load(writer)
    for document in (scan, mixed):
        assert "ngh\u1ec9 ph\u00e9p 2026" in document.text.lower()
    assert mixed.text.count("Policy Title") == 1

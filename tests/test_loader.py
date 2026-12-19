
import pytest
from io import BytesIO
from docx import Document as WordDocument
from app.rag.loader import (
    DOCXLoader,
    PDFLoader,
    TextLoader,
)


def test_loader_rejects_non_pdf():
    with pytest.raises(
        ValueError,
        match="PDF",
    ):
        PDFLoader().load(
            b"not a PDF source",
            filename="lesson.txt",
            document_id="doc-1",
            subject_id="subject-1",
        )


def test_text_loader_preserves_exact_line_locations():
    source_data = (
        b"first line\r\n\r\nthird line\r\n"
    )

    documents = TextLoader().load(
        source_data,
        filename="lesson.txt",
        document_id="doc-1",
        subject_id="subject-1",
    )

    assert len(documents) == 1

    document = documents[0]

    assert document.document_id == "doc-1"
    assert document.subject_id == "subject-1"
    assert document.source == "lesson.txt"
    assert document.text == (
        "first line\n\nthird line"
    )
    assert document.page is None
    assert document.line_range == (1, 3)
    assert document.paragraph_range is None


def test_text_loader_rejects_non_txt():
    with pytest.raises(
        ValueError,
        match="TXT",
    ):
        TextLoader().load(
            b"not a text source",
            filename="lesson.pdf",
            document_id="doc-1",
            subject_id="subject-1",
        )


def test_text_loader_rejects_empty_content():
    with pytest.raises(
        ValueError,
        match="empty",
    ):
        TextLoader().load(
            b" \r\n\t\r\n",
            filename="empty.txt",
            document_id="doc-1",
            subject_id="subject-1",
        )


def test_text_loader_rejects_invalid_utf8():
    with pytest.raises(
        ValueError,
        match="valid UTF-8",
    ):
        TextLoader().load(
            b"\xff\xfe\xfa",
            filename="invalid.txt",
            document_id="doc-1",
            subject_id="subject-1",
        )


def test_docx_loader_preserves_exact_paragraph_locations():
    buffer = BytesIO()

    word_document = WordDocument()
    word_document.add_paragraph(
        "First paragraph"
    )
    word_document.add_paragraph("")
    word_document.add_paragraph(
        "Third paragraph"
    )
    word_document.save(buffer)

    documents = DOCXLoader().load(
        buffer.getvalue(),
        filename="lesson.docx",
        document_id="doc-1",
        subject_id="subject-1",
    )

    assert len(documents) == 1

    document = documents[0]

    assert document.document_id == "doc-1"
    assert document.subject_id == "subject-1"
    assert document.source == "lesson.docx"
    assert document.text == (
        "First paragraph\n"
        "\n"
        "Third paragraph"
    )
    assert document.page is None
    assert document.line_range is None
    assert document.paragraph_range == (
        1,
        3,
    )


def load_word(word):
    buffer = BytesIO()
    word.save(buffer)
    return DOCXLoader().load(
        buffer.getvalue(), filename="policy.docx",
        document_id="doc-1", subject_id="subject-1",
    )[0]


def test_docx_table_keeps_order_headers_empty_columns_and_chunk_locations():
    from docx.oxml import OxmlElement
    from app.pipeline.transform_pipeline import TransformPipeline
    from app.rag.chunker import TextChunker

    word = WordDocument()
    word.add_paragraph("Before")
    table = word.add_table(rows=2, cols=3)
    table.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
    for cell, value in zip(table.rows[0].cells, ["Policy", "Notes", "Days"]):
        cell.text = value
    table.cell(1, 0).text = "Leave"
    table.cell(1, 2).text = "12"
    word.add_paragraph("After")
    doc = load_word(word)
    assert doc.paragraph_range == (1, 4)
    first, header, row, last = doc.text.splitlines()
    assert (first, last) == ("Before", "After")
    assert "Policy" in header
    assert "Policy: Leave" in row and "Days: 12" in row
    cleaned = TransformPipeline().run([doc])
    chunks = TextChunker(split_paragraphs=True).split(cleaned)
    assert [(c.paragraph_range, c.text) for c in chunks if "Leave" in c.text] == [
        ((3, 3), row)
    ]


def test_docx_merged_cells_and_nested_tables():
    word = WordDocument()
    table = word.add_table(rows=2, cols=3)
    table.cell(0, 0).merge(table.cell(0, 1)).text = "Merged"
    table.cell(0, 2).merge(table.cell(1, 2)).text = "Vertical"
    cell = table.cell(1, 0)
    cell.text = "Before"
    cell.add_table(rows=1, cols=1).cell(0, 0).text = "Nested"
    cell.add_paragraph("After")
    text = load_word(word).text
    assert text.count("Merged") == text.count("Vertical") == 1
    assert text.index("Before") < text.index("Nested") < text.index("After")


def test_docx_empty_table_does_not_create_searchable_text():
    word = WordDocument()
    word.add_table(rows=2, cols=2)
    with pytest.raises(ValueError, match="DOCX file is empty"):
        load_word(word)


def test_docx_textbox_only_and_alternate_rendering_in_body_and_cell():
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls

    word = WordDocument()
    paragraph = word.add_paragraph()
    box = "<w:txbxContent><w:p><w:r><w:t>Exception</w:t></w:r></w:p></w:txbxContent>"
    legacy = f'<w:pict xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox>{box}</v:textbox></w:pict>'
    paragraph.add_run()._r.append(parse_xml(
        legacy.replace("<w:pict ", f'<w:pict {nsdecls("w")} ')
    ))
    assert load_word(word).text.count("Exception") == 1
    cell = word.add_table(rows=1, cols=1).cell(0, 0)
    p = cell.paragraphs[0]
    p.add_run("Before")
    p.add_run()._r.append(parse_xml(
        f'<mc:AlternateContent {nsdecls("w")} '
        'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
        'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        f'<mc:Choice Requires="wps"><w:drawing><wps:txbx>{box}</wps:txbx></w:drawing></mc:Choice>'
        f'<mc:Fallback>{legacy}</mc:Fallback></mc:AlternateContent>'
    ))
    p.add_run("After")
    text = load_word(word).text
    assert text.count("Exception") == 2
    assert text.index("Before") < text.rindex("Exception") < text.index("After")


def test_docx_loader_rejects_empty_document():
    buffer = BytesIO()
    WordDocument().save(buffer)

    with pytest.raises(
        ValueError,
        match="DOCX file is empty",
    ):
        DOCXLoader().load(
            buffer.getvalue(),
            filename="empty.docx",
            document_id="doc-1",
            subject_id="subject-1",
        )


def test_docx_loader_rejects_invalid_container():
    with pytest.raises(
        ValueError,
        match="DOCX file is not valid",
    ):
        DOCXLoader().load(
            b"not a valid DOCX package",
            filename="invalid.docx",
            document_id="doc-1",
            subject_id="subject-1",
        )


def test_docx_loader_normalizes_internal_line_breaks():
    buffer = BytesIO()
    word_document = WordDocument()

    first_paragraph = (
        word_document.add_paragraph(
            "First line"
        )
    )
    first_paragraph.add_run().add_break()
    first_paragraph.add_run(
        "same paragraph"
    )

    word_document.add_paragraph(
        "Second paragraph"
    )
    word_document.save(buffer)

    documents = DOCXLoader().load(
        buffer.getvalue(),
        filename="line-breaks.docx",
        document_id="doc-1",
        subject_id="subject-1",
    )

    assert documents[0].text == (
        "First line same paragraph\n"
        "Second paragraph"
    )
    assert (
        documents[0].paragraph_range
        == (1, 2)
    )

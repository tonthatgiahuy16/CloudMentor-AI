"""Extract Word body content in XML anchor order, one logical line per block."""

from itertools import count

from docx.oxml.ns import qn

_ALTERNATE = "{http://schemas.openxmlformats.org/markup-compatibility/2006}AlternateContent"
_WRAPPERS = {qn(name) for name in ("w:sdt", "w:sdtContent", "w:ins", "w:customXml")}
_SKIPPED = {qn(name) for name in ("w:del", "w:moveFrom", "w:sdtPr", "w:pPr", "w:rPr")}


def _children(parent):
    """Unwrap content controls and select just one Word drawing representation."""
    for child in parent:
        if child.tag == _ALTERNATE:
            # Word often writes both DrawingML and a legacy VML fallback.
            branches = list(child)
            branch = next(
                (b for b in branches if b.find(".//" + qn("w:txbxContent")) is not None),
                branches[0] if branches else None,
            )
            if branch is not None:
                yield from _children(branch)
        elif child.tag in _WRAPPERS:
            yield from _children(child)
        elif child.tag not in _SKIPPED:
            yield child


def _inline(node, numbers):
    for child in _children(node):
        if child.tag == qn("w:t"):
            yield child.text or ""
        elif child.tag in (qn("w:br"), qn("w:cr")):
            yield " "
        elif child.tag == qn("w:tab"):
            yield "\t"
        elif child.tag == qn("w:noBreakHyphen"):
            yield "‑"
        elif child.tag == qn("w:txbxContent"):
            text = " ; ".join(line for line in _blocks(child, numbers) if line.strip())
            if text:
                yield f" {text} "
        elif len(child):
            yield from _inline(child, numbers)


def _table(table, numbers):
    table_id = next(numbers)
    headers = {}
    rows = (child for child in _children(table) if child.tag == qn("w:tr"))
    for row_id, row in enumerate(rows, 1):
        flag = row.find(qn("w:trPr") + "/" + qn("w:tblHeader"))
        is_header = flag is not None and flag.get(qn("w:val")) not in ("0", "false", "off")
        before = row.find(qn("w:trPr") + "/" + qn("w:gridBefore"))
        column = 1 + (int(before.get(qn("w:val"), "0")) if before is not None else 0)
        fields = []
        # Physical cells occur once, even when Word spans several grid columns.
        for cell in _children(row):
            if cell.tag != qn("w:tc"):
                continue
            span = cell.find(qn("w:tcPr") + "/" + qn("w:gridSpan"))
            width = int(span.get(qn("w:val"), "1")) if span is not None else 1
            text = " ; ".join(line.strip() for line in _blocks(cell, numbers) if line.strip())
            if text:
                position = str(column) if width == 1 else f"{column}-{column + width - 1}"
                label = f"Cột {position}"
                # Bound the header text repeated in each independently indexed row.
                if is_header and width == 1 and len(text) <= 120:
                    headers[column] = text
                elif not is_header and width == 1 and column in headers:
                    label = headers[column]
                fields.append(f"{label}: {text}")
            column += width
        if fields:
            yield f"Bảng {table_id}, hàng {row_id} | " + " | ".join(fields)


def _blocks(container, numbers):
    for block in _children(container):
        if block.tag == qn("w:p"):
            text = "".join(_inline(block, numbers))
            yield text.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
        elif block.tag == qn("w:tbl"):
            yield from _table(block, numbers)


def body_paragraphs(document) -> list[str]:
    return list(_blocks(document.element.body, count(1)))

"""Kiểm tra gắn số trang cho đoạn đọc và bắt đầu đọc từ một trang (chạy: python -m pytest tests)."""

import re
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.extractor import (  # noqa: E402
    _finalize_sections, _split_by_markers, assign_pages, chunks_for_text, finalize_ocr_pages,
)
from app.main import _start_from_page  # noqa: E402


def _page(n: int, sentences: int = 40) -> str:
    # Mỗi trang có từ đánh dấu "Trang{n}" ở đầu mỗi câu để dò lại trang của từng đoạn.
    lines = [f"Trang{n} câu số {i} nói về việc đọc sách bằng giọng nói,\nvà xuống dòng giữa câu." for i in range(sentences)]
    return "\n".join(lines)


def _sections(pages):
    spans = _split_by_markers(pages, [(0, "Chương 1"), (3, "Chương 2")])
    return _finalize_sections(pages, spans, "trang")


def _visible(text: str) -> int:
    return len(re.sub(r"\s+", "", text))


def test_weights_match_text_after_cleaning():
    pages = [_page(n) for n in range(6)]
    for sec in _sections(pages):
        assert sum(w for _, w in sec["page_weights"]) == _visible(sec["text"])
        assert [p for p, _ in sec["page_weights"]] == list(range(sec["page_start"], sec["page_end"]))


def test_each_chunk_starts_on_its_page():
    pages = [_page(n) for n in range(6)]
    sec = _sections(pages)[1]  # trang 4-6
    chunks = chunks_for_text(sec["text"])["chunks"]
    assign_pages(chunks, sec["page_weights"])
    assert len(chunks) > 3
    for c in chunks:
        first_marker = int(re.search(r"Trang(\d+)", c["text"]).group(1))
        last_marker = int(re.findall(r"Trang(\d+)", c["text"])[-1])
        assert c["page"] == first_marker + 1
        assert c["page_end"] == last_marker + 1


def test_start_page_skips_earlier_chunks_across_sections():
    pages = [_page(n) for n in range(6)]
    secs = _sections(pages)
    text = "\n\n".join(s["text"] for s in secs)
    weights = [w for s in secs for w in s["page_weights"]]
    chunks = _start_from_page(chunks_for_text(text)["chunks"], weights, 5)
    assert chunks[0]["id"] == 0
    assert chunks[0]["page_end"] >= 5 and chunks[0]["page"] == 5
    assert "Trang4" in " ".join(c["text"] for c in chunks)
    assert all(c["page_end"] >= 5 for c in chunks)


def test_start_page_needs_pages_and_must_exist():
    chunks = chunks_for_text("Một câu. Hai câu.")["chunks"]
    with pytest.raises(HTTPException):
        _start_from_page(chunks, None, 2)
    weights = [[0, _visible("Một câu. Hai câu.")]]
    with pytest.raises(HTTPException):
        _start_from_page(chunks_for_text("Một câu. Hai câu.")["chunks"], weights, 3)
    assert _start_from_page(chunks_for_text("Một câu. Hai câu.")["chunks"], None, None)[0].get("page") is None


def test_ocr_pages_have_weights():
    text, weights = finalize_ocr_pages([_page(10), "", _page(12)], 10)
    assert [p for p, _ in weights] == [10, 11, 12]
    assert sum(w for _, w in weights) == _visible(text)


def test_real_pdf_pages(tmp_path):
    reportlab = pytest.importorskip("reportlab.pdfgen.canvas")
    from app.extractor import extract_document_sections
    pdf = tmp_path / "book.pdf"
    c = reportlab.Canvas(str(pdf))
    for n in range(8):
        y = 800
        c.drawString(40, y, "Header of the book")
        for i in range(30):
            y -= 24
            c.drawString(40, y, f"Page{n} sentence {i} talks about reading books aloud with a voice.")
        c.drawString(40, 30, str(n + 1))
        c.showPage()
    c.save()
    doc = extract_document_sections(pdf)
    sec = doc["sections"]
    text = "\n\n".join(s["text"] for s in sec)
    weights = [w for s in sec for w in s["page_weights"]]
    chunks = _start_from_page(chunks_for_text(text)["chunks"], weights, 6)
    first = int(re.search(r"Page(\d+)", chunks[0]["text"]).group(1))
    assert chunks[0]["page"] == 6
    assert first + 1 in (5, 6)
    # Đọc tiếp từ trang đã ghi lại cho ra đúng đoạn đó, không lùi về trước
    again = _start_from_page(chunks_for_text(text)["chunks"], weights, chunks[0]["page"])
    assert again[0]["text"] == chunks[0]["text"]


def test_api_start_page(tmp_path, monkeypatch):
    """/api/document rồi /api/player/init với start_page: đoạn đầu tiên trả về nằm ở trang đã chọn."""
    reportlab = pytest.importorskip("reportlab.pdfgen.canvas")
    from fastapi.testclient import TestClient
    from app import main
    monkeypatch.setattr(main, "is_configured", lambda: True)
    monkeypatch.setattr(main, "_schedule_chunk", lambda *a: None)  # không gọi Azure
    pdf = tmp_path / "sach.pdf"
    c = reportlab.Canvas(str(pdf))
    for n in range(10):
        for i in range(30):
            c.drawString(40, 790 - i * 24, f"Page{n} sentence {i} talks about reading books aloud with a voice.")
        c.showPage()
    c.save()
    client = TestClient(main.app)
    with pdf.open("rb") as f:
        doc = client.post("/api/document", files={"file": ("sach.pdf", f, "application/pdf")}).json()
    assert doc["total_pages"] == 10
    assert all("page_weights" not in s and "page_start" in s for s in doc["sections"])
    ids = ",".join(str(s["id"]) for s in doc["sections"])
    full = client.post("/api/player/init", data={"doc_id": doc["doc_id"], "section_ids": ids}).json()
    assert full["chunks"][0]["page"] == 1
    res = client.post("/api/player/init", data={"doc_id": doc["doc_id"], "section_ids": ids, "start_page": "7"}).json()
    assert res["chunks"][0]["page"] == 7 and res["chunks"][0]["id"] == 0
    assert len(res["chunks"]) < len(full["chunks"])
    pages = [ch["page"] for ch in res["chunks"]]
    assert pages == sorted(pages) and pages[-1] == 10

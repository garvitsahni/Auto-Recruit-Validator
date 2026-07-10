"""
app/services/pdf_extract.py
Extracts text from the uploaded JD/advertisement. Uses pdfplumber (matches your
requirements.txt) instead of PyMuPDF.

DOCX handling: your Dockerfile installs LibreOffice headless for DOCX -> PDF conversion
(per SKILL.md §3). If you need that path, convert first with the snippet at the bottom,
then feed the resulting PDF bytes into extract_pdf_text() as usual.
"""
import io
import os
import subprocess
import tempfile

import pdfplumber
import structlog

logger = structlog.get_logger()


def extract_pdf_text(file_bytes: bytes) -> str:
    text_parts = []
    with pdfplumber.open(io.BytesIO(file_bytes)) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text_parts.append(page_text)
    text = "\n".join(text_parts).strip()
    logger.info("pdf_text_extracted", pages=len(text_parts), chars=len(text))
    return text


def convert_docx_to_pdf_bytes(docx_bytes: bytes) -> bytes:
    """Uses the LibreOffice headless install from your Dockerfile to convert DOCX -> PDF.
    Call this first if the uploaded JD is a .docx, then pass the result to extract_pdf_text().
    """
    with tempfile.TemporaryDirectory() as tmp_dir:
        docx_path = os.path.join(tmp_dir, "input.docx")
        with open(docx_path, "wb") as f:
            f.write(docx_bytes)

        result = subprocess.run(
            [
                "libreoffice", "--headless", "--convert-to", "pdf",
                "--outdir", tmp_dir, docx_path,
            ],
            capture_output=True, timeout=60,
        )
        if result.returncode != 0:
            logger.error("docx_conversion_failed", stderr=result.stderr.decode(errors="ignore"))
            raise RuntimeError(f"DOCX to PDF conversion failed: {result.stderr.decode(errors='ignore')}")

        pdf_path = os.path.join(tmp_dir, "input.pdf")
        with open(pdf_path, "rb") as f:
            return f.read()

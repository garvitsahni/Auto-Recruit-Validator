"""
app/routers/jd.py
POST /api/jd/parse - upload the advertisement PDF, get back job title + structured criteria.
"""
import structlog
from fastapi import APIRouter, File, HTTPException, UploadFile

from app.models.schemas import Criterion, JDParseResponse
from app.services.jd_criteria import extract_judging_criteria
from app.services.pdf_extract import extract_pdf_text

router = APIRouter()
logger = structlog.get_logger()


@router.post("/parse", response_model=JDParseResponse)
async def parse_jd(file: UploadFile = File(...)):  # noqa: B008
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Please upload a PDF. Convert DOCX to PDF first "
                                  "(see convert_docx_to_pdf_bytes in pdf_extract.py).")

    file_bytes = await file.read()
    try:
        jd_text = extract_pdf_text(file_bytes)
        if not jd_text.strip():
            raise HTTPException(422, "Could not extract any text from this PDF (possibly scanned/image-only).")
        data = extract_judging_criteria(jd_text)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("jd_parse_failed", error=str(e))
        raise HTTPException(500, f"JD parsing failed: {e}") from e

    return JDParseResponse(
        job_title=data.get("job_title", ""),
        extracted_text_preview=jd_text[:1000],
        criteria=[Criterion(**c) for c in data.get("criteria", [])],
    )

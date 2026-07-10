"""
app/routers/evaluate.py
POST /api/evaluate - takes candidate profiles (already parsed by Node's excelImport.js)
+ criteria (from /api/jd/parse), returns per-candidate verdicts.
"""
import structlog
from fastapi import APIRouter, HTTPException

from app.models.schemas import EvaluateRequest, EvaluateResponse
from app.services.evaluator import evaluate_all

router = APIRouter()
logger = structlog.get_logger()


@router.post("/", response_model=EvaluateResponse)
def evaluate(payload: EvaluateRequest):
    if not payload.candidates:
        raise HTTPException(400, "No candidates provided.")
    if not payload.criteria:
        raise HTTPException(400, "No criteria provided — parse a JD first.")

    try:
        results = evaluate_all(
            [c.model_dump() for c in payload.candidates],
            [c.model_dump() for c in payload.criteria],
        )
    except Exception as e:
        logger.error("evaluation_failed", error=str(e))
        raise HTTPException(500, f"Evaluation failed: {e}") from e

    return EvaluateResponse(evaluated_count=len(results), results=results)

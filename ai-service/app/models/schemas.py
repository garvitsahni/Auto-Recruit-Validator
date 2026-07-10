"""
app/models/schemas.py
Request/response shapes for the two endpoints this service exposes.
The Node backend (excelImport.js) is responsible for turning the Excel export into
CandidateProfile objects before calling /api/evaluate — this service does NOT touch Excel.
"""
from pydantic import BaseModel, Field


class Criterion(BaseModel):
    column_name: str
    instruction: str


class JDParseResponse(BaseModel):
    job_title: str
    extracted_text_preview: str
    criteria: list[Criterion]


class CandidateProfile(BaseModel):
    """Matches the shape normalizeCandidateRow() in excelImport.js already produces —
    pass that object (or a text-flattened version of it) straight through from Node."""
    id: str
    name: str
    email: str = ""
    profile_text: str = Field(..., description="Flattened text summary of the candidate, "
                                                 "built on the Node side from the structured fields")


class EvaluateRequest(BaseModel):
    candidates: list[CandidateProfile]
    criteria: list[Criterion]


class CriterionResult(BaseModel):
    verdict: str
    evidence: str
    fuzzy_relevance: int = Field(0, description="0-100 fuzzy keyword overlap score, "
                                                  "cheap pre-LLM signal, not the final say")


class CandidateEvaluation(BaseModel):
    id: str
    name: str
    email: str = ""
    results: dict[str, CriterionResult]


class EvaluateResponse(BaseModel):
    evaluated_count: int
    results: list[CandidateEvaluation]

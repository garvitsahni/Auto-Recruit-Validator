"""
app/models/verdict.py
Data shapes for the Deterministic Verdict Engine (see app/verdict.py).

Per PRD: a candidate's eligibility verdict is computed from a checklist of hard/soft
rules, each with a pass/fail/unverified/missing/error status and — where a citation
back to the source document was required — whether that citation was independently
verified. This module only defines the shapes; the aggregation logic lives in
app/verdict.py so it can be unit tested in isolation (Phase 6 of the implementation
plan).

Verdict string values are kept in sync with the Node backend's VERDICT constant
(backend/src/config/constants.js) so both sides speak the same vocabulary.
"""
from enum import Enum

from pydantic import BaseModel


class RuleStatus(str, Enum):
    """Outcome of checking a single rule against a candidate's application."""
    PASSED = "passed"
    FAILED = "failed"
    UNVERIFIED = "unverified"
    MISSING_DOCUMENT = "missing_document"
    ERROR = "error"


class VerdictEnum(str, Enum):
    """Overall eligibility verdict for a candidate. Mirrors VERDICT in constants.js."""
    ELIGIBLE = "eligible"
    SEMI_ELIGIBLE = "semi_eligible"
    NOT_ELIGIBLE = "not_eligible"


class RuleResult(BaseModel):
    """The result of checking one eligibility rule (hard or soft) for a candidate."""
    rule: str
    rule_type: str  # "hard" or "soft"
    status: RuleStatus
    citation_verified: bool | None = None


class VerdictResult(BaseModel):
    """Aggregate output of compute_verdict()."""
    verdict: VerdictEnum
    summary: dict[str, int]

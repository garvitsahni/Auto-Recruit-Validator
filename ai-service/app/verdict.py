"""
app/verdict.py
Deterministic Verdict Engine.

Per implementation plan Phase 6:
  "Unit test this function exhaustively — every combination of pass/fail/unverified/missing
   across a small rule set. This function is small enough to have 100% branch coverage;
   there's no excuse not to."

This is pure arithmetic/logic — never an LLM call (see evaluator.py for the separate,
LLM-driven per-criterion "Match/Partial/No Match" scoring, which this module does not
touch). compute_verdict() aggregates a list of RuleResult objects — one per eligibility
rule checked against a candidate — into a single ELIGIBLE / SEMI_ELIGIBLE / NOT_ELIGIBLE
verdict plus a summary a recruiter can act on.

Precedence (highest to lowest):
  1. Any HARD rule that failed, is missing its required document, or errored while
     being checked -> NOT_ELIGIBLE. This overrides everything else, including
     unverified citations elsewhere — a hard fail is a hard fail.
  2. Any rule (hard or soft) whose status is UNVERIFIED, or whose citation could not
     be confirmed against the source document (citation_verified is False)
     -> SEMI_ELIGIBLE. A recruiter needs to look at it before it can be trusted.
  3. Otherwise -> ELIGIBLE.

Soft rules failing, erroring, or missing a document never block eligibility on their
own — they only ever affect the summary counts a recruiter sees.

An empty rule set is treated conservatively as NOT_ELIGIBLE: there is nothing to
confirm eligibility on, so we don't default to letting someone through.
"""
from app.models.verdict import RuleResult, RuleStatus, VerdictEnum, VerdictResult

# Statuses that represent a rule the candidate did not clear.
_FAIL_LIKE_STATUSES = {RuleStatus.FAILED, RuleStatus.MISSING_DOCUMENT, RuleStatus.ERROR}


def compute_verdict(rules: list[RuleResult]) -> VerdictResult:
    summary = {
        "total": len(rules),
        "hard_passed": 0,
        "hard_failed": 0,
        "soft_passed": 0,
        "soft_failed": 0,
        "unverified_citations": 0,
        "missing_documents": 0,
    }

    if not rules:
        return VerdictResult(verdict=VerdictEnum.NOT_ELIGIBLE, summary=summary)

    has_hard_fail = False
    has_semi_trigger = False

    for r in rules:
        is_hard = r.rule_type == "hard"
        is_fail_like = r.status in _FAIL_LIKE_STATUSES

        if is_hard:
            summary["hard_failed" if is_fail_like else "hard_passed"] += 1
        else:
            summary["soft_failed" if is_fail_like else "soft_passed"] += 1

        if r.status == RuleStatus.MISSING_DOCUMENT:
            summary["missing_documents"] += 1

        if r.citation_verified is False:
            summary["unverified_citations"] += 1

        if is_hard and is_fail_like:
            has_hard_fail = True

        if r.status == RuleStatus.UNVERIFIED or r.citation_verified is False:
            has_semi_trigger = True

    if has_hard_fail:
        verdict = VerdictEnum.NOT_ELIGIBLE
    elif has_semi_trigger:
        verdict = VerdictEnum.SEMI_ELIGIBLE
    else:
        verdict = VerdictEnum.ELIGIBLE

    return VerdictResult(verdict=verdict, summary=summary)

"""
app/services/evaluator.py
Evaluates each candidate against all criteria in ONE Gemini call per candidate
(N calls total, not N x M — keeps this fast within a time-boxed demo/run).
Attaches a fuzzy_relevance score per criterion as a cheap supporting signal.
Uses the new `google-genai` SDK (the old `google-generativeai` package is deprecated).
"""
import json
import re

import structlog
from google import genai

from app.config import settings
from app.services.fuzzy_match import relevance_score

logger = structlog.get_logger()
_client = genai.Client(api_key=settings.google_api_key)
MODEL_NAME = "gemini-2.5-flash"


def evaluate_candidate(candidate: dict, criteria: list[dict]) -> dict:
    criteria_block = "\n".join(
        f"{i + 1}. [{c['column_name']}] {c['instruction']}" for i, c in enumerate(criteria)
    )

    prompt = f"""You are screening a candidate against a job's eligibility/judging criteria.

CANDIDATE PROFILE:
---
{candidate['profile_text']}
---

CRITERIA TO EVALUATE:
{criteria_block}

For EACH criterion, decide a verdict: "Match", "Partial", "No Match", or "Not Enough Info".
Give one short evidence sentence (max 20 words) justifying the verdict from the profile.
If info is missing, say so plainly rather than guessing.

Respond with ONLY valid JSON, no markdown fences:
{{
  "results": {{
    "<column_name>": {{"verdict": "...", "evidence": "..."}}
  }}
}}
"""
    response = _client.models.generate_content(model=MODEL_NAME, contents=prompt)
    raw = re.sub(r"^```json\s*|\s*```$", "", response.text.strip(), flags=re.MULTILINE)

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        data = json.loads(match.group(0)) if match else {"results": {}}

    results = {}
    llm_results = data.get("results", {})
    for c in criteria:
        col = c["column_name"]
        r = llm_results.get(col, {"verdict": "Not Evaluated", "evidence": ""})
        results[col] = {
            "verdict": r.get("verdict", "Not Evaluated"),
            "evidence": r.get("evidence", ""),
            "fuzzy_relevance": relevance_score(c["instruction"], candidate["profile_text"]),
        }

    logger.info("candidate_evaluated", candidate_id=candidate["id"], criteria_count=len(criteria))

    return {
        "id": candidate["id"],
        "name": candidate["name"],
        "email": candidate.get("email", ""),
        "results": results,
    }


def evaluate_all(candidates: list[dict], criteria: list[dict]) -> list[dict]:
    return [evaluate_candidate(c, criteria) for c in candidates]

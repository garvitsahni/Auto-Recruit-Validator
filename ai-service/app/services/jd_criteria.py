"""
app/services/jd_criteria.py
Turns raw JD text into structured judging criteria using Gemini.
Uses the new `google-genai` SDK (the old `google-generativeai` package is deprecated).
"""
import json
import re
import time

import structlog
from google import genai
from google.genai import errors as genai_errors

from app.config import settings

logger = structlog.get_logger()
MODEL_NAME = "gemini-2.5-flash"
_MAX_RETRIES = 3
_RETRY_DELAY_SECONDS = 2.0


def _get_client():
    """Lazy-init Gemini client so missing API key surfaces at call time, not import time."""
    if not settings.google_api_key:
        raise ValueError("GOOGLE_API_KEY is required for JD criteria extraction")
    return genai.Client(api_key=settings.google_api_key)


def extract_judging_criteria(jd_text: str) -> dict:
    """Returns {"job_title": str, "criteria": [{"column_name": str, "instruction": str}, ...]}"""
    prompt = f"""You are helping an HR screening system turn a job advertisement into
structured evaluation criteria for scoring candidates.

JOB ADVERTISEMENT TEXT:
---
{jd_text[:12000]}
---

Extract:
1. The job title / post name.
2. A list of 5-10 judging criteria to evaluate each candidate against this posting.
   Each needs a short column_name (2-4 words, Excel-header friendly) and an instruction
   (one sentence telling an evaluator exactly what to check).

Cover: minimum education qualification, age eligibility, relevant experience, required
technical skills, category/reservation eligibility if mentioned, and other concrete
eligibility conditions stated in the text.

Respond with ONLY valid JSON, no markdown fences, no commentary:
{{
  "job_title": "...",
  "criteria": [{{"column_name": "...", "instruction": "..."}}]
}}
"""
    client = _get_client()
    for attempt in range(1, _MAX_RETRIES + 1):
        try:
            response = client.models.generate_content(model=MODEL_NAME, contents=prompt)
            break
        except genai_errors.APIError as e:
            if attempt < _MAX_RETRIES:
                logger.warning("gemini_api_retry", attempt=attempt, max_retries=_MAX_RETRIES, error=str(e))
                time.sleep(_RETRY_DELAY_SECONDS * attempt)
                continue
            raise RuntimeError(f"Gemini API unavailable after {_MAX_RETRIES} retries: {e}") from e
        except Exception as e:
            raise RuntimeError(f"Gemini API call failed: {e}") from e

    raw = re.sub(r"^```json\s*|\s*```$", "", response.text.strip(), flags=re.MULTILINE)

    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            logger.error("jd_criteria_parse_failed", raw=raw[:500])
            raise ValueError("Gemini did not return parseable JSON for JD criteria") from None
        data = json.loads(match.group(0))

    logger.info("jd_criteria_extracted", job_title=data.get("job_title"),
                criteria_count=len(data.get("criteria", [])))
    return data

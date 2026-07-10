"""
app/services/fuzzy_match.py
Cheap, dependency-light "retrieval" signal — fuzzy keyword overlap between a criterion's
instruction and a candidate's profile text. This is the lightweight stand-in for embedding
retrieval: fast, no model download, matches your existing fuzzywuzzy dependency.

It does NOT replace the LLM's judgement — it's attached to each result as a supporting
signal (and can be used to skip/flag very-low-relevance pairs before spending an LLM call,
if you want to optimize further later).
"""
from fuzzywuzzy import fuzz


def relevance_score(criterion_instruction: str, candidate_profile_text: str) -> int:
    """0-100. partial_ratio is more forgiving for short-instruction-vs-long-profile comparisons
    than a plain ratio() would be."""
    if not criterion_instruction or not candidate_profile_text:
        return 0
    return fuzz.partial_ratio(criterion_instruction.lower(), candidate_profile_text.lower())

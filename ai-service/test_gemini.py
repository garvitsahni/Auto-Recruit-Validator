"""
test_gemini.py
Standalone sanity check — run this BEFORE running the full pipeline, to confirm
your GEMINI_API_KEY actually works. Takes 5 seconds.

Run from your ai-service folder:
    python test_gemini.py
"""
import os
import sys

# Load .env manually so this works standalone
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

from google import genai

api_key = os.environ.get("GOOGLE_API_KEY", "")
if not api_key:
    print("❌ GOOGLE_API_KEY not found in environment / .env file.")
    sys.exit(1)

print(f"Using key ending in: ...{api_key[-6:]}")

client = genai.Client(api_key=api_key)

try:
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents="Reply with exactly one word: 'working'",
    )
    print("✅ Gemini responded:", response.text.strip())
except Exception as e:
    print("❌ Gemini call failed:", e)
    sys.exit(1)
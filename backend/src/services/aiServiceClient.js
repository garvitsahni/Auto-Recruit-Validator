/**
 * src/services/aiServiceClient.js
 * Talks to the Python ai-service (AI_SERVICE_URL, default http://localhost:8000).
 * Uses native Node 20+ FormData/Blob — no extra dependency needed for multipart upload.
 */
const axios = require('axios');

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const TIMEOUT = Number(process.env.AI_SERVICE_TIMEOUT || 30000);
const MAX_RETRIES = Number(process.env.AI_SERVICE_RETRIES || 3);

async function withRetry(fn, retries = MAX_RETRIES) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      // don't retry on 4xx (client errors) — only on network/5xx issues
      if (status && status < 500) {throw err;}
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }
  throw lastErr;
}

/**
 * Uploads the JD PDF buffer to the ai-service, gets back job_title + criteria.
 */
async function parseJD(fileBuffer, filename) {
  return withRetry(async () => {
    const form = new FormData();
    const blob = new Blob([fileBuffer], { type: 'application/pdf' });
    form.append('file', blob, filename);

    const res = await axios.post(`${AI_SERVICE_URL}/api/jd/parse`, form, {
      timeout: TIMEOUT,
    });
    return res.data; // { job_title, extracted_text_preview, criteria }
  });
}

/**
 * Sends candidate profiles + criteria to the ai-service, gets back verdicts.
 * candidates: array of { id, name, email, profile_text }
 * criteria: array of { column_name, instruction }
 */
async function evaluateCandidates(candidates, criteria) {
  return withRetry(async () => {
    const res = await axios.post(
      `${AI_SERVICE_URL}/api/evaluate/`,
      { candidates, criteria },
      { timeout: TIMEOUT * 4 } // evaluation loops N candidates server-side, give it more room
    );
    return res.data; // { evaluated_count, results }
  }, 1); // don't blindly retry a long-running evaluate call — safer to surface the error
}

module.exports = { parseJD, evaluateCandidates };

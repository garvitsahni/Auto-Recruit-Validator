/**
 * src/controllers/recruitmentController.js
 * Wires together: excelImport (Step 1) -> aiServiceClient JD parse (Step 2)
 * -> aiServiceClient evaluate -> excelExport (Step 3 download).
 *
 * Uses an in-memory session store (fine for a demo/internship deliverable — swap
 * for your Prisma models later if you need results to survive a server restart).
 */
const { v4: uuidv4 } = require('uuid');
const { parseExcelBuffer, buildProfileText } = require('../services/excelImport');
const { parseJD, evaluateCandidates } = require('../services/aiServiceClient');
const { buildResultsExcel } = require('../services/excelExport');

// sessionId -> { jobTitle, criteria, candidates, evaluations }
const SESSIONS = new Map();

/**
 * STEP 2: Upload Advertisement (JD)
 * POST /api/recruitment/jd   (multipart: file)
 */
async function uploadJD(req, res) {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Field name must be "file".' });
  }
  if (!req.file.originalname.toLowerCase().endsWith('.pdf')) {
    return res.status(400).json({ error: 'Please upload a PDF advertisement.' });
  }

  try {
    const aiResult = await parseJD(req.file.buffer, req.file.originalname);

    const sessionId = uuidv4();
    SESSIONS.set(sessionId, {
      jobTitle: aiResult.job_title,
      criteria: aiResult.criteria,
      candidates: [],
      evaluations: [],
    });

    return res.json({
      session_id: sessionId,
      job_title: aiResult.job_title,
      extracted_text_preview: aiResult.extracted_text_preview,
      criteria: aiResult.criteria,
    });
  } catch (err) {
    const detail = err.response?.data?.detail || err.message;
    return res.status(502).json({ error: `JD parsing via ai-service failed: ${detail}` });
  }
}

/**
 * Optional: let the recruiter edit criteria before evaluating
 * POST /api/recruitment/criteria   { session_id, criteria }
 */
function updateCriteria(req, res) {
  const { session_id, criteria } = req.body;
  const session = SESSIONS.get(session_id);
  if (!session) {return res.status(404).json({ error: 'Session not found.' });}

  session.criteria = criteria;
  return res.json({ ok: true, criteria: session.criteria });
}

/**
 * STEP 1: Upload Applications (Excel)
 * POST /api/recruitment/candidates?session_id=...   (multipart: file)
 */
async function uploadCandidates(req, res) {
  const { session_id } = req.query;
  const session = SESSIONS.get(session_id);
  if (!session) {return res.status(404).json({ error: 'Session not found. Upload a JD first.' });}

  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Field name must be "file".' });
  }

  try {
    // referencePrefix: pass '' to take all rows, or extract a job-reference-number
    // convention from your Prisma job record if you filter by posting number
    const { rows, failedRows, totalParsed } = await parseExcelBuffer(req.file.buffer, '');

    const candidates = rows.map((c) => ({
      id: c.id,
      name: c.name,
      email: c.email,
      profile_text: buildProfileText(c),
    }));

    session.candidates = candidates;

    return res.json({
      candidate_count: candidates.length,
      total_rows_in_file: totalParsed,
      failed_row_count: failedRows.length,
      candidates_preview: candidates.slice(0, 5).map((c) => ({ id: c.id, name: c.name, email: c.email })),
    });
  } catch (err) {
    return res.status(500).json({ error: `Could not parse candidate file: ${err.message}` });
  }
}

/**
 * STEP 3a: Run evaluation
 * POST /api/recruitment/evaluate   { session_id }
 */
async function evaluate(req, res) {
  const { session_id } = req.body;
  const session = SESSIONS.get(session_id);
  if (!session) {return res.status(404).json({ error: 'Session not found.' });}

  if (!session.candidates.length) {
    return res.status(400).json({ error: 'Upload candidates first (Step 1).' });
  }
  if (!session.criteria.length) {
    return res.status(400).json({ error: 'Upload and parse a JD first (Step 2).' });
  }

  try {
    const aiResult = await evaluateCandidates(session.candidates, session.criteria);
    session.evaluations = aiResult.results;

    return res.json({
      evaluated_count: aiResult.evaluated_count,
      results: aiResult.results,
    });
  } catch (err) {
    const detail = err.response?.data?.detail || err.message;
    return res.status(502).json({ error: `Evaluation via ai-service failed: ${detail}` });
  }
}

/**
 * STEP 3b: Download final Excel
 * GET /api/recruitment/export/:sessionId
 */
async function exportResults(req, res) {
  const { sessionId } = req.params;
  const session = SESSIONS.get(sessionId);
  if (!session) {return res.status(404).json({ error: 'Session not found.' });}

  if (!session.evaluations.length) {
    return res.status(400).json({ error: 'Run /evaluate first.' });
  }

  try {
    const buffer = await buildResultsExcel(session.evaluations, session.criteria);
    const filename = `evaluation_${(session.jobTitle || 'results').replace(/\s+/g, '_')}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    return res.status(500).json({ error: `Could not build export: ${err.message}` });
  }
}

/**
 * POST /api/recruitment/bulk-screen
 * All-in-one: upload Excel + job criteria → parse candidates → AI evaluate → store results.
 * Uses Server-Sent Events (SSE) to stream per-candidate progress back to the frontend.
 *
 * Query params:
 *   jobId - the job whose locked criteria to use
 * Body (multipart):
 *   file  - the candidate Excel/export file
 */
async function bulkScreen(req, res) {
  const { jobId } = req.query;
  if (!jobId) {
    return res.status(400).json({ error: 'jobId query param is required.' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Field name must be "file".' });
  }

  // Look up job + criteria from the database
  const { prisma } = require('../lib/prisma');

  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) {
    return res.status(404).json({ error: 'Job not found.' });
  }

  // Build criteria array from the job's locked checklist (requirements JSON)
  let criteria = [];
  if (Array.isArray(job.requirements)) {
    criteria = job.requirements.map((r) => ({
      column_name: r.category || r.rule_text?.slice(0, 50) || 'rule',
      instruction: r.rule_text || '',
    }));
  }

  if (criteria.length === 0) {
    return res.status(400).json({ error: 'Job has no locked criteria. Lock the checklist first.' });
  }

  // Parse candidates from Excel
  let candidates;
  let parsedRows; // keep full parsed rows for storing rich data later
  try {
    const { rows } = await parseExcelBuffer(req.file.buffer, '');
    parsedRows = rows;
    candidates = rows.map((c) => ({
      id: c.id,
      name: c.name,
      email: c.email,
      profile_text: buildProfileText(c),
    }));
  } catch (err) {
    return res.status(400).json({ error: `Could not parse candidate file: ${err.message}` });
  }

  if (candidates.length === 0) {
    return res.status(400).json({ error: 'No candidates found in the uploaded file.' });
  }

  // Set up SSE for progress streaming
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const sendEvent = (data) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const total = candidates.length;
  sendEvent({ type: 'start', total });

  // Evaluate in batches of 5 to avoid overwhelming the AI service
  const BATCH_SIZE = 5;
  const allResults = [];
  let processed = 0;

  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const batch = candidates.slice(i, i + BATCH_SIZE);
    try {
      const aiResult = await evaluateCandidates(batch, criteria);
      allResults.push(...aiResult.results);
      processed += batch.length;
      sendEvent({ type: 'progress', current: processed, total });
    } catch (err) {
      // On batch failure, mark those candidates as failed and continue
      for (const c of batch) {
        allResults.push({
          id: c.id,
          name: c.name,
          email: c.email,
          results: {},
          error: err.message,
        });
      }
      processed += batch.length;
      sendEvent({ type: 'progress', current: processed, total });
    }
  }

  // Store results as AiMatchResult records for each matching Application.
  // If the Excel import step (step 1 in the frontend) failed due to column format
  // mismatch, no Application records exist yet — create them on-the-fly.
  let storedCount = 0;
  for (const evalResult of allResults) {
    try {
      // Try to find the application by reference number (the candidate id from Excel)
      let app = await prisma.application.findUnique({
        where: { referenceNumber: evalResult.id },
      });

      // Create the Application if it doesn't exist yet (Excel import may have failed)
      if (!app && evalResult.id) {
        // Find the corresponding parsed row for rich data (education, experience, etc.)
        const rawRow = parsedRows.find((r) => r.id === evalResult.id);
        const formData = rawRow ? {
          experience_years: rawRow.experience?.length || 0,
          highest_degree: rawRow.education?.postGraduation?.course
            || rawRow.education?.graduation?.course
            || 'N/A',
          skills: (rawRow.technicalSkills || []).map((t) => t.name).filter(Boolean),
          education: rawRow.education?.graduation?.course || 'N/A',
          category: rawRow.category || '',
          age: rawRow.age || '',
        } : {};

        app = await prisma.application.create({
          data: {
            jobId,
            referenceNumber: evalResult.id,
            candidateName: evalResult.name || evalResult.id,
            candidateEmail: evalResult.email || '',
            parsedFormData: formData,
            referenceValidated: true,
            status: 'PENDING',
          },
        });
      }
      if (!app) {continue;}

      // Derive verdict from the AI results
      let verdict = 'semi_eligible';
      const resultEntries = Object.values(evalResult.results || {});
      if (resultEntries.length > 0) {
        const hasNoMatch = resultEntries.some(
          (r) => r.verdict === 'No Match'
        );
        const allMatch = resultEntries.every(
          (r) => r.verdict === 'Match'
        );
        if (hasNoMatch) {verdict = 'not_eligible';}
        else if (allMatch) {verdict = 'eligible';}
      }

      // Map AI results to the ruleResults format the frontend expects
      const ruleResults = Object.entries(evalResult.results || {}).map(
        ([key, val]) => ({
          rule: key,
          category: key.toLowerCase().includes('experience')
            ? 'experience'
            : key.toLowerCase().includes('skill')
              ? 'skills'
              : key.toLowerCase().includes('education') || key.toLowerCase().includes('degree')
                ? 'education'
                : 'custom',
          status: val.verdict === 'Match' ? 'passed' : val.verdict === 'No Match' ? 'failed' : 'unverified',
          value_found: val.evidence || '',
          quoted_text: val.evidence || '',
          page: 1,
        })
      );

      await prisma.aiMatchResult.create({
        data: {
          applicationId: app.id,
          verdict,
          ruleResults,
          checklistVersion: job.checklistVersion || 1,
        },
      });

      await prisma.application.update({
        where: { id: app.id },
        data: { status: 'EVALUATED' },
      });

      storedCount++;
    } catch (_storeErr) {
      // Ignore per-candidate storage errors — best effort
    }
  }

  sendEvent({
    type: 'done',
    evaluated_count: allResults.length,
    stored_count: storedCount,
    results: allResults,
  });

  res.end();
}

module.exports = {
  uploadJD,
  updateCriteria,
  uploadCandidates,
  evaluate,
  exportResults,
  bulkScreen,
};

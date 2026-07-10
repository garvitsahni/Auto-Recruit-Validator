'use strict';

const { logger } = require('../utils/logger');
const { ValidationError } = require('../utils/errors');

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

/**
 * POST /api/jobs/extract-jd
 *
 * Accepts a JD PDF upload, forwards it to the AI service /api/jd/parse,
 * then maps the returned criteria into structured fields the frontend
 * Criteria Editor can pre-fill.
 *
 * Phases:
 *  1. Forward PDF to AI service POST /api/jd/parse
 *  2. Map criteria[] → { title, skills, experience, education, location, customRules }
 *  3. Return the mapped object to the frontend
 */
async function extractFromJD(req, res, next) {
  try {
    if (!req.file) {
      throw new ValidationError('A PDF or DOCX file is required');
    }

    const buffer = req.file.buffer;
    const fileName = req.file.originalname;

    logger.info({ fileName, size: buffer.length }, 'JD extraction started');

    // ── Step 1: Forward PDF to AI Service /api/jd/parse ────────────────────
    let aiResponse;
    try {
      const form = new FormData();
      form.append('file', new Blob([buffer]), fileName);

      const aiRes = await fetch(`${AI_SERVICE_URL}/api/jd/parse`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(60000),
      });

      if (!aiRes.ok) {
        const errBody = await aiRes.text().catch(() => '');
        throw new Error(`AI service error ${aiRes.status}: ${errBody}`);
      }

      aiResponse = await aiRes.json();
    } catch (aiErr) {
      logger.error({ error: aiErr.message }, 'AI service call failed');
      throw new ValidationError(`AI service failed to extract checklist: ${aiErr.message}`);
    }

    const criteria = aiResponse.criteria || [];
    const jdText = aiResponse.extracted_text_preview || '';
    logger.info({ criteriaCount: criteria.length, jobTitle: aiResponse.job_title }, 'Criteria extracted by AI');

    // ── Step 2: Map AI criteria → frontend-friendly criteria ───────────────
    const mapped = mapCriteria(criteria, jdText);

    // ── Step 3: Return ──────────────────────────────────────────────────────
    res.json({
      criteria: mapped,
      rawRules: criteria,
      confidence: criteria.length > 0 ? 0.85 : 0,
      warnings: [],
      extractedChars: jdText.length,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Map criteria[] from the AI service (flat list of {column_name, instruction})
 * into the structured object the frontend CriteriaEditor expects.
 *
 * Each instruction is heuristically categorised so the editor can pre-fill
 * Skills, Experience, Education, Location and custom-rule fields.
 */
function mapCriteria(criteria, rawText) {
  let title = '';
  let department = '';
  let minExp = 0;
  let maxExp = 0;
  const skills = [];
  const educationReqs = [];
  let location = '';
  const customRules = [];

  // Try to pull title from raw text (first non-empty line that looks like a heading)
  if (rawText) {
    const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
    for (const line of lines.slice(0, 20)) {
      if (line.length > 5 && line.length < 120 && !/^(page|date|ref|www)/i.test(line)) {
        title = title || line;
        break;
      }
    }
  }

  for (const c of criteria) {
    const txt = c.instruction || '';
    const col = (c.column_name || '').toLowerCase();
    if (!txt) { continue; }

    // ── Experience ────────────────────────────────────────────────────────
    if (/year/.test(txt) && /(?:experience|exp\.?|work|min|requir)/i.test(col)) {
      const rangeMatch = txt.match(/(\d+)\s*(?:to|-)\s*(\d+)\s*year/i);
      const betweenMatch = txt.match(/between\s+(\d+)\s+and\s+(\d+)\s*year/i);
      const minMatch = txt.match(/(?:minimum|at least|min\.?)\s+(\d+)\s*year/i);
      const exactMatch = txt.match(/(\d+)\s*\+?\s*year/i);

      if (betweenMatch) {
        minExp = Math.max(minExp, parseInt(betweenMatch[1], 10));
        maxExp = maxExp ? Math.min(maxExp, parseInt(betweenMatch[2], 10)) : parseInt(betweenMatch[2], 10);
      } else if (rangeMatch) {
        minExp = Math.max(minExp, parseInt(rangeMatch[1], 10));
        maxExp = maxExp ? Math.min(maxExp, parseInt(rangeMatch[2], 10)) : parseInt(rangeMatch[2], 10);
      } else if (minMatch) {
        minExp = Math.max(minExp, parseInt(minMatch[1], 10));
        if (!maxExp) { maxExp = minExp + 10; }
      } else if (exactMatch) {
        minExp = Math.max(minExp, parseInt(exactMatch[1], 10));
        if (!maxExp) { maxExp = minExp + 10; }
      }
      continue;
    }

    // ── Education ─────────────────────────────────────────────────────────
    if (/degree|education|diploma|graduate|post.?graduate|bachelor|master|phd|b\.\w{2}|m\.\w{2}/i.test(col) ||
        /degree|diploma|bachelor|master'?s?|ph\.?d/i.test(txt.slice(0, 60))) {
      const degreeKeywords = {
        'PhD': /\bph\.?d\b/i,
        'MBA': /\bmba\b/i,
        "Master's": /\bm\.?\s*(?:sc|tech|com|ba|ca|e)\b|masters?\b/i,
        "CA": /\bca\b|\bchartered accountant/i,
        "CMA": /\bcma\b|\bcost\s+(?:and\s+)?management\s+accountant/i,
        "Bachelor's": /\bb\.?\s*(?:sc|tech|com|ba|e|ca)\b|bachelor'?s?\b|graduate\b/i,
        "Diploma": /\bdiploma\b/i,
        "10+2": /\b(?:12th|hsc|10\+2|intermediate|senior secondary)/i,
      };

      let degree = '';
      for (const [degName, regex] of Object.entries(degreeKeywords)) {
        if (regex.test(txt)) { degree = degName; break; }
      }

      const fieldMatch = txt.match(/\bin\s+([A-Za-z\s,]+?)(?:\s+from|\s+with|\s+and|$)/i);
      const field = fieldMatch ? fieldMatch[1].trim() : '';

      if (degree || field) {
        educationReqs.push({ degree: degree || '', field: field || '', mandatory: true });
      }
      continue;
    }

    // ── Skills ────────────────────────────────────────────────────────────
    if (/skill|proficien|certif|certification/i.test(col) ||
        /(?:skill|proficient|knowledge of|familiar|expertise in|experience in)/i.test(txt.slice(0, 80))) {
      const skillMatch = txt.match(/(?:skill:|experience in|proficient in|knowledge of|familiar with)\s+(.+)/i);
      const skillName = skillMatch ? skillMatch[1].replace(/\.$/, '').trim() : txt.replace(/\.$/, '').trim();
      if (skillName && skillName.length < 80) {
        skills.push({ name: skillName, mandatory: true });
      }
      continue;
    }

    // ── Location ──────────────────────────────────────────────────────────
    if (/location|posting|place|city/i.test(col) ||
        /(?:located|posted|based|posting)\s+(?:at|in|@)?\s*(.+)/i.test(txt)) {
      const locMatch = txt.match(/(?:located|posted|based|posting)\s+(?:at|in|@)?\s*(.+)/i);
      if (locMatch && !location) {
        location = locMatch[1].replace(/\.$/, '').trim();
      }
      continue;
    }

    // ── Age ───────────────────────────────────────────────────────────────
    if (/age/i.test(col) || /age|minimum age|max.*age/i.test(txt)) {
      customRules.push({ fieldName: 'Age', condition: 'lte', value: extractNumber(txt) || '35' });
      continue;
    }

    // ── Nationality / Other ───────────────────────────────────────────────
    if (/nationality|citizen|resident|domicile/i.test(col) ||
        /(?:must be a|should be a|indian|citizen|national|domicile)/i.test(txt.slice(0, 50))) {
      customRules.push({ fieldName: 'Nationality', condition: 'equals', value: 'Indian' });
      continue;
    }

    // ── Fallback: add as custom rule ──────────────────────────────────────
    if (txt.length < 200) {
      customRules.push({ fieldName: (col || txt).slice(0, 50), condition: 'equals', value: '' });
    }
  }

  // Derive department from title
  if (!department && title) {
    if (/finance|account|audit|ca\b|tax/i.test(title)) { department = 'Finance & Accounts'; }
    else if (/engineer|tech|it\b|software/i.test(title)) { department = 'Technology'; }
    else if (/hr|human resource/i.test(title)) { department = 'Human Resources'; }
    else if (/admin|management/i.test(title)) { department = 'Administration'; }
    else if (/legal|law/i.test(title)) { department = 'Legal'; }
  }

  return {
    title: title.slice(0, 150),
    department,
    minExp,
    maxExp: maxExp || (minExp ? minExp + 10 : 0),
    skills,
    educationReqs,
    location,
    customRules,
  };
}

function extractNumber(text) {
  const m = text.match(/\d+/);
  return m ? m[0] : '';
}

module.exports = { extractFromJD };

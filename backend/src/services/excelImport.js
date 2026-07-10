
const ExcelJS = require('exceljs');
const { ValidationError } = require('../utils/errors');
const { parse: parseReferenceNumber } = require('./referenceNumber');

// Real Excel binary (BIFF8 / old .xls) starts with this magic number
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
// Real .xlsx (it's a zip file) starts with PK
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function isRealBinaryExcel(buffer) {
  if (buffer.length < 8) {return false;}
  return buffer.subarray(0, 8).equals(OLE_MAGIC) || buffer.subarray(0, 4).equals(ZIP_MAGIC);
}

/**
 * Parses the tab-separated text export into an array of row objects,
 * keyed by the header row.
 */
function parseTabSeparatedText(buffer) {
  // Strip BOM if present, normalize line endings
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r\n|\n/).filter((line) => line.length > 0);

  if (lines.length === 0) {
    throw new Error('Empty file — no rows found.');
  }

  const headers = lines[0].split('\t').map((h) => h.trim());
  const dataRows = [];

  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split('\t');
    const row = {};
    headers.forEach((header, idx) => {
      row[header] = (cells[idx] || '').trim();
    });
    dataRows.push(row);
  }

  return dataRows;
}

/**
 * Parses a real binary Excel file using exceljs.
 */
async function parseBinaryExcel(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.worksheets[0];

  const headers = [];
  const dataRows = [];

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) {
      row.eachCell((cell, colNumber) => {
        headers[colNumber - 1] = String(cell.value ?? '').trim();
      });
      return;
    }
    const rowObj = {};
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const header = headers[colNumber - 1];
      if (header) {
        rowObj[header] = cell.value === null || cell.value === undefined ? '' : String(cell.value).trim();
      }
    });
    dataRows.push(rowObj);
  });

  return dataRows;
}

/**
 * Main entry point.
 * @param {Buffer} buffer - the uploaded file's raw bytes
 * @param {string} referencePrefix - e.g. '1900', used to filter candidates by Id
 *   (matches the "IHM/JA/1900/xxxx" pattern in the Id column — pass '' / null to skip filtering)
 * @returns {Promise<{rows: object[], failedRows: object[], totalParsed: number}>}
 */
async function parseExcelBuffer(buffer, referencePrefix = '') {
  let rawRows;

  try {
    if (isRealBinaryExcel(buffer)) {
      rawRows = await parseBinaryExcel(buffer);
    } else {
      // Not a real Excel binary — treat as the tab-separated text export
      rawRows = parseTabSeparatedText(buffer);
    }
  } catch (err) {
    throw new Error(`Failed to parse Excel/export file: ${err.message}`);
  }

  const rows = [];
  const failedRows = [];

  for (const raw of rawRows) {
    const id = raw['Id.'] || raw['Id'] || '';

    if (!id) {
      failedRows.push({ reason: 'Missing Id column', raw });
      continue;
    }

    if (referencePrefix && !id.includes(referencePrefix)) {
      // doesn't belong to this job posting — not a failure, just filtered out
      continue;
    }

    rows.push(normalizeCandidateRow(raw));
  }

  return {
    rows,
    failedRows,
    totalParsed: rawRows.length,
  };
}

/**
 * Maps the wide, messy export columns into a clean candidate object.
 * Extend this as you add more fields your evaluation criteria need.
 */
function normalizeCandidateRow(raw) {
  return {
    id: raw['Id.'] || raw['Id'] || '',
    name: raw['Name'] || '',
    email: raw['Email'] || '',
    phone: raw['Phone'] || '',
    age: raw['Age'] || '',
    category: raw['Category'] || '',
    pwbd: raw['PwBD'] || '',
    servicemen: raw['Servicemen'] || '',
    currentCtc: raw['Current CTC'] || '',
    noticePeriod: raw['Notice Period'] || '',
    education: {
      tenth: {
        institution: raw['10 Institution'] || '',
        percentage: raw['10 Percentage'] || '',
      },
      twelfth: {
        institution: raw['12 Institution Name'] || '',
        percentage: raw['12 Percentage'] || '',
      },
      graduation: {
        institution: raw['G Institution Name'] || '',
        course: raw['G Course Name'] || '',
        specialization: raw['G Specialization'] || '',
        percentage: raw['G Percentage'] || '',
      },
      postGraduation: {
        institution: raw['P Institution Name'] || '',
        course: raw['P Course Name'] || '',
        percentage: raw['P Percentage'] || '',
      },
    },
    experience: [1, 2, 3, 4, 5, 6, 7, 8]
      .map((i) => ({
        org: raw[`Org Name${i}`] || '',
        designation: raw[`Designation${i}`] || '',
        responsibilities: raw[`Job Respons${i}`] || '',
        fromDate: raw[`From Date${i}`] || '',
        toDate: raw[`To Date${i}`] || '',
      }))
      .filter((e) => e.org),
    technicalSkills: [1, 2, 3, 4, 5]
      .map((i) => ({
        name: raw[`Tech Name${i}`] || '',
        experienceYears: raw[`T Exp${i}`] || '',
        expertise: raw[`T Expertise${i}`] || '',
      }))
      .filter((t) => t.name),
    rawFileFieldForPdf: raw['PDF'] || '',
  };
}

/**
 * Flattens a normalized candidate object into a single text blob for the AI service.
 * This is what gets sent as `profile_text` to /api/evaluate on the ai-service.
 */
function buildProfileText(candidate) {
  const parts = [];

  parts.push(`Name: ${candidate.name}`);
  parts.push(
    `Age: ${candidate.age}, Category: ${candidate.category}, PwBD: ${candidate.pwbd}, ` +
    `Ex-Servicemen: ${candidate.servicemen}`
  );

  const eduLines = [];
  const { tenth, twelfth, graduation, postGraduation } = candidate.education;
  if (tenth.institution) {eduLines.push(`10th: ${tenth.institution} (${tenth.percentage}%)`);}
  if (twelfth.institution) {eduLines.push(`12th: ${twelfth.institution} (${twelfth.percentage}%)`);}
  if (graduation.institution) {
    eduLines.push(
      `Graduation: ${graduation.institution} ${graduation.course} ${graduation.specialization} (${graduation.percentage}%)`
    );
  }
  if (postGraduation.institution) {
    eduLines.push(`Post-Graduation: ${postGraduation.institution} ${postGraduation.course} (${postGraduation.percentage}%)`);
  }
  if (eduLines.length) {parts.push(`Education:\n${eduLines.join('\n')}`);}

  if (candidate.experience.length) {
    const expLines = candidate.experience.map(
      (e) => `- ${e.designation} at ${e.org} (${e.fromDate} to ${e.toDate || 'Present'}): ${e.responsibilities}`
    );
    parts.push(`Work Experience:\n${expLines.join('\n')}`);
  }

  if (candidate.technicalSkills.length) {
    const techLines = candidate.technicalSkills.map(
      (t) => `- ${t.name} (${t.experienceYears} yrs, ${t.expertise})`
    );
    parts.push(`Technical Skills:\n${techLines.join('\n')}`);
  }

  parts.push(`Current CTC: ${candidate.currentCtc}, Notice Period: ${candidate.noticePeriod}`);

  return parts.filter(Boolean).join('\n\n');
}

/* ------------------------------------------------------------------------ *
 * Bulk application import (used by POST /jobs/:jobId/applications/import). *
 * This is a separate path from parseExcelBuffer() above: parseExcelBuffer  *
 * builds rich candidate profiles (Id/Name/education/experience/...) for    *
 * the AI evaluation flow (recruitmentController). parseExcelStream() below *
 * validates and imports applications tied to a specific job posting, per  *
 * SKILL.md §5 (reference-number-aware, posting-series-parameterized).      *
 * ------------------------------------------------------------------------ */

// Column key -> accepted header aliases, normalized (lowercase, spaces/underscores collapsed).
const COLUMN_ALIASES = {
  reference_number: ['reference number', 'referencenumber', 'reference no', 'ref no', 'ref_no', 'refno'],
  candidate_name: ['candidate name', 'name'],
  candidate_email: ['candidate email', 'email', 'email address'],
  zip_link: ['zip link', 'zip file', 'file path', 'attachment', 'zip_link'],
  pdf_link: ['pdf link', 'pdf file', 'pdf_link'],
};

// Only reference_number is mandatory — everything else is optional but warned about.
const REQUIRED_COLUMNS = ['reference_number'];

function normalizeHeader(header) {
  return String(header || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .trim();
}

/**
 * Maps raw spreadsheet header text onto the canonical column keys the rest of the
 * import pipeline expects, tolerating a handful of common aliases and any casing.
 *
 * @param {string[]} headerRow - raw header cell values, in column order
 * @returns {{ mapping: Object<string, number>, warnings: string[] }}
 * @throws {ValidationError} if a required column (reference_number) can't be found
 */
function detectColumns(headerRow) {
  const normalizedHeaders = (headerRow || []).map(normalizeHeader);
  const mapping = {};

  for (const [columnKey, aliases] of Object.entries(COLUMN_ALIASES)) {
    const idx = normalizedHeaders.findIndex((h) => aliases.includes(h));
    if (idx !== -1) {
      mapping[columnKey] = idx;
    }
  }

  const missingRequired = REQUIRED_COLUMNS.filter((key) => !(key in mapping));
  if (missingRequired.length > 0) {
    throw new ValidationError(
      `Excel file is missing required column(s): ${missingRequired.join(', ')}`,
      { missingColumns: missingRequired }
    );
  }

  const warnings = Object.keys(COLUMN_ALIASES)
    .filter((key) => !REQUIRED_COLUMNS.includes(key) && !(key in mapping))
    .map((key) => `Optional column '${key}' not found — related fields will be left blank.`);

  return { mapping, warnings };
}

/**
 * Reads raw rows (header + data) out of an uploaded buffer, regardless of whether
 * it's a real binary Excel file or the tab-separated text export.
 * @returns {{ headerRow: string[], dataRows: string[][] }}
 */
async function readRawSheet(buffer) {
  if (isRealBinaryExcel(buffer)) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const worksheet = workbook.worksheets[0];

    let headerRow = [];
    const dataRows = [];

    worksheet.eachRow((row, rowNumber) => {
      const cells = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cells[colNumber - 1] = cell.value === null || cell.value === undefined ? '' : String(cell.value).trim();
      });
      if (rowNumber === 1) {
        headerRow = cells;
      } else {
        dataRows.push(cells);
      }
    });

    return { headerRow, dataRows };
  }

  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r\n|\n/).filter((line) => line.length > 0);
  const headerRow = lines.length ? lines[0].split('\t').map((h) => h.trim()) : [];
  const dataRows = lines.slice(1).map((line) => line.split('\t').map((c) => c.trim()));

  return { headerRow, dataRows };
}

/**
 * Parses and validates a bulk-application-upload Excel file for a specific job posting.
 * Every row's reference number is checked for format validity and posting-code match
 * (per SKILL.md §5) before the row is considered importable.
 *
 * @param {Buffer} buffer - the uploaded file's raw bytes
 * @param {string} postingCode - the job's posting code (3rd segment of the reference number)
 * @returns {Promise<{rows: object[], failedRows: object[], warnings: string[], totalRows: number}>}
 */
async function parseExcelStream(buffer, postingCode = '') {
  let headerRow;
  let dataRows;

  try {
    ({ headerRow, dataRows } = await readRawSheet(buffer));
  } catch (err) {
    throw new Error(`Failed to parse Excel/export file: ${err.message}`);
  }

  if (!headerRow.length) {
    throw new ValidationError('Excel file has no header row');
  }

  const { mapping, warnings } = detectColumns(headerRow);

  const rows = [];
  const failedRows = [];

  dataRows.forEach((cells, i) => {
    const rowNumber = i + 2; // +1 for 1-indexing, +1 for the header row
    const rawRowData = Object.fromEntries(headerRow.map((h, idx) => [h, cells[idx] || '']));
    const trimmedRef = (cells[mapping.reference_number] || '').trim();

    const baseRow = {
      rowNumber,
      referenceNumber: trimmedRef,
      candidateName: mapping.candidate_name !== undefined ? (cells[mapping.candidate_name] || '') : '',
      candidateEmail: mapping.candidate_email !== undefined ? (cells[mapping.candidate_email] || '') : '',
      zipLink: mapping.zip_link !== undefined ? (cells[mapping.zip_link] || '') : '',
      pdfLink: mapping.pdf_link !== undefined ? (cells[mapping.pdf_link] || '') : '',
      rawRowData,
    };

    if (!trimmedRef) {
      failedRows.push({
        ...baseRow,
        errorType: 'MISSING_REFERENCE',
        errorMessage: 'Reference number is missing',
      });
      return;
    }

    let parsed;
    try {
      parsed = parseReferenceNumber(trimmedRef);
    } catch (err) {
      failedRows.push({
        ...baseRow,
        errorType: 'INVALID_REFERENCE',
        errorMessage: err.message,
      });
      return;
    }

    if (postingCode && parsed.postingCode !== postingCode) {
      failedRows.push({
        ...baseRow,
        errorType: 'POSTING_CODE_MISMATCH',
        errorMessage: `Reference number posting code '${parsed.postingCode}' does not match job posting code '${postingCode}'`,
      });
      return;
    }

    rows.push(baseRow);
  });

  return {
    rows,
    failedRows,
    warnings,
    totalRows: dataRows.length,
  };
}

module.exports = {
  parseExcelBuffer,
  isRealBinaryExcel,
  buildProfileText,
  detectColumns,
  parseExcelStream,
};

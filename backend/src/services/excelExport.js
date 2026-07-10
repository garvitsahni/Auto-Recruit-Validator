/**
 * src/services/excelExport.js
 * Builds the final downloadable Excel from evaluation results, using exceljs
 * (already in your dependencies — no new package needed).
 */
const ExcelJS = require('exceljs');

/**
 * evaluations: [{ id, name, email, results: { <column_name>: { verdict, evidence, fuzzy_relevance } } }]
 * criteria: [{ column_name, instruction }]
 * returns: Buffer (xlsx file bytes)
 */
async function buildResultsExcel(evaluations, criteria) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Evaluation Results');

  const columns = [
    { header: 'Candidate ID', key: 'id', width: 22 },
    { header: 'Name', key: 'name', width: 28 },
    { header: 'Email', key: 'email', width: 28 },
  ];

  criteria.forEach((c) => {
    columns.push({ header: `${c.column_name} - Verdict`, key: `${c.column_name}__verdict`, width: 18 });
    columns.push({ header: `${c.column_name} - Evidence`, key: `${c.column_name}__evidence`, width: 45 });
  });

  sheet.columns = columns;

  evaluations.forEach((ev) => {
    const row = { id: ev.id, name: ev.name, email: ev.email };
    criteria.forEach((c) => {
      const result = ev.results?.[c.column_name] || {};
      row[`${c.column_name}__verdict`] = result.verdict || 'Not Evaluated';
      row[`${c.column_name}__evidence`] = result.evidence || '';
    });
    sheet.addRow(row);
  });

  // header styling
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE8E8E8' },
  };

  // color-code the verdict cells for quick scanning
  const verdictColors = {
    Match: 'FFD4EDDA',
    Partial: 'FFFFF3CD',
    'No Match': 'FFF8D7DA',
    'Not Enough Info': 'FFE2E3E5',
  };
  const verdictColIndexes = criteria.map((c) =>
    sheet.getColumn(`${c.column_name}__verdict`).number
  );
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) {return;}
    verdictColIndexes.forEach((colIdx) => {
      const cell = row.getCell(colIdx);
      const color = verdictColors[cell.value];
      if (color) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      }
    });
  });

  return workbook.xlsx.writeBuffer();
}

module.exports = { buildResultsExcel };

const { parseExcelBuffer } = require('./src/services/excelImport');
const fsp = require('fs/promises');

async function run() {
  try {
    const buffer = await fsp.readFile('C:/Users/saksh/OneDrive/Documents/d1/Export_data_20260706.xls');
    console.log('File read successfully. Buffer length:', buffer.length);
    const result = await parseExcelBuffer(buffer, '1900');
    console.log('Parse successful! Found rows:', result.rows.length);
    console.log('First candidate details:', result.rows[0]);
    console.log('First few failed rows:', result.failedRows.slice(0, 3));
  } catch (err) {
    console.error('Parsing failed:', err.message, err.stack);
  }
}

run();

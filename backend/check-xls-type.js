const fs = require('fs');
const fd = fs.openSync('C:/Users/saksh/OneDrive/Documents/d1/Export_data_20260706.xls', 'r');
const buf = Buffer.alloc(200);
fs.readSync(fd, buf, 0, 200, 0);
console.log('Bytes as Hex:', buf.toString('hex'));
console.log('Bytes as ASCII:', buf.toString('ascii'));
fs.closeSync(fd);

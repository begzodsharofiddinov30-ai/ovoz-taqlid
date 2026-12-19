// Lokal HTTPS uchun self-signed sertifikat yaratish:  npm run cert
// (eski sertifikat o'chirilib, joriy LAN IP bilan yangisi yaratiladi)
const fs = require('fs');
const os = require('os');
const path = require('path');
const selfsigned = require('selfsigned');

const ips = [];
for (const list of Object.values(os.networkInterfaces())) {
  for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
}
const altNames = [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }, ...ips.map((ip) => ({ type: 7, ip }))];
const pems = selfsigned.generate([{ name: 'commonName', value: ips[0] || 'localhost' }], {
  days: 825, keySize: 2048, algorithm: 'sha256',
  extensions: [{ name: 'subjectAltName', altNames }],
});
const dir = path.join(__dirname, '..', 'certs');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'key.pem'), pems.private);
fs.writeFileSync(path.join(dir, 'cert.pem'), pems.cert);
console.log('✅ certs/key.pem va certs/cert.pem yaratildi. IP:', ips.join(', ') || '—');

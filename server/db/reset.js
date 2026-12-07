require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');

const databasePath = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/hostel.sqlite');
for (const suffix of ['', '-shm', '-wal']) {
  const target = `${databasePath}${suffix}`;
  if (fs.existsSync(target)) fs.unlinkSync(target);
}
console.log('Database reset. Run "npm run seed" to recreate demo data.');

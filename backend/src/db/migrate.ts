import fs from 'fs';
import path from 'path';
import { pool } from './pool';

async function main() {
  const localPath = path.join(__dirname, 'schema.sql');
  const srcPath = path.resolve(__dirname, '../../src/db/schema.sql');
  const schemaPath = fs.existsSync(localPath) ? localPath : srcPath;
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('Schema applied.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

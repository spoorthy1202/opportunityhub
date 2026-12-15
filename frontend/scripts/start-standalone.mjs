import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const root = process.cwd();
const standaloneDir = path.join(root, '.next', 'standalone');
const serverPath = path.join(standaloneDir, 'server.js');

if (!fs.existsSync(serverPath)) {
  console.error('Standalone server not found. Run `npm run build` first.');
  process.exit(1);
}

const srcStatic = path.join(root, '.next', 'static');
const dstStatic = path.join(standaloneDir, '.next', 'static');
if (fs.existsSync(srcStatic)) {
  fs.mkdirSync(path.dirname(dstStatic), { recursive: true });
  fs.cpSync(srcStatic, dstStatic, { recursive: true });
}

const srcPublic = path.join(root, 'public');
const dstPublic = path.join(standaloneDir, 'public');
if (fs.existsSync(srcPublic)) {
  fs.cpSync(srcPublic, dstPublic, { recursive: true });
}

process.env.PORT ??= '3000';

await import(pathToFileURL(serverPath).href);

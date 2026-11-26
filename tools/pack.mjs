// extension/ 폴더를 Chrome 웹 스토어 업로드용 ZIP 으로 묶는다: dist/image-collector-<version>.zip
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from '../extension/lib/zip.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const ext = join(root, 'extension');
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  if (n.startsWith('.')) return [];
  return statSync(p).isDirectory() ? walk(p) : [p];
});

const files = walk(ext).sort().map((p) => ({ name: relative(ext, p).split('\\').join('/'), data: new Uint8Array(readFileSync(p)), date: new Date(2026, 0, 1) }));
const { version } = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', `image-collector-${version}.zip`);
writeFileSync(out, createZip(files));
console.log(`${files.length} files → ${relative(root, out)}`);

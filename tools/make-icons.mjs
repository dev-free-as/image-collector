// 확장 프로그램 아이콘(PNG) 생성 — 외부 의존성 없음 (node:zlib 사용)
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { crc32 } from '../extension/lib/zip.js';

function png(size) {
  const px = Buffer.alloc((size * 4 + 1) * size);
  const r = size * 0.18;
  for (let y = 0; y < size; y++) {
    px[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const o = y * (size * 4 + 1) + 1 + x * 4;
      // 둥근 사각형 판정
      const dx = Math.max(r - x, 0, x - (size - 1 - r));
      const dy = Math.max(r - y, 0, y - (size - 1 - r));
      const inside = dx * dx + dy * dy <= r * r;
      if (!inside) { px[o + 3] = 0; continue; }
      let [R, G, B] = [47, 111, 222];
      const u = x / size, v = y / size;
      // 겹친 두 장의 사진 + 산 모양
      const inFrame = (fx, fy) => u > fx && u < fx + 0.5 && v > fy && v < fy + 0.42;
      if (inFrame(0.3, 0.22)) [R, G, B] = [210, 225, 255];
      if (inFrame(0.18, 0.36)) {
        [R, G, B] = [255, 255, 255];
        if (v > 0.36 + 0.42 - (0.25 - Math.abs(u - 0.38)) * 0.9) [R, G, B] = [60, 170, 110];
        if ((u - 0.53) ** 2 + (v - 0.47) ** 2 < 0.003) [R, G, B] = [255, 190, 40];
      }
      px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const dir = new URL('../extension/icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const s of [16, 32, 48, 128]) writeFileSync(new URL(`icon${s}.png`, dir), png(s));
console.log('icons written');

// 최소 PDF 작성기: 페이지마다 JPEG 이미지 1장(DCTDecode)을 넣는다.
// 외부 라이브러리 없이 로컬에서만 동작한다.
import { concat } from './zip.js';

const A4 = { w: 595.28, h: 841.89 };

/**
 * @param {{jpeg:Uint8Array, width:number, height:number, components?:number}[]} images
 * @param {{pageSize?:'image'|'a4', margin?:number, dpi?:number}} opts
 * @returns {Uint8Array}
 */
export function buildPdf(images, opts = {}) {
  const pageSize = opts.pageSize || 'image';
  const margin = opts.margin ?? (pageSize === 'a4' ? 18 : 0);
  const dpi = opts.dpi || 96; // 이미지 픽셀 → pt 변환 기준
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let pos = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); pos += b.length; };

  const n = images.length;
  // 객체 번호: 1=Catalog, 2=Pages, 그 다음 페이지마다 [Page, Contents, Image]
  const pageObj = (i) => 3 + i * 3;
  const objCount = 2 + n * 3;

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // 바이너리 표시 주석

  const begin = (num) => { offsets[num] = pos; push(`${num} 0 obj\n`); };
  const endObj = () => push('endobj\n');

  begin(1); push('<< /Type /Catalog /Pages 2 0 R >>\n'); endObj();
  begin(2);
  push(`<< /Type /Pages /Count ${n} /Kids [${images.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>\n`);
  endObj();

  images.forEach((img, i) => {
    const iw = img.width * 72 / dpi;
    const ih = img.height * 72 / dpi;
    let pw, ph, dw, dh, dx, dy;
    if (pageSize === 'a4') {
      const landscape = img.width > img.height;
      pw = landscape ? A4.h : A4.w; ph = landscape ? A4.w : A4.h;
      const s = Math.min((pw - 2 * margin) / iw, (ph - 2 * margin) / ih);
      dw = iw * s; dh = ih * s; dx = (pw - dw) / 2; dy = (ph - dh) / 2;
    } else {
      pw = iw + 2 * margin; ph = ih + 2 * margin; dw = iw; dh = ih; dx = margin; dy = margin;
    }
    const p = pageObj(i), c = p + 1, im = p + 2;
    const f = (v) => v.toFixed(2);

    begin(p);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] /Resources << /XObject << /Im${i} ${im} 0 R >> >> /Contents ${c} 0 R >>\n`);
    endObj();

    const content = `q ${f(dw)} 0 0 ${f(dh)} ${f(dx)} ${f(dy)} cm /Im${i} Do Q\n`;
    begin(c); push(`<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream\n`); endObj();

    const comps = img.components || 3;
    const cs = comps === 1 ? '/DeviceGray' : comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const decode = comps === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
    begin(im);
    push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${decode} /Length ${img.jpeg.length} >>\nstream\n`);
    push(img.jpeg);
    push('\nendstream\n');
    endObj();
  });

  const xrefPos = pos;
  let xref = `xref\n0 ${objCount + 1}\n0000000000 65535 f \n`;
  for (let k = 1; k <= objCount; k++) xref += `${String(offsets[k]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${objCount + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return concat(chunks);
}

// 이미지 처리 유틸리티 (사이드 패널/테스트 하니스 공용)
import { parseJpegInfo } from './jpeg.js';

export async function sha256Hex(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) throw new Error('잘못된 data URL');
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('빈 응답 (0 바이트)');
  // 서버가 "image/jpeg;charset=UTF-8" 처럼 매개변수를 붙여 보내는 경우도 처리
  const params = dataUrl.slice(5, comma).split(';').map((s) => s.trim());
  const isBase64 = params.some((p) => p.toLowerCase() === 'base64');
  const mime = (params[0] || 'application/octet-stream').toLowerCase();
  const payload = dataUrl.slice(comma + 1);
  let bytes;
  if (isBase64) {
    const bin = atob(payload);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(payload));
  }
  return new Blob([bytes], { type: mime });
}

/** 바이트 시그니처로 MIME 추정 (blob 의 type 이 비어 있는 경우 대비) */
export function sniffMime(u8, fallback = '') {
  if (u8[0] === 0xff && u8[1] === 0xd8) return 'image/jpeg';
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image/png';
  if (u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'image/gif';
  if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45) return 'image/webp';
  if (u8[0] === 0x42 && u8[1] === 0x4d) return 'image/bmp';
  if (u8[4] === 0x66 && u8[5] === 0x74 && u8[6] === 0x79 && u8[7] === 0x70) return 'image/avif';
  const head = new TextDecoder().decode(u8.slice(0, 256)).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return fallback;
}

export const EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/bmp': 'bmp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
};

export async function imageDimensions(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const r = { width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  } catch {
    // SVG 등 createImageBitmap 미지원 형식
    if (typeof Image === 'undefined') return { width: 0, height: 0 };
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    } catch { return { width: 0, height: 0 }; } finally { URL.revokeObjectURL(url); }
  }
}

/**
 * 원본 Blob 을 기록(record)으로 만든다. id 는 내용의 SHA-256 → 동일 내용은 중복 처리.
 */
export async function makeRecord(blob, meta = {}) {
  const buf = await blob.arrayBuffer();
  const u8 = new Uint8Array(buf);
  const mime = sniffMime(u8, blob.type);
  if (!mime.startsWith('image/')) throw new Error(`이미지가 아님 (${blob.type || '알 수 없는 형식'})`);
  const typed = mime === blob.type ? blob : new Blob([buf], { type: mime });
  const { width, height } = await imageDimensions(typed);
  return {
    id: await sha256Hex(buf),
    blob: typed,
    mime,
    size: blob.size,
    width,
    height,
    sourceUrl: meta.sourceUrl || '',
    pageUrl: meta.pageUrl || '',
    pageTitle: meta.pageTitle || '',
    method: meta.method || '',
    addedAt: Date.now(),
    selected: true,
    order: 0,
  };
}

/** PDF 삽입용 JPEG 바이트. JPEG 은 그대로, 그 외 형식은 흰 배경 JPEG 으로 변환 */
export async function toPdfJpeg(rec, quality = 0.92) {
  if (rec.mime === 'image/jpeg') {
    const u8 = new Uint8Array(await rec.blob.arrayBuffer());
    const info = parseJpegInfo(u8);
    if (info && (info.components === 1 || info.components === 3)) {
      return { jpeg: u8, width: info.width, height: info.height, components: info.components };
    }
  }
  const bmp = await createImageBitmap(rec.blob);
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, bmp.width, bmp.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return { jpeg: new Uint8Array(await out.arrayBuffer()), width: canvas.width, height: canvas.height, components: 3 };
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/** 필터: 최소 가로/세로(px), 최소 용량(KB), 형식 */
export function passesFilter(rec, f) {
  if (f.minWidth && rec.width < f.minWidth) return false;
  if (f.minHeight && rec.height < f.minHeight) return false;
  if (f.minKB && rec.size < f.minKB * 1024) return false;
  if (f.mime && f.mime !== 'all' && rec.mime !== f.mime) return false;
  return true;
}

export function fileNameFor(rec, index, pad = 4) {
  const ext = EXT[rec.mime] || 'bin';
  return `${String(index + 1).padStart(pad, '0')}_${rec.width}x${rec.height}.${ext}`;
}

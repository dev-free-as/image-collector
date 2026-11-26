// JPEG 헤더(SOF 마커)에서 크기와 색상 채널 수를 읽는다.
export function parseJpegInfo(u8) {
  if (u8.length < 4 || u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xff) { i++; continue; }
    const marker = u8[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = (u8[i + 2] << 8) | u8[i + 3];
    // SOF0..SOF15 (DHT=C4, JPG=C8, DAC=CC 제외)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {
        height: (u8[i + 5] << 8) | u8[i + 6],
        width: (u8[i + 7] << 8) | u8[i + 8],
        components: u8[i + 9],
      };
    }
    i += 2 + len;
  }
  return null;
}

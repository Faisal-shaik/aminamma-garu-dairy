import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { PNG } from 'pngjs';
import {
  PRODUCTION_APP_URL,
  QR_IMAGE_OPTIONS,
  isLocalhostUrl,
  validateQrTargetUrl,
  resolveProductionQrUrl,
} from '../qrConfig';

const ROOT = path.resolve(__dirname, '../../../');

const ALIGNMENT_POS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};

function isMaskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

/**
 * Decodes byte-mode payload straight from a rendered PNG buffer (Versions 1-6)
 * to independently verify the scannable image encodes the exact URL.
 */
function decodeQrPngBytePayload(pngBuffer) {
  const png = PNG.sync.read(pngBuffer);
  const { width, height, data } = png;
  expect(width).toBe(height);

  const isDarkPixel = (x, y) => {
    const idx = (y * width + x) * 4;
    const lum = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
    return lum < 128;
  };

  // Detect quiet zone & finder pattern start
  let firstX = -1;
  for (let y = 0; y < height && firstX === -1; y++) {
    for (let x = 0; x < width; x++) {
      if (isDarkPixel(x, y)) {
        firstX = x;
        break;
      }
    }
  }
  expect(firstX).toBeGreaterThan(0);

  // Measure top-left finder pattern width (7 modules) and infer exact scale
  let runEnd = firstX;
  while (runEnd < width && isDarkPixel(runEnd, firstX)) runEnd++;
  const estMod = (runEnd - firstX) / 7;
  const marginMods = Math.round(firstX / estMod);
  const gridSize = Math.round((width - 2 * firstX) / estMod);
  const modSize = width / (gridSize + 2 * marginMods);
  const offset = marginMods * modSize;
  const version = (gridSize - 17) / 4;
  expect(Number.isInteger(version)).toBe(true);

  const grid = Array.from({ length: gridSize }, (_, r) =>
    Array.from({ length: gridSize }, (_, c) => {
      const px = Math.floor(offset + (c + 0.5) * modSize);
      const py = Math.floor(offset + (r + 0.5) * modSize);
      return isDarkPixel(px, py) ? 1 : 0;
    })
  );

  // Read 15-bit format info around top-left finder (bit 14 MSB at (8,0) down to bit 0 LSB at (0,8))
  const formatCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [7, 8], [8, 8],
    [8, 7], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  // Wait: match exact qrcode setupFormatInfo order i=14..0 -> (8,0)..(8,5),(8,7),(8,8),(7,8),(5,8)..(0,8)
  const formatCoordsExact = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let formatRaw = 0;
  for (const [r, c] of formatCoordsExact) {
    formatRaw = (formatRaw << 1) | grid[r][c];
  }
  const formatDecoded = formatRaw ^ 0x5412;
  const mask = (formatDecoded >> 10) & 0x7;

  // Build function-module mask
  const isFunc = Array.from({ length: gridSize }, () => Array(gridSize).fill(false));
  const markRect = (r0, c0, h, w) => {
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) {
        if (r >= 0 && r < gridSize && c >= 0 && c < gridSize) isFunc[r][c] = true;
      }
    }
  };
  markRect(0, 0, 9, 9);
  markRect(0, gridSize - 8, 9, 8);
  markRect(gridSize - 8, 0, 8, 9);
  for (let i = 0; i < gridSize; i++) {
    isFunc[6][i] = true;
    isFunc[i][6] = true;
  }
  const centers = ALIGNMENT_POS[version] || [];
  for (const r of centers) {
    for (const c of centers) {
      if ((r === 6 && c === 6) || (r === 6 && c > 10) || (c === 6 && r > 10)) continue;
      markRect(r - 2, c - 2, 5, 5);
    }
  }

  // Zig-zag read bits bottom-right upward/downward
  const bits = [];
  let dirUp = true;
  for (let col = gridSize - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < gridSize; i++) {
      const r = dirUp ? gridSize - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (!isFunc[r][c]) {
          const val = grid[r][c] ^ (isMaskBit(mask, r, c) ? 1 : 0);
          bits.push(val);
        }
      }
    }
    dirUp = !dirUp;
  }

  // Group raw bits into codewords & de-interleave EC blocks (V5-H has 4 blocks of 11,11,12,12 data codewords = 46 bytes)
  const rawCodewords = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let cw = 0;
    for (let b = 0; b < 8; b++) cw = (cw << 1) | bits[i + b];
    rawCodewords.push(cw);
  }

  let dataCodewords = rawCodewords;
  if (version === 5) {
    const blocks = [[], [], [], []];
    const blockSizes = [11, 11, 12, 12];
    let idx = 0;
    for (let c = 0; c < 12; c++) {
      for (let b = 0; b < 4; b++) {
        if (c < blockSizes[b]) {
          blocks[b].push(rawCodewords[idx++]);
        }
      }
    }
    dataCodewords = blocks.flat();
  }

  const dataBits = [];
  for (const cw of dataCodewords) {
    for (let b = 7; b >= 0; b--) {
      dataBits.push((cw >> b) & 1);
    }
  }

  const readBits = (offset, count) => {
    let val = 0;
    for (let i = 0; i < count; i++) {
      val = (val << 1) | dataBits[offset + i];
    }
    return val;
  };

  const mode = readBits(0, 4);
  expect(mode).toBe(0b0100); // Byte mode
  const byteLen = readBits(4, 8);
  const bytes = [];
  for (let i = 0; i < byteLen; i++) {
    bytes.push(readBits(12 + i * 8, 8));
  }
  return Buffer.from(bytes).toString('utf8');
}

describe('QR Code & Promotional Poster Production URL & PNG Verification', () => {
  it('defaults to https://dairy-five-omega.vercel.app/ when running on localhost without DB/env override', () => {
    expect(PRODUCTION_APP_URL).toBe('https://dairy-five-omega.vercel.app/');
    expect(
      resolveProductionQrUrl({
        publicAppUrl: '',
        envAppUrl: 'http://localhost:5173',
        runtimeOrigin: 'http://localhost:5173',
      })
    ).toBe('https://dairy-five-omega.vercel.app/');

    // Never falls back to 127.0.0.1 or localhost even if saved in settings
    expect(
      resolveProductionQrUrl({
        publicAppUrl: 'http://127.0.0.1:5173',
        envAppUrl: '',
        runtimeOrigin: 'http://localhost:5173',
      })
    ).toBe('https://dairy-five-omega.vercel.app/');

    // Respects valid non-localhost Admin Settings or VITE_APP_URL
    expect(
      resolveProductionQrUrl({
        publicAppUrl: 'https://custom.aminammadairy.in/',
        envAppUrl: 'http://localhost:5173',
        runtimeOrigin: 'http://localhost:5173',
      })
    ).toBe('https://custom.aminammadairy.in/');

    expect(
      resolveProductionQrUrl({
        publicAppUrl: '',
        envAppUrl: 'https://dairy-five-omega.vercel.app/',
        runtimeOrigin: 'http://localhost:5173',
      })
    ).toBe('https://dairy-five-omega.vercel.app/');
  });

  it('validates QR URLs and blocks localhost/invalid URLs from download', () => {
    expect(isLocalhostUrl('http://localhost:5173')).toBe(true);
    expect(isLocalhostUrl('https://127.0.0.1:4173/')).toBe(true);
    expect(isLocalhostUrl('https://dairy-five-omega.vercel.app/')).toBe(false);

    const localCheck = validateQrTargetUrl('http://localhost:5173');
    expect(localCheck.valid).toBe(false);
    expect(localCheck.isLocalhost).toBe(true);

    const invalidCheck = validateQrTargetUrl('javascript:alert(1)');
    expect(invalidCheck.valid).toBe(false);

    const prodCheck = validateQrTargetUrl('https://dairy-five-omega.vercel.app/');
    expect(prodCheck.valid).toBe(true);
    expect(prodCheck.url).toBe('https://dairy-five-omega.vercel.app/');
  });

  it('generates a scannable PNG and Data URL decoding back to exact https://dairy-five-omega.vercel.app/', async () => {
    const resolvedUrl = resolveProductionQrUrl({
      publicAppUrl: '',
      envAppUrl: 'http://localhost:5173',
      runtimeOrigin: 'http://localhost:5173',
    });

    const pngBuffer = await QRCode.toBuffer(resolvedUrl, QR_IMAGE_OPTIONS);
    expect(pngBuffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(decodeQrPngBytePayload(pngBuffer)).toBe('https://dairy-five-omega.vercel.app/');

    const dataUrl = await QRCode.toDataURL(resolvedUrl, QR_IMAGE_OPTIONS);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const decodedFromDataUrl = decodeQrPngBytePayload(
      Buffer.from(dataUrl.replace('data:image/png;base64,', ''), 'base64')
    );
    expect(decodedFromDataUrl).toBe('https://dairy-five-omega.vercel.app/');
  });

  it('wires production QR validation, poster copy, download/print guards, and share fallback in Admin pages', () => {
    const qrPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminQrCodePage.jsx'), 'utf8');
    const settingsPage = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminSettingsPage.jsx'), 'utf8');

    expect(qrPage).toContain('resolveProductionQrUrl');
    expect(qrPage).toContain('validateQrTargetUrl');
    expect(qrPage).toContain('disabled={!urlCheck.valid || !qrDataUrl}');
    expect(qrPage).toContain('Scan to Order Fresh Milk from Aminamma Gari Dairy');
    expect(qrPage).toContain('Fresh Farm Buffalo &amp; Cow Milk');
    expect(qrPage).toContain('Daily Morning &amp; Evening Subscriptions');
    expect(qrPage).toContain('navigator.clipboard.writeText');
    expect(qrPage).toContain('window.print()');

    expect(settingsPage).toContain('validateQrTargetUrl');
    expect(settingsPage).toContain('PRODUCTION_APP_URL');
  });
});

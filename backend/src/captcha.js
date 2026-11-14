"use strict";
/**
 * Real graphic captcha: random digits rendered as a PNG, pure Node.
 * Zero dependencies — the PNG is assembled by hand (IHDR/IDAT/IEND with
 * node:zlib deflate) and the digits come from a small 5x7 bitmap font.
 * The server never returns the code; the client reads it off the image.
 */
const zlib = require("node:zlib");
const crypto = require("node:crypto");

const CAPTCHA_TTL_MS = 5 * 60 * 1000; // a captcha is good for 5 minutes, once
const CAPTCHA_LENGTH = 4;

/* 5x7 bitmap font, digits 0-9. Each row is a 5-bit value, MSB = left pixel. */
const FONT = {
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  "3": [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
};

function generateCode() {
  let s = String(1 + crypto.randomInt(9)); // first digit 1-9
  for (let i = 1; i < CAPTCHA_LENGTH; i++) s += String(crypto.randomInt(10));
  return s;
}
function newToken() {
  return crypto.randomBytes(16).toString("hex");
}

/* ---------------- PNG encoding ---------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0);
  crc.copy(out, 8 + data.length);
  return out;
}
function encodePng(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type 2 = RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + width * 3) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------------- rendering ---------------- */
function renderCaptcha(code) {
  const W = 120, H = 40, SCALE = 3;
  const px = Buffer.alloc(W * H * 3);
  const bg = [200 + Math.floor(Math.random() * 45), 200 + Math.floor(Math.random() * 45), 200 + Math.floor(Math.random() * 45)];
  for (let i = 0; i < W * H; i++) { px[i * 3] = bg[0]; px[i * 3 + 1] = bg[1]; px[i * 3 + 2] = bg[2]; }
  const set = (x, y, c) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const o = (y * W + x) * 3;
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2];
  };
  const line = (x0, y0, x1, y1, c) => {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, x = x0, y = y0;
    for (;;) {
      set(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  };
  const ink = [Math.floor(Math.random() * 100), Math.floor(Math.random() * 100), Math.floor(Math.random() * 100)];
  // noise lines first, then digits on top
  for (let i = 0; i < 4; i++) {
    const c = [120 + Math.floor(Math.random() * 100), 120 + Math.floor(Math.random() * 100), 120 + Math.floor(Math.random() * 100)];
    line(Math.floor(Math.random() * W), Math.floor(Math.random() * H),
      Math.floor(Math.random() * W), Math.floor(Math.random() * H), c);
  }
  const totalW = code.length * 5 * SCALE + (code.length - 1) * 8;
  let x = Math.floor((W - totalW) / 2);
  for (const ch of code) {
    const glyph = FONT[ch] || FONT["0"];
    const dy = Math.floor(Math.random() * 7) - 3; // per-digit vertical jitter
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if ((glyph[gy] >> (4 - gx)) & 1) {
          for (let sy = 0; sy < SCALE; sy++) {
            for (let sx = 0; sx < SCALE; sx++) {
              set(x + gx * SCALE + sx, 9 + dy + gy * SCALE + sy, ink);
            }
          }
        }
      }
    }
    x += 5 * SCALE + 8;
  }
  for (let i = 0; i < 40; i++) {
    set(Math.floor(Math.random() * W), Math.floor(Math.random() * H),
      [Math.floor(Math.random() * 150), Math.floor(Math.random() * 150), Math.floor(Math.random() * 150)]);
  }
  return encodePng(W, H, px);
}

module.exports = { generateCode, newToken, renderCaptcha, CAPTCHA_TTL_MS, CAPTCHA_LENGTH };

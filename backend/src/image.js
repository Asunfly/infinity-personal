"use strict";
/**
 * Image type detection from magic bytes, shared by everything that stores or
 * serves bytes it did not author (uploads, fetched site icons, legacy icon
 * cache). The declared Content-Type / file extension of such data is never
 * trusted on its own.
 */
const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
};
/* Raster formats a user may upload. SVG is deliberately absent: it is an
 * active document format and no client upload path produces it. */
const UPLOAD_EXTS = new Set(["png", "jpg", "gif", "webp", "ico", "bmp", "avif"]);

/** Returns the canonical extension ("png", "jpg", ...) or "" when unknown. */
function sniffExt(buf) {
  if (!buf || buf.length < 4) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "gif";
  if (buf.length >= 12 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return "webp";
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return "ico";
  if (buf[0] === 0x42 && buf[1] === 0x4d) return "bmp";
  if (buf.length >= 12 && buf.subarray(4, 8).toString("latin1") === "ftyp" &&
      /^(avif|avis)$/.test(buf.subarray(8, 12).toString("latin1"))) return "avif";
  // SVG is text: accept an <svg> root after an optional BOM, XML prolog,
  // comment or SVG doctype, but never an HTML document that embeds one.
  const head = buf.subarray(0, 1024).toString("utf8").replace(/^\uFEFF/, "").trimStart().toLowerCase();
  if (head.startsWith("<") && head.includes("<svg") && !/^<(?:!doctype\s+html|html|head|body)\b/.test(head)) return "svg";
  return "";
}
function sniffType(buf) {
  return TYPES[sniffExt(buf)] || "";
}
function typeForExt(ext) {
  return TYPES[String(ext || "").toLowerCase()] || "";
}
function extForType(type) {
  const t = String(type || "").split(";")[0].trim().toLowerCase();
  for (const [ext, mime] of Object.entries(TYPES)) if (mime === t) return ext;
  if (t === "image/jpg") return "jpg";
  if (t === "image/vnd.microsoft.icon") return "ico";
  return "";
}

module.exports = { TYPES, UPLOAD_EXTS, sniffExt, sniffType, typeForExt, extForType };

/**
 * Pure helpers for the image folder: which source a file belongs to (first-level folder), its room or
 * place (second-level folder), stock credits, and labels guessed from names when AI is not available.
 */
import path from "node:path";
import type { ImageSource } from "../db/schema";
import type { ImageGroup } from "../workspace-settings";
import { normalizeVi } from "../research/text";

export const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"] as const;
/** Found in phone exports but not decodable by the bundled sharp build on Windows. */
export const UNSUPPORTED_EXTENSIONS = [".heic", ".heif", ".avif", ".tif", ".tiff", ".gif", ".bmp"] as const;
export const CREDITS_FILE = "nguon.csv";

export const STOCK_SITES = ["pexels", "unsplash"] as const;
export type StockSite = (typeof STOCK_SITES)[number];

import { IMAGE_KINDS, type ImageKind } from "./kinds";

export { IMAGE_KINDS, IMAGE_KIND_KEYS, type ImageKind } from "./kinds";

/** Windows paths and Drive names may be NFD; everything stored is NFC with forward slashes. */
export function toRelPath(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join("/").normalize("NFC");
}

export function extOf(relPath: string): string {
  return path.extname(relPath).toLowerCase();
}

/** The group a first-level folder name belongs to (diacritic- and case-insensitive). */
export function groupOfFolder(name: string, groups: ImageGroup[]): ImageGroup | undefined {
  const n = normalizeVi(name.normalize("NFC"));
  return groups.find((g) => normalizeVi(g.folder.normalize("NFC")) === n);
}

/** First-level folder -> its group's role (stored as source), second-level folder -> room/place. Null outside the groups. */
export function classify(relPath: string, groups: ImageGroup[]): { source: ImageSource; groupName: string } | null {
  const parts = relPath.normalize("NFC").split("/");
  if (parts.length < 2) return null;
  const g = groupOfFolder(parts[0], groups);
  if (!g) return null;
  return { source: g.role, groupName: parts.length >= 3 ? parts[1].trim() : "" };
}

export type Credit = { author: string; site: StockSite; url: string | null };

function siteOf(s: string): StockSite | null {
  const n = s.trim().toLowerCase();
  return STOCK_SITES.find((x) => n === x || n.includes(`${x}.com`)) ?? null;
}

/** Minimal CSV (quoted fields, commas, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

/**
 * `nguon.csv`: header `file,tac_gia,nguon,link` (column order from the header). Keys are file names
 * (NFC, lower case). Rows whose site is not Pexels/Unsplash are left out.
 */
export function parseCreditsCsv(text: string): Map<string, Credit> {
  const rows = parseCsv(text);
  const out = new Map<string, Credit>();
  if (rows.length === 0) return out;
  const header = rows[0].map((h) => normalizeVi(h).replace(/\s+/g, "_"));
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const iFile = col(["file", "ten_file"]);
  const iAuthor = col(["tac_gia", "author"]);
  const iSite = col(["nguon", "source"]);
  const iLink = col(["link", "url"]);
  if (iFile < 0 || iAuthor < 0 || iSite < 0) return out;
  for (const r of rows.slice(1)) {
    const file = (r[iFile] ?? "").trim();
    const author = (r[iAuthor] ?? "").trim();
    const site = siteOf(r[iSite] ?? "");
    if (!file || !author || !site) continue;
    const link = iLink >= 0 ? (r[iLink] ?? "").trim() : "";
    out.set(file.normalize("NFC").toLowerCase(), { author, site, url: /^https?:\/\//.test(link) ? link : null });
  }
  return out;
}

/** `<mô tả> - <tác giả> - <pexels|unsplash>.<ext>` -> credit, else null. */
export function creditFromFileName(fileName: string): Credit | null {
  const stem = path.basename(fileName, path.extname(fileName)).normalize("NFC");
  const parts = stem.split(/\s+-\s+/);
  if (parts.length < 3) return null;
  const site = siteOf(parts[parts.length - 1]);
  const author = parts[parts.length - 2].trim();
  return site && author ? { author, site, url: null } : null;
}

const KIND_WORDS: [ImageKind, string[]][] = [
  ["bon_tam", ["bon tam", "bathtub", "bath tub"]],
  ["phong_tam", ["phong tam", "nha tam", "toilet", "wc", "bathroom", "shower"]],
  ["bep", ["bep", "kitchen"]],
  ["phong_ngu", ["giuong", "phong ngu", "bedroom", "bed"]],
  ["mon_an", ["pho", "bun", "banh mi", "com", "mon", "food", "dish"]],
  ["do_uong", ["ca phe", "cafe", "coffee", "tra", "drink", "nuoc"]],
  ["duong_pho", ["duong", "pho di bo", "hem", "street", "alley"]],
  ["mat_tien", ["mat tien", "facade", "toa nha", "building"]],
  ["canh_quan", ["cong vien", "ho", "nha tho", "chua", "park", "view"]],
  ["chi_tiet", ["chi tiet", "detail", "decor"]],
  ["toan_canh", ["toan canh", "tong the", "overview", "wide"]],
];

function humanStem(fileName: string): string {
  return path
    .basename(fileName, path.extname(fileName))
    .normalize("NFC")
    .replace(/\s+-\s+(pexels|unsplash)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\b(img|dsc|pxl|photo|image)[-_ ]?\d+\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Labels from folder and file names only (fallback when AI cannot see the image). */
export function labelsFromNames(relPath: string, source: ImageSource, groupName: string): { kind: ImageKind; description: string; alt: string } {
  const hay = ` ${normalizeVi(relPath.replace(/[/_.-]+/g, " "))} `;
  const kind = KIND_WORDS.find(([, words]) => words.some((w) => hay.includes(` ${w} `)))?.[0] ?? (source === "room" ? "toan_canh" : "khac");
  const stem = source === "stock" ? humanStem(relPath).split(/\s+-\s+/)[0] : humanStem(relPath);
  const meaningful = /[a-zà-ỹ]{3,}/i.test(stem) && !/^\d+$/.test(stem) ? stem : "";
  const kindLabel = IMAGE_KINDS[kind];
  const description = [groupName, meaningful].filter(Boolean).join(" - ") || kindLabel;
  const alt = groupName ? `${kindLabel} - ${groupName}` : meaningful || kindLabel;
  return { kind, description, alt };
}

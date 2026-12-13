// Product pictures. The files live in the desktop app's own folder (copied there on import);
// this keeps which picture belongs to which product, and matches imported pictures to products.

import { useSyncExternalStore } from 'react';
import type { Product } from '../App';
import { parseCsv } from './csv';

/** What the desktop app returns after copying a folder of pictures. */
export type ImportedPictures = { folder: string; files: string[]; skipped: number; manifest: string };

/** Product id → picture file name */
export type PictureMap = Record<string, string>;

export const PICTURES_KEY = 'pos_product_pictures';
const REVISION_KEY = 'pos_product_pictures_rev';
const SHOW_KEY = 'pos_show_product_pictures';

export const picturesAvailable = () => Boolean(window.electronAPI?.importPicturesFolder);

const readPictures = (): PictureMap => {
  try {
    const value = JSON.parse(localStorage.getItem(PICTURES_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

type PicturesState = { pictures: PictureMap; count: number; revision: number; show: boolean };

const makeState = (pictures: PictureMap, revision: number, show: boolean): PicturesState => ({
  pictures,
  count: Object.keys(pictures).length,
  revision,
  show,
});

let state = makeState(readPictures(), Number(localStorage.getItem(REVISION_KEY)) || 0, localStorage.getItem(SHOW_KEY) !== 'off');
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const update = (next: PicturesState) => {
  state = next;
  listeners.forEach((listener) => listener());
};

export const useProductPictures = () => useSyncExternalStore(subscribe, () => state);

/** The address the screen loads a picture from. The revision makes a replaced file show its new content. */
export const pictureUrl = (file: string | undefined, revision: number): string | null =>
  file ? `pos-picture://pic/${encodeURIComponent(file)}?v=${revision}` : null;

/** Pictures only change the product tiles once there are some, and while the setting is on. */
export const picturesShown = (s: PicturesState) => s.show && s.count > 0;

// A new revision is used whenever files are copied in, since a re-import can replace a file under the same name
const savePictures = (pictures: PictureMap, newFiles: boolean) => {
  const revision = newFiles ? state.revision + 1 : state.revision;
  localStorage.setItem(PICTURES_KEY, JSON.stringify(pictures));
  if (newFiles) localStorage.setItem(REVISION_KEY, String(revision));
  update(makeState(pictures, revision, state.show));
};

export const getProductPicture = (productId: string | undefined): string | null => (productId ? state.pictures[productId] ?? null : null);

export const setProductPicture = (productId: string, file: string | null) => {
  const pictures = { ...state.pictures };
  if (file) pictures[productId] = file;
  else delete pictures[productId];
  savePictures(pictures, Boolean(file));
};

export const assignPictures = (assignments: Array<{ productId: string; file: string }>) => {
  const pictures = { ...state.pictures };
  for (const { productId, file } of assignments) pictures[productId] = file;
  savePictures(pictures, true);
};

/** After an import copied files in: shows any file that was replaced under the same name. */
export const picturesCopied = () => savePictures(state.pictures, true);

export const removeAllPictures = async () => {
  await window.electronAPI.clearProductPictures();
  savePictures({}, true);
};

export const setShowPictures = (show: boolean) => {
  localStorage.setItem(SHOW_KEY, show ? 'on' : 'off');
  update(makeState(state.pictures, state.revision, show));
};

// ---------- matching ----------

export type PictureMatch = {
  productId: string;
  productName: string;
  file: string;
  /** Sure matches are ticked in the review; possible ones wait for the user to tick them. */
  sure: boolean;
  reason: string;
  /** The picture the product has now, if it has a different one */
  current?: string;
};

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// "GIN 2x2.jpg" → "GIN 2x2"; the picture download adds " (barcode)" when two products share a name
const fileTitle = (file: string) => file.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)$/, '');

type ManifestRow = { productId: string; barcode: string; file: string; flagged: boolean };

// manifest.csv comes with the downloaded pictures: which product and barcode each file was found for
const readManifest = (text: string): ManifestRow[] => {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const [idCol, barcodeCol, fileCol, checkCol] = [col('product_id'), col('barcode'), col('file'), col('check')];
  if (fileCol < 0) return [];
  return rows.slice(1).map((row) => ({
    productId: idCol >= 0 ? (row[idCol] ?? '').trim() : '',
    barcode: barcodeCol >= 0 ? (row[barcodeCol] ?? '').trim() : '',
    file: (row[fileCol] ?? '').trim(),
    flagged: checkCol >= 0 && (row[checkCol] ?? '').trim().toUpperCase() === 'CHECK',
  }));
};

/**
 * Proposes one picture per product, best evidence first:
 * 1. manifest.csv names the product (or one of its barcodes). Rows the download flagged are only possible.
 * 2. The file name is the product name (ignoring case, spacing and punctuation).
 * 3. One name contains every word of the other ("2x2" and "GIN 2x2"): possible only.
 * Products that already have exactly that picture are left out.
 */
export const matchPictures = (products: Product[], files: string[], manifestText: string, current: PictureMap): PictureMatch[] => {
  const available = new Set(files);
  const found = new Map<string, Omit<PictureMatch, 'productId' | 'productName' | 'current'>>();
  const propose = (product: Product | undefined, file: string, sure: boolean, reason: string) => {
    if (product && !found.has(product.id)) found.set(product.id, { file, sure, reason });
  };

  const byId = new Map(products.map((p) => [p.id, p]));
  const byBarcode = new Map<string, Product>();
  for (const p of products) for (const code of p.barcodes) if (code.trim() && !byBarcode.has(code.trim())) byBarcode.set(code.trim(), p);

  for (const row of readManifest(manifestText)) {
    if (!available.has(row.file)) continue; // deleted from the folder during review
    const reason = row.flagged ? 'Found online under a different name. Check it.' : 'Found by barcode';
    propose(byId.get(row.productId) ?? (row.barcode ? byBarcode.get(row.barcode) : undefined), row.file, !row.flagged, reason);
  }

  const byName = new Map<string, string>();
  for (const file of files) {
    const key = normalize(fileTitle(file));
    if (key && !byName.has(key)) byName.set(key, file);
  }
  for (const p of products) {
    const file = byName.get(normalize(p.name));
    if (file) propose(p, file, true, 'Same name');
  }

  // Word index of the file names, so each product only compares with files sharing a word
  const fileWords = files.map((file) => new Set(normalize(fileTitle(file)).split(' ').filter(Boolean)));
  const filesByWord = new Map<string, number[]>();
  fileWords.forEach((words, i) => words.forEach((w) => filesByWord.set(w, [...(filesByWord.get(w) ?? []), i])));
  const contains = (big: Set<string>, small: Set<string>) => small.size > 0 && Array.from(small).every((w) => big.has(w));

  for (const p of products) {
    if (found.has(p.id)) continue;
    const words = new Set(normalize(p.name).split(' ').filter(Boolean));
    const candidates = new Set<number>();
    words.forEach((w) => filesByWord.get(w)?.forEach((i) => candidates.add(i)));
    let best = -1;
    let bestScore = 0;
    let tie = false;
    candidates.forEach((i) => {
      const other = fileWords[i];
      const small = other.size <= words.size ? other : words;
      const big = small === other ? words : other;
      if (!contains(big, small) || Array.from(small).join('').length < 3) return;
      const score = small.size / big.size;
      if (score > bestScore) {
        best = i;
        bestScore = score;
        tie = false;
      } else if (score === bestScore) tie = true;
    });
    if (best >= 0 && !tie) propose(p, files[best], false, `Similar name: “${fileTitle(files[best])}”`);
  }

  const matches: PictureMatch[] = [];
  found.forEach((match, productId) => {
    if (current[productId] === match.file) return;
    matches.push({ productId, productName: byId.get(productId)!.name, ...match, current: current[productId] });
  });
  return matches.sort((a, b) => a.productName.localeCompare(b.productName));
};

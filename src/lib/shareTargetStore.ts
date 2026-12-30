export interface IncomingSharePayload {
  title: string;
  text: string;
  url: string;
  fileBlob: Blob | null;
  fileName: string;
  fileType: string;
  receivedAtMs: number;
}

export interface StagedSharedPhoto {
  dataUrl: string;
  fileName: string;
  receivedAtMs: number;
}

const SHARE_TARGET_DB_NAME = 'bookish-share-target-v1';
const SHARE_TARGET_STORE_NAME = 'incoming';
const SHARE_TARGET_LATEST_KEY = 'latest';

let stagedSharedPhoto: StagedSharedPhoto | null = null;

export function stageSharedPhotoForScanner(photo: StagedSharedPhoto): void {
  stagedSharedPhoto = photo;
}

export function consumeStagedSharedPhoto(): StagedSharedPhoto | null {
  const current = stagedSharedPhoto;
  stagedSharedPhoto = null;
  return current;
}

function openShareTargetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(SHARE_TARGET_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_TARGET_STORE_NAME)) {
        db.createObjectStore(SHARE_TARGET_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Unable to open Share Target IndexedDB'));
  });
}

export async function hasPendingIncomingSharePayload(): Promise<boolean> {
  try {
    const db = await openShareTargetDb();
    return await new Promise<boolean>(resolve => {
      try {
        const tx = db.transaction(SHARE_TARGET_STORE_NAME, 'readonly');
        const store = tx.objectStore(SHARE_TARGET_STORE_NAME);
        const getReq = store.get(SHARE_TARGET_LATEST_KEY);
        let found = false;

        getReq.onsuccess = () => {
          found = Boolean(getReq.result && typeof getReq.result === 'object');
        };
        tx.oncomplete = () => {
          db.close();
          resolve(found);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
        tx.onabort = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

export async function consumeIncomingSharePayload(): Promise<IncomingSharePayload | null> {
  try {
    const db = await openShareTargetDb();
    return await new Promise<IncomingSharePayload | null>((resolve, reject) => {
      const tx = db.transaction(SHARE_TARGET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SHARE_TARGET_STORE_NAME);
      const getReq = store.get(SHARE_TARGET_LATEST_KEY);
      let result: IncomingSharePayload | null = null;

      getReq.onsuccess = () => {
        const raw = getReq.result as Partial<IncomingSharePayload> | undefined;
        if (raw && typeof raw === 'object') {
          result = {
            title: typeof raw.title === 'string' ? raw.title : '',
            text: typeof raw.text === 'string' ? raw.text : '',
            url: typeof raw.url === 'string' ? raw.url : '',
            fileBlob: raw.fileBlob instanceof Blob ? raw.fileBlob : null,
            fileName: typeof raw.fileName === 'string' ? raw.fileName : '',
            fileType: typeof raw.fileType === 'string' ? raw.fileType : '',
            receivedAtMs:
              typeof raw.receivedAtMs === 'number'
                ? raw.receivedAtMs
                : Date.now(),
          };
          store.delete(SHARE_TARGET_LATEST_KEY);
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed reading Share Target payload'));
      };
    });
  } catch {
    return null;
  }
}

function findIsbnInText(candidate: string): string | null {
  if (!candidate) {
    return null;
  }
  // Match ISBN-13 (978/979 with optional hyphens/spaces)
  const isbn13Match = candidate.match(
    /(?:^|[^0-9])(97[89][-\s]?(?:\d[-\s]?){9}\d)(?:$|[^0-9])/,
  );
  if (isbn13Match?.[1]) {
    const digits = isbn13Match[1].replace(/[-\s]/g, '');
    if (digits.length === 13) {
      return digits;
    }
  }

  // Match Amazon /dp/<10-char ISBN> or /gp/product/<10-char ISBN>
  const amazonAsinMatch = candidate.match(
    /\/(?:dp|gp\/product)\/(\d{9}[\dXx])(?:[/?#]|$)/,
  );
  if (amazonAsinMatch?.[1]) {
    return amazonAsinMatch[1].toUpperCase();
  }

  // Match explicit ISBN-10 preceded by ISBN label or standalone 10-char book code starting with 0/1
  const labeledIsbn10 = candidate.match(
    /isbn(?:-10)?[:\s]+([0-9][-\s]?(?:[0-9][-\s]?){8}[0-9Xx])\b/i,
  );
  if (labeledIsbn10?.[1]) {
    return labeledIsbn10[1].replace(/[-\s]/g, '').toUpperCase();
  }

  return null;
}

function extractTitleSlugFromBookUrl(rawUrl: string): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    // Goodreads: /book/show/12345.The_Left_Hand_of_Darkness or /book/show/12345-the-left-hand-of-darkness
    const goodreadsMatch = parsed.pathname.match(
      /\/book\/show\/\d+[.-]([A-Za-z0-9_-]+)/,
    );
    if (goodreadsMatch?.[1]) {
      return goodreadsMatch[1].replace(/[_-]+/g, ' ').trim();
    }
    // Bookshop.org: /p/books/the-left-hand-of-darkness-ursula-k-le-guin/12345
    const bookshopMatch = parsed.pathname.match(/\/p\/books\/([A-Za-z0-9_-]+)/);
    if (bookshopMatch?.[1]) {
      return bookshopMatch[1].replace(/[_-]+/g, ' ').trim();
    }
    // Amazon title slug: /Left-Hand-Darkness-Ursula-Guin/dp/...
    const amazonSlugMatch = parsed.pathname.match(
      /^\/([A-Za-z0-9-]+)\/dp\/[A-Za-z0-9]+/,
    );
    if (amazonSlugMatch?.[1]) {
      return amazonSlugMatch[1].replace(/-+/g, ' ').trim();
    }
  } catch {
    return null;
  }
  return null;
}

function stripUrlsAndSiteSuffixes(input: string): string {
  return input
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(
      /\s*[|\-–—]\s*(?:Goodreads|Amazon(?:\.[a-z.]+)?|Bookshop(?:\.org)?|Google Books|StoryGraph|Barnes\s*&\s*Noble).*$/i,
      '',
    )
    .replace(/^Check out\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractBookQueryFromSharedInput(input: {
  title?: string;
  text?: string;
  url?: string;
}): string {
  const combined = [input.url, input.text, input.title]
    .filter(Boolean)
    .join(' ');
  const detectedIsbn = findIsbnInText(combined);
  if (detectedIsbn) {
    return detectedIsbn;
  }

  const cleanedTitle = stripUrlsAndSiteSuffixes(input.title ?? '');
  if (cleanedTitle.length >= 2) {
    return cleanedTitle;
  }

  const cleanedText = stripUrlsAndSiteSuffixes(input.text ?? '');
  if (cleanedText.length >= 2) {
    return cleanedText.slice(0, 140);
  }

  const firstUrlMatch = combined.match(/https?:\/\/\S+/i);
  const candidateUrl = input.url?.trim() || firstUrlMatch?.[0] || '';
  const urlSlug = extractTitleSlugFromBookUrl(candidateUrl);
  if (urlSlug && urlSlug.length >= 2) {
    return urlSlug;
  }

  return '';
}

export function convertBlobToResizedJpegDataUrl(
  blob: Blob,
  maxDimension = 1920,
  quality = 0.85,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read shared image'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Empty image payload'));
        return;
      }
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        resolve(rawDataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width <= 0 || height <= 0) {
          resolve(rawDataUrl);
          return;
        }
        if (width > maxDimension || height > maxDimension) {
          const scale = Math.min(maxDimension / width, maxDimension / height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => {
        resolve(rawDataUrl);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(blob);
  });
}

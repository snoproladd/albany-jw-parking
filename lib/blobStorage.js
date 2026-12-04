/**
 * @file lib/blobStorage.js
 * @description Azure Blob Storage service for sign placement photos.
 *
 * Authentication: uses DefaultAzureCredential — in production this resolves
 * to the App Service's managed identity (which has Storage Blob Data
 * Contributor on the storage account); in development it falls back to
 * Azure CLI credentials (run `az login` to authenticate).
 *
 * Container: photos go into the `sign-photos` container with private
 * (no anonymous) access. Reads are gated by an authenticated proxy route
 * in signsRoutes.js, not direct public URLs.
 *
 * Blob naming convention: `{placement_id}-{timestamp}.{ext}`. The
 * placement_id prefix makes it easy to find/delete all photos for a
 * placement at the storage-browser level if needed. The timestamp
 * suffix prevents collisions if a placement's photo is re-uploaded.
 *
 * The blob name (NOT the full URL) is what gets stored in the
 * `sign_placements.photo_url` column. The proxy route assembles the URL
 * at read time.
 */

import crypto from "crypto";
import { BlobServiceClient } from "@azure/storage-blob";
import { DefaultAzureCredential } from "@azure/identity";
import sharp from "sharp";
import { getConfig } from "../src/config/azureConfig.js";

/** Name of the blob container holding sign photos. */
const CONTAINER_NAME = "sign-photos";

/** Name of the blob container for published PDFs and other files. */
const PUBLISHED_CONTAINER = "published-files";

/** Maximum allowed image dimension (px) after resize. */
const MAX_DIMENSION = 1600;

/** JPEG quality (1-100) for recompressed output. */
const JPEG_QUALITY = 85;

/** Cache the BlobServiceClient + container client so we don't reinit on every call. */
let _blobService = null;
let _containerClient = null;

/** Cached container client for the published-files container. */
let _publishedContainerClient = null;

/**
 * Get (or lazy-create) the cached BlobServiceClient + container client.
 * Returns null if the storage account isn't configured.
 *
 * azureConfig exposes CONFIG via an async getConfig() — we await it
 * here on first use and cache the resolved clients so subsequent
 * uploads/downloads are synchronous after the first hit.
 *
 * @returns {Promise<{ service: import('@azure/storage-blob').BlobServiceClient, container: import('@azure/storage-blob').ContainerClient } | null>}
 */
async function getClients() {
    if (_blobService && _containerClient) {
        return { service: _blobService, container: _containerClient };
    }

    const CONFIG = await getConfig();
    const account = CONFIG.SIGN_PHOTOS_STORAGE_ACCOUNT;
    if (!account) {
        return null;
    }

    const credential = new DefaultAzureCredential();
    const url = `https://${account.trim()}.blob.core.windows.net`;
    _blobService = new BlobServiceClient(url, credential);
    _containerClient = _blobService.getContainerClient(CONTAINER_NAME);
    return { service: _blobService, container: _containerClient };
}

/**
 * Pick a safe file extension based on the recompressed image. We always
 * output JPEG to keep the contract simple — `sharp` accepts JPEG, PNG,
 * WebP, HEIC, GIF, AVIF, TIFF on input and we normalise the output.
 *
 * @returns {string}
 */
function outputExtension() {
  return "jpg";
}

/**
 * Process an incoming image buffer with `sharp`: auto-rotate based on EXIF,
 * downscale to fit within MAX_DIMENSION x MAX_DIMENSION, strip EXIF metadata
 * (privacy + size), and encode as JPEG at JPEG_QUALITY.
 *
 * @param {Buffer} buffer  Raw uploaded bytes.
 * @returns {Promise<Buffer>} Processed JPEG bytes.
 */
export async function processImage(buffer) {
  const processed = await sharp(buffer)
    .rotate() // Honour EXIF Orientation tag before stripping it
    .resize({
      width: MAX_DIMENSION,
      height: MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({
      quality: JPEG_QUALITY,
      mozjpeg: true, // better compression at same quality
    })
    .toBuffer();
  return processed;
}

/**
 * Upload an image buffer for a placement. The input is processed
 * (resized/recompressed) before upload. The resulting blob name is
 * returned and should be stored in sign_placements.photo_url.
 *
 * @param {number} placementId   Numeric placement id.
 * @param {Buffer} buffer        Raw image bytes from the client upload.
 * @returns {Promise<string>}    The blob name (e.g. "42-1748812345.jpg").
 * @throws {Error} if storage is not configured or the upload fails.
 */
export async function uploadSignPhoto(placementId, buffer) {
  const clients = await getClients();
  if (!clients) {
    throw new Error("SIGN_PHOTOS_STORAGE_ACCOUNT is not configured.");
  }
  const processedBuffer = await processImage(buffer);

  const ext = outputExtension();
  const blobName = `${placementId}-${Date.now()}.${ext}`;
  const blockBlob = clients.container.getBlockBlobClient(blobName);

  await blockBlob.uploadData(processedBuffer, {
    blobHTTPHeaders: {
      blobContentType: "image/jpeg",
      blobCacheControl: "private, max-age=3600",
    },
  });

  return blobName;
}

/**
 * Stream a blob's bytes to an Express response. Sets Content-Type and
 * Cache-Control headers from the blob's stored properties.
 *
 * @param {string} blobName  Name returned from uploadSignPhoto().
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 * @throws {Error} if storage is not configured or the blob doesn't exist.
 */
export async function streamSignPhotoToResponse(blobName, res) {
  const clients = await getClients();
  if (!clients) {
    throw new Error("SIGN_PHOTOS_STORAGE_ACCOUNT is not configured.");
  }

  const blob = clients.container.getBlobClient(blobName);
  const exists = await blob.exists();
  if (!exists) {
    throw new Error(`Blob not found: ${blobName}`);
  }

  const props = await blob.getProperties();
  res.setHeader("Content-Type", props.contentType || "image/jpeg");
  res.setHeader(
    "Cache-Control",
    // Private + browser-side caching; volunteers reload the map often
    // and the photo is unchanged 99% of the time. Bump the etag check
    // on a re-upload by changing the blob name (we always do).
    "private, max-age=3600",
  );
  res.setHeader("Content-Length", String(props.contentLength));

  const downloadResponse = await blob.download(0);
  if (!downloadResponse.readableStreamBody) {
    throw new Error("Blob download returned no stream.");
  }
  downloadResponse.readableStreamBody.pipe(res);
  await new Promise((resolve, reject) => {
    downloadResponse.readableStreamBody.on("end", resolve);
    downloadResponse.readableStreamBody.on("error", reject);
  });
}

/**
 * Permanently delete a sign-photo blob. Safe to call even if the blob
 * doesn't exist (returns false in that case rather than throwing).
 *
 * @param {string} blobName
 * @returns {Promise<boolean>} True if a blob was deleted, false if it didn't exist.
 */
export async function deleteSignPhoto(blobName) {
  const clients = await getClients();
  if (!clients) {
    throw new Error("SIGN_PHOTOS_STORAGE_ACCOUNT is not configured.");
  }
  const blob = clients.container.getBlobClient(blobName);
  const result = await blob.deleteIfExists();
  return result.succeeded === true;
}

/**
 * Quick check used by health probes / debugging — verifies the container
 * is reachable with the current credentials.
 *
 * @returns {Promise<boolean>}
 */
export async function checkBlobAccess() {
  const clients = await getClients();
  if (!clients) return false;
  try {
    return await clients.container.exists();
  } catch {
    return false;
  }
}

// ─────────────────────────────────────────────────────────────
// Published files (PDFs, snapshots, etc.)
// ─────────────────────────────────────────────────────────────

/**
 * Get (or lazy-create) the container client for published files.
 *
 * @returns {Promise<import('@azure/storage-blob').ContainerClient | null>}
 */
async function getPublishedContainer() {
    if (_publishedContainerClient) return _publishedContainerClient;

    const CONFIG = await getConfig();
    const account = CONFIG.SIGN_PHOTOS_STORAGE_ACCOUNT;
    if (!account) return null;

    // Reuse the cached BlobServiceClient if available
    if (!_blobService) {
        const credential = new DefaultAzureCredential();
        const url = `https://${account.trim()}.blob.core.windows.net`;
        _blobService = new BlobServiceClient(url, credential);
    }

    _publishedContainerClient =
        _blobService.getContainerClient(PUBLISHED_CONTAINER);
    return _publishedContainerClient;
}

/**
 * Upload a file buffer to the published-files container.
 * Returns the blob name for storage in the DB.
 *
 * @param {Buffer} buffer       - Raw file bytes (e.g. PDF).
 * @param {string} filename     - Human-readable filename (after a random prefix, the blob name).
 * @param {string} [contentType="application/pdf"] - MIME type.
 * @returns {Promise<string>}   The blob name.
 */
export async function uploadPublishedFile(
    buffer,
    filename,
    contentType = "application/pdf",
) {
    const container = await getPublishedContainer();
    if (!container) {
        throw new Error(
            "SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (published-files).",
        );
    }

    // A random 32-hex-character prefix keeps names unique across publishes
    // and unguessable: the files are served without sign-in
    // (/schedule/pdf/:blobName), so the name is the only protection.
    // Older blobs use a millisecond timestamp prefix instead.
    const blobName = `${crypto.randomBytes(16).toString("hex")}-${filename}`;
    const blockBlob = container.getBlockBlobClient(blobName);

    await blockBlob.uploadData(buffer, {
        blobHTTPHeaders: {
            blobContentType: contentType,
            blobCacheControl: "private, max-age=86400",
        },
    });

    return blobName;
}

/**
 * Stream a published file blob to an Express response.
 *
 * @param {string} blobName
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function streamPublishedFileToResponse(blobName, res) {
    const container = await getPublishedContainer();
    if (!container) {
        throw new Error(
            "SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (published-files).",
        );
    }

    const blob = container.getBlobClient(blobName);
    const exists = await blob.exists();
    if (!exists) {
        throw new Error(`Published file blob not found: ${blobName}`);
    }

    const props = await blob.getProperties();
    res.setHeader("Content-Type", props.contentType || "application/pdf");
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.setHeader("Content-Length", String(props.contentLength));

    const downloadResponse = await blob.download(0);
    if (!downloadResponse.readableStreamBody) {
        throw new Error("Blob download returned no stream.");
    }
    downloadResponse.readableStreamBody.pipe(res);
    await new Promise((resolve, reject) => {
        downloadResponse.readableStreamBody.on("end", resolve);
        downloadResponse.readableStreamBody.on("error", reject);
    });
}

// ─────────────────────────────────────────────────────────────
// Rendezvous point photos
// ─────────────────────────────────────────────────────────────

/**
 * Upload an image buffer for a shift rendezvous point. Uses the same
 * sign-photos container and processImage pipeline as sign placement
 * photos. Blob name uses an "rv-" prefix to distinguish them.
 *
 * @param {number} scheduleAssignmentId  The schedule_assignments.id.
 * @param {Buffer} buffer                Raw image bytes from the client.
 * @returns {Promise<string>}            Blob name (e.g. "rv-42-1748812345.jpg").
 * @throws {Error} if storage is not configured or the upload fails.
 */

// ─────────────────────────────────────────────────────────────
// Lessons-learned photos
// ─────────────────────────────────────────────────────────────

/** Name of the blob container holding lessons-learned photos. */
const LESSONS_CONTAINER = 'lessons-learned';

/** Cached container client for the lessons-learned container. */
let _lessonsContainerClient = null;

/**
 * Get (or lazy-create) the container client for lessons-learned photos.
 *
 * @returns {Promise<import('@azure/storage-blob').ContainerClient | null>}
 */
async function getLessonsContainer() {
    if (_lessonsContainerClient) return _lessonsContainerClient;

    const CONFIG  = await getConfig();
    const account = CONFIG.SIGN_PHOTOS_STORAGE_ACCOUNT;
    if (!account) return null;

    if (!_blobService) {
        const credential = new DefaultAzureCredential();
        const url = `https://${account.trim()}.blob.core.windows.net`;
        _blobService = new BlobServiceClient(url, credential);
    }

    _lessonsContainerClient = _blobService.getContainerClient(LESSONS_CONTAINER);
    return _lessonsContainerClient;
}

/**
 * Upload a lesson photo buffer. Input is processed (resized/recompressed)
 * via the shared processImage pipeline. Returns the blob name to store in DB.
 *
 * Blob naming: `{lessonId}/{crypto.randomUUID()}.jpg`
 *
 * @param {number} lessonId  - DB lesson id (used as folder prefix).
 * @param {Buffer} buffer    - Raw image bytes from the client upload.
 * @returns {Promise<string>} The blob name.
 * @throws {Error} if storage is not configured or upload fails.
 */
export async function uploadLessonPhoto(lessonId, buffer) {
    const container = await getLessonsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (lessons-learned).');
    }
    const processedBuffer = await processImage(buffer);
    const blobName  = `${lessonId}/${crypto.randomUUID()}.jpg`;
    const blockBlob = container.getBlockBlobClient(blobName);

    await blockBlob.uploadData(processedBuffer, {
        blobHTTPHeaders: {
            blobContentType: 'image/jpeg',
            blobCacheControl: 'private, max-age=3600',
        },
    });

    return blobName;
}

/**
 * Stream a lessons-learned photo blob to an Express response.
 *
 * @param {string} blobName
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function streamLessonPhotoToResponse(blobName, res) {
    const container = await getLessonsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (lessons-learned).');
    }

    const blob   = container.getBlobClient(blobName);
    const exists = await blob.exists();
    if (!exists) throw new Error(`Lesson photo blob not found: ${blobName}`);

    const props = await blob.getProperties();
    res.setHeader('Content-Type',   props.contentType || 'image/jpeg');
    res.setHeader('Cache-Control',  'private, max-age=3600');
    res.setHeader('Content-Length', String(props.contentLength));

    const downloadResponse = await blob.download(0);
    if (!downloadResponse.readableStreamBody) {
        throw new Error('Blob download returned no stream.');
    }
    downloadResponse.readableStreamBody.pipe(res);
    await new Promise((resolve, reject) => {
        downloadResponse.readableStreamBody.on('end', resolve);
        downloadResponse.readableStreamBody.on('error', reject);
    });
}

/**
 * Permanently delete a lessons-learned photo blob.
 *
 * @param {string} blobName
 * @returns {Promise<boolean>}
 */
export async function deleteLessonPhotoBlob(blobName) {
    const container = await getLessonsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (lessons-learned).');
    }
    const blob   = container.getBlobClient(blobName);
    const result = await blob.deleteIfExists();
    return result.succeeded === true;
}

/**
 * Download a lesson photo blob and return its raw bytes as a Buffer.
 * Used by the internal PDF render route so Puppeteer can receive photos
 * as base64 data URIs without needing an authenticated session.
 *
 * @param {string} blobName  - Blob name stored in lessons_learned_photos.
 * @returns {Promise<Buffer>}
 * @throws {Error} if storage is not configured or the blob doesn't exist.
 */
export async function downloadLessonPhoto(blobName) {
    const container = await getLessonsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (lessons-learned).');
    }
    const blob   = container.getBlobClient(blobName);
    const exists = await blob.exists();
    if (!exists) throw new Error(`Lesson photo blob not found: ${blobName}`);

    const response = await blob.download(0);
    if (!response.readableStreamBody) {
        throw new Error('Blob download returned no stream.');
    }

    return new Promise((resolve, reject) => {
        const chunks = [];
        response.readableStreamBody.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        response.readableStreamBody.on('end',  () => resolve(Buffer.concat(chunks)));
        response.readableStreamBody.on('error', reject);
    });
}

/**
 * Upload a lessons-learned PDF report to the published-files container at a
 * fixed year-keyed path so repeated publishes overwrite the same blob.
 *
 * Blob name: `reports/lessons-learned/lessons-learned-{year}.pdf`
 *
 * @param {Buffer} buffer  - PDF bytes.
 * @param {number} year    - Convention year (used in the blob name).
 * @returns {Promise<string>} The blob name.
 */
export async function uploadLessonsLearnedReport(buffer, year) {
    const container = await getPublishedContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (published-files).');
    }

    const blobName  = `reports/lessons-learned/lessons-learned-${year}.pdf`;
    const blockBlob = container.getBlockBlobClient(blobName);

    await blockBlob.uploadData(buffer, {
        blobHTTPHeaders: {
            blobContentType: 'application/pdf',
            blobCacheControl: 'private, max-age=86400',
        },
    });

    return blobName;
}

// ─────────────────────────────────────────────
// Maps resource files (synced from SharePoint by lib/mapsSync.js)
// ─────────────────────────────────────────────

/** Name of the blob container holding synced Maps resource files. */
const MAPS_CONTAINER = 'maps-files';

/** Cached container client for the maps-files container. */
let _mapsContainerClient = null;

/**
 * Get (or lazy-create) the container client for Maps resource files.
 *
 * @returns {Promise<import('@azure/storage-blob').ContainerClient | null>}
 */
async function getMapsContainer() {
    if (_mapsContainerClient) return _mapsContainerClient;

    const CONFIG  = await getConfig();
    const account = CONFIG.SIGN_PHOTOS_STORAGE_ACCOUNT;
    if (!account) return null;

    if (!_blobService) {
        const credential = new DefaultAzureCredential();
        const url = `https://${account.trim()}.blob.core.windows.net`;
        _blobService = new BlobServiceClient(url, credential);
    }

    _mapsContainerClient = _blobService.getContainerClient(MAPS_CONTAINER);
    return _mapsContainerClient;
}

/**
 * Upload a Maps resource file's raw bytes to Blob Storage. Unlike the photo
 * upload helpers, this does NOT recompress/resize — map files may be PDFs,
 * Word docs, or images that must be preserved byte-for-byte.
 *
 * Blob naming: `{sourceItemId}-{sanitizedFileName}`, so re-syncing the same
 * SharePoint file overwrites its own blob rather than accumulating copies.
 *
 * @param {string} sourceItemId - Graph drive item ID, used as a stable prefix.
 * @param {string} fileName     - Original file name (used for extension/display).
 * @param {Buffer} buffer       - Raw file bytes.
 * @param {string|null} [mimeType] - Content type to set on the blob, if known.
 * @returns {Promise<string>} The blob name to store in map_files.blob_name.
 * @throws {Error} if storage is not configured or the upload fails.
 */
export async function uploadMapFile(sourceItemId, fileName, buffer, mimeType) {
    const container = await getMapsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (maps-files).');
    }

    const safeName  = (fileName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    const blobName  = `${sourceItemId}-${safeName}`;
    const blockBlob = container.getBlockBlobClient(blobName);

    await blockBlob.uploadData(buffer, {
        blobHTTPHeaders: {
            blobContentType:  mimeType || 'application/octet-stream',
            blobCacheControl: 'private, max-age=3600',
        },
    });

    return blobName;
}

/**
 * Stream a Maps resource file blob to an Express response.
 * Used by the /maps/file/:blobName proxy route (gated by viewMaps permission).
 *
 * @param {string} blobName
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 * @throws {Error} if storage is not configured or the blob does not exist.
 */
export async function streamMapFileToResponse(blobName, res) {
    const container = await getMapsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (maps-files).');
    }

    const blob   = container.getBlobClient(blobName);
    const exists = await blob.exists();
    if (!exists) throw new Error(`Map file blob not found: ${blobName}`);

    const props = await blob.getProperties();
    res.setHeader('Content-Type',   props.contentType || 'application/octet-stream');
    res.setHeader('Cache-Control',  'private, max-age=3600');
    res.setHeader('Content-Length', String(props.contentLength));

    const downloadResponse = await blob.download(0);
    if (!downloadResponse.readableStreamBody) {
        throw new Error('Blob download returned no stream.');
    }
    downloadResponse.readableStreamBody.pipe(res);
    await new Promise((resolve, reject) => {
        downloadResponse.readableStreamBody.on('end', resolve);
        downloadResponse.readableStreamBody.on('error', reject);
    });
}

/**
 * Permanently delete a Maps resource file blob. Called by lib/mapsSync.js
 * when a file has been removed from the source SharePoint folder.
 *
 * @param {string} blobName
 * @returns {Promise<boolean>} True if a blob was deleted, false if it didn't exist.
 */
export async function deleteMapFileBlob(blobName) {
    const container = await getMapsContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (maps-files).');
    }
    const blob   = container.getBlobClient(blobName);
    const result = await blob.deleteIfExists();
    return result.succeeded === true;
}

export async function uploadRendezvousPhoto(scheduleAssignmentId, buffer) {
    const clients = await getClients();
    if (!clients) {
        throw new Error("SIGN_PHOTOS_STORAGE_ACCOUNT is not configured.");
    }
    const processedBuffer = await processImage(buffer);

    const ext = outputExtension();
    const blobName = `rv-${scheduleAssignmentId}-${Date.now()}.${ext}`;
    const blockBlob = clients.container.getBlockBlobClient(blobName);

    await blockBlob.uploadData(processedBuffer, {
        blobHTTPHeaders: {
            blobContentType: "image/jpeg",
            blobCacheControl: "private, max-age=3600",
        },
    });

    return blobName;
}

// ── Decently run files (3.17.0) ─────────────────────────────────────────

/** Private container for Decently export / import files (lib/decentlyFiles.js). */
const DECENTLY_CONTAINER = 'decently-files';

/** Cached container client for the decently-files container. */
let _decentlyContainerClient = null;

/**
 * Get (or lazy-create) the container client for Decently run files.
 *
 * @returns {Promise<import('@azure/storage-blob').ContainerClient | null>}
 */
async function getDecentlyContainer() {
    if (_decentlyContainerClient) return _decentlyContainerClient;

    const CONFIG  = await getConfig();
    const account = CONFIG.SIGN_PHOTOS_STORAGE_ACCOUNT;
    if (!account) return null;

    if (!_blobService) {
        const credential = new DefaultAzureCredential();
        const url = `https://${account.trim()}.blob.core.windows.net`;
        _blobService = new BlobServiceClient(url, credential);
    }

    _decentlyContainerClient = _blobService.getContainerClient(DECENTLY_CONTAINER);
    return _decentlyContainerClient;
}

/**
 * Store a Decently CSV byte-for-byte (UTF-8). Overwrites a blob of the same
 * name (a run has one file).
 *
 * @param {string} blobName  From decentlyBlobName() in lib/decentlyFiles.js.
 * @param {string} text      The CSV.
 * @returns {Promise<number>} Bytes stored.
 * @throws {Error} if storage is not configured or the upload fails.
 */
export async function uploadDecentlyFile(blobName, text) {
    const container = await getDecentlyContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (decently-files).');
    }
    const buffer = Buffer.from(String(text), 'utf8');
    await container.getBlockBlobClient(blobName).uploadData(buffer, {
        blobHTTPHeaders: {
            blobContentType:  'text/csv; charset=utf-8',
            blobCacheControl: 'private, no-store',
        },
    });
    return buffer.length;
}

/**
 * Stream a Decently file to an Express response as a download.
 * Used by GET /api/recruits/decently-runs/:runId/file (decently.run).
 *
 * @param {string} blobName
 * @param {import('express').Response} res
 * @param {string} downloadName  File name offered to the browser.
 * @returns {Promise<void>}
 * @throws {Error} if storage is not configured or the blob does not exist.
 */
export async function streamDecentlyFileToResponse(blobName, res, downloadName) {
    const container = await getDecentlyContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (decently-files).');
    }

    const blob   = container.getBlobClient(blobName);
    const exists = await blob.exists();
    if (!exists) throw new Error(`Decently file blob not found: ${blobName}`);

    const props = await blob.getProperties();
    const safeName = String(downloadName || 'decently.csv').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type',        props.contentType || 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control',       'private, no-store');
    res.setHeader('Content-Length',      String(props.contentLength));

    const downloadResponse = await blob.download(0);
    if (!downloadResponse.readableStreamBody) {
        throw new Error('Blob download returned no stream.');
    }
    downloadResponse.readableStreamBody.pipe(res);
    await new Promise((resolve, reject) => {
        downloadResponse.readableStreamBody.on('end', resolve);
        downloadResponse.readableStreamBody.on('error', reject);
    });
}

/**
 * Delete a Decently file (rollover retention, lib/decentlyFiles.js).
 *
 * @param {string} blobName
 * @returns {Promise<boolean>} True if a blob was deleted, false if it didn't exist.
 * @throws {Error} if storage is not configured or the delete fails.
 */
export async function deleteDecentlyFileBlob(blobName) {
    const container = await getDecentlyContainer();
    if (!container) {
        throw new Error('SIGN_PHOTOS_STORAGE_ACCOUNT is not configured (decently-files).');
    }
    const result = await container.getBlockBlobClient(blobName).deleteIfExists();
    return !!result.succeeded;
}

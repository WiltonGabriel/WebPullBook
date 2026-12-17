/**
 * Lightweight, zero-dependency ZIP archive builder using native CompressionStream('deflate-raw').
 * Ensures the EPUB `mimetype` entry can be stored uncompressed as the first archive entry.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const MAX_ZIP32_UINT16 = 0xffff;
const MAX_ZIP32_UINT32 = 0xffffffff;

function validateZipEntryName(name, seenNames) {
  if (name.includes('\u0000') || name.includes('\\') || name.startsWith('/')) {
    throw new Error(`Unsafe ZIP entry path: ${name}`);
  }
  const segments = name.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`Unsafe ZIP entry path segment in: ${name}`);
  }
  if (seenNames.has(name)) {
    throw new Error(`Duplicate ZIP entry name: ${name}`);
  }
  seenNames.add(name);
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined' || bytes.length === 0) {
    return null;
  }
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function isAscii(bytes) {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] > 0x7f) return false;
  }
  return true;
}

/**
 * Create a ZIP archive Blob from a list of file entries.
 * @param {Array<{ name: string, data: Uint8Array | string, store?: boolean }>} entries
 * @returns {Promise<Blob>}
 */
export async function createZipBlob(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError('createZipBlob expects an array of entries');
  }
  if (entries.length > MAX_ZIP32_UINT16) {
    throw new RangeError(`ZIP entry count exceeds ZIP32 limit (${MAX_ZIP32_UINT16})`);
  }

  const encoder = new TextEncoder();
  const { dosTime, dosDate } = dosDateTime();
  const localParts = [];
  const centralRecords = [];
  const seenNames = new Set();
  let offset = 0;

  const prepared = [];
  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string' || entry.name.length === 0) {
      throw new Error('ZIP entry must define a non-empty string name');
    }
    validateZipEntryName(entry.name, seenNames);
    if (entry.data === undefined || entry.data === null) {
      throw new TypeError(`ZIP entry "${entry.name}" is missing data`);
    }
    let rawBytes;
    if (typeof entry.data === 'string') {
      rawBytes = encoder.encode(entry.data);
    } else if (entry.data instanceof Uint8Array) {
      rawBytes = entry.data;
    } else if (entry.data instanceof ArrayBuffer) {
      rawBytes = new Uint8Array(entry.data);
    } else {
      throw new TypeError(`ZIP entry "${entry.name}" data must be a string, Uint8Array, or ArrayBuffer`);
    }

    const nameBytes = encoder.encode(entry.name);
    if (nameBytes.length > MAX_ZIP32_UINT16) {
      throw new RangeError(`ZIP entry name exceeds 65535 bytes: ${entry.name}`);
    }
    if (rawBytes.length > MAX_ZIP32_UINT32) {
      throw new RangeError(`ZIP entry "${entry.name}" exceeds 4 GiB ZIP32 limit`);
    }
    prepared.push({
      name: entry.name,
      store: Boolean(entry.store),
      rawBytes,
      nameBytes,
      crc: crc32(rawBytes),
      flags: isAscii(nameBytes) ? 0x0000 : 0x0800
    });
  }

  const DEFLATE_BATCH = 4;
  for (let i = 0; i < prepared.length; i += DEFLATE_BATCH) {
    const batch = prepared.slice(i, i + DEFLATE_BATCH);
    const compressedList = await Promise.all(
      batch.map((item) => {
        if (!item.store && item.rawBytes.length > 64) {
          return deflateRaw(item.rawBytes);
        }
        return null;
      })
    );

    for (let j = 0; j < batch.length; j++) {
      const item = batch[j];
      const candidate = compressedList[j];
      const compressed = candidate && candidate.length < item.rawBytes.length ? candidate : null;
      const method = compressed ? 8 : 0;
      const payload = compressed ?? item.rawBytes;
      if (payload.length > MAX_ZIP32_UINT32 || offset > MAX_ZIP32_UINT32) {
        throw new RangeError(`ZIP archive exceeds 4 GiB ZIP32 offset/size limit at "${item.name}"`);
      }

      const localHeader = new Uint8Array(30 + item.nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, item.flags, true);
      lv.setUint16(8, method, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, item.crc, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, item.rawBytes.length, true);
      lv.setUint16(26, item.nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(item.nameBytes, 30);

      localParts.push(localHeader, payload);

      const centralHeader = new Uint8Array(46 + item.nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, item.flags, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, item.crc, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, item.rawBytes.length, true);
      cv.setUint16(28, item.nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(item.nameBytes, 46);

      centralRecords.push(centralHeader);
      offset += localHeader.length + payload.length;
      if (offset > MAX_ZIP32_UINT32) {
        throw new RangeError(`ZIP archive exceeds 4 GiB ZIP32 offset limit after "${item.name}"`);
      }
      // Drop reference to rawBytes once serialized
      item.rawBytes = null;
    }
  }

  let centralSize = 0;
  for (const rec of centralRecords) centralSize += rec.length;
  if (centralSize > MAX_ZIP32_UINT32) {
    throw new RangeError('ZIP central directory exceeds 4 GiB ZIP32 limit');
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralRecords.length, true);
  ev.setUint16(10, centralRecords.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralRecords, eocd], {
    type: 'application/epub+zip'
  });
}

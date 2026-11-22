#!/usr/bin/env node
/* A tiny deterministic ZIP writer.
 *
 * The extension download is a zip of `dist/extension`, and releases used to
 * make it by hand — which is how a 1.28 archive once sat under a 1.32 page.
 * Storing the writer here keeps the archive tied to the bytes that were just
 * packed, with no dependency and no shell-specific `Compress-Archive`.
 *
 * Deflate comes from node:zlib. A file that deflates larger is stored. */

import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xFFFFFFFF;
  for (const byte of buffer) c = TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosTime(date) {
  return ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xFFFF;
}

function dosDate(date) {
  return (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xFFFF;
}

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else files.push(path);
  }
  return files.sort();
}

export async function writeZip(sourceDir, outFile) {
  const files = await walk(sourceDir);
  if (!files.length) throw new Error(`nothing to zip in ${sourceDir}`);

  const entries = [];
  let offset = 0;
  for (const file of files) {
    const data = await readFile(file);
    const { mtime } = await stat(file);
    const name = Buffer.from(relative(sourceDir, file).split(sep).join('/'), 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const store = packed.length >= data.length;
    const body = store ? data : packed;

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034B50, 0);
    header.writeUInt16LE(20, 4);           // version needed
    header.writeUInt16LE(0x0800, 6);       // UTF-8 names
    header.writeUInt16LE(store ? 0 : 8, 8);
    header.writeUInt16LE(dosTime(mtime), 10);
    header.writeUInt16LE(dosDate(mtime), 12);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);

    entries.push({
      name, header, body, crc: crc32(data), method: store ? 0 : 8,
      size: data.length, offset,
    });
    offset += header.length + name.length + body.length;
  }

  const central = [];
  for (const entry of entries) {
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014B50, 0);
    head.writeUInt16LE(20, 4);             // version made by
    head.writeUInt16LE(20, 6);             // version needed
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(entry.method, 10);
    head.writeUInt16LE(entry.header.readUInt16LE(10), 12);
    head.writeUInt16LE(entry.header.readUInt16LE(12), 14);
    head.writeUInt32LE(entry.crc, 16);
    head.writeUInt32LE(entry.body.length, 20);
    head.writeUInt32LE(entry.size, 24);
    head.writeUInt16LE(entry.name.length, 28);
    head.writeUInt16LE(0, 30);             // extra
    head.writeUInt16LE(0, 32);             // comment
    head.writeUInt16LE(0, 34);             // disk
    head.writeUInt16LE(0, 36);             // internal attributes
    head.writeUInt32LE(0, 38);             // external attributes
    head.writeUInt32LE(entry.offset, 42);
    central.push(head, entry.name);
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  const parts = [];
  for (const entry of entries) parts.push(entry.header, entry.name, entry.body);
  parts.push(directory, end);
  await writeFile(outFile, Buffer.concat(parts));
  return { files: entries.length, bytes: offset + directory.length + end.length };
}

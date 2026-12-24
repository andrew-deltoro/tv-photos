// scripts/build-wgt.mjs
//
// Packs app/ into dist/tv-photos-<version>.wgt (a plain zip with config.xml at
// its root). Zero dependencies. The result is UNSIGNED: to install on a
// Samsung TV, pass it through Tizen Studio's certificate signing (see README).

import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, relative, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Usage: node scripts/build-wgt.mjs [source-dir] [output-prefix]
//   default: app -> dist/tv-photos-<version>.wgt
//   launcher: node scripts/build-wgt.mjs launcher KandA -> dist/KandA-<version>.wgt
const SOURCE_ARG = process.argv[2] || 'app';
const NAME_ARG = process.argv[3] || 'tv-photos';
const APP_DIR = join(ROOT, SOURCE_ARG);
const DIST_DIR = join(ROOT, 'dist');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === '.DS_Store' || name === 'Thumbs.db' || name.startsWith('.tmp')) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (st.isFile()) out.push(full);
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  const now = new Date();
  const { time, date } = dosDateTime(now);
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name.split(sep).join('/'), 'utf8');
    const crc = crc32(data);
    const deflated = deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 file names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, end]);
}

const config = readFileSync(join(APP_DIR, 'config.xml'), 'utf8');
const versionMatch = /<widget\b[^>]*\bversion="([^"]+)"/.exec(config);
if (!versionMatch) {
  console.error('app/config.xml: could not find the widget version attribute');
  process.exit(1);
}
const version = versionMatch[1];

const files = walk(APP_DIR);
const entries = files.map((full) => ({
  name: relative(APP_DIR, full),
  data: readFileSync(full)
}));
const zip = buildZip(entries);

mkdirSync(DIST_DIR, { recursive: true });
const out = join(DIST_DIR, `${NAME_ARG}-${version}.wgt`);
writeFileSync(out, zip);

console.log(`built ${relative(ROOT, out)} from ${SOURCE_ARG}/ (${(zip.length / 1024).toFixed(1)} KB, unsigned)`);
for (const e of entries) console.log(`  ${e.name.split(sep).join('/')}  ${e.data.length} bytes`);

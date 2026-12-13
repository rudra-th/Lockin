/* Read text out of a PDF without a library. Handles the files Lockin writes
   (uncompressed, WinAnsi) and ordinary school exports (Flate, object streams,
   ToUnicode CMaps, rotated pages). Never executes anything from the file. */

import { readPayload } from './payload.js';

export const readPdfPayload = readPayload;

const WS = new Set([' ', '\n', '\r', '\t', '\f', '\0']);
const DELIM = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);

function latin1(bytes) {
  let out = '';
  const step = 8192;
  const view = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  for (let i = 0; i < view.length; i += step) {
    out += String.fromCharCode.apply(null, view.subarray(i, i + step));
  }
  return out;
}

function toBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) out[i] = str.charCodeAt(i) & 255;
  return out;
}

async function inflate(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('no-deflate');
  for (const format of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      await writer.write(bytes);
      await writer.close();
      const reader = ds.readable.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
        if (size > 5 * 1024 * 1024) throw new Error('too-big');
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
      }
      return out;
    } catch (err) {
      if (err && err.message === 'no-deflate') throw err;
      if (format === 'deflate-raw') throw err;
    }
  }
  return new Uint8Array();
}

function streamData(object, decoded) {
  const at = object.indexOf('stream');
  if (at === -1) return null;
  let start = at + 'stream'.length;
  if (object[start] === '\r') start += 1;
  if (object[start] === '\n') start += 1;
  const end = object.lastIndexOf('endstream');
  if (end < start) return null;
  let raw = object.slice(start, end);
  if (raw.endsWith('\r\n')) raw = raw.slice(0, -2);
  else if (raw.endsWith('\n')) raw = raw.slice(0, -1);
  if (!decoded) return toBytes(raw);
  return decoded;
}

function numberTokens(text) {
  return [...String(text).matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

function dictValue(body, key) {
  const at = body.indexOf(`/${key}`);
  if (at === -1) return null;
  let i = at + key.length + 1;
  while (i < body.length && WS.has(body[i])) i += 1;
  if (body[i] === '<' && body[i + 1] === '<') {
    let depth = 0;
    for (let j = i; j < body.length - 1; j += 1) {
      if (body[j] === '<' && body[j + 1] === '<') { depth += 1; j += 1; }
      else if (body[j] === '>' && body[j + 1] === '>') {
        depth -= 1;
        if (!depth) return body.slice(i, j + 2);
        j += 1;
      }
    }
    return null;
  }
  if (body[i] === '[') {
    const close = body.indexOf(']', i);
    return close === -1 ? null : body.slice(i, close + 1);
  }
  if (body[i] === '/') {
    let j = i + 1;
    while (j < body.length && !WS.has(body[j]) && !DELIM.has(body[j])) j += 1;
    return body.slice(i, j);
  }
  let j = i;
  while (j < body.length && !WS.has(body[j]) && !DELIM.has(body[j])) j += 1;
  return body.slice(i, j);
}

function refOf(value) {
  if (!value) return null;
  const m = /^(\d+)(?:\s+0\s+R)?$/.exec(String(value).trim());
  return m ? Number(m[1]) : null;
}

function refListOf(value) {
  if (!value) return [];
  if (/^\d+$/.test(String(value).trim())) return [Number(String(value).trim())];
  return [...value.matchAll(/(\d+)\s+0\s+R/g)].map((m) => Number(m[1]));
}

function hexToInt(hex) {
  return Number.parseInt(hex.replace(/[^0-9a-fA-F]/g, '') || '0', 16);
}

function utf16be(hex) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    out += String.fromCharCode(Number.parseInt(clean.slice(i, i + 4), 16));
  }
  if (!out && clean.length) out = String.fromCharCode(Number.parseInt(clean, 16));
  return out;
}

function parseCMap(text) {
  const map = new Map();
  for (const section of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of section[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(hexToInt(pair[1]), utf16be(pair[2]));
    }
  }
  for (const section of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const row of section[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = hexToInt(row[1]);
      const hi = hexToInt(row[2]);
      if (row[4]) {
        const start = hexToInt(row[4]);
        for (let code = lo; code <= hi && code - lo < 512; code += 1) {
          map.set(code, String.fromCharCode(start + (code - lo)));
        }
      } else if (row[5]) {
        const targets = [...row[5].matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => utf16be(m[1]));
        targets.forEach((target, i) => { if (lo + i <= hi) map.set(lo + i, target); });
      }
    }
  }
  return map;
}

function decodeWithFont(bytes, font) {
  if (!font) return latin1(bytes);
  if (font.toUnicode && font.toUnicode.size) {
    const wide = [...font.toUnicode.keys()].some((code) => code > 255);
    let out = '';
    if (wide) {
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        out += font.toUnicode.get(code) ?? '·';
      }
    } else {
      for (const byte of bytes) out += font.toUnicode.get(byte) ?? latin1(Uint8Array.of(byte));
    }
    return out;
  }
  return latin1(bytes);
}

/* ---------- content stream tokenizer ---------- */

function tokenize(str) {
  const tokens = [];
  let i = 0;
  const n = str.length;
  while (i < n && tokens.length < 200000) {
    const ch = str[i];
    if (WS.has(ch)) { i += 1; continue; }
    if (ch === '%') {
      while (i < n && str[i] !== '\n' && str[i] !== '\r') i += 1;
      continue;
    }
    if (ch === '(') {
      i += 1;
      let depth = 1;
      const bytes = [];
      while (i < n && depth > 0) {
        let c = str[i];
        if (c === '\\') {
          i += 1;
          c = str[i];
          if (c === 'n') bytes.push(10);
          else if (c === 'r') bytes.push(13);
          else if (c === 't') bytes.push(9);
          else if (c === 'b') bytes.push(8);
          else if (c === 'f') bytes.push(12);
          else if (c >= '0' && c <= '7') {
            let oct = c;
            while (oct.length < 3 && str[i + 1] >= '0' && str[i + 1] <= '7') {
              i += 1;
              oct += str[i];
            }
            bytes.push(Number.parseInt(oct, 8) & 255);
          } else if (c === '\r' || c === '\n') {
            if (c === '\r' && str[i + 1] === '\n') i += 1;
          } else bytes.push(c.charCodeAt(0) & 255);
          i += 1;
          continue;
        }
        if (c === '(') depth += 1;
        else if (c === ')') {
          depth -= 1;
          if (!depth) { i += 1; break; }
        }
        bytes.push(c.charCodeAt(0) & 255);
        i += 1;
      }
      tokens.push({ t: 'str', bytes });
      continue;
    }
    if (ch === '<' && str[i + 1] !== '<') {
      const close = str.indexOf('>', i + 1);
      if (close === -1) break;
      const hex = str.slice(i + 1, close).replace(/[^0-9a-fA-F]/g, '');
      const bytes = [];
      const padded = hex.length % 2 ? `${hex}0` : hex;
      for (let j = 0; j < padded.length; j += 2) bytes.push(Number.parseInt(padded.slice(j, j + 2), 16));
      tokens.push({ t: 'str', bytes });
      i = close + 1;
      continue;
    }
    if (ch === '<' && str[i + 1] === '<') { tokens.push({ t: 'op', v: '<<' }); i += 2; continue; }
    if (ch === '>' && str[i + 1] === '>') { tokens.push({ t: 'op', v: '>>' }); i += 2; continue; }
    if (ch === '[' || ch === ']') { tokens.push({ t: 'op', v: ch }); i += 1; continue; }
    if (ch === '/') {
      let j = i + 1;
      while (j < n && !WS.has(str[j]) && !DELIM.has(str[j])) j += 1;
      tokens.push({ t: 'name', v: str.slice(i + 1, j) });
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !WS.has(str[j]) && !DELIM.has(str[j])) j += 1;
    if (j === i) { i += 1; continue; }
    const word = str.slice(i, j);
    if (/^[-+]?\d*\.?\d+$/.test(word)) tokens.push({ t: 'num', v: Number(word) });
    else tokens.push({ t: 'op', v: word });
    i = j;
  }
  return tokens;
}

function multiply(m, n) {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

function runContent(str, { page, fonts, resources, objectMap, depth, ctm, out }) {
  if (depth > 3) return;
  const tokens = tokenize(str);
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = tm;
  let size = 10;
  let font = null;
  let leading = 0;
  const stack = [];
  const operands = [];

  const combined = () => multiply(tm, ctm);
  const show = (bytes) => {
    const text = decodeWithFont(bytes, font);
    if (!text) return;
    const m = combined();
    out.push({ page, x: m[4], y: m[5], size, text });
    tm = multiply([1, 0, 0, 1, size * 0.5 * text.length, 0], tm);
  };

  for (const token of tokens) {
    if (token.t === 'num' || token.t === 'str' || token.t === 'name') {
      operands.push(token);
      continue;
    }
    const op = token.v;
    const nums = operands.filter((o) => o.t === 'num').map((o) => o.v);
    if (op === 'Tf') {
      const nameTok = operands.find((o) => o.t === 'name');
      const sizeTok = operands.filter((o) => o.t === 'num').pop();
      font = nameTok ? fonts.get(nameTok.v) || null : null;
      if (sizeTok) size = sizeTok.v;
    } else if (op === 'Tm' && nums.length >= 6) {
      tm = nums.slice(-6);
      tlm = tm;
    } else if (op === 'Td' && nums.length >= 2) {
      tlm = multiply([1, 0, 0, 1, nums[nums.length - 2], nums[nums.length - 1]], tlm);
      tm = tlm;
    } else if (op === 'TD' && nums.length >= 2) {
      leading = -nums[nums.length - 1];
      tlm = multiply([1, 0, 0, 1, nums[nums.length - 2], nums[nums.length - 1]], tlm);
      tm = tlm;
    } else if (op === 'TL' && nums.length) {
      leading = nums[nums.length - 1];
    } else if (op === 'T*' || op === "'" || op === '"') {
      tlm = multiply([1, 0, 0, 1, 0, -leading], tlm);
      tm = tlm;
      if (op !== 'T*') {
        const strTok = [...operands].reverse().find((o) => o.t === 'str');
        if (strTok) show(strTok.bytes);
      }
    } else if (op === 'Tj') {
      const strTok = operands.find((o) => o.t === 'str');
      if (strTok) show(strTok.bytes);
    } else if (op === 'TJ') {
      for (const o of operands) {
        if (o.t === 'str') show(o.bytes);
        else if (o.t === 'num') tm = multiply([1, 0, 0, 1, -o.v * 0.001 * size, 0], tm);
      }
    } else if (op === 'q') {
      stack.push({ tm, tlm, ctm, font, size, leading });
    } else if (op === 'Q') {
      const saved = stack.pop();
      if (saved) ({ tm, tlm, ctm, font, size, leading } = saved);
    } else if (op === 'cm' && nums.length >= 6) {
      ctm = multiply(nums.slice(-6), ctm);
    } else if (op === 'Do') {
      const nameTok = operands.find((o) => o.t === 'name');
      if (nameTok && resources && resources.get(nameTok.v)?.kind === 'form') {
        const form = resources.get(nameTok.v);
        runContent(latin1(form.bytes), {
          page,
          fonts: form.fonts?.size ? form.fonts : fonts,
          resources,
          objectMap,
          depth: depth + 1,
          ctm,
          out,
        });
      }
    }
    operands.length = 0;
  }
}

function pageFonts(body, objectMap) {
  const fonts = new Map();
  const fontsBody = dictValue(body, 'Font') || '';
  for (const match of fontsBody.matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+0\s+R/g)) {
    const font = objectMap.get(Number(match[2]))?.body || '';
    const toUniRef = refOf(dictValue(font, 'ToUnicode'));
    const cmap = toUniRef != null ? objectMap.get(toUniRef)?.text : null;
    fonts.set(match[1], { toUnicode: cmap ? parseCMap(cmap) : null, encoding: dictValue(font, 'Encoding') });
  }
  return fonts;
}

function pageResources(body, objectMap) {
  let res = dictValue(body, 'Resources');
  const ref = refOf(res || '');
  if (ref != null) res = objectMap.get(ref)?.body || '';
  const out = new Map();
  const xobjects = dictValue(res || '', 'XObject') || '';
  for (const match of xobjects.matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+0\s+R/g)) {
    const obj = objectMap.get(Number(match[2]));
    if (!obj || !/\/Subtype\s*\/Form/.test(obj.body)) continue;
    out.set(match[1], {
      kind: 'form',
      bytes: obj.bytes || new Uint8Array(),
      fonts: obj.body.includes('/Font') ? pageFonts(obj.body, objectMap) : null,
    });
  }
  return out;
}

export async function extractPdf(bytes) {
  const raw = latin1(bytes);
  const objectMap = new Map();
  let count = 0;
  for (const match of raw.matchAll(/(\d+)\s+0\s+obj([\s\S]*?)endobj/g)) {
    count += 1;
    if (count > 400) break;
    const num = Number(match[1]);
    const body = match[2];
    const obj = { body, text: body, bytes: null, decoded: false };
    if (body.includes('/FlateDecode')) {
      const compressed = streamData(body, null);
      if (compressed) {
        try {
          obj.bytes = await inflate(compressed);
          obj.decoded = true;
          obj.text = latin1(obj.bytes);
        } catch (err) {
          if (err && err.message === 'no-deflate') throw err;
        }
      }
    } else {
      const plain = streamData(body, null);
      if (plain) obj.bytes = plain;
    }
    objectMap.set(num, obj);
  }

  /* Object streams: pull contained objects into the same map. */
  for (const [, obj] of [...objectMap]) {
    if (!/\/Type\s*\/ObjStm/.test(obj.body)) continue;
    const text = obj.text;
    const n = Number((/\/N\s+(\d+)/.exec(obj.body) || [])[1] || 0);
    const first = Number((/\/First\s+(\d+)/.exec(obj.body) || [])[1] || 0);
    const header = numberTokens(text.slice(0, first));
    for (let i = 0; i < Math.min(n, header.length / 2, 200); i += 1) {
      const num = header[i * 2];
      const at = first + header[i * 2 + 1];
      if (!Number.isFinite(num) || !Number.isFinite(at)) continue;
      const existing = objectMap.get(num);
      if (existing && existing.body && existing.body.includes('stream')) continue;
      const next = i + 1 < Math.min(n, 200)
        ? first + (header[i * 2 + 3] ?? text.length)
        : text.length;
      const slice = text.slice(at, next);
      objectMap.set(num, { body: slice, text: slice, bytes: null });
    }
  }

  const pageNums = [...objectMap.entries()]
    .filter(([, obj]) => /\/Type\s*\/Page\b/.test(obj.body) && !/\/Type\s*\/Pages\b/.test(obj.body))
    .map(([num]) => num)
    .sort((a, b) => a - b)
    .slice(0, 200);

  const runs = [];
  const warnings = [];
  for (const [pageIndex, pageNum] of pageNums.entries()) {
    const page = objectMap.get(pageNum);
    const body = page.body;
    const fonts = pageFonts(body, objectMap);
    const resources = pageResources(body, objectMap);
    const contentRef = dictValue(body, 'Contents');
    const contentNums = refListOf(contentRef);
    let content = '';
    for (const num of contentNums) {
      const obj = objectMap.get(num);
      if (obj) content += latin1(obj.decoded ? obj.bytes : obj.bytes || toBytes(obj.body));
    }
    if (!content) {
      const obj = objectMap.get(contentNums[0]);
      if (obj && obj.text) content = obj.text;
    }
    const pageRuns = [];
    runContent(content, { page: pageIndex, fonts, resources, objectMap, depth: 0, ctm: [1, 0, 0, 1, 0, 0], out: pageRuns });
    const rotate = Number((/\/Rotate\s+(-?\d+)/.exec(body) || [])[1] || 0);
    if (rotate % 90 === 0 && rotate !== 0) {
      for (const run of pageRuns) {
        if (rotate === 90) { const x = run.x; run.x = run.y; run.y = -x; }
        else if (rotate === 180) { run.x = -run.x; run.y = -run.y; }
        else if (rotate === 270) { const x = run.x; run.x = -run.y; run.y = x; }
      }
    }
    if (pageRuns.length) {
      const minX = Math.min(...pageRuns.map((r) => r.x));
      const minY = Math.min(...pageRuns.map((r) => r.y));
      for (const run of pageRuns) { run.x -= minX; run.y -= minY; }
    }
    runs.push(...pageRuns);
    if (runs.length > 20000) runs.length = 20000;
  }

  if (!runs.length) warnings.push('no-text');
  return { runs, pages: pageNums.length, warnings };
}

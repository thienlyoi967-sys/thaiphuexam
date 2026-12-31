// Tạo mã QR (byte mode, mức sửa lỗi M, phiên bản 1–10) cho đường dẫn tra cứu giấy khen.
// Rút gọn từ "QRCode for JavaScript", Copyright (c) 2009 Kazuhiko Arase, giấy phép MIT:
// http://www.opensource.org/licenses/mit-license.php — "QR Code" là nhãn hiệu của DENSO WAVE INCORPORATED.

const EXP = new Array(256);
const LOG = new Array(256);
for (let i = 0; i < 8; i++) EXP[i] = 1 << i;
for (let i = 8; i < 256; i++) EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
for (let i = 0; i < 255; i++) LOG[EXP[i]] = i;
const gexp = (n) => EXP[((n % 255) + 255) % 255];

// Theo phiên bản, mức M: [số khối, tổng từ mã, từ mã dữ liệu, ...]
const BLOCKS = [
  [1, 26, 16], [1, 44, 28], [1, 70, 44], [2, 50, 32], [2, 67, 43], [4, 43, 27], [4, 49, 31],
  [2, 60, 38, 2, 61, 39], [3, 58, 36, 2, 59, 37], [4, 69, 43, 1, 70, 44]
];
const POSITIONS = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

function polyMod(a, b) {
  const out = a.slice();
  while (out.length >= b.length) {
    if (out[0]) {
      const ratio = LOG[out[0]] - LOG[b[0]];
      for (let i = 0; i < b.length; i++) out[i] ^= gexp(LOG[b[i]] + ratio);
    }
    out.shift();
  }
  return out;
}

function generator(length) {
  let poly = [1];
  for (let i = 0; i < length; i++) {
    const next = new Array(poly.length + 1).fill(0);
    poly.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= gexp(LOG[c] + i);
    });
    poly = next;
  }
  return poly;
}

function codewords(version, bytes) {
  const blocks = [];
  const spec = BLOCKS[version - 1];
  for (let i = 0; i < spec.length; i += 3) for (let j = 0; j < spec[i]; j++) blocks.push({ total: spec[i + 1], data: spec[i + 2] });
  const capacity = blocks.reduce((s, b) => s + b.data, 0);

  const bits = [];
  const put = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  if (bits.length > capacity * 8) return null;
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0; data.length < capacity; pad++) data.push(pad % 2 ? 0x11 : 0xec);

  let offset = 0;
  const parts = blocks.map((b) => {
    const dc = data.slice(offset, (offset += b.data));
    const count = b.total - b.data;
    const gen = generator(count);
    const rest = polyMod(dc.concat(new Array(count).fill(0)), gen);
    return { dc, ec: new Array(count - rest.length).fill(0).concat(rest) };
  });
  const out = [];
  for (const key of ['dc', 'ec']) {
    const longest = Math.max(...parts.map((p) => p[key].length));
    for (let i = 0; i < longest; i++) for (const p of parts) if (i < p[key].length) out.push(p[key][i]);
  }
  return out;
}

const MASKS = [
  (i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0
];

const digits = (n) => (n ? 32 - Math.clz32(n) : 0);
function bch(data, poly, shift) {
  let d = data << shift;
  while (digits(d) >= digits(poly)) d ^= poly << (digits(d) - digits(poly));
  return (data << shift) | d;
}

function build(version, data, mask) {
  const size = version * 4 + 17;
  const m = Array.from({ length: size }, () => new Array(size).fill(null));
  const finder = (row, col) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        if (row + r < 0 || row + r >= size || col + c < 0 || col + c >= size) continue;
        m[row + r][col + c] = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6))
          || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      }
    }
  };
  finder(0, 0);
  finder(size - 7, 0);
  finder(0, size - 7);
  for (const row of POSITIONS[version - 1]) {
    for (const col of POSITIONS[version - 1]) {
      if (m[row][col] !== null) continue;
      for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) m[row + r][col + c] = Math.abs(r) === 2 || Math.abs(c) === 2 || (!r && !c);
    }
  }
  for (let i = 8; i < size - 8; i++) {
    if (m[i][6] === null) m[i][6] = i % 2 === 0;
    if (m[6][i] === null) m[6][i] = i % 2 === 0;
  }

  const format = bch(mask, 0x537, 10) ^ 0x5412; // mức M có mã 0
  for (let i = 0; i < 15; i++) {
    const bit = ((format >> i) & 1) === 1;
    m[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit;
    m[8][i < 8 ? size - i - 1 : i < 9 ? 15 - i : 14 - i] = bit;
  }
  m[size - 8][8] = true;
  if (version >= 7) {
    const info = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const bit = ((info >> i) & 1) === 1;
      m[Math.floor(i / 3)][(i % 3) + size - 11] = bit;
      m[(i % 3) + size - 11][Math.floor(i / 3)] = bit;
    }
  }

  let direction = -1;
  let row = size - 1;
  let bit = 7;
  let byte = 0;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (;;) {
      for (let c = 0; c < 2; c++) {
        if (m[row][col - c] !== null) continue;
        let dark = byte < data.length && ((data[byte] >>> bit) & 1) === 1;
        if (MASKS[mask](row, col - c)) dark = !dark;
        m[row][col - c] = dark;
        if (--bit < 0) { byte++; bit = 7; }
      }
      row += direction;
      if (row < 0 || row >= size) {
        row -= direction;
        direction = -direction;
        break;
      }
    }
  }
  return m;
}

function penalty(m) {
  const size = m.length;
  let score = 0;
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (m[r][c]) dark++;
      let same = 0;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) if ((i || j) && m[r + i]?.[c + j] === m[r][c]) same++;
      }
      if (same > 5) score += same - 2;
      if (r < size - 1 && c < size - 1) {
        const n = m[r][c] + m[r + 1][c] + m[r][c + 1] + m[r + 1][c + 1];
        if (n === 0 || n === 4) score += 3;
      }
    }
  }
  const PATTERN = '1011101';
  for (let i = 0; i < size; i++) {
    const row = m[i].map(Number).join('');
    const col = m.map((line) => Number(line[i])).join('');
    for (const line of [row, col]) for (let at = line.indexOf(PATTERN); at >= 0; at = line.indexOf(PATTERN, at + 1)) score += 40;
  }
  return score + (Math.abs((100 * dark) / size / size - 50) / 5) * 10;
}

/** Trả về ma trận vuông true/false của mã QR cho chuỗi (tối đa khoảng 210 byte). */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  for (let version = 1; version <= BLOCKS.length; version++) {
    const data = codewords(version, bytes);
    if (!data) continue;
    let best = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const m = build(version, data, mask);
      const score = penalty(m);
      if (score < bestScore) { best = m; bestScore = score; }
    }
    return best;
  }
  throw new Error('Nội dung quá dài cho mã QR.');
}

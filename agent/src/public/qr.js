/**
 * A small QR code encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1 to 10. That is up to 213
 * bytes, more than a pairing link needs.
 */
const TOTAL_CODEWORDS = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const EC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGNMENT = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const LEVEL_M = 0b00;

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Returns rows of booleans, true for a dark module, without the quiet zone. Null if the text is too long. */
export function encodeQr(text, forcedMask = null) {
  const bytes = new TextEncoder().encode(text);
  const version = TOTAL_CODEWORDS.findIndex((_, index) => bytes.length <= capacity(index + 1)) + 1;
  if (version === 0) return null;

  const { modules, reserved } = drawPatterns(version);
  placeData(modules, reserved, withErrorCorrection(version, toCodewords(version, bytes)));

  const finish = (mask) => {
    const result = modules.map((row, y) => row.map((dark, x) => (reserved[y][x] ? dark : dark !== MASKS[mask](x, y))));
    drawFormat(result, mask);
    return result;
  };
  if (forcedMask !== null) return finish(forcedMask);
  const candidates = MASKS.map((_, mask) => finish(mask));
  const penalties = candidates.map(penalty);
  return candidates[penalties.indexOf(Math.min(...penalties))];
}

const dataCodewords = (version) => TOTAL_CODEWORDS[version - 1] - EC_PER_BLOCK[version - 1] * BLOCKS[version - 1];
const lengthBits = (version) => (version < 10 ? 8 : 16);
const capacity = (version) => Math.floor((dataCodewords(version) * 8 - 4 - lengthBits(version)) / 8);

function toCodewords(version, bytes) {
  const bits = [];
  const push = (value, length) => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >> bit) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, lengthBits(version));
  for (const byte of bytes) push(byte, 8);
  const total = dataCodewords(version);
  push(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let index = 0; index < bits.length; index += 8) {
    codewords.push(bits.slice(index, index + 8).reduce((value, bit) => value * 2 + bit, 0));
  }
  for (let pad = 0xec; codewords.length < total; pad ^= 0xec ^ 0x11) codewords.push(pad);
  return codewords;
}

function withErrorCorrection(version, data) {
  const blockCount = BLOCKS[version - 1];
  const shortLength = Math.floor(data.length / blockCount);
  const longBlocks = data.length % blockCount;
  const divisor = generator(EC_PER_BLOCK[version - 1]);
  const blocks = [];
  let start = 0;
  for (let index = 0; index < blockCount; index++) {
    const length = shortLength + (index >= blockCount - longBlocks ? 1 : 0);
    const block = data.slice(start, start + length);
    blocks.push({ data: block, correction: remainder(block, divisor) });
    start += length;
  }
  const interleave = (lists) =>
    Array.from({ length: Math.max(...lists.map((list) => list.length)) }, (_, index) =>
      lists.filter((list) => index < list.length).map((list) => list[index]),
    ).flat();
  return [...interleave(blocks.map((block) => block.data)), ...interleave(blocks.map((block) => block.correction))];
}

/** Multiplication in GF(256) with the polynomial 0x11d. */
function multiply(a, b) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >> 7) * 0x11d);
    product ^= ((b >> bit) & 1) * a;
  }
  return product;
}

function generator(degree) {
  let polynomial = [1];
  let root = 1;
  for (let index = 0; index < degree; index++) {
    const next = [...polynomial, 0];
    for (const [position, value] of polynomial.entries()) next[position + 1] ^= multiply(value, root);
    polynomial = next;
    root = multiply(root, 2);
  }
  return polynomial.slice(1);
}

function remainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    for (const [index, value] of divisor.entries()) result[index] ^= multiply(value, factor);
  }
  return result;
}

function drawPatterns(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    reserved[y][x] = true;
  };

  for (let index = 0; index < size; index++) {
    set(6, index, index % 2 === 0);
    set(index, 6, index % 2 === 0);
  }
  for (const [centerX, centerY] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(centerX + dx, centerY + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  const centers = ALIGNMENT[version - 1];
  const last = centers.length - 1;
  for (const [row, centerY] of centers.entries()) {
    for (const [column, centerX] of centers.entries()) {
      const onFinder = (row === 0 && column === 0) || (row === 0 && column === last) || (row === last && column === 0);
      if (onFinder) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  for (const [x, y] of formatPositions(size).flat()) set(x, y, false);
  set(8, size - 8, true);

  if (version >= 7) {
    const bits = (version << 12) | bchRemainder(version, 12, 0x1f25);
    for (let index = 0; index < 18; index++) {
      const dark = ((bits >> index) & 1) === 1;
      const near = Math.floor(index / 3);
      const far = size - 11 + (index % 3);
      set(far, near, dark);
      set(near, far, dark);
    }
  }
  return { modules, reserved };
}

/** Both copies of the format bits, from bit 0 to bit 14. */
function formatPositions(size) {
  const first = [];
  for (let y = 0; y <= 5; y++) first.push([8, y]);
  first.push([8, 7], [8, 8], [7, 8]);
  for (let x = 5; x >= 0; x--) first.push([x, 8]);
  const second = [];
  for (let index = 0; index < 8; index++) second.push([size - 1 - index, 8]);
  for (let index = 8; index < 15; index++) second.push([8, size - 15 + index]);
  return [first, second];
}

function drawFormat(modules, mask) {
  const data = (LEVEL_M << 3) | mask;
  const bits = ((data << 10) | bchRemainder(data, 10, 0x537)) ^ 0x5412;
  for (const positions of formatPositions(modules.length)) {
    for (const [index, [x, y]] of positions.entries()) modules[y][x] = ((bits >> index) & 1) === 1;
  }
}

function bchRemainder(value, degree, polynomial) {
  let rest = value;
  for (let index = 0; index < degree; index++) rest = (rest << 1) ^ ((rest >> (degree - 1)) * polynomial);
  return rest;
}

/** Fills the free modules in pairs of columns from the right, alternately upwards and downwards. */
function placeData(modules, reserved, codewords) {
  const size = modules.length;
  let index = 0;
  let upwards = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = upwards ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (reserved[y][x]) continue;
        modules[y][x] = index < codewords.length * 8 && ((codewords[index >> 3] >> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
    upwards = !upwards;
  }
}

/** Lower is easier to scan. */
function penalty(modules) {
  const size = modules.length;
  const lines = [...modules, ...modules.map((_, x) => modules.map((row) => row[x]))].map((line) =>
    line.map((dark) => (dark ? '1' : '0')).join(''),
  );
  let total = 0;
  for (const line of lines) {
    for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) total += run.length - 2;
    total += 40 * [...line.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) dark++;
      if (x === 0 || y === 0) continue;
      const value = modules[y][x];
      if (value === modules[y][x - 1] && value === modules[y - 1][x] && value === modules[y - 1][x - 1]) total += 3;
    }
  }
  return total + 10 * Math.floor(Math.abs((dark * 100) / size ** 2 - 50) / 5);
}

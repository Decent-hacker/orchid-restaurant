// Reads a clean QR image the way a phone would: format, mask, bit order, then text. Versions 1 to 5, level M.
const BLOCKS = [[16], [28], [44], [32, 32], [43, 43]];
const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Runs in the page: turns the drawn image back into dark and light squares. */
export function sampleImage(alt) {
  const image = [...document.images].find((entry) => entry.alt === alt);
  const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const { data, width } = context.getImageData(0, 0, canvas.width, canvas.height);
  const dark = (x, y) => data[(Math.floor(y) * width + Math.floor(x)) * 4] < 128;
  let edge = 0;
  while (!dark(edge, edge)) edge++;
  let finder = edge;
  while (dark(finder, edge)) finder++;
  const module = (finder - edge) / 7;
  const size = Math.round((width - 2 * edge) / module);
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => dark(edge + (column + 0.5) * module, edge + (row + 0.5) * module)));
}

export function readQr(grid) {
  const size = grid.length;
  const version = (size - 17) / 4;
  let format = 0;
  for (const [row, column] of [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]]) format = (format << 1) | Number(grid[row][column]);
  format ^= 0x5412;
  if (format >> 13 !== 0) throw new Error("Not error correction level M.");
  const mask = MASKS[(format >> 10) & 7];
  const align = version > 1 ? size - 7 : -9;
  const fixed = (row, column) =>
    (row < 9 && column < 9) || (row < 9 && column >= size - 8) || (row >= size - 8 && column < 9) || row === 6 || column === 6 || (Math.abs(row - align) <= 2 && Math.abs(column - align) <= 2);
  const bits = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step;
      for (const column of [right, right - 1]) if (!fixed(row, column)) bits.push(grid[row][column] !== mask(row, column));
    }
  }
  const words = Array.from({ length: Math.floor(bits.length / 8) }, (_, index) => bits.slice(index * 8, index * 8 + 8).reduce((value, bit) => value * 2 + Number(bit), 0));
  const blocks = BLOCKS[version - 1];
  const data = blocks.flatMap((length, block) => Array.from({ length }, (_, index) => words[index * blocks.length + block]));
  let at = 0;
  const take = (count) => {
    let value = 0;
    for (let index = 0; index < count; index++, at++) value = value * 2 + ((data[at >> 3] >> (7 - (at & 7))) & 1);
    return value;
  };
  const ALPHA = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
  let text = "";
  for (;;) {
    const mode = data.length * 8 - at >= 4 ? take(4) : 0;
    if (mode === 0) return text;
    if (mode === 4) for (let left = take(8); left > 0; left--) text += String.fromCharCode(take(8));
    else if (mode === 1) for (let left = take(10); left > 0; left -= 3) text += String(take(left >= 3 ? 10 : left === 2 ? 7 : 4)).padStart(Math.min(left, 3), "0");
    else if (mode === 2)
      for (let left = take(9); left > 0; left -= 2) {
        const value = take(left >= 2 ? 11 : 6);
        text += left >= 2 ? ALPHA[Math.floor(value / 45)] + ALPHA[value % 45] : ALPHA[value];
      }
    else throw new Error(`Unknown QR mode ${mode}.`);
  }
}

// The small pictures of modules on their tiles, 64 × 48, by the part's id: a board seen from above with its
// header along the top, drawn as pictures.ts draws the rest.

const many = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join('');

const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${rx ? ` rx="${rx}"` : ''}/>`;

/** A board with a row of `pins` header pins along its top edge. */
const board = (x: number, y: number, w: number, h: number, fill: string, pins: number, pitch = 4): string =>
  rect(x, y, w, h, fill, 1.5) +
  many(
    pins,
    (i) =>
      `<circle cx="${(x + w / 2 + (i - (pins - 1) / 2) * pitch).toFixed(2)}" cy="${y + 3.2}" r="1.25" fill="#d9dbdf"/>`,
  );

const hole = (x: number, y: number): string =>
  `<circle cx="${x}" cy="${y}" r="1.5" fill="#f8f6f0" stroke="#c9ccd1" stroke-width=".7"/>`;

/** A TO-220 from the front, with what's printed on it. */
const to220 = (...lines: string[]): string =>
  many(3, (i) => rect(25.2 + i * 6, 33, 1.6, 12, '#b9bcc1')) +
  '<path d="M21 3.5h22v9l-1.8 1v3l1.8 1V20H21v-2.5l1.8-1v-3l-1.8-1z" fill="#c4c7cb"/><circle cx="32" cy="9" r="3.2" fill="#f8f6f0"/>' +
  rect(21, 16.5, 22, 18, '#232427', 0.8) +
  lines
    .map(
      (line, i) =>
        `<text x="32" y="${lines.length > 1 ? 24.5 + i * 6 : 27.5}" font-size="${line.length > 5 ? 5 : 5.6}" text-anchor="middle" fill="#cfcdc8">${line}</text>`,
    )
    .join('');

/** A buzzer from above: from there the two kinds are twins, so the one that plays tones is drawn playing. */
const buzzer = (playing: string): string =>
  `<circle cx="30" cy="24" r="17.5" fill="#26272a"/><circle cx="30" cy="24" r="16.2" fill="#303236"/>` +
  `<circle cx="30" cy="24" r="3.4" fill="#141517"/><circle cx="30" cy="24" r="2.5" fill="#5b4032"/>` +
  `<circle cx="19.4" cy="24" r="3.6" fill="none" stroke="#7d8087" stroke-width=".9"/><path d="M17.4 24h4M19.4 22v4" stroke="#7d8087" stroke-width="1"/>` +
  playing;

const DRAWN = {
  'oled-ssd1306':
    board(11, 3, 42, 42, '#1f4c86', 4) +
    [hole(14, 6), hole(50, 6), hole(14, 42), hole(50, 42)].join('') +
    rect(12, 9.5, 40, 29, '#0a0b10', 0.8) +
    rect(24, 38.5, 16, 5.5, '#b06a1e') +
    `<path d="M17 28v-4h3v4zM22 28v-8h3v8zM27 28v-11h3v11zM32 28v-6h3v6zM37 28v-9h3v9zM42 28v-3h3v3z" fill="#d6ecff"/>` +
    rect(17, 14, 11, 1.6, '#d6ecff'),
  // The LCD in front, its black I2C board behind it with the blue knob for the contrast.
  'lcd-1602-i2c':
    rect(7, 2, 31, 15, '#26282b', 0.8) +
    many(4, (i) => `<circle cx="${10 + i * 2.6}" cy="4.4" r=".85" fill="#d9dbdf"/>`) +
    rect(38, 7.6, 5, 4.4, '#3a3c40', 0.5) +
    rect(9, 7.2, 6.6, 6.6, '#2b66cc', 0.6) +
    '<circle cx="12.3" cy="10.5" r="1.9" fill="#e4e5e7"/><path d="M12.3 9v3M10.8 10.5h3" stroke="#3a3c40" stroke-width=".7"/>' +
    many(4, (i) => rect(18.4, 6.4 + i * 1.9, 9.2, 0.9, '#b9bcc1')) +
    rect(19.6, 5.6, 6.8, 8.6, '#111214', 0.4) +
    rect(32.4, 4.4, 1.6, 2.8, '#ff5a47', 0.3) +
    many(2, (i) => rect(30 + i * 3, 9, 1.6, 2.8, '#b9bcc1', 0.3)) +
    rect(2, 14.5, 60, 31.5, '#2f7a3c', 1.5) +
    [4.6, 59.4]
      .map((x) => [17.2, 43.4].map((y) => `<circle cx="${x}" cy="${y}" r="1.1" fill="#e9e7e1"/>`).join(''))
      .join('') +
    many(16, (i) => `<circle cx="${(9 + i * 1.86).toFixed(2)}" cy="16.8" r=".6" fill="#d9dbdf"/>`) +
    rect(5.5, 19, 53, 23, '#1d1f1c', 1) +
    rect(8, 22, 48, 17, '#9fc36a') +
    many(2, (row) =>
      many(16, (col) => {
        const lit = col < ['I2C LCD', '16 x 2'][row].length;
        const [x, y] = [(9.4 + col * 2.85).toFixed(2), 23.6 + row * 7.4];
        const letter = lit ? ['I2C LCD', '16 x 2'][row][col] : ' ';
        return (
          `<rect x="${x}" y="${y}" width="2.4" height="6.2" fill="#93b85d"/>` +
          (letter === ' '
            ? ''
            : `<text x="${(9.4 + col * 2.85 + 1.2).toFixed(2)}" y="${y + 4.6}" text-anchor="middle" font-family="Atkinson Hyperlegible Mono,monospace" font-size="4.2" font-weight="500" fill="#24331a">${letter}</text>`)
        );
      }),
    ),
  // The GY-521, its chip in the middle and its axes printed at the left.
  'sensor-mpu6050':
    board(7, 5, 50, 38, '#1d66ad', 8, 5.9) +
    [12.5, 51.5].map((x) => `<circle cx="${x}" cy="36.6" r="3.6" fill="#f8f6f0"/>`).join('') +
    many(
      4,
      (i) => rect(25.3 + i * 3.7, 16.2, 1.7, 15.6, '#c4c8cd') + rect(24.2, 17.6 + i * 3.4, 15.6, 1.6, '#c4c8cd'),
    ) +
    rect(26, 18, 12, 12, '#242528', 0.6) +
    rect(26.5, 34, 11, 4.4, '#c4c8cd', 0.4) +
    rect(28, 34, 8, 4.4, '#2a2a2c') +
    [42, 45.6]
      .map(
        (x) =>
          rect(x, 15.6, 2.2, 5.4, '#c4c8cd') +
          rect(x, 16.9, 2.2, 2.8, '#1d1e21') +
          rect(x, 24, 2.2, 5.4, '#c4c8cd') +
          rect(x, 25.3, 2.2, 2.8, '#c39a6b'),
      )
      .join('') +
    rect(49.4, 16.4, 6, 6.6, '#c4c8cd', 0.3) +
    rect(48.9, 17.8, 7, 3.8, '#242528', 0.4) +
    rect(17.6, 14.6, 2.4, 5.2, '#8dffa6', 0.4) +
    rect(21, 24, 2.2, 5.4, '#c4c8cd') +
    rect(21, 25.3, 2.2, 2.8, '#c39a6b') +
    '<path d="M12 14v7.6M10 19.4l2 2.8 2-2.8M11 27h6.6M15.4 25l2.8 2-2.8 2" fill="none" stroke="#eef2f6" stroke-width="1.1"/>',
  // The purple board: a silver can with a hole in it, and a ring for a screw.
  'sensor-bme280':
    board(16, 3, 32, 42, '#8a2f86', 4, 7.4) +
    many(4, (i) => rect(20.2 + i * 7.4, 10.6, 1.4, 5.4, '#f0e6f0')) +
    '<text x="32" y="22.6" font-size="5.4" text-anchor="middle" fill="#f0e6f0">BME280</text>' +
    many(3, (i) => rect(20.5 + i * 3.9, 25, 2.7, 3.6, '#d9cda0', 0.3)) +
    '<circle cx="39" cy="34.6" r="6.6" fill="#dacfa6"/><circle cx="39" cy="34.6" r="4.6" fill="#f8f6f0"/>' +
    many(4, (i) => rect(20.4 + i * 2.5, 31, 1.4, 11.6, '#c4c8cd')) +
    rect(20, 32.4, 9.2, 8.8, '#8f9296', 0.8) +
    rect(20.8, 33.1, 7.6, 7.4, '#d3d5d8', 0.8) +
    '<circle cx="22.7" cy="35" r=".9" fill="#1b1c1e"/>',
  // The clock board standing up as it does in a breadboard, its coin cell showing at the sides.
  'sensor-ds3231':
    many(6, (i) => rect(21.4 + i * 4, 42, 1.3, 5, '#b9bcc1')) +
    '<circle cx="32" cy="22" r="16" fill="#26272a"/>' +
    rect(17.4, 1.5, 29.2, 42, '#1d66ad', 1.6) +
    many(4, (i) => `<circle cx="${26 + i * 4}" cy="4.6" r="1.1" fill="#d9dbdf"/>`) +
    [
      [20, 7.4],
      [20, 35.4],
      [44, 35.4],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.4" fill="#f8f6f0"/>`)
      .join('') +
    rect(20.6, 9.6, 6.8, 2.4, '#c4c8cd', 0.4) +
    rect(22, 9.6, 4, 2.4, '#c8542c') +
    many(6, (i) => rect(19, 14.6 + i * 2.2, 13, 1.1, '#c4c8cd')) +
    rect(20.6, 13.6, 9.8, 13.6, '#242528', 0.5) +
    many(4, (i) => rect(35.4, 19.4 + i * 2.1, 9.8, 1, '#c4c8cd')) +
    rect(37, 18.6, 6.6, 8.6, '#242528', 0.5) +
    rect(37.6, 8, 3, 8.4, '#eef2f6', 0.3) +
    rect(20.2, 29, 2.6, 4.2, '#ff5a47', 0.4) +
    rect(24, 29, 2.2, 4.2, '#c4c8cd') +
    rect(24, 30, 2.2, 2.2, '#1d1e21') +
    [27.4, 30.6].map((x) => rect(x, 29, 2.2, 4.2, '#c4c8cd') + rect(x, 30, 2.2, 2.2, '#c39a6b')).join('') +
    [34.4, 39.8].map((x) => rect(x, 29.2, 4.4, 3.8, '#c4c8cd', 0.3) + rect(x, 30, 4.4, 2.2, '#1d1e21')).join('') +
    rect(19.8, 39.4, 24.4, 4.4, '#26272a', 0.5),
  IRLZ44N: to220('IRLZ44N'),
  L7805: to220('L7805'),
  LD1117V33: to220('LD1117', 'V33'),
  'servo-sg90':
    ['#5b3423', '#c0282c', '#f08a1d']
      .map(
        (color, i) =>
          `<path d="M43 ${40.2 - i * 1.5}h6q${6 + i * 0.6} 0 ${6 + i * 0.4}-7V${22 + i * 0.4}q0-6 5-6h3" fill="none" stroke="${color}" stroke-width="1.6" transform="translate(${i * 0.2} 0)"/>`,
      )
      .join('') +
    rect(9, 21, 42, 4.4, '#3157c9', 0.7) +
    rect(15, 14.5, 30, 31, '#2347b5', 1.2) +
    rect(29.5, 9.5, 14.5, 6.5, '#2a50c2', 1.4) +
    `<path d="M15.6 21h28.8M15.6 25.4h28.8" stroke="#16308a" stroke-width=".7"/>` +
    rect(32.6, 6, 8.4, 4.6, '#dcdad3', 0.8) +
    `<path d="M41.4 2.2v4.6H16.5a2 2 0 0 1 0-4z" fill="#f4f3ee" stroke="#c9c7bf" stroke-width=".5"/><path d="M20.5 2.6v4.2h-4a2 2 0 0 1 0-4z" fill="#d63a2f"/>` +
    rect(18.5, 27.4, 23, 15.6, '#17171a') +
    `<rect x="19.5" y="28.4" width="21" height="13.6" fill="none" stroke="#e6cf86" stroke-width=".5"/>` +
    rect(21, 33.6, 18, 3.6, '#e6cf86') +
    `<text x="30" y="32.6" font-size="3.7" text-anchor="middle" fill="#e6cf86">MICRO SERVO</text><text x="30" y="41" font-size="3.7" text-anchor="middle" fill="#e6cf86">SG90</text>`,
  'motor-dc':
    `<path d="M14 15.5H9q-5 0-5-5V3" fill="none" stroke="#d3343f" stroke-width="2"/><path d="M14 32.5H9q-5 0-5 5V45" fill="none" stroke="#2a2c30" stroke-width="2"/>` +
    rect(10, 18.5, 4, 11, '#dedacb', 1) +
    rect(13, 11.5, 8, 25, '#eeeade', 2) +
    `<path d="M20 11.5h20.5q3 0 3 3v19q0 3-3 3H20z" fill="#aeb3b9"/><path d="M20 14.6h23.4v4.2H20z" fill="#d6dade"/><path d="M20 32.4h23.4v1.1q0 3-3 3H20z" fill="#8b9097"/>` +
    rect(27.5, 19.6, 7, 1.5, '#2b2c2f') +
    rect(27.5, 26.9, 7, 1.5, '#2b2c2f') +
    rect(43.5, 20, 2.6, 8, '#c4c8cd', 0.6) +
    rect(46, 22.9, 13, 2.2, '#dfe2e6', 0.6) +
    `<path d="M50.2 21.4q-2.4-5 .6-9.4 4.6 1.6 3.8 9.4zM50.2 26.6q-2.4 5 .6 9.4 4.6-1.6 3.8-9.4z" fill="#ef6a1f"/>` +
    rect(49, 20.8, 6.6, 6.4, '#d9590f', 1),
  'stepper-28byj48':
    ['#2a4fc0', '#e98bb4', '#eebf2b', '#ea7a28', '#cf2f30']
      .map(
        (color, i) =>
          `<path d="M20 ${13.5 + i * 2}c6-1 5 ${7 - i} 12 ${7 - i}" fill="none" stroke="${color}" stroke-width="1.3"/>`,
      )
      .join('') +
    rect(2, 7.5, 25, 27, '#1d6b3c', 0.8) +
    [hole(4.4, 9.9), hole(24.6, 9.9), hole(4.4, 32.1), hole(24.6, 32.1)].join('') +
    rect(4, 13, 2.4, 9.6, '#2b2c2f') +
    rect(8, 9, 7.4, 16, '#2b2c2f', 0.6) +
    many(6, (i) => rect(8.4, 10.6 + i * 2.4, 1.2, 1.3, '#c9ccd1') + rect(13.8, 10.6 + i * 2.4, 1.2, 1.3, '#c9ccd1')) +
    rect(17, 10.6, 4, 12.6, '#f1efe8', 0.5) +
    many(4, (i) => `<circle cx="24" cy="${14 + i * 3.7}" r="1.5" fill="${i < 2 ? '#ff3b34' : '#c9d2cd'}"/>`) +
    rect(8, 28, 7.6, 2.4, '#2b2c2f') +
    rect(29.5, 17, 6, 15, '#2487d8', 0.8) +
    `<circle cx="46" cy="7.8" r="2.9" fill="none" stroke="#b9bdc0" stroke-width="2.2"/><circle cx="46" cy="41.2" r="2.9" fill="none" stroke="#b9bdc0" stroke-width="2.2"/>` +
    `<circle cx="46" cy="24.5" r="13.6" fill="#a4a9ad"/><circle cx="46" cy="24.5" r="12.7" fill="#c9cccd"/><path d="M31.5 19.5h5v10h-5z" fill="#c9cccd"/>` +
    `<circle cx="53" cy="24.5" r="4.4" fill="#dfe1e1" stroke="#a4a9ad" stroke-width=".5"/><path d="M53 26.6h-9.5v1.6l-5.8-3.7 5.8-3.7v1.6H53z" fill="#e04a28"/><circle cx="53" cy="24.5" r="3.1" fill="#e04a28"/>` +
    rect(51.2, 23.4, 3.6, 2.2, '#c9a24d', 0.4),
  'relay-5v':
    [12.8, 28.4, 38.8, 49.2].map((x) => rect(x, 7.4, 2, 5, '#c4c8cd') + rect(x, 35.6, 2, 5, '#c4c8cd')).join('') +
    `<path d="M9.5 11.5h45a1 1 0 0 1 1 1v23a1 1 0 0 1-1 1h-45a1 1 0 0 1-1-1V27h3.4v-6H8.5v-8.5a1 1 0 0 1 1-1z" fill="#2b2c2f"/>` +
    rect(8.5, 21, 3.4, 6, '#1d1e20') +
    `<text x="14" y="20.2" font-size="5.4" fill="#cfd1d5">5VDC</text>` +
    `<path d="M36 16v4.4M36 32v-4.4M33.6 20.4h4.8v7.2h-4.8zM42 16v5.6h7.6l-1.4-2.8M42 32v-5.6h7.6l-1.4 2.8M46.4 16v2.6M46.4 32v-2.6M52 16v2.6M52 32v-2.6" fill="none" stroke="#cfd1d5" stroke-width=".9"/>`,
  'buzzer-active': buzzer(''),
  'buzzer-passive': buzzer(
    '<path d="M50 17.5q3.6 6.5 0 13M54.6 14.6q5.2 9.4 0 18.8" fill="none" stroke="#8c9096" stroke-width="1.5" stroke-linecap="round"/>',
  ),
} as const;

export const MODULE_PICTURES: Readonly<Record<string, string>> = DRAWN;

export type ModulePictureName = keyof typeof DRAWN;

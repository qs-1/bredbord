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

/** A digit with the segments in `on` lit, a the lowest bit, its top left corner at `x`, `y`. */
const digit = (on: number, x: number, y: number): string => {
  const bar = (bit: number, d: string): string =>
    `<path d="M${d}" stroke="${(on >> bit) & 1 ? '#ff3b2c' : '#4a4845'}" stroke-width="1.5" stroke-linecap="round"/>`;
  return (
    bar(0, `${x + 1.3} ${y}h2.8`) +
    bar(1, `${x + 5.2} ${y + 1.2}v3.7`) +
    bar(2, `${x + 5.2} ${y + 7.1}v3.7`) +
    bar(3, `${x + 1.3} ${y + 12}h2.8`) +
    bar(4, `${x} ${y + 7.1}v3.7`) +
    bar(5, `${x} ${y + 1.2}v3.7`) +
    bar(6, `${x + 1.3} ${y + 6}h2.8`)
  );
};
/** Four of them in one body on two rows of legs, and which way round its LEDs are. */
const fourDigits = (common: string): string =>
  [11.5, 34.5].map((y) => many(6, (i) => rect(22.4 + i * 3.6, y, 1.2, 4, '#b9bcc1'))).join('') +
  rect(4, 13.5, 56, 23, '#1c1c1e', 0.8) +
  [0x3f, 0x06, 0x5b, 0x4f]
    .map(
      (on, i) =>
        digit(on, 9.6 + i * 12.6, 19) +
        `<circle cx="${(18 + i * 12.6).toFixed(1)}" cy="31.4" r="1" fill="${i === 2 ? '#ff3b2c' : '#4a4845'}"/>`,
    )
    .join('') +
  `<text x="57" y="11" font-size="9" text-anchor="middle" fill="#6d7076">${common}</text>`;

/** The jumper wires of the USB serial adapter. */
const COLOURS = ['#262422', '#7b4a2a', '#e2362a', '#f07a1a', '#f0c419', '#2fa84f'];

/** A battery's red and black leads, going off the left edge at `red` and `black`. */
const leads = (red: number, black: number, to: number): string =>
  `<path d="M0 ${red}H${to}" stroke="#d3343f" stroke-width="2"/><path d="M0 ${black}H${to}" stroke="#2a2c30" stroke-width="2"/>`;
/** Light along the top of something round and shade along the bottom. */
const round = (x: number, y: number, w: number, h: number): string =>
  `<path d="M${x} ${y + h * 0.17}h${w}v${h * 0.14}h-${w}z" fill="#fff" opacity=".45"/>` +
  `<path d="M${x} ${y + h * 0.72}h${w}v${h * 0.28}h-${w}z" opacity=".14"/>`;
/** An AA cell from above, + to the right or (`way` −1) to the left. */
const aa = (x: number, y: number, w: number, h: number, way: number): string => {
  const middle = y + h / 2;
  const drawn =
    rect(x, middle - h * 0.3, 2.4, h * 0.6, '#9a9ea4') +
    rect(x + 2.4, y, w - 4.2, h, '#e4e0d5', 0.8) +
    rect(x + w - 11.8, y, 8, h, '#c9432e') +
    round(x + 2.4, y, w - 4.2, h) +
    rect(x + w - 1.8, middle - h * 0.18, 1.8, h * 0.36, '#c4c7cb');
  return way < 0 ? `<g transform="matrix(-1 0 0 1 ${2 * x + w} 0)">${drawn}</g>` : drawn;
};
/** A black holder with `n` cells in it, one above the other. */
const holder = (n: number, h: number): string => {
  const [tall, y] = [n * (h + 1) + 3, 24 - (n * (h + 1) + 3) / 2];
  return (
    leads(22, 26, 9) +
    rect(8, y, 54, tall, '#232427', 1.6) +
    many(n, (i) => aa(11, y + 2 + i * (h + 1), 48, h, i % 2 ? -1 : 1))
  );
};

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

/** A DHT sensor standing on its board: `w` × `h` its box, and the height of the ear it's screwed down by, if any. */
const dht = (color: string, w: number, h: number, ear = 0): string => {
  const [x, y] = [32 - w / 2, 31.5 - h];
  const shade = 'rgba(0,0,0,.16)';
  const rows = 5;
  const [top, gap] = [y + (ear ? 2.2 : 1.8), ear ? 2.9 : 2.8];
  return (
    many(3, (i) => rect(28.4 + i * 2.9, 43, 1.4, 5, '#b9bcc1')) +
    rect(24.6, ear ? 12 : 11, 14.8, 33, '#26282b', 0.4) +
    `<circle cx="32" cy="36.6" r="2.3" fill="#f8f6f0" stroke="#c9ccd1" stroke-width="1.3"/>` +
    many(4, (i) => rect(27.2 + i * 2.8, 31, 1.2, 2, '#c4c8cd')) +
    rect(27.4, 42.2, 9.2, 2.8, '#141517') +
    (ear
      ? `<path d="M${x} ${y + 1}l${w * 0.22} ${-ear}h${w * 0.56}l${w * 0.22} ${ear}z" fill="#d6d4cd"/><circle cx="32" cy="${y - ear * 0.42}" r="1.6" fill="#26282b"/>`
      : '') +
    rect(x, y, w, h, color, 1) +
    many(rows, (r) => many(3, (c) => rect(27.9 + c * 3.2, top + r * gap, 1.8, 1.8, '#30342f'))) +
    many(
      rows,
      (r) => rect(x, top + r * gap, 2.4, 1.8, '#30342f') + rect(x + w - 2.4, top + r * gap, 2.4, 1.8, '#30342f'),
    ) +
    rect(x, y + h - 1.2, w, 1.2, shade, 0.6)
  );
};

/** A thermometer in a transistor's package, with what's printed on it. */
const to92 = (name: string, under: string, last: string): string =>
  '<path d="M27.2 26v6.5l-5.4 6V47M32 26v21M36.8 26v6.5l5.4 6V47" fill="none" stroke="#b9bcc1" stroke-width="1.8"/>' +
  '<path d="M22.5 6.5Q22.5 4 25 4h14q2.5 0 2.5 2.5V28h-19z" fill="#1b1c1e"/>' +
  rect(24.3, 5.6, 15.4, 22.4, '#2a2b2e', 0.6) +
  `<text x="32" y="13.2" font-size="5" text-anchor="middle" fill="#d3d2cd">${name}</text>` +
  `<text x="32" y="19.4" font-size="4.2" text-anchor="middle" fill="#9b9a96">${under}</text>` +
  `<text x="32" y="24.8" font-size="4.2" text-anchor="middle" fill="#9b9a96">${last}</text>`;

/** A WS2812 lit in `color`: its white block, turned by `turn` degrees, and the round window it shines out of. */
const pixel = (x: number, y: number, size: number, color: string, turn = 0): string =>
  `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${turn})">` +
  rect(-size / 2, -size / 2, size, size, '#f2f0ea', 0.4) +
  `</g><circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(size * 0.37).toFixed(2)}" fill="${color}"/>`;
const hue = (turns: number): string => `hsl(${Math.round(turns * 360)} 95% 60%)`;

/** An RGB LED on its four legs, milky, with its three colours showing through; `shared` marks its longest leg. */
const rgbLed = (shared: string): string =>
  [25.5, 29.9, 34.1, 38.5].map((x, i) => rect(x - 0.7, 28, 1.4, [13, 17.5, 15, 12][i], '#b9bcc1')).join('') +
  '<rect x="22.5" y="28" width="19" height="3" rx="1" fill="#d9d8d2"/><path d="M24 29V17a8 8 0 0 1 16 0v12z" fill="#eceae4"/>' +
  [
    [29, 22.6, '#ff4b3e'],
    [35, 22.6, '#3f7bff'],
    [32, 17.4, '#34c759'],
  ]
    .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="3.7" fill="${c}" opacity=".85"/>`)
    .join('') +
  '<path d="M27 16.5a5 5 0 0 1 3.6-4.2" stroke="#fff" stroke-width="1.5" fill="none" stroke-linecap="round"/>' +
  `<path d="M18.4 43.5h5${shared === '+' ? 'M20.9 41v5' : ''}" stroke="#8a877f" stroke-width="1.3" stroke-linecap="round"/>`;

const DRAWN = {
  'oled-ssd1306':
    board(11, 3, 42, 42, '#155a9a', 4) +
    [hole(14, 6), hole(50, 6), hole(14, 42), hole(50, 42)].join('') +
    many(4, (i) => rect(25.7 + i * 3.6, 4.9, 1.8, 1.8, '#cfd2d7', 0.9)) +
    rect(12, 9.5, 40, 24, '#0a0b10', 0.8) +
    rect(12, 33, 40, 5.8, '#17181b', 0.4) +
    rect(22, 38.8, 20, 5.2, '#d08a1c') +
    rect(24.5, 33, 15, 11.4, '#2a2b2e') +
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
  // The front of the HC-SR04 as it stands in a breadboard: its two cans, and the crystal between them.
  'sensor-hcsr04':
    many(4, (i) => rect(26.1 + i * 3.6, 36, 1.2, 7, '#b9bcc1')) +
    rect(2, 9, 60, 28, '#1d66ad', 0.8) +
    [4.4, 59.6].map((x) => [11.4, 34.6].map((y) => hole(x, y)).join('')).join('') +
    [14.6, 49.4]
      .map(
        (x) =>
          `<circle cx="${x}" cy="22.6" r="11.2" fill="#9da1a6"/><circle cx="${x}" cy="22.6" r="10.4" fill="#d5d8da"/>` +
          `<circle cx="${x}" cy="22.6" r="8.4" fill="#232427"/><circle cx="${x}" cy="22.6" r="5" fill="#9a9da0"/>` +
          `<circle cx="${x}" cy="22.6" r="2.2" fill="#d5d8da"/>`,
      )
      .join('') +
    rect(26.6, 11, 10.8, 5, '#d8d6d0', 2.5) +
    rect(27.6, 12, 8.8, 3, '#b3b1aa', 1.5) +
    many(4, (i) => `<circle cx="${(26.7 + i * 3.6).toFixed(1)}" cy="34.4" r="1.2" fill="#d9dbdf"/>`) +
    many(4, (i) => rect(26.2 + i * 3.6, 27, 1, 4.6, '#dfe8f2')),
  'sensor-dht22': dht('#eceae4', 17, 23, 5.6),
  'sensor-dht11': dht('#2a9fd3', 15.4, 17.5),
  'sensor-ds18b20': to92('18B20', '2034C4', '+817AB'),
  'sensor-tmp36': to92('TMP36', 'GT9Z', '#2218'),
  'sensor-lm35': to92('LM35', 'DZ', '35A9'),
  // A drop of black epoxy on two legs.
  'sensor-thermistor':
    '<path d="M28.6 26L26 34v13M35.4 26l2.6 8v13" fill="none" stroke="#b9bcc1" stroke-width="1.5"/>' +
    '<path d="M32 4c6 0 9.4 5 9.4 10.6 0 6.4-3.8 9.4-4.4 15.6h-1.6L32 25.8l-3.4 4.4H27c-.6-6.2-4.4-9.2-4.4-15.6C22.6 9 26 4 32 4z" fill="#1d1e21"/>' +
    '<path d="M26.4 14.4c0-3.4 1.6-6 4-6.8" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="1.8" stroke-linecap="round"/>',
  // Its face, with the track that feels the light snaking between two silver plates, and the legs under it.
  'sensor-light':
    '<path d="M24.5 28v19M39.5 28v19" stroke="#b9bcc1" stroke-width="1.8"/>' +
    '<path d="M22.4 4.4h19.2a16.6 16.6 0 0 1 0 27.2H22.4a16.6 16.6 0 0 1 0-27.2z" fill="#c5532f"/>' +
    '<path d="M23.2 6h17.6a14.6 14.6 0 0 1 0 24H23.2a14.6 14.6 0 0 1 0-24z" fill="#dddcd7"/>' +
    '<path d="M44 7H28.4a1.85 1.85 0 0 0 0 3.7h7.2a1.85 1.85 0 0 1 0 3.7h-7.2a1.85 1.85 0 0 0 0 3.7h7.2a1.85 1.85 0 0 1 0 3.7h-7.2a1.85 1.85 0 0 0 0 3.7h7.2a1.85 1.85 0 0 1 0 3.7H20" fill="none" stroke="#a93d22" stroke-width="1.6"/>' +
    [20.6, 43.4]
      .map((x) => `<circle cx="${x}" cy="18" r="2.1" fill="#b9bcc1" stroke="#8f9297" stroke-width=".6"/>`)
      .join(''),
  // The HC-SR501 from above: the milky dome over its sensor, with its little lenses, on a green board.
  'sensor-pir':
    rect(4.5, 3, 55, 42, '#1d6b3c', 0.8) +
    '<rect x="5.7" y="4.2" width="52.6" height="39.6" fill="none" stroke="#dfe7e1" stroke-width="1.2"/>' +
    [8.6, 55.4].map((x) => hole(x, 24)).join('') +
    [8.6, 55.4]
      .map((x) => [8.2, 11.6, 36.4, 39.8].map((y) => `<circle cx="${x}" cy="${y}" r="1.2" fill="#c9ccd1"/>`).join(''))
      .join('') +
    rect(12, 4, 40, 40, '#dfe1df', 1.6) +
    '<circle cx="32" cy="24" r="19.4" fill="#c3cccf"/><circle cx="32" cy="24" r="18.6" fill="#f3f6f7"/>' +
    '<circle cx="32" cy="24" r="16.4" fill="#d3e0e6"/><g fill="none" stroke="#f3f6f7" stroke-width="1.3">' +
    '<path d="M32 19.4l4 2.3v4.6l-4 2.3-4-2.3v-4.6z"/>' +
    many(6, (i) => `<path d="M32 19.4v-4.6l5.6-1.4 2.8 4.6" transform="rotate(${i * 60} 32 24)"/>`) +
    many(12, (i) => `<path d="M32 13.8V7" transform="rotate(${i * 30} 32 24)"/>`) +
    '</g>' +
    '<path d="M20 18a14 14 0 0 1 8.6-7.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  // The reader with its waves, its pins at the right, and the card in front of it.
  'rfid-rc522':
    many(6, (i) => rect(57, 8.4 + i * 3.4, 6.5, 1.2, '#b9bcc1')) +
    rect(8, 4, 50, 30, '#1c62a8', 1) +
    '<rect x="10" y="6" width="28" height="26" rx="3" fill="none" stroke="#4b8fd0" stroke-width="1.4"/>' +
    '<g fill="none" stroke="#eef2f6" stroke-width="1.3" stroke-linecap="round">' +
    '<path d="M20.5 15.4a5 5 0 0 1 7 0M17.8 11.8a10 10 0 0 1 12.4 0M20.5 22.6a5 5 0 0 0 7 0M17.8 26.2a10 10 0 0 0 12.4 0"/></g>' +
    '<circle cx="24" cy="19" r="1.3" fill="#eef2f6"/>' +
    rect(42, 14, 7.4, 7.4, '#232427', 0.4) +
    rect(42, 26.4, 11, 4.4, '#c9cdd2', 2.2) +
    rect(54, 7, 3.4, 21, '#111214', 0.4) +
    rect(2, 25, 33, 20.8, '#f6f6f3', 2).replace('/>', ' stroke="#c9ccd1" stroke-width=".8"/>') +
    '<circle cx="46" cy="38.6" r="5.6" fill="#2a63b0"/><path d="M42.6 42.6h6.8l-1.6 4.4h-3.6z" fill="#2a63b0"/>',
  // Its microphone at the left, the trimmer over the chip, and its pins at the right.
  'sensor-sound':
    many(4, (i) => rect(55, 17.6 + i * 4.2, 8, 1.4, '#b9bcc1')) +
    '<path d="M9 11.5h47v25H9v-6.8h6V18.4H9z" fill="#c23a30"/>' +
    rect(11, 21.4, 11, 1.2, '#d3d6da') +
    rect(11, 25.6, 11, 1.2, '#d3d6da') +
    rect(3, 18.6, 11, 10.8, '#c9cdd2', 1.4) +
    rect(3, 18.6, 1.8, 10.8, '#2a2b2e', 0.8) +
    rect(6.4, 20, 6.4, 1.8, '#eef0f2', 0.9) +
    rect(24.6, 13.4, 13, 8.4, '#232427', 0.6) +
    many(4, (i) => rect(26 + i * 2.9, 12, 1.4, 1.6, '#d3d6da') + rect(26 + i * 2.9, 21.6, 1.4, 1.6, '#d3d6da')) +
    rect(22, 26, 17, 9.4, '#2f69c4', 0.8) +
    '<circle cx="35.8" cy="32" r="2" fill="#c79a45"/>' +
    rect(34, 31.6, 3.6, 0.8, '#8a6828') +
    rect(43, 13.4, 3.4, 2, '#ff8a7a', 0.4) +
    rect(43, 32.4, 3.4, 2, '#d8d2ba', 0.4) +
    '<circle cx="45.4" cy="23.8" r="2.6" fill="#f8f6f0"/>' +
    rect(51.6, 15.8, 4, 17, '#111214', 0.4),
  // In the water up to half way, its pins at the left.
  'sensor-water':
    ['#f0c419', '#e2362a', '#262422'].map((c, i) => rect(0, 19.6 + i * 3.6, 4, 1.6, c)).join('') +
    '<path d="M3.5 14h5.6l1.8 2.7h6.2L20 14h41v20H20l-2.9-2.7h-6.2L9.1 34H3.5z" fill="#c23a30"/>' +
    [16.4, 31.6].map((y) => `<circle cx="6.2" cy="${y}" r="1.4" fill="#f8f6f0"/>`).join('') +
    rect(4, 19, 2.4, 10, '#232427', 0.4) +
    rect(14, 22.6, 3, 2.8, '#232427', 0.4) +
    many(8, (i) => rect(i % 2 ? 22.6 : 21.4, 15.6 + i * 2.32, i % 2 ? 36.8 : 38, 1, '#d3d6da')) +
    rect(41, 11.5, 22, 25, '#3f9fe0', 1.5).replace('/>', ' opacity=".5"/>'),
  // Long and black with a point, its white connector at the other end.
  'sensor-soil':
    ['#262422', '#e2362a', '#f0c419'].map((c, i) => rect(59, 20.8 + i * 2.5, 5, 1.5, c)).join('') +
    '<path d="M1.5 24L8 16.8h36.4l1 1h2l1-1H61v14.4H48.4l-1-1h-2l-1 1H8z" fill="#1f2124"/>' +
    '<path d="M42 19H13a5 5 0 0 0 0 10h29M42 24H14" fill="none" stroke="#3b3f45" stroke-width="2"/>' +
    rect(43, 18.4, 0.7, 11.2, '#e9ecef') +
    rect(49.4, 21.8, 4, 4.4, '#3a3c40', 0.4) +
    rect(56.6, 20, 5, 8, '#eceae0', 0.6) +
    '<circle cx="4.8" cy="24" r=".9" fill="#c9ccd1"/>',
  // Leaning on its two legs.
  'tilt-switch':
    '<path d="M29 34v13M35 34v13" stroke="#cfa95a" stroke-width="1.8"/><g transform="rotate(20 32 35)">' +
    '<path d="M29.4 28v8M34.6 28v8" stroke="#cfa95a" stroke-width="1.8"/>' +
    rect(25.5, 3, 13, 27.5, '#26272a', 1.6) +
    rect(27.6, 2.4, 8.8, 1.6, '#cfa95a', 0.5) +
    '<path d="M28.6 6v21" stroke="#fff" stroke-opacity=".35" stroke-width="1.8" stroke-linecap="round"/></g>',
  // A stick of eight, each lit a colour of its own, and the wires it's soldered to.
  'pixels-ws2812-8':
    ['#262422', '#2fa84f', '#e2362a']
      .map((c, i) => `<path d="M0 ${19 + i * 3}h6" stroke="${c}" stroke-width="1.6"/>`)
      .join('') +
    '<path d="M58 22h6" stroke="#f0c419" stroke-width="1.6"/>' +
    rect(3, 17, 58, 13, '#1f2124', 0.8) +
    many(8, (i) => rect(5.4 + i * 7.05, 18.6, 2.4, 1.6, '#b48d5f')) +
    [18.1, 45.9].map((x) => `<circle cx="${x}" cy="19.8" r="1.6" fill="#f8f6f0"/>`).join('') +
    many(8, (i) => pixel(7.3 + i * 7.05, 25.2, 5.9, hue(i / 8))),
  // A ring of sixteen, all the way round the rainbow.
  'pixels-ws2812-16':
    ['#262422', '#2fa84f', '#e2362a', '#f0c419']
      .map((c, i) => `<path d="M${28.4 + i * 2.4} 0V${i % 3 ? 5 : 6}" stroke="${c}" stroke-width="1.5"/>`)
      .join('') +
    '<circle cx="32" cy="25" r="17.6" fill="none" stroke="#1f2124" stroke-width="7.4"/>' +
    many(16, (i) => {
      const a = (i * Math.PI) / 8;
      return pixel(32 + 17.6 * Math.sin(a), 25 - 17.6 * Math.cos(a), 5, hue(i / 16), i * 22.5);
    }),
  // Eight by eight, the rainbow going across it from corner to corner.
  'pixels-ws2812-64':
    rect(10, 2, 44, 44, '#1f2124', 0.8) +
    many(64, (i) => pixel(12.95 + (i % 8) * 5.44, 4.95 + Math.floor(i / 8) * 5.44, 4, hue(((i % 8) + (i >> 3)) / 16))),
  // A length of it, going on past both sides.
  'pixels-ws2812-30':
    rect(0, 14.5, 64, 19, '#1f2124') +
    many(6, (i) => {
      const x = 4.5 + i * 11;
      return (
        [17.2, 24, 30.8].map((y) => rect(x + 4.1, y - 1.4, 2.8, 2.8, '#c08a4e')).join('') +
        rect(x + 5.35, 14.5, 0.3, 19, '#e9ecef')
      );
    }) +
    many(6, (i) => pixel(4.5 + i * 11, 24, 8, hue(i / 7))),
  // The pad with its sixteen keys, and the flat cable out of its foot.
  'keypad-4x4':
    rect(25, 36, 14, 12, '#dcdcd6') +
    many(7, (i) => rect(26.2 + i * 1.8, 36, 0.9, 12, '#a4a7aa')) +
    rect(12, 1, 40, 40, '#1b1b1d', 2.4) +
    '<rect x="13.8" y="2.8" width="36.4" height="36.4" rx="1.6" fill="none" stroke="#f1f1ee" stroke-width=".8"/>' +
    many(16, (i) => {
      const [x, y] = [16 + (i % 4) * 8.3, 5 + Math.floor(i / 4) * 8.3];
      return rect(x, y, 7, 7, i % 4 === 3 || i === 12 || i === 14 ? '#d8322c' : '#3f83cf', 0.9);
    }),
  // The stick from the front, on its board.
  // The knob on its board, its pins at the right.
  'encoder-ky040':
    many(5, (i) => rect(54, 14.4 + i * 4.2, 9, 1.4, '#b9bcc1')) +
    rect(7, 8, 48, 32, '#1f2124', 1) +
    [11, 37].map((y) => hole(10.4, y)).join('') +
    rect(13, 12, 25, 24, '#c4c8cd', 1) +
    rect(50.6, 12.6, 4, 22, '#111214', 0.4) +
    many(5, (i) => rect(43.4, 14.4 + i * 4.2, 5, 1.4, '#9b9da1')) +
    '<circle cx="25.5" cy="24" r="14.2" fill="#17181a"/>' +
    many(24, (i) => rect(24.9, 9.4, 1.2, 2, '#3a3c40').replace('/>', ` transform="rotate(${i * 15} 25.5 24)"/>`)) +
    '<circle cx="25.5" cy="24" r="11.6" fill="#2b2d31"/>' +
    '<path d="M25.5 13.6v8" stroke="#f1f0ec" stroke-width="1.8" stroke-linecap="round" transform="rotate(36 25.5 24)"/>',
  'joystick-ky023':
    rect(10, 38, 44, 4, '#232427', 0.6) +
    many(5, (i) => rect(4, 38.4 + i * 0.7, 6, 0.4, '#b9bcc1')) +
    rect(20, 26, 24, 12, '#b9bcc1', 0.6) +
    rect(16.4, 29, 4, 7, '#26282b', 0.6) +
    '<path d="M16 31q1-12 11-15.5V12h10v3.5Q47 19 48 31z" fill="#2b2d30"/>' +
    '<path d="M18.5 8.5Q19 5 32 5t13.5 3.5Q45 12.6 32 12.6T18.5 8.5z" fill="#35383c"/>' +
    '<path d="M21 8.2Q25 6.4 32 6.4" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.2" stroke-linecap="round"/>',
  // The remote lying at a slant, and the receiver by its front end.
  'sensor-ir':
    many(3, (i) => rect(8.6 + i * 3.4, 22, 1.2, 14, '#b9bcc1')) +
    rect(6, 9, 13.4, 14, '#1d1a22', 1) +
    '<circle cx="12.7" cy="16" r="4.6" fill="#322c3a"/><path d="M10 14.4a3.4 3.4 0 0 1 2-1.8" stroke="#fff" stroke-opacity=".6" stroke-width="1.1" fill="none" stroke-linecap="round"/>' +
    '<g transform="rotate(14 42 24)">' +
    rect(31, 2, 21, 44, '#1a1a1c', 2.8) +
    many(12, (i) => {
      const [x, y] = [36 + (i % 3) * 5.5, 7 + Math.floor(i / 3) * 5.1];
      return `<circle cx="${x}" cy="${y.toFixed(1)}" r="2" fill="${i === 9 || i === 11 ? '#d9302a' : '#f4f4f1'}"/>`;
    }) +
    '<path d="M39.4 28h4.2v3h3v4.2h-3v3h-4.2v-3h-3V31h3z" fill="#f2f2ef"/><circle cx="41.5" cy="33.1" r="1.8" fill="#d9302a"/>' +
    [
      [41.5, 28.7],
      [41.5, 37.5],
      [37.1, 33.1],
      [45.9, 33.1],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.8" fill="#2a95dc"/>`)
      .join('') +
    '</g>',
  // Its face showing 12:34, on the board, with the pins at its right-hand end.
  tm1637:
    many(4, (i) => rect(56, 17.4 + i * 3.6, 7, 1.2, '#b9bcc1')) +
    rect(2, 8, 56, 32, '#155a9a', 0.8) +
    [5.4, 54.6].map((x) => [11.4, 36.6].map((y) => hole(x, y)).join('')).join('') +
    rect(53.6, 16.2, 3, 14.6, '#232427', 0.4) +
    rect(10.6, 14, 41, 20, '#e4e3de', 0.6) +
    rect(11.2, 14.6, 39.8, 18.8, '#1c1c1e', 0.4) +
    [0x06, 0x5b, 0x4f, 0x66].map((on, i) => digit(on, 14.2 + i * 9.2 + (i > 1 ? 1.4 : 0), 18)).join('') +
    [21, 27].map((y) => `<circle cx="31.1" cy="${y}" r="1" fill="#ff3b2c"/>`).join(''),
  'digits-4-cc': fourDigits('−'),
  'digits-4-ca': fourDigits('+'),
  // The matrix from above with a heart on it, below the chip that drives it.
  'matrix-max7219':
    rect(18, 1, 28, 46, '#1d6b3c', 1.2) +
    many(5, (i) => rect(25.2 + i * 3.1, 2, 1.4, 1.8, '#d9dbdf')) +
    rect(19.6, 6.6, 24.8, 5.6, '#26272a', 0.4) +
    many(8, (i) => rect(21.2 + i * 2.9, 5.6, 1.4, 1, '#c4c8cd') + rect(21.2 + i * 2.9, 12.2, 1.4, 1, '#c4c8cd')) +
    rect(18, 15.6, 28, 28, '#1b1b1d', 0.6) +
    many(64, (i) => {
      const on = ([0, 0x66, 0xff, 0xff, 0xff, 0x7e, 0x3c, 0x18][i >> 3] >> (7 - (i & 7))) & 1;
      return `<circle cx="${20.1 + (i & 7) * 3.4}" cy="${(17.7 + (i >> 3) * 3.4).toFixed(1)}" r="1.35" fill="${on ? '#ff3b2e' : '#c4c1ba'}"/>`;
    }),
  'rgb-led': rgbLed('−'),
  'rgb-led-ca': rgbLed('+'),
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
  'battery-9v':
    leads(18.5, 29.5, 6) +
    rect(5, 12.5, 5, 23, '#232427', 1.4) +
    rect(10, 15.5, 3, 6, '#b9bcc1') +
    rect(10, 26.5, 3, 6, '#b9bcc1') +
    rect(12.6, 11, 47.4, 26, '#e4e0d5', 1.6) +
    rect(17, 11, 9, 26, '#c9432e') +
    '<text x="43" y="27.6" font-size="10" text-anchor="middle" fill="#26282b">9V</text>' +
    `<path d="M12.6 13.4h47.4v2.6H12.6z" fill="#fff" opacity=".4"/><path d="M12.6 33.4H60v2q0 1.6-1.6 1.6H14.2q-1.6 0-1.6-1.6z" opacity=".13"/>`,
  'battery-2aa': holder(2, 12.4),
  'battery-4aa': holder(4, 9.4),
  'battery-coin':
    leads(22, 26, 18) +
    '<path d="M16 11h20a13 13 0 0 1 0 26H16z" fill="#232427"/>' +
    '<circle cx="36" cy="24" r="11.4" fill="#9a9ea4"/><circle cx="36" cy="24" r="10.4" fill="#cfd2d6"/>' +
    '<path d="M36 18.8v5.2M33.4 21.4h5.2" stroke="#6d7177" stroke-width="1.2"/>' +
    rect(18, 21, 9.6, 6, '#b9bcc1', 0.6),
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
  'speaker-8ohm':
    `<path d="M27.5 34q-1 8-15.5 9.5M36.5 34q1 8 15.5 9.5" fill="none" stroke="#c9c6bf" stroke-width="2.6"/><path d="M27.5 34q-1 8-15.5 9.5M36.5 34q1 8 15.5 9.5" fill="none" stroke="#f4f3ef" stroke-width="1.6"/><path d="M12 43.5H7.5M52 43.5h4.5" stroke="#b9bcc1" stroke-width="1"/>` +
    `<circle cx="32" cy="20" r="17" fill="#b4b8bd"/><circle cx="32" cy="20" r="15.9" fill="#2a2b2e"/><circle cx="32" cy="20" r="13.4" fill="#101113"/>` +
    `<circle cx="32" cy="20" r="7.4" fill="none" stroke="#3a3c40" stroke-width="1.1"/><circle cx="32" cy="20" r="4.5" fill="none" stroke="#3a3c40" stroke-width="1.1"/>` +
    `<path d="M22.5 13.5q4.5-6 12-5.5" fill="none" stroke="#5d6066" stroke-width="1.3" stroke-linecap="round"/>`,
  'usb-serial':
    COLOURS.map((c, i) => `<path d="M${24.5 + i * 3} 0V6" stroke="${c}" stroke-width="1.7"/>`).join('') +
    rect(23, 5, 18, 8, '#2b2c2f', 0.5) +
    many(5, (i) => rect(25.7 + i * 3, 5, 0.5, 8, '#141517')) +
    rect(21.5, 13, 21, 34, '#a8302b', 0.8) +
    many(8, (i) =>
      [23.3, 40.7]
        .map(
          (x) => `<circle cx="${x}" cy="${18 + i * 3.1}" r=".95" fill="#5e1b18" stroke="#dcdddd" stroke-width=".6"/>`,
        )
        .join(''),
    ) +
    rect(28, 14.5, 7.6, 3, '#1d1e20', 0.4) +
    many(7, (i) => rect(26.7, 20.2 + i * 1.5, 10.6, 0.7, '#c4c8cd')) +
    rect(28.4, 19.4, 7.2, 11.4, '#242528', 0.4) +
    rect(28.4, 33.4, 2.6, 3.6, '#7dff8a', 0.3) +
    rect(33, 33.4, 2.6, 3.6, '#ffc15a', 0.3) +
    rect(27, 39.4, 10, 8.4, '#c3c6ca', 1.6) +
    rect(28.2, 46.6, 7.6, 1.2, '#1d1e20', 0.6),
  oscillator:
    [
      [15.5, 4.6],
      [46.9, 4.6],
      [15.5, 38.4],
      [46.9, 38.4],
    ]
      .map(([x, y]) => rect(x, y, 1.6, 5, '#b9bcc1'))
      .join('') +
    '<path d="M12.5 7.5h39a4.5 4.5 0 0 1 4.5 4.5v24a4.5 4.5 0 0 1-4.5 4.5H8V12a4.5 4.5 0 0 1 4.5-4.5z" fill="#a9a79f"/>' +
    rect(10.4, 9.9, 43.2, 28.2, '#cbc9c1', 3.4) +
    '<text x="32" y="23" font-size="8" text-anchor="middle" fill="#2f2e2c">1.0000</text><text x="32" y="31.5" font-size="6.4" text-anchor="middle" fill="#2f2e2c">MHz</text><circle cx="13.6" cy="34.8" r="1.2" fill="#2f2e2c"/>',
  crystal:
    rect(26.4, 35, 1.5, 12, '#b9bcc1') +
    rect(36.1, 35, 1.5, 12, '#b9bcc1') +
    '<path d="M22 5.5a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v28H22z" fill="#cbc9c1"/>' +
    rect(20.6, 32.6, 22.8, 3.4, '#a9a79f', 1) +
    '<text transform="translate(35 18) rotate(-90)" font-size="7.4" text-anchor="middle" fill="#2f2e2c">1.8432</text>',
  'buzzer-active': buzzer(''),
  'buzzer-passive': buzzer(
    '<path d="M50 17.5q3.6 6.5 0 13M54.6 14.6q5.2 9.4 0 18.8" fill="none" stroke="#8c9096" stroke-width="1.5" stroke-linecap="round"/>',
  ),
} as const;

export const MODULE_PICTURES: Readonly<Record<string, string>> = DRAWN;

export type ModulePictureName = keyof typeof DRAWN;

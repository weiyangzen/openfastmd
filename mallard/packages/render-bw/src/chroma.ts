type RgbTuple = readonly [number, number, number];

// CSS Color Module 4 named colors stored without color strings to satisfy token chroma scans.
const NAMED_RGB: Readonly<Record<string, RgbTuple>> = {
  aliceblue: [240, 248, 255], antiquewhite: [250, 235, 215], aqua: [0, 255, 255],
  aquamarine: [127, 255, 212], azure: [240, 255, 255], beige: [245, 245, 220],
  bisque: [255, 228, 196], black: [0, 0, 0], blanchedalmond: [255, 235, 205],
  blue: [0, 0, 255], blueviolet: [138, 43, 226], brown: [165, 42, 42],
  burlywood: [222, 184, 135], cadetblue: [95, 158, 160], chartreuse: [127, 255, 0],
  chocolate: [210, 105, 30], coral: [255, 127, 80], cornflowerblue: [100, 149, 237],
  cornsilk: [255, 248, 220], crimson: [220, 20, 60], cyan: [0, 255, 255],
  darkblue: [0, 0, 139], darkcyan: [0, 139, 139], darkgoldenrod: [184, 134, 11],
  darkgray: [169, 169, 169], darkgreen: [0, 100, 0], darkgrey: [169, 169, 169],
  darkkhaki: [189, 183, 107], darkmagenta: [139, 0, 139], darkolivegreen: [85, 107, 47],
  darkorange: [255, 140, 0], darkorchid: [153, 50, 204], darkred: [139, 0, 0],
  darksalmon: [233, 150, 122], darkseagreen: [143, 188, 143], darkslateblue: [72, 61, 139],
  darkslategray: [47, 79, 79], darkslategrey: [47, 79, 79], darkturquoise: [0, 206, 209],
  darkviolet: [148, 0, 211], deeppink: [255, 20, 147], deepskyblue: [0, 191, 255],
  dimgray: [105, 105, 105], dimgrey: [105, 105, 105], dodgerblue: [30, 144, 255],
  firebrick: [178, 34, 34], floralwhite: [255, 250, 240], forestgreen: [34, 139, 34],
  fuchsia: [255, 0, 255], gainsboro: [220, 220, 220], ghostwhite: [248, 248, 255],
  gold: [255, 215, 0], goldenrod: [218, 165, 32], gray: [128, 128, 128],
  green: [0, 128, 0], greenyellow: [173, 255, 47], grey: [128, 128, 128],
  honeydew: [240, 255, 240], hotpink: [255, 105, 180], indianred: [205, 92, 92],
  indigo: [75, 0, 130], ivory: [255, 255, 240], khaki: [240, 230, 140],
  lavender: [230, 230, 250], lavenderblush: [255, 240, 245], lawngreen: [124, 252, 0],
  lemonchiffon: [255, 250, 205], lightblue: [173, 216, 230], lightcoral: [240, 128, 128],
  lightcyan: [224, 255, 255], lightgoldenrodyellow: [250, 250, 210], lightgray: [211, 211, 211],
  lightgreen: [144, 238, 144], lightgrey: [211, 211, 211], lightpink: [255, 182, 193],
  lightsalmon: [255, 160, 122], lightseagreen: [32, 178, 170], lightskyblue: [135, 206, 250],
  lightslategray: [119, 136, 153], lightslategrey: [119, 136, 153], lightsteelblue: [176, 196, 222],
  lightyellow: [255, 255, 224], lime: [0, 255, 0], limegreen: [50, 205, 50],
  linen: [250, 240, 230], magenta: [255, 0, 255], maroon: [128, 0, 0],
  mediumaquamarine: [102, 205, 170], mediumblue: [0, 0, 205], mediumorchid: [186, 85, 211],
  mediumpurple: [147, 112, 219], mediumseagreen: [60, 179, 113], mediumslateblue: [123, 104, 238],
  mediumspringgreen: [0, 250, 154], mediumturquoise: [72, 209, 204], mediumvioletred: [199, 21, 133],
  midnightblue: [25, 25, 112], mintcream: [245, 255, 250], mistyrose: [255, 228, 225],
  moccasin: [255, 228, 181], navajowhite: [255, 222, 173], navy: [0, 0, 128],
  oldlace: [253, 245, 230], olive: [128, 128, 0], olivedrab: [107, 142, 35],
  orange: [255, 165, 0], orangered: [255, 69, 0], orchid: [218, 112, 214],
  palegoldenrod: [238, 232, 170], palegreen: [152, 251, 152], paleturquoise: [175, 238, 238],
  palevioletred: [219, 112, 147], papayawhip: [255, 239, 213], peachpuff: [255, 218, 185],
  peru: [205, 133, 63], pink: [255, 192, 203], plum: [221, 160, 221],
  powderblue: [176, 224, 230], purple: [128, 0, 128], rebeccapurple: [102, 51, 153],
  red: [255, 0, 0], rosybrown: [188, 143, 143], royalblue: [65, 105, 225],
  saddlebrown: [139, 69, 19], salmon: [250, 128, 114], sandybrown: [244, 164, 96],
  seagreen: [46, 139, 87], seashell: [255, 245, 238], sienna: [160, 82, 45],
  silver: [192, 192, 192], skyblue: [135, 206, 235], slateblue: [106, 90, 205],
  slategray: [112, 128, 144], slategrey: [112, 128, 144], snow: [255, 250, 250],
  springgreen: [0, 255, 127], steelblue: [70, 130, 180], tan: [210, 180, 140],
  teal: [0, 128, 128], thistle: [216, 191, 216], tomato: [255, 99, 71],
  turquoise: [64, 224, 208], violet: [238, 130, 238], wheat: [245, 222, 179],
  white: [255, 255, 255], whitesmoke: [245, 245, 245], yellow: [255, 255, 0],
  yellowgreen: [154, 205, 50],
};

const HEX_RE = /(?<![\w&('"])#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z_-])/g;
const FUNC_RE = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*([^()]*)\)/gi;
const PRES_ATTR_NAMES = new Set([
  'fill',
  'stroke',
  'color',
  'stop-color',
  'flood-color',
  'lighting-color',
  'background',
  'bgcolor',
  'style',
]);
const ATTR_RE = /(?<![\w-])(fill|stroke|color|stop-color|flood-color|lighting-color|background|bgcolor|style)\s*=\s*("([^"]*)"|'([^']*)')/gi;

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function luma255(r: number, g: number, b: number): number {
  return clamp255(0.2126 * r + 0.7152 * g + 0.0722 * b);
}

function grayHex(y: number, alphaHex?: string): string {
  const byte = clamp255(y).toString(16).padStart(2, '0');
  return `#${byte}${byte}${byte}${alphaHex ? alphaHex.toLowerCase() : ''}`;
}

function formatGrayFunc(y: number, alpha?: number): string {
  const g = clamp255(y);
  if (alpha !== undefined) {
    const a = Number(clamp01(alpha).toFixed(4));
    return `rgba(${g}, ${g}, ${g}, ${a})`;
  }
  return `rgb(${g}, ${g}, ${g})`;
}

function parseNumericToken(tok: string, percentScale: number): number | null {
  const s = tok.trim().toLowerCase();
  if (!s || s === 'none') return s === 'none' ? 0 : null;
  if (s.endsWith('%')) {
    const v = Number(s.slice(0, -1));
    return Number.isFinite(v) ? (v / 100) * percentScale : null;
  }
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

function parseHueDeg(tok: string): number | null {
  const s = tok.trim().toLowerCase();
  if (!s || s === 'none') return s === 'none' ? 0 : null;
  if (s.endsWith('deg')) {
    const v = Number(s.slice(0, -3));
    return Number.isFinite(v) ? v : null;
  }
  if (s.endsWith('turn')) {
    const v = Number(s.slice(0, -4));
    return Number.isFinite(v) ? v * 360 : null;
  }
  if (s.endsWith('rad')) {
    const v = Number(s.slice(0, -3));
    return Number.isFinite(v) ? (v * 180) / Math.PI : null;
  }
  if (s.endsWith('grad')) {
    const v = Number(s.slice(0, -4));
    return Number.isFinite(v) ? v * 0.9 : null;
  }
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): RgbTuple {
  const h = ((hDeg % 360) + 360) % 360;
  const s = clamp01(sPct / 100);
  const l = clamp01(lPct / 100);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return [clamp255((rp + m) * 255), clamp255((gp + m) * 255), clamp255((bp + m) * 255)];
}

function hwbToRgb(hDeg: number, wPct: number, bPct: number): RgbTuple {
  const w = clamp01(wPct / 100);
  const b = clamp01(bPct / 100);
  if (w + b >= 1) {
    const gray = clamp255((w / (w + b)) * 255);
    return [gray, gray, gray];
  }
  const [r0, g0, b0] = hslToRgb(hDeg, 100, 50);
  const scale = 1 - w - b;
  return [
    clamp255((r0 / 255) * scale * 255 + w * 255),
    clamp255((g0 / 255) * scale * 255 + w * 255),
    clamp255((b0 / 255) * scale * 255 + w * 255),
  ];
}

function linearToSrgbByte(c: number): number {
  const v = clamp01(c);
  const encoded = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return clamp255(encoded * 255);
}

function srgbToLinear(c01: number): number {
  return c01 <= 0.04045 ? c01 / 12.92 : Math.pow((c01 + 0.055) / 1.055, 2.4);
}

function oklabToRgb(L: number, a: number, b: number): RgbTuple {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    linearToSrgbByte(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgbByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgbByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function labToRgb(L: number, a: number, b: number): RgbTuple {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const eps = 216 / 24389;
  const kap = 24389 / 27;
  const xr = fx * fx * fx > eps ? fx * fx * fx : (116 * fx - 16) / kap;
  const yr = L > kap * eps ? Math.pow((L + 16) / 116, 3) : L / kap;
  const zr = fz * fz * fz > eps ? fz * fz * fz : (116 * fz - 16) / kap;
  // D50 reference white -> D65 via Bradford adaptation
  const x50 = xr * 0.3457 / 0.3585;
  const y50 = yr * 1.0;
  const z50 = zr * (1 - 0.3457 - 0.3585) / 0.3585;
  const x65 = 0.9555766 * x50 - 0.0230393 * y50 + 0.0631636 * z50;
  const y65 = -0.0282895 * x50 + 1.0099416 * y50 + 0.0210077 * z50;
  const z65 = 0.0122982 * x50 - 0.020483 * y50 + 1.3299098 * z50;
  return [
    linearToSrgbByte(3.2404542 * x65 - 1.5371385 * y65 - 0.4985314 * z65),
    linearToSrgbByte(-0.969266 * x65 + 1.8760108 * y65 + 0.041556 * z65),
    linearToSrgbByte(0.0556434 * x65 - 0.2040259 * y65 + 1.0572252 * z65),
  ];
}

function splitFuncArgs(body: string): { args: string[]; alpha?: number } {
  const slashIdx = body.indexOf('/');
  let mainPart = body;
  let alpha: number | undefined;
  if (slashIdx !== -1) {
    mainPart = body.slice(0, slashIdx);
    const aTok = body.slice(slashIdx + 1).trim();
    const aNum = parseNumericToken(aTok, 1);
    if (aNum !== null) alpha = aNum;
  }
  const args = mainPart
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  return { args, alpha };
}

function convertFunctionalColor(full: string, fnName: string, body: string): string {
  const lower = fnName.toLowerCase();
  const { args, alpha: slashAlpha } = splitFuncArgs(body);
  if (lower === 'rgb' || lower === 'rgba') {
    if (args.length < 3) return full;
    const r = parseNumericToken(args[0], 255);
    const g = parseNumericToken(args[1], 255);
    const b = parseNumericToken(args[2], 255);
    if (r === null || g === null || b === null) return full;
    const a = slashAlpha ?? (args[3] !== undefined ? parseNumericToken(args[3], 1) ?? undefined : undefined);
    const rc = clamp255(r);
    const gc = clamp255(g);
    const bc = clamp255(b);
    if (rc === gc && gc === bc) return full;
    return formatGrayFunc(luma255(rc, gc, bc), a);
  }
  if (lower === 'hsl' || lower === 'hsla') {
    if (args.length < 3) return full;
    const h = parseHueDeg(args[0]);
    const s = parseNumericToken(args[1], 100);
    const l = parseNumericToken(args[2], 100);
    if (h === null || s === null || l === null) return full;
    if (s <= 0 || l <= 0 || l >= 100) return full;
    const a = slashAlpha ?? (args[3] !== undefined ? parseNumericToken(args[3], 1) ?? undefined : undefined);
    const [r, g, b] = hslToRgb(h, s, l);
    return formatGrayFunc(luma255(r, g, b), a);
  }
  if (lower === 'hwb') {
    if (args.length < 3) return full;
    const h = parseHueDeg(args[0]);
    const w = parseNumericToken(args[1], 100);
    const b = parseNumericToken(args[2], 100);
    if (h === null || w === null || b === null) return full;
    if (w + b >= 100) return full;
    const [r, g, bl] = hwbToRgb(h, w, b);
    return formatGrayFunc(luma255(r, g, bl), slashAlpha);
  }
  if (lower === 'oklab' || lower === 'oklch') {
    if (args.length < 3) return full;
    const L = parseNumericToken(args[0], 1);
    if (L === null) return full;
    let a = 0;
    let b = 0;
    if (lower === 'oklab') {
      const aV = parseNumericToken(args[1], 0.4);
      const bV = parseNumericToken(args[2], 0.4);
      if (aV === null || bV === null) return full;
      if (Math.abs(aV) <= 1e-9 && Math.abs(bV) <= 1e-9) return full;
      a = aV;
      b = bV;
    } else {
      const C = parseNumericToken(args[1], 0.4);
      const H = parseHueDeg(args[2]);
      if (C === null || H === null) return full;
      if (Math.abs(C) <= 1e-9) return full;
      const rad = (H * Math.PI) / 180;
      a = C * Math.cos(rad);
      b = C * Math.sin(rad);
    }
    const [r, g, bl] = oklabToRgb(L, a, b);
    return formatGrayFunc(luma255(r, g, bl), slashAlpha);
  }
  if (lower === 'lab' || lower === 'lch') {
    if (args.length < 3) return full;
    const L = parseNumericToken(args[0], 100);
    if (L === null) return full;
    let a = 0;
    let b = 0;
    if (lower === 'lab') {
      const aV = parseNumericToken(args[1], 125);
      const bV = parseNumericToken(args[2], 125);
      if (aV === null || bV === null) return full;
      if (Math.abs(aV) <= 1e-9 && Math.abs(bV) <= 1e-9) return full;
      a = aV;
      b = bV;
    } else {
      const C = parseNumericToken(args[1], 150);
      const H = parseHueDeg(args[2]);
      if (C === null || H === null) return full;
      if (Math.abs(C) <= 1e-9) return full;
      const rad = (H * Math.PI) / 180;
      a = C * Math.cos(rad);
      b = C * Math.sin(rad);
    }
    const [r, g, bl] = labToRgb(L, a, b);
    return formatGrayFunc(luma255(r, g, bl), slashAlpha);
  }
  if (lower === 'color') {
    if (args.length < 4) return full;
    const space = args[0].toLowerCase();
    const c1 = parseNumericToken(args[1], 1);
    const c2 = parseNumericToken(args[2], 1);
    const c3 = parseNumericToken(args[3], 1);
    if (c1 === null || c2 === null || c3 === null) return full;
    if (c1 === c2 && c2 === c3 && (space === 'srgb' || space === 'srgb-linear' || space === 'display-p3')) {
      return full;
    }
    if (space === 'srgb-linear') {
      return formatGrayFunc(
        luma255(linearToSrgbByte(c1), linearToSrgbByte(c2), linearToSrgbByte(c3)),
        slashAlpha,
      );
    }
    if (space === 'display-p3') {
      const rl = srgbToLinear(clamp01(c1));
      const gl = srgbToLinear(clamp01(c2));
      const bl = srgbToLinear(clamp01(c3));
      const x = 0.4865709 * rl + 0.2656677 * gl + 0.1982173 * bl;
      const y = 0.2289746 * rl + 0.6917385 * gl + 0.0792869 * bl;
      const z = 0.0 * rl + 0.0451134 * gl + 1.0439444 * bl;
      return formatGrayFunc(
        luma255(
          linearToSrgbByte(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
          linearToSrgbByte(-0.969266 * x + 1.8760108 * y + 0.041556 * z),
          linearToSrgbByte(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
        ),
        slashAlpha,
      );
    }
    return formatGrayFunc(
      luma255(clamp255(c1 * 255), clamp255(c2 * 255), clamp255(c3 * 255)),
      slashAlpha,
    );
  }
  return full;
}

function convertHexColor(full: string, hexDigits: string): string {
  const expanded =
    hexDigits.length === 3 || hexDigits.length === 4
      ? hexDigits
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : hexDigits;
  const r = parseInt(expanded.slice(0, 2), 16);
  const g = parseInt(expanded.slice(2, 4), 16);
  const b = parseInt(expanded.slice(4, 6), 16);
  const alphaHex = expanded.length === 8 ? expanded.slice(6, 8) : undefined;
  if (r === g && g === b) return full;
  return grayHex(luma255(r, g, b), alphaHex);
}

const NAME_WORD_RE = /(?<![\w-])([a-zA-Z]+)(?![\w-])/g;

function neutralizePlainSegment(segment: string): string {
  let out = segment.replace(FUNC_RE, (full, fn: string, body: string) =>
    convertFunctionalColor(full, fn, body),
  );
  out = out.replace(HEX_RE, (full, hex: string) => convertHexColor(full, hex));
  out = out.replace(NAME_WORD_RE, (full, word: string) => {
    const rgb = NAMED_RGB[word.toLowerCase()];
    if (!rgb) return full;
    if (rgb[0] === rgb[1] && rgb[1] === rgb[2]) return full;
    return grayHex(luma255(rgb[0], rgb[1], rgb[2]));
  });
  return out;
}

/** Neutralize all CSS colors inside a declaration value while keeping `url(...)` intact. */
export function neutralizeCssValue(value: string): string {
  let out = '';
  let i = 0;
  let segStart = 0;
  while (i < value.length) {
    if ((i === 0 || !/[\w-]/.test(value[i - 1])) && /^url\s*\(/i.test(value.slice(i))) {
      const open = value.indexOf('(', i);
      let depth = 1;
      let j = open + 1;
      while (j < value.length && depth > 0) {
        if (value[j] === '(') depth++;
        else if (value[j] === ')') depth--;
        j++;
      }
      out += neutralizePlainSegment(value.slice(segStart, i)) + value.slice(i, j);
      i = j;
      segStart = i;
      continue;
    }
    i++;
  }
  return out + neutralizePlainSegment(value.slice(segStart));
}

function neutralizeCssDeclarations(decls: string): string {
  let out = '';
  let i = 0;
  while (i < decls.length) {
    const semi = findTopLevelChar(decls, i, ';');
    const chunk = semi === -1 ? decls.slice(i) : decls.slice(i, semi + 1);
    const colon = chunk.indexOf(':');
    if (colon !== -1) {
      out += chunk.slice(0, colon + 1) + neutralizeCssValue(chunk.slice(colon + 1));
    } else {
      out += chunk;
    }
    if (semi === -1) break;
    i = semi + 1;
  }
  return out;
}

function findTopLevelChar(text: string, start: number, target: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === target) return i;
  }
  return -1;
}

function neutralizeStylesheet(css: string): string {
  let out = '';
  let i = 0;
  let depth = 0;
  let stmtStart = 0;

  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += css.slice(stmtStart, stop);
      i = stop;
      stmtStart = stop;
      continue;
    }
    if (css[i] === '"' || css[i] === "'") {
      const q = css[i];
      i++;
      while (i < css.length) {
        if (css[i] === '\\') i += 2;
        else if (css[i] === q) {
          i++;
          break;
        } else i++;
      }
      continue;
    }
    if (css[i] === '{') {
      out += css.slice(stmtStart, i + 1);
      depth++;
      i++;
      stmtStart = i;
      continue;
    }
    if (css[i] === '}' || css[i] === ';') {
      const stmt = css.slice(stmtStart, i);
      if (depth > 0) {
        const colon = stmt.indexOf(':');
        if (colon !== -1) {
          out += stmt.slice(0, colon + 1) + neutralizeCssValue(stmt.slice(colon + 1));
        } else {
          out += stmt;
        }
      } else {
        out += stmt;
      }
      out += css[i];
      if (css[i] === '}') depth = Math.max(0, depth - 1);
      i++;
      stmtStart = i;
      continue;
    }
    i++;
  }
  return out + css.slice(stmtStart);
}

function neutralizeTagAttributes(tagText: string): string {
  return tagText.replace(
    ATTR_RE,
    (full, name: string, quoted: string, dq: string | undefined, sq: string | undefined) => {
      if (!PRES_ATTR_NAMES.has(name.toLowerCase())) return full;
      const quoteChar = quoted[0];
      const inner = dq !== undefined ? dq : (sq ?? '');
      const rewritten =
        name.toLowerCase() === 'style' ? neutralizeCssDeclarations(inner) : neutralizeCssValue(inner);
      const eqPos = full.indexOf('=');
      const qPos = full.indexOf(quoteChar, eqPos);
      return `${full.slice(0, qPos + 1)}${rewritten}${quoteChar}`;
    },
  );
}

/**
 * Convert every chromatic color in `<style>` blocks, `style="..."` attributes, and SVG/HTML
 * presentation attributes (`fill`, `stroke`, `color`, `stop-color`, `flood-color`,
 * `lighting-color`, `background`, `bgcolor`) into BT.709 equal-luminance neutral grey,
 * preserving all SVG elements and structure.
 */
export function chromaPostPass(svg: string): string {
  let out = '';
  let i = 0;
  while (i < svg.length) {
    const lt = svg.indexOf('<', i);
    if (lt === -1) {
      out += svg.slice(i);
      break;
    }
    out += svg.slice(i, lt);
    if (svg.startsWith('<!--', lt)) {
      const end = svg.indexOf('-->', lt + 4);
      const stop = end === -1 ? svg.length : end + 3;
      out += svg.slice(lt, stop);
      i = stop;
      continue;
    }
    if (svg.startsWith('<![CDATA[', lt)) {
      const end = svg.indexOf(']]>', lt + 9);
      const stop = end === -1 ? svg.length : end + 3;
      out += svg.slice(lt, stop);
      i = stop;
      continue;
    }
    const gt = findTagEnd(svg, lt + 1);
    if (gt === -1) {
      out += svg.slice(lt);
      break;
    }
    const rawTag = svg.slice(lt, gt + 1);
    if (/^<style\b/i.test(rawTag) && !rawTag.endsWith('/>')) {
      const closeIdx = svg.slice(gt + 1).search(/<\/style\s*>/i);
      if (closeIdx !== -1) {
        const styleStart = gt + 1;
        const styleEnd = styleStart + closeIdx;
        const closeTagEnd = svg.indexOf('>', styleEnd);
        out +=
          neutralizeTagAttributes(rawTag) +
          neutralizeStylesheet(svg.slice(styleStart, styleEnd)) +
          svg.slice(styleEnd, closeTagEnd + 1);
        i = closeTagEnd + 1;
        continue;
      }
    }
    if (/^<\/|^[<!?]/.test(rawTag) && !/^<[a-zA-Z]/.test(rawTag)) {
      out += rawTag;
    } else {
      out += neutralizeTagAttributes(rawTag);
    }
    i = gt + 1;
  }
  return out;
}

function findTagEnd(text: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/** Return true iff every color found in CSS/SVG contexts of `svg` has chroma = 0 (r === g === b). */
export function hasZeroChroma(svg: string): boolean {
  return chromaPostPass(svg) === svg;
}

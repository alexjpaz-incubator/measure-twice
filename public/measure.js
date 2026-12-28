// Measurements: reading them from text, keeping them tidy, and writing them out.
// Used by the page and by the Worker, so both agree on what "34 1/2 in" means.

// What is kept. Feet are kept as inches, so 5 ft 3 in is one number.
export const UNITS = ['in', 'cm', 'mm', 'm'];
const MAX_MEASUREMENTS = 40;

const NUM = String.raw`(?:\d+\/\d+|\d+(?:\.\d+)?(?:\s+\d+\/\d+)?)`;
const FT = String.raw`(?:feet|foot|ft\b\.?|')`;
const IN = String.raw`(?:inches|inch|in\b\.?|")`;
const OTHER = String.raw`(?:centimeters?|centimetres?|cm\b|millimeters?|millimetres?|mm\b|meters?|metres?|m\b)`;
const FEET_AND_INCHES = String.raw`(${NUM})\s*${FT}\s*(?:and\s+)?(${NUM})\s*${IN}?`;
const ONE = String.raw`(${NUM})\s*(${FT}|${IN}|${OTHER})`;

const FRACTIONS = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8', '⅓': '1/3', '⅔': '2/3' };
const SPOKEN = [
  [/\band\s+(?:a|one)\s+half\b/g, ' 1/2'], [/\band\s+(?:a|one)\s+quarter\b/g, ' 1/4'], [/\band\s+three[\s-]quarters?\b/g, ' 3/4'],
  [/\band\s+(?:an|one)\s+eighth\b/g, ' 1/8'], [/\band\s+(\d+)\s+(?:eighths?)\b/g, ' $1/8'], [/\band\s+(\d+)\s+(?:sixteenths?)\b/g, ' $1/16'],
  [/\band\s+(\d+\/\d+)/g, ' $1'],
];

// "34-1/2″" and "34 and a half inches" both become "34 1/2 in"-like text the patterns can read.
function tidy(text) {
  let s = String(text ?? '').toLowerCase().replace(/[½¼¾⅛⅜⅝⅞⅓⅔]/g, (c) => ` ${FRACTIONS[c]}`)
    .replace(/[″”“]|''/g, '"').replace(/[′’‘]/g, "'").replace(/(\d)\s*-\s*(\d+\/\d+)/g, '$1 $2').replace(/(\d),(\d{3})\b/g, '$1$2');
  for (const [from, to] of SPOKEN) s = s.replace(from, to);
  return s.replace(/\s+/g, ' ').trim();
}

function amount(text) {
  const m = text.match(/^(?:(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?|(\d+)\/(\d+))$/);
  if (!m) return NaN;
  if (m[4]) return m[4] / m[5];
  return Number(m[1]) + (m[2] ? m[2] / m[3] : 0);
}

function unitOf(word) {
  if (new RegExp(`^${FT}$`).test(word)) return 'ft';
  if (new RegExp(`^${IN}$`).test(word)) return 'in';
  return word.startsWith('c') ? 'cm' : word.startsWith('mi') || word === 'mm' ? 'mm' : 'm';
}

const ok = (value) => Number.isFinite(value) && value > 0 && value < 1e6;
const kept = (value, unit) => (unit === 'ft' ? { value: value * 12, unit: 'in' } : { value, unit });

// "34 1/2", "34.5 in", "5' 3 1/2\"", "120 cm": a value and its unit, or null. A bare number is in `unit`.
export function parse(text, unit = 'in') {
  const s = tidy(text);
  let m = s.match(new RegExp(`^${FEET_AND_INCHES}$`));
  if (m) {
    const value = amount(m[1]) * 12 + amount(m[2]);
    return ok(value) ? { value, unit: 'in' } : null;
  }
  m = s.match(new RegExp(`^${ONE}$`));
  const found = m ? kept(amount(m[1]), unitOf(m[2])) : kept(amount(s), unit === 'ft' ? 'ft' : UNITS.includes(unit) ? unit : 'in');
  return ok(found.value) ? found : null;
}

const round = (n, places) => String(Number(n.toFixed(places)));

// Inches to the nearest sixteenth, the way a tape reads: "34 1/2".
function sixteenths(inches) {
  let n = Math.round(inches * 16);
  const whole = Math.floor(n / 16);
  n -= whole * 16;
  if (!n) return String(whole);
  let d = 16;
  while (n % 2 === 0) { n /= 2; d /= 2; }
  return `${whole ? `${whole} ` : ''}${n}/${d}`;
}

// What goes in a field to be edited: "34 1/2 in".
export function short(m) {
  if (m.unit !== 'in') return `${round(m.value, m.unit === 'm' ? 3 : m.unit === 'cm' ? 1 : 0)} ${m.unit}`;
  // Tapes with tenths of an inch are rare, but 34.3 should not turn into 34 5/16.
  const onTape = Math.abs(m.value * 16 - Math.round(m.value * 16)) < 0.01;
  return `${onTape ? sixteenths(m.value) : round(m.value, 2)} in`;
}

// Two feet or more in feet and inches as well: "5 ft 3 1/2 in". Empty for anything shorter or metric.
export function feet(m) {
  if (m.unit !== 'in' || m.value < 24) return '';
  const total = Math.round(m.value * 16) / 16;
  const whole = Math.floor(total / 12);
  const rest = total - whole * 12;
  return `${whole} ft${rest ? ` ${sixteenths(rest)} in` : ''}`;
}

// All of it on one line: "63 1/2 in (5 ft 3 1/2 in)".
export const format = (m) => (feet(m) ? `${short(m)} (${feet(m)})` : short(m));

const label = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : '');

// Whatever came in (from the page or from the model), as a list of { label, value, unit } that can be trusted.
// An item may give `value` and `unit`, or `measure` as text such as "34 1/2 in". What can't be read is left out.
export function cleanMeasurements(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const m = typeof item.measure === 'string' ? parse(item.measure, item.unit)
      : typeof item.value === 'number' && (UNITS.includes(item.unit) || item.unit === 'ft') && ok(item.value) ? kept(item.value, item.unit) : null;
    if (m) out.push({ label: label(item.label), value: Number(m.value.toFixed(4)), unit: m.unit });
    if (out.length === MAX_MEASUREMENTS) break;
  }
  return out;
}

const FILLER = /^(?:and|then|the|a|an|is|are|was|at|of|it|its|it's|about|around|roughly|by|to|comes|measures|okay|ok|so|um|uh)$/;

// Picks measurements out of a sentence without a model: every number that has a unit, named by the words before it.
// "Window width is 34 and a half inches, sill depth 5 inches" gives Window width and Sill depth.
export function findMeasurements(text) {
  const s = tidy(text);
  const pattern = new RegExp(`${FEET_AND_INCHES}|${ONE}`, 'g');
  const out = [];
  let from = 0;
  for (const hit of s.matchAll(pattern)) {
    const m = parse(hit[0]);
    // The name is in the nearest stretch of words before the number that says anything.
    let words = [];
    for (const clause of s.slice(from, hit.index).split(/[.,;:!?]+/).reverse()) {
      words = clause.split(/[^a-z0-9'/-]+/).filter(Boolean);
      while (words.length && FILLER.test(words[0])) words.shift();
      while (words.length && FILLER.test(words.at(-1))) words.pop();
      if (words.length) break;
    }
    from = hit.index + hit[0].length;
    if (!m) continue;
    const name = words.slice(-5).join(' ');
    out.push({ label: name.charAt(0).toUpperCase() + name.slice(1), ...m });
  }
  return cleanMeasurements(out);
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMeasurements, findMeasurements, format, parse, short } from '../public/measure.js';

test('reads measurements the way people write them', () => {
  const cases = {
    '34 1/2': [34.5, 'in'], '34-1/2"': [34.5, 'in'], '34.5 in': [34.5, 'in'], '34½ inches': [34.5, 'in'], '3/4"': [0.75, 'in'],
    "5' 3 1/2\"": [63.5, 'in'], '5 ft 3 in': [63, 'in'], '5 feet and 3 inches': [63, 'in'], '10 ft': [120, 'in'], "8'": [96, 'in'],
    '120 cm': [120, 'cm'], '1.2m': [1.2, 'm'], '915 mm': [915, 'mm'], '2 meters': [2, 'm'], '1,200 mm': [1200, 'mm'],
    '34 and a half inches': [34.5, 'in'], '12 and three quarters inches': [12.75, 'in'], '7 and 5/8"': [7.625, 'in'],
  };
  for (const [text, [value, unit]] of Object.entries(cases)) assert.deepEqual(parse(text), { value, unit }, text);
});

test('a bare number takes the unit it is given', () => {
  assert.deepEqual(parse('80', 'cm'), { value: 80, unit: 'cm' });
  assert.deepEqual(parse('8', 'ft'), { value: 96, unit: 'in' });
  assert.deepEqual(parse('8', 'furlongs'), { value: 8, unit: 'in' });
});

test('what is not a measurement is not read', () => {
  for (const text of ['', 'wide', '0', '-3 in', '3 in wide', '1/0 in', 'in', '34 1/2 1/2']) assert.equal(parse(text), null, text);
});

test('writes inches the way a tape reads', () => {
  assert.equal(short({ value: 34.5, unit: 'in' }), '34 1/2 in');
  assert.equal(short({ value: 0.75, unit: 'in' }), '3/4 in');
  assert.equal(short({ value: 12, unit: 'in' }), '12 in');
  assert.equal(short({ value: 7.0625, unit: 'in' }), '7 1/16 in');
  assert.equal(short({ value: 34.3, unit: 'in' }), '34.3 in');
  assert.equal(short({ value: 120.25, unit: 'cm' }), '120.3 cm');
  assert.equal(short({ value: 1.2, unit: 'm' }), '1.2 m');
  assert.equal(format({ value: 20, unit: 'in' }), '20 in');
  assert.equal(format({ value: 63.5, unit: 'in' }), '63 1/2 in (5 ft 3 1/2 in)');
  assert.equal(format({ value: 120, unit: 'in' }), '120 in (10 ft)');
  assert.equal(format({ value: 915, unit: 'mm' }), '915 mm');
});

test('what is written can be read back', () => {
  for (const m of [{ value: 34.5, unit: 'in' }, { value: 63.4375, unit: 'in' }, { value: 1.25, unit: 'm' }, { value: 915, unit: 'mm' }]) {
    assert.deepEqual(parse(short(m)), m);
  }
});

test('a list from anywhere is checked', () => {
  assert.deepEqual(cleanMeasurements([
    { label: '  Window   width ', measure: '34 1/2 in' },
    { label: 'Ceiling', value: 8, unit: 'ft' },
    { label: 7, value: 80, unit: 'cm' },
    { label: 'Bare', measure: '80', unit: 'cm' },
    { label: 'No unit', value: 3 }, { label: 'Nonsense', measure: 'wide' }, { value: -1, unit: 'in' }, null, 'x',
  ]), [
    { label: 'Window width', value: 34.5, unit: 'in' },
    { label: 'Ceiling', value: 96, unit: 'in' },
    { label: '', value: 80, unit: 'cm' },
    { label: 'Bare', value: 80, unit: 'cm' },
  ]);
  assert.deepEqual(cleanMeasurements('34 in'), []);
  assert.equal(cleanMeasurements(Array(60).fill({ measure: '1 in' })).length, 40);
});

test('measurements are picked out of what was said', () => {
  assert.deepEqual(findMeasurements('Okay, the window width is 34 and a half inches, and the sill depth is 5 inches. Ceiling height 8 feet 2 inches. Then the gap, about 12 mm.'), [
    { label: 'Window width', value: 34.5, unit: 'in' },
    { label: 'Sill depth', value: 5, unit: 'in' },
    { label: 'Ceiling height', value: 98, unit: 'in' },
    { label: 'Gap', value: 12, unit: 'mm' },
  ]);
  assert.deepEqual(findMeasurements('Buy 3 hinges and paint the door.'), []);
});

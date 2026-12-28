// End-to-end API test against a local `wrangler dev` (local D1 + R2, no Cloudflare account needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8817;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), 'measure-twice-'));
let dev;

before(async () => {
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'measure-twice', '--local', '--persist-to', state], { stdio: 'ignore' });
  dev = spawn('npx', ['wrangler', 'dev', 'test/worker.js', '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', state], {
    stdio: 'ignore', detached: true,
  });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/api/home`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('wrangler dev did not start');
});

after(() => {
  try { process.kill(-dev.pid); } catch {}
  rmSync(state, { recursive: true, force: true });
});

const call = async (path, opts) => {
  const res = await fetch(BASE + path, opts);
  return { status: res.status, ...(await res.json()) };
};
const upload = (kind, type, body, query = '') => call(`/api/notes?kind=${kind}${query}`, { method: 'POST', headers: { 'Content-Type': type }, body });
const snap = (tag, query) => upload('tape', 'image/jpeg', `jpeg|${tag}`, query);
const say = (speech, query) => upload('voice', 'audio/webm;codecs=opus', `webm|${speech}`, query);
const send = (method, path, json) => call(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
const put = (path, json) => send('PUT', path, json);
const remove = (path) => call(path, { method: 'DELETE' });
const project = async (name) => (await send('POST', '/api/projects', { name })).project;

// A photo or recording is read after the answer, so look until it is.
async function read(id) {
  for (let i = 0; i < 50; i++) {
    const { note } = await call(`/api/notes/${id}`);
    if (note.read_state !== 'pending') return note;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('It was never read');
}
const taped = async (tag, query) => read((await snap(tag, query)).note.id);
const spoken = async (speech, query) => read((await say(speech, query)).note.id);

test('a tape photo is saved at once and read afterwards', async () => {
  const { status, note } = await snap('slow');
  assert.deepEqual([status, note.kind, note.read_state, note.measurements, note.project_id], [201, 'tape', 'pending', [], null]);
  assert.equal((await fetch(`${BASE}/files/${note.file}`)).headers.get('content-type'), 'image/jpeg');
  const done = await read(note.id);
  assert.deepEqual([done.read_state, done.measurements, done.seen.confidence], ['ok', [{ label: '', value: 34.5, unit: 'in' }], 'high']);

  assert.equal((await remove(`/api/notes/${note.id}`)).status, 200);
  assert.equal((await call(`/api/notes/${note.id}`)).status, 404);
  assert.equal((await fetch(`${BASE}/files/${note.file}`)).status, 404);
});

test('the tape is read in feet, inches, fractions and metric, and names what it measures', async () => {
  const feet = await taped('5 ft 3 1/4 in|Window opening');
  assert.deepEqual([feet.title, feet.measurements], ['Window opening', [{ label: 'Window opening', value: 63.25, unit: 'in' }]]);
  assert.deepEqual((await taped('87.5 cm')).measurements, [{ label: '', value: 87.5, unit: 'cm' }]);
  assert.deepEqual((await taped('7-5/16"')).measurements, [{ label: '', value: 7.3125, unit: 'in' }]);
});

test('a photo without a tape, a tape that cannot be read, and a model that is down', async () => {
  const wall = await taped('wall');
  assert.deepEqual([wall.read_state, wall.measurements, wall.seen], ['nothing', [], null]);
  const blur = await taped('blur');
  assert.deepEqual([blur.read_state, blur.measurements, blur.seen.confidence], ['nothing', [], 'low']);
  assert.deepEqual((await taped('about a yard')).read_state, 'nothing');

  const failed = await taped('down');
  assert.equal(failed.read_state, 'failed');
  assert.equal((await send('POST', `/api/notes/${failed.id}/read`)).status, 503);
  const lost = await spoken('down');
  assert.equal(lost.read_state, 'failed');
  await fetch(`${BASE}/api/test/ai-up`);
  const again = await send('POST', `/api/notes/${failed.id}/read`);
  assert.deepEqual([again.status, again.note.read_state, again.note.measurements[0].value], [200, 'ok', 34.5]);
  assert.deepEqual((await send('POST', `/api/notes/${lost.id}/read`)).note.measurements, [{ label: 'Width', value: 30, unit: 'in' }]);
});

test('measurements said out loud are collected into a note', async () => {
  const { status, note } = await say('Width=34 and a half inches;Height=6 feet 8 inches;Sill=12 mm');
  assert.deepEqual([status, note.kind, note.file_type], [201, 'voice', 'audio/webm']);
  const done = await read(note.id);
  assert.deepEqual([done.read_state, done.title, done.heard], ['ok', 'Kitchen window', 'Width=34 and a half inches;Height=6 feet 8 inches;Sill=12 mm']);
  assert.deepEqual(done.measurements, [
    { label: 'Width', value: 34.5, unit: 'in' }, { label: 'Height', value: 80, unit: 'in' }, { label: 'Sill', value: 12, unit: 'mm' },
  ]);
});

test('when the model that picks them out is down, they are found by pattern', async () => {
  const note = await spoken('Same pattern as before, the shelf depth is 11 and a quarter inches and the gap is 3 mm');
  assert.deepEqual([note.read_state, note.title], ['ok', '']);
  assert.deepEqual(note.measurements, [{ label: 'Shelf depth', value: 11.25, unit: 'in' }, { label: 'Gap', value: 3, unit: 'mm' }]);
});

test('a recording without measurements keeps what was said, and silence is nothing', async () => {
  const chat = await spoken('Remember to buy primer');
  assert.deepEqual([chat.read_state, chat.heard, chat.measurements], ['nothing', 'Remember to buy primer', []]);
  const silence = await spoken('silence');
  assert.deepEqual([silence.read_state, silence.heard], ['nothing', '']);
});

test('what the owner says while it is read stays', async () => {
  const { note } = await snap('slow');
  await put(`/api/notes/${note.id}`, { title: 'Back door', measurements: [{ label: 'Width', measure: '36 in' }] });
  const done = await read(note.id);
  assert.deepEqual([done.read_state, done.title, done.measurements], ['ok', 'Back door', [{ label: 'Width', value: 36, unit: 'in' }]]);
});

test('the same thing sent twice is one note', async () => {
  const id = 'twice-0001';
  await snap('12 in', `&id=${id}`);
  assert.equal((await snap('12 in', `&id=${id}`)).status, 201);
  assert.equal((await call('/api/home')).unfiled.filter((n) => n.id === id).length, 1);
});

test('projects hold notes, and count them', async () => {
  const kitchen = await project('  Kitchen   window ');
  assert.equal(kitchen.name, 'Kitchen window');
  assert.equal((await send('POST', '/api/projects', { name: ' ' })).status, 400);

  // Captured straight into the project, or filed afterwards.
  const tape = await taped('34 1/2 in', `&project=${kitchen.id}`);
  assert.equal(tape.project_id, kitchen.id);
  const voice = await spoken('Width=30 in;Height=40 in');
  assert.equal(voice.project_id, null);
  assert.equal((await put(`/api/notes/${voice.id}`, { project_id: kitchen.id })).note.project_id, kitchen.id);
  assert.equal((await put(`/api/notes/${voice.id}`, { project_id: 'nowhere' })).status, 400);
  assert.equal((await snap('1 in', '&project=nowhere')).status, 400);

  const page = await call(`/api/projects/${kitchen.id}`);
  assert.deepEqual(page.notes.map((n) => n.id).sort(), [tape.id, voice.id].sort());
  const listed = (await call('/api/home')).projects.find((p) => p.id === kitchen.id);
  assert.deepEqual([listed.notes, listed.measurements, listed.archived], [2, 3, false]);
  assert.ok(!(await call('/api/home')).unfiled.some((n) => n.id === voice.id));

  // Taking a note out of its project.
  assert.equal((await put(`/api/notes/${voice.id}`, { project_id: null })).note.project_id, null);
});

test('a project can be renamed, archived and deleted without losing its notes', async () => {
  const p = await project('Deck');
  const note = await taped('8 ft', `&project=${p.id}`);
  const renamed = await put(`/api/projects/${p.id}`, { name: 'Back deck', archived: true });
  assert.deepEqual([renamed.project.name, renamed.project.archived, renamed.notes.length], ['Back deck', true, 1]);
  assert.equal((await put(`/api/projects/${p.id}`, { archived: false })).project.name, 'Back deck');
  assert.equal((await put(`/api/projects/${p.id}`, { name: '' })).status, 400);

  assert.equal((await remove(`/api/projects/${p.id}`)).status, 200);
  assert.equal((await call(`/api/projects/${p.id}`)).status, 404);
  assert.equal((await call(`/api/notes/${note.id}`)).note.project_id, null);
});

test('written notes, with measurements typed in', async () => {
  const { status, note } = await send('POST', '/api/notes', { title: ' Paint ', body: '  Two coats.\nSatin.  ', measurements: [{ label: 'Wall', measure: "12' 6\"" }, { label: 'Bad', measure: 'wide' }] });
  assert.deepEqual([status, note.kind, note.title, note.body, note.read_state], [201, 'note', 'Paint', 'Two coats.\nSatin.', 'none']);
  assert.deepEqual(note.measurements, [{ label: 'Wall', value: 150, unit: 'in' }]);
  assert.equal((await send('POST', '/api/notes', { body: ' ' })).status, 400);

  const changed = await put(`/api/notes/${note.id}`, { body: 'One coat.', measurements: [] });
  assert.deepEqual([changed.note.title, changed.note.body, changed.note.measurements], ['Paint', 'One coat.', []]);
});

test('links', async () => {
  const { status, note } = await send('POST', '/api/notes', { kind: 'link', url: 'example.com/hinges?size=3', title: 'Hinges' });
  assert.deepEqual([status, note.kind, note.url, note.title], [201, 'link', 'https://example.com/hinges?size=3', 'Hinges']);
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', '', 'http://']) {
    assert.equal((await send('POST', '/api/notes', { kind: 'link', url })).status, 400, url);
  }
  assert.equal((await put(`/api/notes/${note.id}`, { url: 'http://example.org/' })).note.url, 'http://example.org/');
  assert.equal((await put(`/api/notes/${note.id}`, { url: 'nope://x' })).status, 400);
});

test('files are kept as they are, and only safe kinds open in the browser', async () => {
  const { status, note } = await upload('file', 'application/pdf', '%PDF-1.4 plan', `&name=${encodeURIComponent('Floor plan.PDF')}`);
  assert.deepEqual([status, note.kind, note.file_name, note.file_type, note.file_size, note.read_state], [201, 'file', 'Floor plan.PDF', 'application/pdf', 13, 'none']);
  assert.match(note.file, /\.pdf$/);
  const pdf = await fetch(`${BASE}/files/${note.file}`);
  assert.deepEqual([pdf.headers.get('content-type'), pdf.headers.get('content-disposition'), await pdf.text()], ['application/pdf', null, '%PDF-1.4 plan']);

  const page = (await upload('file', 'text/html', '<script>alert(1)</script>', '&name=page.html')).note;
  const html = await fetch(`${BASE}/files/${page.file}`);
  assert.deepEqual([html.headers.get('content-disposition'), html.headers.get('x-content-type-options')], ['attachment', 'nosniff']);
  const svg = (await upload('file', 'image/svg+xml', '<svg/>', '&name=drawing.svg')).note;
  assert.equal((await fetch(`${BASE}/files/${svg.file}`)).headers.get('content-disposition'), 'attachment');
  assert.equal((await upload('file', '', 'data')).note.file_type, 'application/octet-stream');
});

test('part of a recording can be asked for', async () => {
  const { note } = await say('Width=1 in');
  const part = await fetch(`${BASE}/files/${note.file}`, { headers: { Range: 'bytes=5-9' } });
  assert.deepEqual([part.status, part.headers.get('content-range'), await part.text()], [206, 'bytes 5-9/15', 'Width']);
});

test('unknown paths and bad uploads', async () => {
  assert.equal((await call('/api/nothing')).status, 404);
  assert.equal((await upload('tape', 'text/plain', 'x')).status, 415);
  assert.equal((await upload('voice', 'image/jpeg', 'x')).status, 415);
  assert.equal((await upload('video', 'video/mp4', 'x')).status, 400);
  assert.equal((await upload('file', 'text/plain', '')).status, 400);
  assert.equal((await snap('1 in', '&id=x')).status, 400);
  assert.equal((await put('/api/notes/missing-note', { title: 'x' })).status, 404);
});

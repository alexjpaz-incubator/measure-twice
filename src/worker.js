import { cleanMeasurements } from '../public/measure.js';
import { database } from './store.js';
import { hear, pickOut, readTape } from './vision.js';

export { Store } from './store.js';

const MB = 1024 * 1024;
const MAX_BYTES = { tape: 10 * MB, voice: 25 * MB, file: 25 * MB };
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// What a browser may show in place. Everything else is handed over as a download.
const SHOWN = /^(?:image\/(?:jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/;
const AI_DOWN = "Couldn't read it just now. Try again in a minute.";

// Sign-in is handled by Cloudflare Access before a request gets here; see the README.
export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, { ...env, DB: database(env) }, ctx);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Internal error' }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  let m;
  if (path === '/api/home' && method === 'GET') return home(env);
  if (path === '/api/projects' && method === 'POST') return addProject(request, env);
  if ((m = path.match(/^\/api\/projects\/([\w-]+)$/))) {
    if (method === 'GET') return getProject(env, m[1]);
    if (method === 'PUT') return updateProject(request, env, m[1]);
    if (method === 'DELETE') return deleteProject(env, m[1]);
  }
  if (path === '/api/notes' && method === 'POST') return addNote(request, env, ctx, url);
  if ((m = path.match(/^\/api\/notes\/([\w-]+)$/))) {
    if (method === 'GET') return getNote(env, m[1]);
    if (method === 'PUT') return updateNote(request, env, m[1]);
    if (method === 'DELETE') return deleteNote(env, m[1]);
  }
  if ((m = path.match(/^\/api\/notes\/([\w-]+)\/read$/)) && method === 'POST') return readAgain(env, m[1]);
  if ((m = path.match(/^\/files\/([\w.-]+)$/)) && method === 'GET') return serveFile(request, env, m[1]);
  throw new HttpError(404, 'Not found');
}

// ---------- projects ----------

// Each note with the name of the project it is filed under.
const NOTES = 'SELECT n.*, p.name AS project_name FROM notes n LEFT JOIN projects p ON p.id = n.project_id';
// A reading that never came back (the Worker was stopped before the model answered) counts as failed, so it can be tried again.
const STUCK_MS = 2 * 60 * 1000;
const noteOf = (row) => ({
  ...row,
  read_state: row.read_state === 'pending' && Date.now() - Date.parse(row.created_at) > STUCK_MS ? 'failed' : row.read_state,
  measurements: JSON.parse(row.measurements),
  seen: row.seen ? JSON.parse(row.seen) : null,
});
const projectOf = (row) => ({ ...row, archived: !!row.archived });

async function home(env) {
  const [projects, unfiled] = await env.DB.batch([
    env.DB.prepare(`SELECT p.*, COUNT(n.id) AS notes, COALESCE(SUM(json_array_length(n.measurements)), 0) AS measurements, MAX(n.created_at) AS last_note
      FROM projects p LEFT JOIN notes n ON n.project_id = p.id GROUP BY p.id ORDER BY p.archived, COALESCE(MAX(n.created_at), p.created_at) DESC`),
    env.DB.prepare(`${NOTES} WHERE n.project_id IS NULL ORDER BY n.created_at DESC, n.id`),
  ]);
  return json({ projects: projects.results.map(projectOf), unfiled: unfiled.results.map(noteOf) });
}

async function requireProject(env, id) {
  const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'No such project');
  return projectOf(row);
}

async function getProject(env, id, status = 200) {
  const project = await requireProject(env, id);
  const { results } = await env.DB.prepare(`${NOTES} WHERE n.project_id = ? ORDER BY n.created_at DESC, n.id`).bind(id).all();
  return json({ project, notes: results.map(noteOf) }, status);
}

const name = (v) => {
  const out = line(v, 80);
  if (!out) throw new HttpError(400, 'Give the project a name');
  return out;
};

async function addProject(request, env) {
  const data = await body(request);
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').bind(id, name(data.name)).run();
  return getProject(env, id, 201);
}

async function updateProject(request, env, id) {
  const project = await requireProject(env, id);
  const data = await body(request);
  await env.DB.prepare('UPDATE projects SET name = ?, archived = ? WHERE id = ?')
    .bind(data.name === undefined ? project.name : name(data.name), data.archived === undefined ? +project.archived : +!!data.archived, id).run();
  return getProject(env, id);
}

// The project goes; what was in it is kept, not filed under anything.
async function deleteProject(env, id) {
  await requireProject(env, id);
  await env.DB.batch([
    env.DB.prepare('UPDATE notes SET project_id = NULL WHERE project_id = ?').bind(id),
    env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

// ---------- notes ----------

async function requireNote(env, id) {
  const row = await env.DB.prepare(`${NOTES} WHERE n.id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, 'No such note');
  return noteOf(row);
}

const getNote = async (env, id, status = 200) => json({ note: await requireNote(env, id) }, status);

// A project to file under, or null. An unknown one is refused, so nothing lands where it can't be found.
async function projectId(env, value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !(await env.DB.prepare('SELECT id FROM projects WHERE id = ?').bind(value).first())) {
    throw new HttpError(400, 'No such project');
  }
  return value;
}

function link(value) {
  let url;
  try { url = new URL(typeof value === 'string' && !/^[a-z][\w+.-]*:/i.test(value.trim()) ? `https://${value.trim()}` : value); } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.href.length > 2000) throw new HttpError(400, 'That is not a web address');
  return url.href;
}

// With JSON: a written note or a link. With anything else as the body, by ?kind: a tape photo or a voice recording,
// which are saved, answered at once and read afterwards so nobody waits for the model, or a file to keep.
// ?id is chosen by the page, so sending the same thing again never adds it twice. ?project files it right away.
async function addNote(request, env, ctx, url) {
  const id = url.searchParams.get('id') ?? crypto.randomUUID();
  if (!/^[\w-]{8,64}$/.test(id)) throw new HttpError(400, 'Bad id');
  if (await env.DB.prepare('SELECT id FROM notes WHERE id = ?').bind(id).first()) return getNote(env, id, 201);
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();

  if (type === 'application/json') {
    const data = await body(request);
    const project = await projectId(env, data.project_id);
    const kind = data.kind === 'link' ? 'link' : 'note';
    const fields = { title: line(data.title, 120), body: words(data.body), url: kind === 'link' ? link(data.url) : null, measurements: cleanMeasurements(data.measurements) };
    if (kind === 'note' && !fields.title && !fields.body && !fields.measurements.length) throw new HttpError(400, 'Write something first');
    await env.DB.prepare('INSERT INTO notes (id, project_id, kind, title, body, url, measurements) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, project, kind, fields.title, fields.body, fields.url, JSON.stringify(fields.measurements)).run();
    return getNote(env, id, 201);
  }

  const kind = url.searchParams.get('kind');
  if (!Object.hasOwn(MAX_BYTES, kind)) throw new HttpError(400, 'Say what this is: tape, voice or file');
  if (kind === 'tape' && !PHOTO_TYPES.includes(type)) throw new HttpError(415, 'Upload a JPEG, PNG or WebP image');
  if (kind === 'voice' && !type.startsWith('audio/') && type !== 'video/webm') throw new HttpError(415, 'Upload a sound recording');
  const project = await projectId(env, url.searchParams.get('project'));
  const data = await request.arrayBuffer();
  if (!data.byteLength) throw new HttpError(400, 'Empty upload');
  if (data.byteLength > MAX_BYTES[kind]) throw new HttpError(413, `That is larger than ${MAX_BYTES[kind] / MB} MB`);

  const fileType = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream';
  const fileName = kind === 'file' ? line(url.searchParams.get('name'), 200) || 'File' : null;
  const ext = (fileName?.match(/\.(\w{1,8})$/)?.[1] ?? fileType.split('/')[1].replace(/\W.*/, '').slice(0, 8)).toLowerCase();
  const file = `${id}-${crypto.randomUUID().slice(0, 8)}.${ext || 'bin'}`;
  await env.FILES.put(file, data, { httpMetadata: { contentType: fileType } });
  await env.DB.prepare('INSERT INTO notes (id, project_id, kind, file, file_type, file_name, file_size, read_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, project, kind, file, fileType, fileName, data.byteLength, kind === 'file' ? 'none' : 'pending').run();
  // waitUntil lets the reading finish when the person closes the app meanwhile.
  if (kind !== 'file') ctx.waitUntil(read(env, id, kind, { data, type: fileType }));
  return getNote(env, id, 201);
}

// Fills in what the models make of a photo or a recording. A title or measurements the owner already gave stay.
async function read(env, id, kind, file) {
  const done = (state, { heard = '', seen = '', title = '', measurements = [] } = {}) => env.DB.prepare(`UPDATE notes SET read_state = ?,
      heard = CASE WHEN ? = '' THEN heard ELSE ? END, seen = ?, title = CASE WHEN title = '' THEN ? ELSE title END,
      measurements = CASE WHEN measurements = '[]' THEN ? ELSE measurements END WHERE id = ?`)
    .bind(state, heard, heard, seen, title, JSON.stringify(measurements), id).run();
  try {
    if (kind === 'tape') {
      const tape = await readTape(env, file);
      return await done(tape?.measurements.length ? 'ok' : 'nothing', tape ?? {});
    }
    const heard = await hear(env, file);
    if (!heard) return await done('nothing');
    const found = await pickOut(env, heard);
    return await done(found.measurements.length ? 'ok' : 'nothing', { heard, ...found });
  } catch (err) {
    console.error('Reading failed', err);
    return env.DB.prepare("UPDATE notes SET read_state = 'failed' WHERE id = ?").bind(id).run();
  }
}

// Reads a photo or recording that couldn't be read when it was taken.
async function readAgain(env, id) {
  const note = await requireNote(env, id);
  const obj = ['tape', 'voice'].includes(note.kind) && note.file && await env.FILES.get(note.file);
  if (!obj) throw new HttpError(404, 'Nothing to read');
  await read(env, id, note.kind, { data: await obj.arrayBuffer(), type: note.file_type });
  const now = await requireNote(env, id);
  if (now.read_state === 'failed') throw new HttpError(503, AI_DOWN);
  return json({ note: now });
}

// Only what was sent changes.
async function updateNote(request, env, id) {
  const note = await requireNote(env, id);
  const data = await body(request);
  const next = {
    project_id: data.project_id === undefined ? note.project_id : await projectId(env, data.project_id),
    title: data.title === undefined ? note.title : line(data.title, 120),
    body: data.body === undefined ? note.body : words(data.body),
    url: data.url === undefined || note.kind !== 'link' ? note.url : link(data.url),
    measurements: data.measurements === undefined ? note.measurements : cleanMeasurements(data.measurements),
  };
  await env.DB.prepare('UPDATE notes SET project_id = ?, title = ?, body = ?, url = ?, measurements = ? WHERE id = ?')
    .bind(next.project_id, next.title, next.body, next.url, JSON.stringify(next.measurements), id).run();
  return getNote(env, id);
}

async function deleteNote(env, id) {
  const note = await requireNote(env, id);
  if (note.file) await env.FILES.delete(note.file);
  await env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

// ---------- files ----------

// With Range, so a recording or a video can be skipped through.
async function serveFile(request, env, key) {
  const obj = await env.FILES.get(key, { range: request.headers });
  if (!obj) throw new HttpError(404, 'No such file');
  const type = obj.httpMetadata?.contentType || 'application/octet-stream';
  const headers = new Headers({
    'Content-Type': type, 'Cache-Control': 'private, max-age=31536000, immutable', ETag: obj.httpEtag,
    'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
  });
  // An uploaded web page must never run as part of this app.
  if (!SHOWN.test(type)) headers.set('Content-Disposition', 'attachment');
  const part = request.headers.has('Range') && obj.range;
  if (!part) return new Response(obj.body, { headers });
  const offset = part.offset ?? obj.size - part.suffix;
  const length = part.length ?? obj.size - offset;
  headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
  return new Response(obj.body, { status: 206, headers });
}

// ---------- helpers ----------

const line = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const words = (v) => (typeof v === 'string' ? v.trim().slice(0, 10000) : '');

async function body(request) {
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object') throw new HttpError(400, 'Expected JSON');
  return data;
}

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

import { api, downscale, esc, toast } from './util.js';
import { openCamera } from './camera.js';
import { canRecord, record } from './recorder.js';
import { feet, format, parse, short } from './measure.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const sheet = $('sheet');
let page = {}; // what is on screen: { projects, unfiled } at home, { project, notes } in a project, { note } on a note

const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fileUrl = (key) => `/files/${encodeURIComponent(key)}`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const size = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const host = (url) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; } };

const KIND = {
  tape: { icon: 'ruler', name: 'Tape photo', reading: 'Reading the tape…' },
  voice: { icon: 'mic', name: 'Voice note', reading: 'Writing down what you said…' },
  note: { icon: 'note', name: 'Note' },
  link: { icon: 'link', name: 'Link' },
  file: { icon: 'file', name: 'File' },
};

function titleOf(n) {
  if (n.title) return n.title;
  if (n.kind === 'note') return n.body.split('\n')[0].slice(0, 80) || 'Note';
  if (n.kind === 'link') return host(n.url);
  if (n.kind === 'file') return n.file_name;
  return n.measurements[0]?.label || KIND[n.kind].name;
}

// A measurement as it is shown in a list: the inches, and the feet and inches below when it is long.
const value = (m) => `<span class="value"><strong>${short(m)}</strong>${feet(m) ? `<span class="muted fine">${feet(m)}</span>` : ''}</span>`;

const isPhoto = (n) => n.file && /^image\/(jpeg|png|webp|gif)$/.test(n.file_type);

// ---------- pages ----------

let again = null;
// A photo or recording is read after it is saved, so look again until it is. Not under an open sheet, which may hold half an edit.
function lookAgain() {
  again = setTimeout(() => { if (!document.querySelector('dialog[open]')) render(); else lookAgain(); }, 2000);
}

const route = () => {
  const m = location.pathname.match(/^\/([pn])\/([\w-]+)$/);
  return m ? { [m[1] === 'p' ? 'project' : 'note']: m[2] } : {};
};

async function render() {
  const at = route();
  clearTimeout(again);
  $('bar').hidden = !!at.note;
  try {
    if (at.note) showNote(await api(`/api/notes/${at.note}`));
    else if (at.project) showProject(await api(`/api/projects/${at.project}`));
    else showHome(await api('/api/home'));
  } catch (e) {
    page = {};
    app.innerHTML = `<p class="center">${esc(e.message)}</p><p class="center"><a class="btn" href="/" data-link>All projects</a></p>`;
  }
}

function go(path, { replace = false } = {}) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  scrollTo(0, 0);
  return render();
}

const pending = (n) => n.read_state === 'pending';

function showHome(data) {
  page = data;
  document.title = 'Measure Twice';
  const { projects, unfiled } = data;
  if (unfiled.some(pending)) lookAgain();
  if (!projects.length && !unfiled.length) {
    app.innerHTML = `<div class="empty"><img src="/icons/icon.svg" alt="" width="96" height="96">
      <h1>Measure Twice</h1>
      <p>Photograph a tape measure or say your measurements out loud, and they become notes. Keep them with your own notes, links and files, one project at a time.</p>
      <p><button type="button" class="btn" data-new-project>Start a project</button></p></div>`;
    return;
  }
  const open = projects.filter((p) => !p.archived);
  const archived = projects.filter((p) => p.archived);
  app.innerHTML = `<h1>Measure Twice</h1>
    <p class="muted">House project notes</p>
    ${unfiled.length ? `<h2>To file</h2><p class="muted fine">Not in a project yet.</p><ul class="list">${unfiled.map((n) => card(n, true)).join('')}</ul>` : ''}
    <div class="head"><h2>Projects</h2><button type="button" class="btn small" data-new-project>New project</button></div>
    ${open.length ? `<ul class="list">${open.map(projectCard).join('')}</ul>` : '<p class="muted">No projects yet. Start one to file your notes under it.</p>'}
    ${archived.length ? `<details><summary>${count(archived.length, 'archived project')}</summary><ul class="list">${archived.map(projectCard).join('')}</ul></details>` : ''}`;
}

function projectCard(p) {
  const about = [count(p.notes, 'note'), p.measurements && count(p.measurements, 'measurement'), p.last_note && day(p.last_note)].filter(Boolean).join(' · ');
  return `<li class="card"><a href="/p/${p.id}" data-link><span class="tile">${icon('folder')}</span><span class="card-text">
    <strong>${esc(p.name)}</strong><span class="muted fine">${about}</span></span></a></li>`;
}

// The line under a note's name: its measurements if it has any, or how the reading is going, or what else it holds.
function gist(n) {
  if (n.measurements.length) {
    const shown = n.measurements.slice(0, 3).map((m) => (m.label && n.measurements.length > 1 ? `${esc(m.label)} ${short(m)}` : short(m)));
    return `<span class="measures">${shown.join(' · ')}${n.measurements.length > 3 ? ` · and ${n.measurements.length - 3} more` : ''}</span>`;
  }
  if (pending(n)) return `<span class="reading"><span class="spinner"></span>${KIND[n.kind].reading}</span>`;
  if (n.read_state === 'failed') return '<span class="warn">Couldn\'t read it. Open it to try again.</span>';
  if (n.read_state === 'nothing') return `<span class="warn">${n.kind === 'tape' ? 'No measurement read. Open it to add one.' : 'No measurements heard.'}</span>`;
  if (n.kind === 'link') return `<span class="muted">${esc(host(n.url))}</span>`;
  if (n.kind === 'file') return `<span class="muted">${size(n.file_size)}</span>`;
  return n.title && n.body ? `<span class="muted clip">${esc(n.body.split('\n')[0])}</span>` : '';
}

function card(n, toFile = false) {
  const thumb = isPhoto(n) ? `<img src="${fileUrl(n.file)}" alt="" loading="lazy">` : `<span class="tile">${icon(KIND[n.kind].icon)}</span>`;
  return `<li class="card"><a href="/n/${n.id}" data-link>${thumb}<span class="card-text">
      <strong class="clip">${esc(titleOf(n))}</strong>${gist(n)}
      <span class="muted fine">${KIND[n.kind].name} · ${day(n.created_at)}</span></span></a>
    ${toFile ? `<button type="button" class="btn small" data-file-note="${n.id}">File</button>` : ''}</li>`;
}

function showProject(data) {
  page = data;
  const { project, notes } = data;
  document.title = `${project.name} · Measure Twice`;
  if (notes.some(pending)) lookAgain();
  const measured = notes.flatMap((n) => n.measurements.map((m) => ({ ...m, note: n })));
  app.innerHTML = `<div class="top"><a class="link" href="/" data-link>‹ Projects</a><button type="button" class="link" data-project-more>More</button></div>
    <h1>${esc(project.name)}</h1>
    <p class="muted">${[count(notes.length, 'note'), measured.length && count(measured.length, 'measurement'), project.archived && 'Archived'].filter(Boolean).join(' · ')}</p>
    ${measured.length ? `<section class="panel"><div class="head"><h2>Measurements</h2><button type="button" class="btn small" data-copy>Copy all</button></div>
      <ul class="rows">${measured.map((m) => `<li><a href="/n/${m.note.id}" data-link><span>${esc(m.label || titleOf(m.note))}</span>${value(m)}</a></li>`).join('')}</ul></section>` : ''}
    ${notes.length ? `<h2>Notes</h2><ul class="list">${notes.map((n) => card(n)).join('')}</ul>`
      : '<p class="empty-line muted">Nothing here yet. Photograph a tape, say your measurements, or add a note, a link or a file below.</p>'}`;
}

function showNote({ note: n }) {
  page = { note: n };
  document.title = `${titleOf(n)} · Measure Twice`;
  if (pending(n)) lookAgain();
  const back = n.project_id ? `<a class="link clip" href="/p/${n.project_id}" data-link>‹ ${esc(n.project_name)}</a>` : '<a class="link" href="/" data-link>‹ Projects</a>';
  app.innerHTML = `<div class="top">${back}<button type="button" class="link" data-edit>Edit</button></div>
    ${attachment(n)}
    <h1>${esc(titleOf(n))}</h1>
    <p class="muted">${KIND[n.kind].name} · ${day(n.created_at)}</p>
    ${status(n)}
    ${n.measurements.length ? `<section class="panel"><h2>${n.measurements.length === 1 ? 'Measurement' : 'Measurements'}</h2>
      <ul class="rows big">${n.measurements.map((m) => `<li><span><span>${esc(m.label)}</span>${value(m)}</span></li>`).join('')}</ul>
      ${guess(n)}</section>` : ''}
    ${n.heard ? `<section class="panel"><h2>What you said</h2><p class="words">${esc(n.heard)}</p></section>` : ''}
    ${n.body ? `<section class="panel"><h2>Notes</h2><p class="words">${esc(n.body)}</p></section>` : ''}
    <section class="panel filed"><span>${n.project_id ? `In <strong>${esc(n.project_name)}</strong>` : 'Not in a project yet.'}</span>
      <button type="button" class="btn small" data-file-note="${n.id}">${n.project_id ? 'Move' : 'File'}</button></section>
    <p class="center"><button type="button" class="link danger" data-delete-note>Delete this note</button></p>`;
}

function attachment(n) {
  if (isPhoto(n)) return `<a href="${fileUrl(n.file)}" target="_blank" rel="noopener"><img class="hero" src="${fileUrl(n.file)}" alt="${n.kind === 'tape' ? 'The tape photo' : esc(n.file_name)}"></a>`;
  if (n.kind === 'voice') return `<audio class="player" controls preload="metadata" src="${fileUrl(n.file)}"></audio>`;
  if (n.kind === 'link') return `<a class="btn wide" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${icon('link')}<span class="clip">Open ${esc(host(n.url))}</span></a>`;
  if (n.kind !== 'file') return '';
  if (n.file_type.startsWith('audio/')) return `<audio class="player" controls preload="metadata" src="${fileUrl(n.file)}"></audio>`;
  if (n.file_type.startsWith('video/')) return `<video class="hero" controls playsinline preload="metadata" src="${fileUrl(n.file)}"></video>`;
  return `<a class="btn wide" href="${fileUrl(n.file)}" target="_blank" rel="noopener">${icon('file')}<span class="clip">Open ${esc(n.file_name)}</span><span class="muted fine">${size(n.file_size)}</span></a>`;
}

function status(n) {
  if (pending(n)) return `<section class="panel reading"><span class="spinner"></span>${KIND[n.kind].reading}</section>`;
  if (n.read_state === 'failed') return `<section class="panel"><p>Couldn't read it just now. Your ${n.kind === 'tape' ? 'photo' : 'recording'} is saved.</p><button type="button" class="btn" data-read>Try again</button></section>`;
  if (n.read_state !== 'nothing' || n.measurements.length) return '';
  const why = n.kind === 'tape' ? (n.seen ? "I can see a tape, but I couldn't read the measurement. A closer or brighter photo may help." : "I don't see a tape measure in this photo.")
    : n.heard ? "I didn't hear any measurements in this." : "I didn't hear anything in this recording.";
  return `<section class="panel"><p>${why}</p><button type="button" class="btn" data-edit>Add a measurement yourself</button></section>`;
}

// Says so when the app guessed, with the correction one tap away.
function guess(n) {
  if (n.kind !== 'tape' || !n.seen) return '';
  return `<p class="muted fine guess">${n.seen.confidence === 'low' ? "I'm not certain about this one. " : ''}This is a guess from one photo. Check it against the tape, and tap Edit to correct it.</p>
    ${n.seen.text ? `<p class="muted fine">${esc(n.seen.text)}</p>` : ''}`;
}

// ---------- capturing ----------

// Where new things go: the project on screen, or nowhere yet.
const here = () => page.project?.id ?? null;

async function upload(kind, blob, { name, project = here() } = {}) {
  const query = new URLSearchParams({ kind, id: crypto.randomUUID() });
  if (project) query.set('project', project);
  if (name) query.set('name', name);
  return (await api(`/api/notes?${query}`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } })).note;
}

async function tapePhotos(files, project) {
  let saved = 0;
  for (const file of files) {
    try { await upload('tape', await downscale(file, 2000), { project }); saved++; } catch (e) { toast(e.message); }
  }
  if (saved) toast(saved === 1 ? 'Saved. Reading the tape…' : `Saved ${saved} photos. Reading the tapes…`);
  render();
}

async function tape() {
  const project = here();
  let result = 'other';
  let saved = 0;
  try {
    result = await openCamera('Frame where the measurement ends, then tap.', async (photo) => {
      try {
        await upload('tape', photo, { project });
        saved++;
        return `Saved ${saved}. Tap for the next one, or Done.`;
      } catch (e) { return e.message; }
    });
  } catch { /* no live camera: the phone's own camera app instead */ }
  if (result === 'other') {
    return openSheet(`<h2>Photograph a tape</h2>
      <p class="muted">Get close, with the end of the measurement and the numbers beside it in the picture.</p>
      <button type="button" class="btn primary" data-pick="from-camera">Take a photo</button>
      <button type="button" class="btn" data-pick="from-gallery">Choose photos</button>
      <button type="button" class="link" data-close>Cancel</button>`);
  }
  if (saved) toast(saved === 1 ? 'Reading the tape…' : `Reading ${saved} tapes…`);
  render();
}

async function voiceNote(blob, project) {
  try {
    await upload('voice', blob, { project });
    toast('Saved. Writing down what you said…');
  } catch (e) { toast(e.message); }
  render();
}

async function speak() {
  const project = here();
  if (!navigator.onLine) return toast("You're offline");
  let blob;
  try {
    if (!canRecord()) throw new Error('No recorder');
    blob = await record();
  } catch {
    toast('Microphone not available. Pick a recording instead.');
    return $('from-sound').click();
  }
  if (blob) voiceNote(blob, project);
}

function openSheet(html) {
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

function addSheet() {
  openSheet(`<h2>Add to ${page.project ? esc(page.project.name) : 'your notes'}</h2>
    <button type="button" class="btn" data-new="note">${icon('note')}Write a note</button>
    <button type="button" class="btn" data-new="link">${icon('link')}Save a link</button>
    <button type="button" class="btn" data-pick="from-files">${icon('file')}Attach files</button>
    <p class="muted fine">Documents, pictures, sound and video clips, up to 25 MB each.</p>
    <button type="button" class="link" data-close>Cancel</button>`);
}

// ---------- editing ----------

const row = (m = {}) => `<div class="measure-row">
    <input name="label" value="${esc(m.label ?? '')}" placeholder="What" aria-label="What was measured" maxlength="80" autocomplete="off">
    <input name="measure" value="${m.value ? esc(short(m)) : ''}" placeholder="34 1/2 in" aria-label="Measurement" inputmode="text" autocomplete="off">
    <button type="button" class="icon-btn" data-remove-row aria-label="Remove this measurement">✕</button></div>`;

// One form for a new note or link and for changing any note.
function editSheet(n) {
  const fresh = !n.id;
  const what = fresh ? (n.kind === 'link' ? 'Save a link' : 'Write a note') : 'Edit';
  openSheet(`<form id="edit-form" data-kind="${n.kind}" ${fresh ? '' : `data-id="${n.id}"`} novalidate>
    <h2>${what}</h2>
    ${n.kind === 'link' ? `<label>Web address<input name="url" type="url" inputmode="url" value="${esc(n.url ?? '')}" placeholder="https://" autocomplete="off" required></label>` : ''}
    <label>Name<input name="title" value="${esc(n.title ?? '')}" maxlength="120" autocomplete="off" placeholder="${esc(fresh ? '' : titleOf({ ...n, title: '' }))}"></label>
    <label>Notes<textarea name="body" maxlength="10000">${esc(n.body ?? '')}</textarea></label>
    <fieldset><legend>Measurements</legend>
      <div id="rows">${(n.measurements ?? []).map(row).join('')}</div>
      <button type="button" class="btn small" data-add-row>${icon('plus')}Add a measurement</button>
      <p class="muted fine">Write them like 34 1/2 in, 5' 3", 87.5 cm or 915 mm.</p>
    </fieldset>
    <p id="edit-error" class="bad" role="alert" hidden></p>
    <button type="submit" class="btn primary">Save</button>
    <button type="button" class="link" data-close>Cancel</button></form>`);
  sheet.querySelector(n.kind === 'link' && fresh ? '[name=url]' : fresh ? '[name=body]' : '[name=title]').focus();
}

async function saveEdit(form) {
  const error = $('edit-error');
  const fail = (msg, el) => { error.textContent = msg; error.hidden = false; el?.focus(); };
  const measurements = [];
  for (const r of form.querySelectorAll('.measure-row')) {
    const label = r.querySelector('[name=label]').value.trim();
    const field = r.querySelector('[name=measure]');
    if (!field.value.trim() && !label) continue;
    const m = parse(field.value);
    if (!m) return fail(`I can't read "${field.value.trim() || 'the empty measurement'}". Write it like 34 1/2 in, 5' 3" or 87.5 cm.`, field);
    measurements.push({ label, ...m });
  }
  const data = { title: form.elements.title.value, body: form.elements.body.value, measurements };
  if (form.elements.url) data.url = form.elements.url.value;
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  try {
    if (form.dataset.id) {
      await api(`/api/notes/${form.dataset.id}`, { method: 'PUT', json: data });
      toast('Saved');
    } else {
      await api(`/api/notes?id=${crypto.randomUUID()}`, { method: 'POST', json: { ...data, kind: form.dataset.kind, project_id: here() } });
      toast(form.dataset.kind === 'link' ? 'Link saved' : 'Note saved');
    }
    sheet.close();
    render();
  } catch (e) {
    button.disabled = false;
    fail(e.message);
  }
}

// ---------- filing ----------

async function fileSheet(id) {
  let projects;
  try { projects = (await api('/api/home')).projects.filter((p) => !p.archived); } catch (e) { return toast(e.message); }
  const note = page.note ?? [...(page.unfiled ?? []), ...(page.notes ?? [])].find((n) => n.id === id);
  openSheet(`<h2>File under</h2>
    ${projects.map((p) => `<button type="button" class="btn ${p.id === note?.project_id ? 'primary' : ''}" data-file-to="${p.id}" data-note="${id}">${icon('folder')}<span class="clip">${esc(p.name)}</span></button>`).join('')}
    <form id="file-new" data-note="${id}" class="inline-form"><input name="name" maxlength="80" placeholder="New project" aria-label="New project name" autocomplete="off" required>
      <button type="submit" class="btn">Start it</button></form>
    ${note?.project_id ? `<button type="button" class="link" data-file-to="" data-note="${id}">Take it out of its project</button>` : ''}
    <button type="button" class="link" data-close>Cancel</button>`);
}

async function fileTo(note, project, name) {
  try {
    await api(`/api/notes/${note}`, { method: 'PUT', json: { project_id: project || null } });
    sheet.close();
    toast(project ? `Filed under ${name}` : 'Taken out of its project');
    render();
  } catch (e) { toast(e.message); }
}

function projectSheet() {
  const p = page.project;
  openSheet(`<h2>${esc(p.name)}</h2>
    <form id="rename" class="inline-form"><input name="name" value="${esc(p.name)}" maxlength="80" aria-label="Project name" autocomplete="off" required>
      <button type="submit" class="btn">Rename</button></form>
    <button type="button" class="btn" data-archive>${p.archived ? 'Bring back from the archive' : 'Archive'}</button>
    <button type="button" class="link danger" data-delete-project>Delete this project</button>
    <button type="button" class="link" data-close>Cancel</button>`);
}

function newProjectSheet() {
  openSheet(`<h2>New project</h2>
    <form id="new-project"><label>Name<input name="name" maxlength="80" placeholder="Kitchen window" autocomplete="off" required></label>
      <button type="submit" class="btn primary">Start it</button></form>
    <button type="button" class="link" data-close>Cancel</button>`);
  sheet.querySelector('input').focus();
}

async function copyAll() {
  const lines = page.notes.flatMap((n) => n.measurements.map((m) => `${m.label || titleOf(n)}: ${format(m)}`));
  try {
    await navigator.clipboard.writeText(`${page.project.name}\n${lines.join('\n')}`);
    toast(`Copied ${count(lines.length, 'measurement')}`);
  } catch { toast("Couldn't copy. Your browser blocked it."); }
}

// ---------- events ----------

const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } };

document.addEventListener('click', (e) => {
  const t = e.target.closest('a[data-link], button');
  if (!t) return;
  if (t.matches('a[data-link]')) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    return go(t.getAttribute('href'));
  }
  const d = t.dataset;
  if ('close' in d) return sheet.close();
  if ('tape' in d) return tape();
  if ('speak' in d) return speak();
  if ('add' in d) return addSheet();
  if (d.pick) { sheet.close(); return $(d.pick).click(); }
  if (d.new) return editSheet({ kind: d.new });
  if ('edit' in d) return editSheet(page.note);
  if ('addRow' in d) { $('rows').insertAdjacentHTML('beforeend', row()); return $('rows').lastElementChild.querySelector('input').focus(); }
  if ('removeRow' in d) return t.closest('.measure-row').remove();
  if ('newProject' in d) return newProjectSheet();
  if ('projectMore' in d) return projectSheet();
  if ('copy' in d) return copyAll();
  if (d.fileNote) return fileSheet(d.fileNote);
  if ('fileTo' in d) return fileTo(d.note, d.fileTo, t.textContent.trim());
  if ('read' in d) {
    t.disabled = true;
    return act(async () => { try { await api(`/api/notes/${page.note.id}/read`, { method: 'POST' }); } finally { render(); } });
  }
  if ('archive' in d) {
    return act(async () => {
      const p = page.project;
      await api(`/api/projects/${p.id}`, { method: 'PUT', json: { archived: !p.archived } });
      sheet.close();
      toast(p.archived ? `Brought back ${p.name}` : `Archived ${p.name}`);
      go('/');
    });
  }
  if ('deleteProject' in d) {
    const p = page.project;
    if (!confirm(`Delete the project "${p.name}"? Its notes are kept and go back to "To file".`)) return;
    return act(async () => { await api(`/api/projects/${p.id}`, { method: 'DELETE' }); sheet.close(); toast(`Deleted ${p.name}`); go('/', { replace: true }); });
  }
  if ('deleteNote' in d) {
    const n = page.note;
    if (!confirm(`Delete "${titleOf(n)}" for good?`)) return;
    return act(async () => { await api(`/api/notes/${n.id}`, { method: 'DELETE' }); toast('Deleted'); go(n.project_id ? `/p/${n.project_id}` : '/', { replace: true }); });
  }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  if (form.id === 'edit-form') return saveEdit(form);
  const name = form.elements.name.value.trim();
  if (!name) return form.elements.name.focus();
  if (form.id === 'new-project') return act(async () => { const { project } = await api('/api/projects', { method: 'POST', json: { name } }); sheet.close(); go(`/p/${project.id}`); });
  if (form.id === 'file-new') return act(async () => { const { project } = await api('/api/projects', { method: 'POST', json: { name } }); await fileTo(form.dataset.note, project.id, project.name); });
  if (form.id === 'rename') return act(async () => { await api(`/api/projects/${page.project.id}`, { method: 'PUT', json: { name } }); sheet.close(); toast('Renamed'); render(); });
});

// The pickers are used when the live camera or microphone is not: remember where the thing was meant to go.
for (const id of ['from-camera', 'from-gallery', 'from-sound', 'from-files']) {
  $(id).addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    const project = here();
    if (!files.length) return;
    if (id === 'from-sound') return voiceNote(files[0], project);
    if (id !== 'from-files') return tapePhotos(files, project);
    let saved = 0;
    for (const file of files) {
      try { await upload('file', file, { name: file.name, project }); saved++; } catch (err) { toast(`${file.name}: ${err.message}`); }
    }
    if (saved) toast(saved === 1 ? 'File attached' : `${saved} files attached`);
    render();
  });
}

sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
addEventListener('popstate', render);
const offline = () => { $('offline').hidden = navigator.onLine; };
addEventListener('online', offline);
addEventListener('offline', offline);
offline();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
render();

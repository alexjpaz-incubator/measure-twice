-- A house project: a room, a repair, something being built.
CREATE TABLE projects (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  archived   INTEGER NOT NULL DEFAULT 0, -- 1: done with, kept out of the way
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One row per thing captured: a tape photo, a voice note, a written note, a link or a file.
CREATE TABLE notes (
  id           TEXT PRIMARY KEY,
  project_id   TEXT REFERENCES projects(id), -- NULL: not filed under a project yet
  kind         TEXT NOT NULL,                -- tape, voice, note, link or file
  title        TEXT NOT NULL DEFAULT '',     -- empty: the page makes one up from the rest
  body         TEXT NOT NULL DEFAULT '',     -- the owner's own words
  heard        TEXT NOT NULL DEFAULT '',     -- voice: what was said, written down by the model
  url          TEXT,                         -- link: where it points
  file         TEXT,                         -- R2 object key of the photo, recording or file
  file_type    TEXT,
  file_name    TEXT,                         -- file: the name it was uploaded with
  file_size    INTEGER,
  read_state   TEXT NOT NULL DEFAULT 'none', -- none (nothing to read), pending, ok, failed, or nothing (no measurement found)
  seen         TEXT NOT NULL DEFAULT '',     -- tape: what the model saw, and how sure it is
  measurements TEXT NOT NULL DEFAULT '[]',   -- JSON, see cleanMeasurements in public/measure.js
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX notes_project ON notes(project_id, created_at);

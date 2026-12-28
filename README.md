# Measure Twice

House project notes. Photograph a tape measure or say your measurements out loud, and they become notes. Keep them with your own notes, links and files, one project at a time.

## What's in it

- **Tape**: a live camera with a target. Frame where the measurement ends and tap; the photo is saved at once and read afterwards, and the camera stays open for the next one. The reading is a guess from one photo, shown with what the model saw, and **Edit** corrects it. Without a live camera, the phone's own camera app or gallery is used.
- **Speak**: record yourself saying what you measure ("window width, thirty-four and a half inches"). The recording is written down, and each measurement is collected with its name into one note. The recording and what was heard stay with the note.
- **Add**: write a note (with measurements typed in if you like), save a link, or attach files: documents, pictures, sound and video clips, up to 25 MB each.
- **Projects**: anything captured from a project's page is filed there. Anything captured from the first page waits under **To file** until you file it, into a project that exists or a new one. A note can be moved or taken out again.
- **A project's page**: every measurement from every note in one list, with **Copy all**, then the notes. A project can be renamed, archived and deleted; deleting one keeps its notes.
- **Installable PWA**: notes and photos you opened before stay readable offline. Changes need a connection.

## Measurements

`public/measure.js` is shared by the page and the Worker. It reads `34 1/2`, `34-1/2"`, `5' 3"`, `8 ft`, `87.5 cm`, `915 mm`, `1.2 m` and spoken forms such as "34 and a half inches". Feet are kept as inches, and inches are shown to the nearest sixteenth, with feet and inches beside them from 2 ft up.

## Reading photos and recordings

`src/vision.js` uses Workers AI, so there is no key to set, and has one place to swap each model:

- `gemma-4-26b-a4b-it` reads the tape in a photo and picks the measurements out of what was said.
- `whisper-large-v3-turbo` writes down a recording.

All apps in the account share the daily free allowance. If a model is down or over it, the photo or recording is still saved, with a button to read it later. If only the picking-out fails, the measurements are found by pattern instead (`findMeasurements`).

The model can misread a tape, most easily the small marks between whole numbers. Whatever it answers goes through `cleanMeasurements`, so only a real length with a known unit is ever kept.

## Stack

Cloudflare Workers, R2 (`measure-twice-files`) and Workers AI. Notes and projects are in one SQLite database inside a Durable Object (`src/store.js`), which needs nothing made before the first deploy; its tables are the `MIGRATIONS` there. The front end is plain HTML, CSS and JS in `public/`, no build step. The PNG icons are drawn from `public/icons/icon.svg`.

Uploaded files are served from `/files/`. Only pictures, sound, video and PDF open in the browser; anything else, a web page included, is handed over as a download.

## Run and deploy

`npm install`, `npm run dev` (http://localhost:8787), `npm test`. Local dev has no Workers AI; tests use a stand-in (`test/worker.js`).

A merge to `main` deploys it (`.github/workflows/app.yml`). Cloudflare Access is the only sign-in: without it anyone with the address could read and change everything.

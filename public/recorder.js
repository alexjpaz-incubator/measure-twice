// The voice recorder: a clock, and one button to stop and save.

const MAX_SECONDS = 5 * 60;
// Speech needs little; a small recording uploads fast and is cheap to write down.
const BITS_PER_SECOND = 32000;
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// Resolves to the recording, or null when canceled. Throws if there is no microphone or it is blocked.
export async function record() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const dialog = document.getElementById('recorder');
  const clock = document.getElementById('recorder-clock');
  const events = new AbortController();
  const { signal } = events;
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: BITS_PER_SECOND });
  const parts = [];
  let keep = false;

  on(recorder, 'dataavailable', (e) => { if (e.data.size) parts.push(e.data); });
  const stopped = new Promise((resolve) => on(recorder, 'stop', resolve));
  const closed = new Promise((resolve) => on(dialog, 'close', resolve));
  on(document.getElementById('recorder-stop'), 'click', () => { keep = true; dialog.close(); });
  on(document.getElementById('recorder-cancel'), 'click', () => dialog.close());
  on(document, 'visibilitychange', () => { if (document.hidden) { keep = parts.length > 0 || recorder.state === 'recording'; dialog.close(); } });

  const started = Date.now();
  const tick = () => {
    const s = Math.floor((Date.now() - started) / 1000);
    clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (s >= MAX_SECONDS) { keep = true; dialog.close(); }
  };
  tick();
  const timer = setInterval(tick, 250);
  recorder.start();
  navigator.vibrate?.(40);
  dialog.showModal();
  await closed;
  clearInterval(timer);
  if (recorder.state !== 'inactive') recorder.stop();
  await stopped;
  events.abort();
  for (const track of stream.getTracks()) track.stop();
  if (!keep || !parts.length) return null;
  return new Blob(parts, { type: (recorder.mimeType || mimeType || 'audio/webm').split(';')[0] });
}

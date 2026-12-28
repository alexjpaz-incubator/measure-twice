// The live camera: a target to aim at, and tap to shoot. It stays open, so several tapes can be shot in a row.

const EDGE = 1600; // long edge of a photo; the small marks on a tape need the detail
const MARGIN = 0.06; // how much around the target is kept, as a part of its size

// What the target frames, and a little around it.
function grab(video, target) {
  const box = video.getBoundingClientRect();
  const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight); // object-fit: cover
  // offsetWidth leaves out the target's pulsing.
  const w = Math.min(box.width, target.offsetWidth * (1 + 2 * MARGIN)) / scale;
  const h = Math.min(box.height, target.offsetHeight * (1 + 2 * MARGIN)) / scale;
  const canvas = document.createElement('canvas');
  const shrink = Math.min(1, EDGE / Math.max(w, h));
  canvas.width = Math.round(w * shrink);
  canvas.height = Math.round(h * shrink);
  canvas.getContext('2d').drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
}

// Calls onShot with each photo, which answers with the words to show next. Resolves to 'other' for another way
// to add a photo, or null when closed. Throws if there is no camera or it is blocked.
export async function openCamera(hint, onShot) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1920 } },
  });
  const dialog = document.getElementById('camera');
  const video = document.getElementById('camera-video');
  const status = document.getElementById('camera-status');
  const events = new AbortController();
  const { signal } = events;
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
  const target = dialog.querySelector('.target');
  let result = null;
  let busy = false;
  const finish = (r) => { result = r; dialog.close(); };

  const closed = new Promise((resolve) => on(dialog, 'close', resolve));
  on(document.getElementById('camera-tap'), 'click', async () => {
    if (!video.videoWidth || busy) return;
    busy = true;
    const photo = await grab(video, target);
    if (photo && dialog.open) {
      navigator.vibrate?.(60);
      target.classList.add('hit');
      // Long enough to see the target turn green.
      setTimeout(() => target.classList.remove('hit'), 400);
      status.textContent = await onShot(photo);
    }
    busy = false;
  });
  on(document.getElementById('camera-other'), 'click', () => finish('other'));
  on(document.getElementById('camera-close'), 'click', () => finish(null));
  on(document, 'visibilitychange', () => { if (document.hidden) dialog.close(); });

  status.textContent = hint;
  target.classList.remove('hit');
  video.srcObject = stream;
  dialog.showModal();
  video.play().catch(() => {});
  await closed;
  events.abort();
  for (const track of stream.getTracks()) track.stop();
  video.srcObject = null;
  return result;
}

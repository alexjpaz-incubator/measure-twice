// The real Worker with a stand-in for Workers AI, so tests need no Cloudflare account.
// A test "photo" is text such as "jpeg|34 1/2 in|Window opening": what the model reads off the tape and what it
// says is measured. "slow" takes a moment, "wall" has no tape in it, "blur" has one that can't be read, and "down"
// is a model that fails. A test "recording" is "webm|" and what is said in it. The model that picks measurements out
// understands "Width=34 in;Height=80 in", and is down when the word "pattern" was said. "silence" is nothing said.
import worker from '../src/worker.js';

export { Store } from '../src/worker.js';

// The model's failures end when this is asked for, so a retry can work.
let down = true;

const said = (b64) => atob(b64).split('|');

const AI = {
  async run(model, input) {
    if (model.includes('whisper')) {
      const [, speech] = said(input.audio);
      if (speech === 'down' && down) throw new Error('AI unavailable');
      return { text: speech === 'silence' ? ' ' : speech === 'down' ? 'Width=30 in' : ` ${speech} ` };
    }
    const [{ text: prompt }, image] = input.messages[0].content;
    let reply;
    if (image) {
      // A real picture can say the same after its last byte: "<the picture>|34 1/2 in|Window opening".
      const parts = said(image.image_url.url.split(',')[1]);
      const [measure, what] = parts.length > 3 ? parts.slice(-2) : parts.slice(1);
      if (measure === 'down' && down) throw new Error('AI unavailable');
      if (measure === 'slow') await new Promise((r) => setTimeout(r, 1500));
      reply = measure === 'wall' ? { is_tape: false }
        : { is_tape: true, seen: 'The tape ends at the edge of the frame.', measure: measure === 'blur' ? '' : ['slow', 'down'].includes(measure) ? '34 1/2 in' : measure, what: what ?? '', confidence: measure === 'blur' ? 'sure' : 'high' };
    } else {
      const heard = prompt.match(/"""(.*)"""/s)[1];
      if (heard.includes('pattern')) throw new Error('AI unavailable');
      reply = { title: 'Kitchen window', measurements: heard.includes('=') ? heard.split(';').map((part) => ({ label: part.split('=')[0], measure: part.split('=')[1] })) : [] };
    }
    return { choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(reply)}\n\`\`\`` } }] };
  },
};

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname === '/api/test/ai-up') { down = false; return new Response('ok'); }
    return worker.fetch(request, { ...env, AI }, ctx);
  },
};

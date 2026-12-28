// Talks to Workers AI. Whatever the models answer is checked here before anything else uses it.
import { Buffer } from 'node:buffer';
import { cleanMeasurements, findMeasurements } from '../public/measure.js';

// Swap the models here to use other ones.
const MODEL = '@cf/google/gemma-4-26b-a4b-it';
const HEARING = '@cf/openai/whisper-large-v3-turbo';

const CONFIDENCE = ['high', 'medium', 'low'];

const text = (t) => ({ type: 'text', text: t });
const picture = ({ data, type }) => ({ type: 'image_url', image_url: { url: `data:${type};base64,${Buffer.from(data).toString('base64')}` } });

async function ask(env, content) {
  const res = await env.AI.run(MODEL, {
    messages: [{ role: 'user', content }],
    max_completion_tokens: 1200,
    temperature: 0,
    chat_template_kwargs: { enable_thinking: false },
  });
  const reply = res.choices[0].message.content;
  return JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
}

// Plain text on one line, whatever the model sent.
const str = (v, max = 400) => (typeof v === 'string' ? v.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, max) : '');

// The measurement a tape measure or ruler shows in a photo: { measurements, title, seen }.
// measurements is empty when there is a tape but it can't be read; null when there is no tape at all.
export async function readTape(env, image) {
  const reply = await ask(env, [text(`You are helping someone on a house project who photographed a tape measure, ruler or folding rule held against the thing they are measuring. Read the measurement.
Reply with JSON only:
{"is_tape": true or false,
 "seen": "<one or two plain sentences: what the tape is held against, where the measurement ends (the edge of the thing, a pencil mark, a thumb, the tape's own end), and the numbers and marks next to that point>",
 "measure": "<the reading exactly as the tape shows it, with its unit, such as 34 1/2 in, 5 ft 3 1/4 in, 87.5 cm or 915 mm>",
 "what": "<two to four words for the thing being measured, such as Window opening or Shelf board, or an empty string if you can't tell>",
 "confidence": "high" | "medium" | "low"}
Rules:
- Read where the measured thing ends, not the largest number in the photo. Count the small marks past the last whole number: on an inch tape they are sixteenths or eighths, on a metric tape millimeters.
- Inch tapes often print feet as well (1F, 2F, or a red or boxed number every 12 inches). Give inches unless only feet and inches make sense.
- Use fractions for inches (1/2, 1/4, 3/8, 5/16), never decimals. Use decimals for centimeters.
- If the tape shows both inches and centimeters, give inches.
- "confidence" is "low" when the end point is out of the photo, blurred, hidden or in glare.
- If you can see a tape but can't read it, give an empty "measure". If there is no tape measure or ruler in the photo, reply {"is_tape": false}.`), picture(image)]);
  if (reply.is_tape === false) return null;
  const what = str(reply.what, 60);
  return {
    measurements: cleanMeasurements([{ label: what, measure: str(reply.measure, 40) }]),
    title: what,
    seen: JSON.stringify({ text: str(reply.seen), confidence: CONFIDENCE.includes(reply.confidence) ? reply.confidence : 'low' }),
  };
}

// What was said in a recording, written down.
export async function hear(env, { data }) {
  const res = await env.AI.run(HEARING, { audio: Buffer.from(data).toString('base64') });
  return str(res.text, 8000);
}

// The measurements in what was said, each with the name it was given: { title, measurements }.
// When the model is down or answers nonsense, they are picked out by pattern instead, so the note is never lost.
export async function pickOut(env, heard) {
  try {
    const reply = await ask(env, [text(`Someone on a house project said their measurements out loud while measuring. Here is what they said, written down by a speech-to-text program, which may have misheard a word or two:

"""${heard}"""

Collect the measurements. Reply with JSON only:
{"title": "<two to five words for what this is about, such as Kitchen window or Closet shelves>",
 "measurements": [{"label": "<what was measured, in their words, such as Window width>", "measure": "<the value with its unit, such as 34 1/2 in, 8 ft 2 in, 87.5 cm or 915 mm>"}]}
Rules:
- One item for each measurement, in the order they were said. "34 by 80 inches" is two items.
- Write spoken fractions as fractions: "thirty-four and a half inches" is "34 1/2 in".
- If no unit was said, use the unit of the measurements around it; if none has one, use inches.
- Never invent a measurement. Counts and prices ("3 hinges", "20 dollars") are not measurements. If there are none, give an empty list.`)]);
    const measurements = cleanMeasurements(reply.measurements);
    if (measurements.length || Array.isArray(reply.measurements)) return { title: str(reply.title, 60), measurements };
  } catch (err) {
    console.error('Picking out the measurements failed', err);
  }
  return { title: '', measurements: findMeasurements(heard) };
}

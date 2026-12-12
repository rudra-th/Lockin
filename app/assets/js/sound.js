/* Lockin — sound.
   One AudioContext for the app, and the few voices Lockin ever plays: the
   schedule alarm, the quiet end of a block, a session starting, a round
   closing, a break ending, a session ending. They share one engine and one
   setting — the alarm sound toggle mutes all of them. Nothing here runs at
   import time. */

import { Store } from './store.js';

let audio = null;

export function audioCtx() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audio) audio = new Ctx();
  if (audio.state === 'suspended') audio.resume().catch(() => {});
  return audio;
}

/* Browsers only allow sound after a gesture, so unlock on the first one. */
export function primeAudio() {
  const unlock = () => {
    const ctx = audioCtx();
    if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
  };
  addEventListener('pointerdown', unlock, { once: true, capture: true });
  addEventListener('keydown', unlock, { once: true, capture: true });
}

function play(notes, { peak = 0.16, length = 0.55, gap = 0.19 } = {}) {
  if (!Store.state?.settings?.alarmSound) return;
  const ctx = audioCtx();
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime + 0.02;
  notes.forEach((freq, i) => {
    const at = now + i * gap;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length + 0.05);
  });
}

/* The schedule alarm: a rising triad, a lower pair, or a tighter pulse.
   `intense` false is the reminder: one note, whatever the theme. */
const TONE_VOICES = {
  bell: { notes: [523.25, 659.25, 783.99], peak: 0.16, length: 0.55, gap: 0.19 },
  soft: { notes: [440, 554.37], peak: 0.11, length: 0.72, gap: 0.26 },
  pulse: { notes: [659.25, 659.25, 659.25], peak: 0.15, length: 0.28, gap: 0.12 },
};

export function chime(intense = true, tone = null, scale = 1) {
  if (!intense) {
    play([659.25], { peak: 0.16 * scale });
    return;
  }
  const name = tone || Store.state?.settings?.alarmTone || 'bell';
  const voice = TONE_VOICES[name] || TONE_VOICES.bell;
  play(voice.notes, { peak: voice.peak * scale, length: voice.length, gap: voice.gap });
}

/* A preview is the same voice at half level: the user is choosing a sound,
   not being told a block started. */
export function previewTone(tone) {
  chime(true, tone, 0.5);
}

/* The end of a block is information, not a decision: two notes falling,
   always softer than any start and never a full-screen moment. */
export function endChime() {
  play([659.25, 493.88], { peak: 0.1, length: 0.5, gap: 0.16 });
}

/* The session voices are shorter and softer than an alarm: a session starts
   and ends many times a day, and a chime that overstays becomes noise.
   start  — up a fifth, the room opening.
   round  — two notes, a round banked and a break about to begin.
   resume — the same two, the other way round: the break is over.
   end    — a settling fall, so the last note feels finished. */
export const sessionSound = {
  start: () => play([523.25, 783.99], { peak: 0.12, length: 0.4, gap: 0.14 }),
  round: () => play([659.25, 880], { peak: 0.1, length: 0.35, gap: 0.13 }),
  resume: () => play([880, 659.25], { peak: 0.1, length: 0.35, gap: 0.13 }),
  end: () => play([783.99, 587.33, 440], { peak: 0.11, length: 0.5, gap: 0.17 }),
};

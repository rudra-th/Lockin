/* Lockin — focus soundscapes, generated in the browser with Web Audio.
   Nothing is downloaded and no audio files ship: brown noise is a filtered
   random walk, rain is band-passed noise with a slow drop layer. */

let ctx = null;
let nodes = null;
let current = 'off';
let fadeTimer = null;

function audio() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/** A few seconds of noise, looped, regenerates no garbage while playing. */
function noiseBuffer(ac, seconds = 4) {
  const length = Math.floor(ac.sampleRate * seconds);
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    /* Leaky integrator turns white noise into brown-ish rumble. */
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }
  return buffer;
}

function build(ac, kind) {
  const master = ac.createGain();
  master.gain.value = 0;
  master.connect(ac.destination);

  if (kind === 'brown') {
    const src = ac.createBufferSource();
    src.buffer = noiseBuffer(ac);
    src.loop = true;
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.4;
    const body = ac.createGain();
    body.gain.value = 0.55;
    src.connect(filter).connect(body).connect(master);
    src.start();
    return { master, stop: () => { try { src.stop(); } catch (_) { /* already stopped */ } } };
  }

  /* Rain: higher filtered noise for the hiss, plus a slower low layer for
     weight, and a gentle LFO so the downfall breathes instead of hissing flat. */
  const hissSrc = ac.createBufferSource();
  hissSrc.buffer = noiseBuffer(ac, 5);
  hissSrc.loop = true;
  const band = ac.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2400;
  band.Q.value = 0.55;
  const hiss = ac.createGain();
  hiss.gain.value = 0.34;
  hissSrc.connect(band).connect(hiss).connect(master);
  hissSrc.start();

  const lowSrc = ac.createBufferSource();
  lowSrc.buffer = noiseBuffer(ac, 4);
  lowSrc.loop = true;
  lowSrc.playbackRate.value = 0.8;
  const low = ac.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 420;
  const lowGain = ac.createGain();
  lowGain.gain.value = 0.3;
  lowSrc.connect(low).connect(lowGain).connect(master);
  lowSrc.start();

  const lfo = ac.createOscillator();
  lfo.frequency.value = 0.09;
  const lfoGain = ac.createGain();
  lfoGain.gain.value = 0.08;
  lfo.connect(lfoGain).connect(hiss.gain);
  lfo.start();

  return {
    master,
    stop: () => {
      try { hissSrc.stop(); lowSrc.stop(); lfo.stop(); } catch (_) { /* already stopped */ }
    },
  };
}

function fadeOutCurrent(seconds = 0.35) {
  if (!nodes) return;
  const old = nodes;
  nodes = null;
  clearTimeout(fadeTimer);
  try {
    const now = ctx.currentTime;
    old.master.gain.cancelScheduledValues(now);
    old.master.gain.setValueAtTime(old.master.gain.value, now);
    old.master.gain.linearRampToValueAtTime(0, now + seconds);
  } catch (_) { /* context gone */ }
  fadeTimer = setTimeout(() => { try { old.stop(); } catch (_) { /* noop */ } }, seconds * 1000 + 80);
}

/** Only the three known choices are kept; anything else is silence. */
export function soundscapeChoice(kind) {
  return kind === 'brown' || kind === 'rain' ? kind : 'off';
}

/** Start (or switch to) a soundscape: 'brown' | 'rain' | 'off'. */
export function playSoundscape(kind) {
  const next = soundscapeChoice(kind);
  if (next === current && (next === 'off' || nodes)) return;
  fadeOutCurrent();
  current = next;
  if (next === 'off') return;
  const ac = audio();
  if (!ac) { current = 'off'; return; }
  nodes = build(ac, next);
  const now = ac.currentTime;
  nodes.master.gain.setValueAtTime(0, now);
  nodes.master.gain.linearRampToValueAtTime(next === 'rain' ? 0.9 : 0.8, now + 0.6);
}

/** Fade out and stop. Safe to call when nothing is playing. */
export function stopSoundscape() {
  current = 'off';
  fadeOutCurrent();
}

export function soundscapeKind() {
  return current;
}

/** Keep the audio context alive across a lock-screen pause if needed. */
export function resumeSoundscape() {
  if (current !== 'off' && ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

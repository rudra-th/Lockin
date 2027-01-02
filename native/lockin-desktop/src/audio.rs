//! Synthesized tactile ticks and session chimes for the native desktop app.
//!
//! The voices mirror `app/assets/js/tactile.js` and `sound.js`: short pitched
//! ticks for controls, and sine note sequences for session events. On Windows
//! the samples are mixed on a small worker thread and played through winmm's
//! `waveOut` so a tick can layer over a ringing chime without cutting it off.
//! Everywhere else this module is a quiet no-op.
//!
//! The UI calls [`configure`] every frame with the current settings, then the
//! shared widgets call [`tick`] on clicks and views call [`chime`],
//! [`session`], or [`preview`].

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const SR: u32 = 48_000;
const TAU: f32 = std::f32::consts::TAU;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tick {
    Tap,
    Press,
    Snap,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Chime {
    Bell,
    Soft,
    Pulse,
}

impl Chime {
    pub fn from_name(name: &str) -> Self {
        match name {
            "soft" => Self::Soft,
            "pulse" => Self::Pulse,
            _ => Self::Bell,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Session {
    /// Up a fifth: the room opening.
    Start,
    /// Two notes: a round banked and a break about to begin.
    Round,
    /// The round pair reversed: the break is over.
    Resume,
    /// A settling fall: the session ended.
    End,
    /// The quiet end of a plan block.
    BlockEnd,
}

struct Voice {
    samples: Vec<f32>,
    pos: usize,
}

impl Voice {
    fn new(samples: Vec<f32>) -> Self {
        Self { samples, pos: 0 }
    }
}

enum Msg {
    Play(Voice),
    /// Start looping the named soundscape, or stop when empty.
    Scape(String),
}

static TACTILE: AtomicBool = AtomicBool::new(true);
static SOUND: AtomicBool = AtomicBool::new(true);
static SILENT: AtomicBool = AtomicBool::new(false);

static SENDER: OnceLock<Option<Sender<Msg>>> = OnceLock::new();
static LAST_TAP: Mutex<Option<Instant>> = Mutex::new(None);
static LAST_SCAPE: Mutex<String> = Mutex::new(String::new());

/// Sync the sound gates with the saved settings. `silent` mutes everything
/// (headless QA runs, where nobody is there to listen).
pub fn configure(tactile: bool, sound: bool, silent: bool) {
    TACTILE.store(tactile, Ordering::Relaxed);
    SOUND.store(sound, Ordering::Relaxed);
    SILENT.store(silent, Ordering::Relaxed);
    if silent || !sound {
        set_scape("");
    }
}

fn set_scape(kind: &str) {
    let mut last = match LAST_SCAPE.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    if *last == kind {
        return;
    }
    *last = kind.to_string();
    drop(last);
    send_msg(Msg::Scape(kind.to_string()));
}

/// Keep the focus soundscape in step with the session. `kind` is the saved
/// setting ("off", "brown" or "rain"); `active` is true only while a focus
/// round is running unpaused. Gated by the same master sound switch and
/// headless silence as chimes.
pub fn soundscape(kind: &str, active: bool) {
    let wanted = if !active || SILENT.load(Ordering::Relaxed) || !SOUND.load(Ordering::Relaxed) {
        ""
    } else {
        match kind {
            "brown" => "brown",
            "rain" => "rain",
            _ => "",
        }
    };
    set_scape(wanted);
}

/// A tiny tactile tick under a control. Throttled like the web app's taps.
pub fn tick(kind: Tick) {
    if SILENT.load(Ordering::Relaxed) || !TACTILE.load(Ordering::Relaxed) {
        return;
    }
    if kind == Tick::Tap {
        let mut last = match LAST_TAP.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let now = Instant::now();
        if let Some(prev) = *last {
            if now.duration_since(prev) < Duration::from_millis(34) {
                return;
            }
        }
        *last = Some(now);
    }
    send(Voice::new(tick_samples(kind)));
}

/// The configured chime voice at full or scaled level. Gated by the Chimes
/// setting.
pub fn chime(voice: Chime, scale: f32) {
    if SILENT.load(Ordering::Relaxed) || !SOUND.load(Ordering::Relaxed) {
        return;
    }
    send(Voice::new(chime_samples(voice, scale)));
}

/// Voice preview from Settings: same tone at half level, audible even while
/// chimes are switched off so picking a voice still answers.
pub fn preview(voice: Chime) {
    if SILENT.load(Ordering::Relaxed) {
        return;
    }
    send(Voice::new(chime_samples(voice, 0.5)));
}

/// A session transition tone. Gated by the Chimes setting.
pub fn session(kind: Session) {
    if SILENT.load(Ordering::Relaxed) || !SOUND.load(Ordering::Relaxed) {
        return;
    }
    send(Voice::new(session_samples(kind)));
}

fn send(voice: Voice) {
    send_msg(Msg::Play(voice));
}

fn send_msg(msg: Msg) {
    let tx = SENDER.get_or_init(player::spawn);
    if let Some(tx) = tx {
        let _ = tx.send(msg);
    }
}

// ---------------------------------------------------------------------------
// Voice synthesis
// ---------------------------------------------------------------------------

fn fade_tail(samples: &mut [f32], n: usize) {
    let n = n.min(samples.len());
    if n == 0 {
        return;
    }
    let start = samples.len() - n;
    for i in 0..n {
        let t = i as f32 / n as f32;
        samples[start + i] *= 1.0 - t;
    }
}

/// Short pitched tick with a sweeping frequency and an exponential envelope.
fn tick_samples(kind: Tick) -> Vec<f32> {
    // (f0, f1, peak, length s, triangle?) — peaks are the mobile gains scaled
    // up slightly so they stay audible on laptop speakers.
    let (f0, f1, peak, len, triangle) = match kind {
        Tick::Tap => (1500.0_f32, 880.0_f32, 0.028_f32 * 2.0, 0.040_f32, false),
        Tick::Press => (640.0, 420.0, 0.032 * 2.0, 0.055, true),
        Tick::Snap => (1900.0, 1250.0, 0.042 * 2.0, 0.050, false),
    };
    let n = ((len * SR as f32).ceil() as usize).max(8);
    let attack_n = ((0.006 * SR as f32) as usize).max(1).min(n / 2);
    let floor = 0.0001_f32;
    let mut out = vec![0.0_f32; n];
    let mut phase = 0.0_f32;
    let ratio = f1 / f0;
    for (i, sample) in out.iter_mut().enumerate() {
        let t = i as f32 / n as f32;
        let freq = f0 * ratio.powf(t);
        phase += freq / SR as f32;
        let frac = phase - phase.floor();
        let raw = if triangle {
            4.0 * (frac - 0.5).abs() - 1.0
        } else {
            (frac * TAU).sin()
        };
        let env = if i < attack_n {
            floor * (peak / floor).powf(i as f32 / attack_n as f32)
        } else {
            let u = (i - attack_n) as f32 / (n - attack_n).max(1) as f32;
            peak * (floor / peak).powf(u)
        };
        *sample = raw * env;
    }
    fade_tail(&mut out, 24);
    out
}

/// A chord of evenly spaced sine notes, each with a slow exponential attack
/// and release, matching the web app's `play()` envelope.
fn note_voice(notes: &[(f32, f32)], peak: f32, length: f32, gap: f32, scale: f32) -> Vec<f32> {
    let count = notes.len().max(1);
    let total = (count - 1) as f32 * gap + length + 0.06;
    let n = ((total * SR as f32).ceil() as usize).max(8);
    let mut out = vec![0.0_f32; n];
    let peak = (peak * scale).max(0.0002);
    let floor = 0.0001_f32;
    let attack = 0.025_f32;
    for (idx, (freq, _)) in notes.iter().enumerate() {
        let start = (idx as f32 * gap * SR as f32) as usize;
        let note_n = ((length * SR as f32) as usize).max(8);
        let attack_n = ((attack * SR as f32) as usize).max(1).min(note_n);
        let mut phase = 0.0_f32;
        for i in 0..note_n {
            let at = start + i;
            if at >= n {
                break;
            }
            let env = if i < attack_n {
                floor * (peak / floor).powf(i as f32 / attack_n as f32)
            } else {
                let u = (i - attack_n) as f32 / (note_n - attack_n).max(1) as f32;
                peak * (floor / peak).powf(u)
            };
            phase += *freq / SR as f32;
            let frac = phase - phase.floor();
            out[at] += (frac * TAU).sin() * env;
        }
    }
    fade_tail(&mut out, 64);
    out
}

fn chime_samples(voice: Chime, scale: f32) -> Vec<f32> {
    match voice {
        Chime::Bell => note_voice(
            &[(523.25, 0.0), (659.25, 0.0), (783.99, 0.0)],
            0.16,
            0.55,
            0.19,
            scale,
        ),
        Chime::Soft => note_voice(&[(440.0, 0.0), (554.37, 0.0)], 0.11, 0.72, 0.26, scale),
        Chime::Pulse => note_voice(
            &[(659.25, 0.0), (659.25, 0.0), (659.25, 0.0)],
            0.15,
            0.28,
            0.12,
            scale,
        ),
    }
}

fn session_samples(kind: Session) -> Vec<f32> {
    match kind {
        Session::Start => note_voice(&[(523.25, 0.0), (783.99, 0.0)], 0.12, 0.40, 0.14, 1.0),
        Session::Round => note_voice(&[(659.25, 0.0), (880.0, 0.0)], 0.10, 0.35, 0.13, 1.0),
        Session::Resume => note_voice(&[(880.0, 0.0), (659.25, 0.0)], 0.10, 0.35, 0.13, 1.0),
        Session::End => note_voice(
            &[(783.99, 0.0), (587.33, 0.0), (440.0, 0.0)],
            0.11,
            0.50,
            0.17,
            1.0,
        ),
        Session::BlockEnd => note_voice(&[(659.25, 0.0), (493.88, 0.0)], 0.10, 0.50, 0.16, 1.0),
    }
}

// ---------------------------------------------------------------------------
// Loopable focus soundscapes (offline synthesis, like the web app)
// ---------------------------------------------------------------------------

/// Length of one seamless noise loop in seconds.
const SCAPE_SECS: f32 = 4.0;

fn noise_samples(kind: &str) -> Vec<f32> {
    let n = (SR as f32 * SCAPE_SECS) as usize;
    let fade = ((SR as f32 * 0.09) as usize).max(1);
    let total = n + fade;
    let mut seed: u32 = if kind == "rain" { 0x2F6E2B1 } else { 0x9E3779B9 };
    let mut next_white = || -> f32 {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        (seed as f32 / u32::MAX as f32) * 2.0 - 1.0
    };
    let mut raw = vec![0.0_f32; total];
    match kind {
        "rain" => {
            // Hiss: white noise band-limited around 2.4 kHz, slowly breathing,
            // over a soft 420 Hz rumble.
            let a_hp = 1.0 - (-TAU * 1100.0 / SR as f32).exp();
            let a_lp = 1.0 - (-TAU * 5200.0 / SR as f32).exp();
            let a_rumble = 1.0 - (-TAU * 420.0 / SR as f32).exp();
            let mut hp = 0.0_f32;
            let mut lp = 0.0_f32;
            let mut rumble = 0.0_f32;
            for (i, out) in raw.iter_mut().enumerate() {
                let w = next_white();
                hp += a_hp * (w - hp);
                let high = w - hp;
                lp += a_lp * (high - lp);
                rumble += a_rumble * (w - rumble);
                let t = i as f32 / SR as f32;
                let lfo = 1.0 + 0.09 * (t / 11.0 * TAU).sin();
                *out = lp * 0.34 * lfo + rumble * 0.30 * 0.8;
            }
        }
        _ => {
            // Brown noise: leaky-integrated white noise, rolled off at 520 Hz.
            let a_lp = 1.0 - (-TAU * 520.0 / SR as f32).exp();
            let mut last = 0.0_f32;
            let mut lp1 = 0.0_f32;
            let mut lp2 = 0.0_f32;
            for out in raw.iter_mut() {
                let w = next_white();
                last = (last + 0.02 * w) / 1.02;
                let body = last * 3.5;
                lp1 += a_lp * (body - lp1);
                lp2 += a_lp * (lp1 - lp2);
                *out = lp2 * 0.55;
            }
        }
    }
    // Crossfade the generated continuation into the opening so the buffer
    // loops without a click.
    let mut out = vec![0.0_f32; n];
    for (i, dst) in out.iter_mut().enumerate() {
        if i < fade {
            let t = i as f32 / fade as f32;
            *dst = raw[n + i] * (1.0 - t) + raw[i] * t;
        } else {
            *dst = raw[i];
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Windows playback: a small mixing thread over winmm's waveOut.
// ---------------------------------------------------------------------------

#[cfg(windows)]
mod player {
    use super::{noise_samples, Msg, Voice, SR};
    use std::mem::{size_of, zeroed};
    use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
    use std::thread;
    use std::time::Duration;
    use windows_sys::Win32::Media::Audio::{
        waveOutOpen, waveOutPrepareHeader, waveOutUnprepareHeader, waveOutWrite, CALLBACK_NULL,
        HWAVEOUT, WAVE_FORMAT_PCM, WAVE_MAPPER, WAVEFORMATEX, WAVEHDR, WHDR_DONE,
    };

    /// One mixing window: ~10 ms at 48 kHz. Voices arriving mid-window are
    /// layered into the next one, so a tick never cuts off a ringing chime.
    const BLOCK: usize = 480;

    struct Bed {
        kind: String,
        samples: Vec<f32>,
        pos: usize,
        gain: f32,
    }

    impl Bed {
        fn new(kind: String) -> Self {
            let samples = noise_samples(&kind);
            Self {
                kind,
                samples,
                pos: 0,
                gain: 0.0,
            }
        }
    }

    pub fn spawn() -> Option<Sender<Msg>> {
        let (tx, rx) = mpsc::channel::<Msg>();
        thread::Builder::new()
            .name("lockin-audio".into())
            .spawn(move || run(rx))
            .ok()?;
        Some(tx)
    }

    fn run(rx: Receiver<Msg>) {
        unsafe {
            let fmt = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_PCM as u16,
                nChannels: 1,
                nSamplesPerSec: SR,
                nAvgBytesPerSec: SR * 2,
                nBlockAlign: 2,
                wBitsPerSample: 16,
                cbSize: 0,
            };
            let mut handle: HWAVEOUT = std::ptr::null_mut();
            if waveOutOpen(&mut handle, WAVE_MAPPER, &fmt, 0, 0, CALLBACK_NULL) != 0 {
                return;
            }
            let mut pcm: Vec<i16> = vec![0; BLOCK];
            let mut hdr: Box<WAVEHDR> = Box::new(zeroed());
            hdr.lpData = pcm.as_mut_ptr() as _;
            hdr.dwBufferLength = (BLOCK * 2) as u32;

            let mut active: Vec<Voice> = Vec::new();
            let mut mix = vec![0.0_f32; BLOCK];
            let mut desired = String::new();
            let mut bed: Option<Bed> = None;
            let step = BLOCK as f32 / (0.35 * SR as f32);
            let fade_in = BLOCK as f32 / (0.4 * SR as f32);

            'outer: loop {
                if active.is_empty() && bed.is_none() && desired.is_empty() {
                    match rx.recv() {
                        Ok(msg) => deliver(&mut active, &mut desired, msg),
                        Err(_) => break,
                    }
                }
                loop {
                    match rx.try_recv() {
                        Ok(msg) => deliver(&mut active, &mut desired, msg),
                        Err(TryRecvError::Empty) => break,
                        Err(TryRecvError::Disconnected) => break 'outer,
                    }
                }

                // Soundscape bed: crossfade out before swapping, fade in after.
                if let Some(b) = bed.as_ref() {
                    if b.kind != desired && b.gain <= step {
                        if desired.is_empty() {
                            bed = None;
                        } else {
                            bed = Some(Bed::new(desired.clone()));
                        }
                    }
                } else if !desired.is_empty() {
                    bed = Some(Bed::new(desired.clone()));
                }
                if let Some(b) = bed.as_mut() {
                    if b.kind != desired {
                        b.gain = (b.gain - step).max(0.0);
                    } else {
                        b.gain = (b.gain + fade_in).min(1.0);
                    }
                }
                if active.is_empty() && bed.is_none() {
                    continue;
                }

                mix.fill(0.0);
                for voice in active.iter_mut() {
                    let available = voice.samples.len().saturating_sub(voice.pos);
                    let take = available.min(BLOCK);
                    for k in 0..take {
                        mix[k] += voice.samples[voice.pos + k];
                    }
                    voice.pos += take;
                }
                active.retain(|v| v.pos < v.samples.len());
                if let Some(b) = bed.as_mut() {
                    let len = b.samples.len().max(1);
                    for k in 0..BLOCK {
                        mix[k] += b.samples[b.pos] * b.gain;
                        b.pos += 1;
                        if b.pos >= len {
                            b.pos = 0;
                        }
                    }
                }

                for (i, dst) in pcm.iter_mut().enumerate() {
                    *dst = (mix[i].clamp(-1.0, 1.0) * 32767.0) as i16;
                }

                hdr.dwFlags = 0;
                if waveOutPrepareHeader(handle, &mut *hdr, size_of::<WAVEHDR>() as u32) != 0 {
                    break;
                }
                if waveOutWrite(handle, &mut *hdr, size_of::<WAVEHDR>() as u32) != 0 {
                    waveOutUnprepareHeader(handle, &mut *hdr, size_of::<WAVEHDR>() as u32);
                    break;
                }
                // Block for one window. Polling at 1 ms costs nothing and
                // avoids a callback that would need a static trampoline.
                let mut spins = 0u32;
                while hdr.dwFlags & WHDR_DONE == 0 {
                    thread::sleep(Duration::from_millis(1));
                    spins += 1;
                    if spins > 2_000 {
                        break;
                    }
                }
                waveOutUnprepareHeader(handle, &mut *hdr, size_of::<WAVEHDR>() as u32);
            }
        }
    }

    fn deliver(active: &mut Vec<Voice>, desired: &mut String, msg: Msg) {
        match msg {
            Msg::Play(v) => active.push(v),
            Msg::Scape(k) => *desired = k,
        }
    }
}

#[cfg(not(windows))]
mod player {
    use super::Msg;
    use std::sync::mpsc::Sender;

    pub fn spawn() -> Option<Sender<Msg>> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ticks_are_short_and_audible() {
        for kind in [Tick::Tap, Tick::Press, Tick::Snap] {
            let s = tick_samples(kind);
            let peak = s.iter().fold(0.0_f32, |m, v| m.max(v.abs()));
            assert!(peak > 0.01, "{kind:?} peak too quiet: {peak}");
            assert!(peak < 0.2, "{kind:?} peak too loud: {peak}");
            let last = s.last().copied().unwrap_or(0.0).abs();
            assert!(last < 0.005, "{kind:?} ends with a click: {last}");
            assert!(s.len() < SR as usize / 10, "{kind:?} is not a tick");
        }
    }

    #[test]
    fn chime_voices_scale_and_fit_their_window() {
        for voice in [Chime::Bell, Chime::Soft, Chime::Pulse] {
            let full = chime_samples(voice, 1.0);
            let half = chime_samples(voice, 0.5);
            assert_eq!(full.len(), half.len());
            let fp = full.iter().fold(0.0_f32, |m, v| m.max(v.abs()));
            let hp = half.iter().fold(0.0_f32, |m, v| m.max(v.abs()));
            assert!(fp > 0.01 && fp < 0.3);
            assert!(hp < fp);
        }
        let bell = chime_samples(Chime::Bell, 1.0);
        // three notes spaced 0.19s apart, each 0.55s long
        let expect = (2.0 * 0.19 + 0.55 + 0.06) * SR as f32;
        assert!((bell.len() as f32 - expect).abs() < 8.0);
    }

    #[test]
    fn soundscapes_are_seamless_gentle_loops() {
        for kind in ["brown", "rain"] {
            let s = noise_samples(kind);
            assert_eq!(s.len(), (SR as f32 * SCAPE_SECS) as usize);
            let peak = s.iter().fold(0.0_f32, |m, v| m.max(v.abs()));
            assert!(peak > 0.002, "{kind} too quiet: {peak}");
            assert!(peak < 0.6, "{kind} too loud: {peak}");
            let rms = (s.iter().map(|v| v * v).sum::<f32>() / s.len() as f32).sqrt();
            assert!(rms > 0.001, "{kind} rms too low: {rms}");
            // Loop boundary: the wrap-around step should be no larger than the
            // natural sample-to-sample steps already inside the noise.
            let join = (s[0] - s[s.len() - 1]).abs();
            let max_step = s
                .windows(2)
                .map(|w| (w[1] - w[0]).abs())
                .fold(0.0_f32, f32::max);
            assert!(
                join <= max_step + 1e-6,
                "{kind} loop click: join {join} > max step {max_step}"
            );
        }
        assert!(noise_samples("brown") != noise_samples("rain"));
    }

    #[test]
    fn session_sounds_have_the_reference_shapes() {
        let start = session_samples(Session::Start);
        let end = session_samples(Session::End);
        assert!(start.len() < end.len());
        assert!(end.len() < SR as usize * 2);
        for kind in [
            Session::Start,
            Session::Round,
            Session::Resume,
            Session::End,
            Session::BlockEnd,
        ] {
            let s = session_samples(kind);
            let peak = s.iter().fold(0.0_f32, |m, v| m.max(v.abs()));
            assert!(peak > 0.005 && peak < 0.25, "{kind:?}: {peak}");
        }
    }
}

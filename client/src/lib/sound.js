// Minimal WebAudio blips — no assets, mutable, persisted.
const KEY = "hearth.muted";

export function isMuted() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setMuted(m) {
  try {
    localStorage.setItem(KEY, m ? "1" : "0");
  } catch {}
}

let ctx = null;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function blip(freq, dur, type = "sine", gain = 0.08, when = 0) {
  const c = ac();
  const t = c.currentTime + when;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function playSend() {
  if (isMuted()) return;
  try {
    blip(620, 0.09, "sine", 0.06);
    blip(880, 0.12, "sine", 0.05, 0.07);
  } catch {}
}

export function playReceive() {
  if (isMuted()) return;
  try {
    blip(520, 0.1, "sine", 0.06);
    blip(660, 0.14, "sine", 0.05, 0.09);
  } catch {}
}

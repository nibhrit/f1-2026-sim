// ============================================================
// AI driver personalities (OUTLAP 2.2) — DATA ONLY, no driving logic.
// ai.js reads these to make decisions (when to attack, cover, wait, back
// out). They never touch the car: grip, power and brakes are the same for
// everyone in a given car. See docs/AI_RACECRAFT.md.
//
// Every attribute runs 0..1 and 0.5 is neutral.
//   aggression   how readily a move is tried, and from how far back
//   defending    how early and how often the inside is covered
//   patience     how long a move is set up, how long it waits after a failed one
//   risk         how thin a chance is worth taking
//   consistency  how repeatable laps, braking points and starts are
//   tyres        how much the tyres are looked after
// Quirks (0..1): pounce = goes for a rival in trouble; wild = chance per
// opportunity of a higher-risk call than usual.
//
// GAME DESIGN PARAMETERS. Archetypes are dealt evenly over the grid by a
// hash of the driver's id; they say nothing about any real person.
// ============================================================
const AI_ATTRS = ['aggression', 'defending', 'patience', 'risk', 'consistency', 'tyres'];
const AI_ARCHETYPES = {
  aggressor:     { aggression: 0.90, defending: 0.50, patience: 0.15, risk: 0.75, consistency: 0.45, tyres: 0.30, pounce: 0,   wild: 0 },
  defender:      { aggression: 0.35, defending: 0.95, patience: 0.60, risk: 0.40, consistency: 0.60, tyres: 0.50, pounce: 0,   wild: 0 },
  strategist:    { aggression: 0.40, defending: 0.40, patience: 0.80, risk: 0.30, consistency: 0.65, tyres: 0.95, pounce: 0,   wild: 0 },
  opportunist:   { aggression: 0.50, defending: 0.45, patience: 0.70, risk: 0.55, consistency: 0.55, tyres: 0.55, pounce: 1,   wild: 0 },
  consistent:    { aggression: 0.40, defending: 0.50, patience: 0.60, risk: 0.20, consistency: 0.95, tyres: 0.60, pounce: 0,   wild: 0 },
  unpredictable: { aggression: 0.60, defending: 0.50, patience: 0.35, risk: 0.60, consistency: 0.20, tyres: 0.40, pounce: 0.3, wild: 0.30 },
};
const AI_NEUTRAL = { archetype: 'neutral', aggression: 0.5, defending: 0.5, patience: 0.5, risk: 0.5, consistency: 0.5, tyres: 0.5, pounce: 0, wild: 0 };
const AI_VARIATION = 0.05;        // two drivers of one archetype differ by up to this much
const AI_DEAL = 'outlap-2.2';     // change it to deal the archetypes differently

// ---------- seeded randomness ----------
function aiHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 15; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13;
  return h >>> 0;
}
function aiRng(seed) {                     // mulberry32
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let AI_RACE_SEED = 1;
// a new seed for a session (main.js); each driver's generator comes from it
function aiSetRaceSeed(seed) { AI_RACE_SEED = (seed >>> 0) || 1; return AI_RACE_SEED; }
function aiDriverRng(id) { return aiRng((AI_RACE_SEED ^ aiHash('rng:' + id)) >>> 0); }

// ---------- who drives how ----------
let _aiDeal = null;
function aiArchetypeOf(id) {
  if (!_aiDeal) {
    _aiDeal = {};
    const names = Object.keys(AI_ARCHETYPES);
    const ids = (typeof DRIVERS !== 'undefined' ? DRIVERS : []).map(d => d.id);
    ids.sort((a, b) => aiHash(AI_DEAL + a) - aiHash(AI_DEAL + b)).forEach((d, i) => { _aiDeal[d] = names[i % names.length]; });
  }
  return _aiDeal[id] || null;
}
// the profile for a driver. driver.archetype overrides the deal; anyone not
// on the grid (safety car, line tools) and you on autopilot are neutral
const _aiProfiles = {};
function aiPersonality(driver) {
  if (!driver || driver.player || driver.archetype === 'neutral') return AI_NEUTRAL;
  const id = String(driver.id || ''), arch = AI_ARCHETYPES[driver.archetype] ? driver.archetype : aiArchetypeOf(id);
  if (!arch) return AI_NEUTRAL;
  const key = id + '|' + arch;
  if (_aiProfiles[key]) return _aiProfiles[key];
  const base = AI_ARCHETYPES[arch], out = { archetype: arch, pounce: base.pounce, wild: base.wild };
  for (const a of AI_ATTRS) {
    const v = (aiHash(a + ':' + id) % 2001) / 1000 - 1;
    out[a] = Math.max(0, Math.min(1, base[a] + v * AI_VARIATION));
  }
  return (_aiProfiles[key] = Object.freeze(out));
}

# Outlap — Grand Prix racing

A 3D Grand Prix racing game that runs entirely in the browser. No build step, no
framework, no game engine — just Three.js and vanilla JavaScript.

Pick any team and driver on the grid and race all 24 circuits of the
calendar, with real track geometry, tyre strategy, dynamic weather, pit stops
and an FIA-style stewards system.

**▶ Play it:** _https://nibhrit.github.io/f1-2026-sim/_

---

## Features

**Circuits** — all 24 rounds of the 2026 calendar built from real centreline
data (TUM racetrack database + OpenStreetMap), including Madrid's new Madring.
Correct direction of travel, elevation, banking, kerbs, gravel traps,
150/100/50 m braking boards at every braking corner, and per-track DRS zone
counts matching the real layouts.

**DRS** — FIA procedure. Every zone has a painted detection line and, further
down the straight, an activation line. The gap is measured once, at detection:
inside 1.000s you are armed for that zone and stay armed even if you complete
the pass. The wing opens at the activation line and closes only when you first
touch the brakes, or at the end of the zone. Enabled from lap 2 of a race, free
in practice and qualifying, and switched off entirely in heavy rain.

**Sessions**
- **Practice** — unlimited running
- **Qualifying** — 5-minute clock, chequered flag, track-limits lap deletion
- **Race** — full grid or head-to-head, Short / Half / Full distance (real lap counts)
- **Grand Prix Weekend** — practice → qualifying → race, with your grid slot carried over
- **Season** — all 24 rounds, drivers' + constructors' championships, calendar history

**Driving model** — quadratic aerodynamic downforce, load transfer under braking,
grip-limited steering, tyre wear and temperature (cold tyres need a lap to switch
on; overheating costs grip), and a genuine wet-weather model where a soaked track
is slower whatever you fit.

**Strategy** — Soft / Medium / Hard plus Intermediates and Wets, mandatory
two-compound rule in races over 20 laps, multi-stop strategies, and a
reaction-light pit stop minigame that decides your stationary time.

**Weather** — per-circuit rain probability based on real climate, evolving
conditions (drizzle, downpour, drying track, rain arriving mid-race), animated
3D rain, spray haze and engineer radio calls for the crossover.

**Racecraft & stewards** — AI follows a computed racing line, defends the inside,
and sets up switchbacks. FIA-style penalties apply to everyone: escalating track
limits (3 warnings → 5s → 10s → drive-through), collision fault, and
disqualification for skipping the mandatory pit stop.

**Race Engineer** — tyre, weather, pit-stop and rival calls based on the race as it is,
most important first, one at a time. On, text only, or off. See `docs/RACE_ENGINEER.md`.

**Driver Career** — race under your own name over many seasons. Reputation is judged
against what your car should do, teams set objectives, and better teams make offers.
Runs on the same championship as Season mode, in its own save. See `docs/CAREER_MODE.md`.

**Driving Coach** — records every clean lap, compares it with your best at that
circuit, and shows the three corners that cost you most, why, and what to try next.
With a ghost of your best lap in practice and qualifying. See `docs/DRIVING_COACH.md`.

**Screens** — one design system for every screen, career first on the home page,
and full keyboard, controller and touch support. See `docs/DESIGN_SYSTEM.md`.

**Visuals** — physically based materials, wet roads with spray, floodlit nights and
a colour grade for each kind of light. See `docs/VISUALS.md`.

**Presentation** — broadcast-style timing tower with live tyre compounds and
in-pit tags, sector timing with purple/green/yellow splits, live delta, DRS
indicator, podium celebrations, and persistent lap records per circuit.

---

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Throttle |
| `S` / `↓` | Brake (and reverse from a standstill) |
| `A` `D` / `←` `→` | Steer |
| `C` | Cycle camera — chase / cockpit / T-cam / TV |
| `V` | Look behind (hold) |
| `P` | Pit this lap (any session) |
| `Space` | Pit stop reaction lights |
| `M` | Minimap zoom — full circuit / 2× / 3.5× |
| `N` | Mute / unmute |
| `R` | Reset to track |
| `Esc` | Pause |

---

## Running locally

No build step — just serve the folder:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

Opening `index.html` directly via `file://` also works, but browsers cache
aggressively there. The build number shown on the main menu tells you which
version you're actually running — if it looks stale, hard-refresh with
`Cmd/Ctrl + Shift + R`.

## Background music

The game looks for `music.mp3` in the project root and plays it quietly in the
background. If the file is missing it falls back to an original procedural
loop, so the game works fine without it.

## Time Trial

Alone against the clock on any circuit: your ghost, a live delta, a leaderboard
on your device, dry, damp or wet. Details in `docs/TIME_TRIAL.md`.

## Scenarios

Ten short races with one job to do: defend, attack, survive the rain, time a pit
stop. Bonus stars, badges, best results on your device. Details in
`docs/SCENARIOS.md`.

## Race replay

Every race is recorded on your device. Watch it back from the results or from
Records: five cameras, any driver, 0.5x to 4x, and a list of
highlights to jump to. Details in `docs/REPLAY.md`.

## Tech notes

- **Three.js r128** with a post-processing pipeline (bloom, speed blur),
  ACES filmic tone mapping and image-based lighting. Served from `vendor/three`
  (MIT licence), so the game needs no other site to run.
- **Procedural everything** — track meshes, car models, textures, sky and all
  audio are generated at runtime. No downloaded art assets.
- **Adaptive quality** — pixel ratio steps down, then bloom if the
  frame rate drops, so it holds 60fps on modest hardware.
- **Web Audio** — engine note synthesised from a harmonic stack with
  downshift barks, tyre scrub, kerb rumble and doppler overtakes.

Track centreline data: [TUM racetrack database](https://github.com/TUMFTM/racetrack-database)
and OpenStreetMap contributors.

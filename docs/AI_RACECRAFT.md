# AI racecraft layer (OUTLAP 2.2, BUILD 143)

A decision layer on top of the existing `AIDriver` (ai.js). No second controller,
no change to `CarPhysics`: the AI still outputs only throttle / brake / steer.

## What the inspection found (BUILD 142)
| Area | Before | Problem |
|---|---|---|
| Attack | one implicit block: range + closing speed, then drive to a side | never checks there is ROOM on that side, nor other cars in it; side fixed even if the door shuts |
| "Inside" | sign of the curvature 35 m ahead | on a straight that is noise, not the coming corner: dives and covers could pick the wrong side |
| Defence | re-decided every frame | could move more than once per straight |
| Character | one number (aggression, hash of the id) | drivers feel alike |
| Randomness | `Math.random()` | a race cannot be replayed |
| Start | all cars at full throttle on the same tick | launch spread 0.02 m/s across 22 cars: a robot grid |
| Rejoin | straight back to the racing line | no look for traffic |
| Blue flag | side re-picked every frame | can swap sides in front of the leader |

## Structure
- `personality.js` - DATA: attributes, archetypes, who gets which, seeded random. Loaded before ai.js, which falls back to neutral without it.
- `ai.js` - DECISIONS: reads the attributes; owns the state machine.
- `main.js` - sets the race seed, calls `onLightsOut()`, lets tyre management shift a planned stop.
- Start reactions are in `AI_START` (ai.js). They average ~0.04 s (BUILD 147), so the field gets off the line about as well as in the live game.

## Attributes (all 0..1, 0.5 = neutral)
| Attribute | 0 | 1 | Used for |
|---|---|---|---|
| aggression | waits | attacks early, lunges | attack range, evidence needed, lunge chance, counter-attack |
| defending | leaves the door open | covers early and nearly always | when and how often it covers the inside |
| patience | goes at once | sets the move up | time spent in SETUP, pause after a failed move |
| risk | needs a clear gap | takes half a chance | evidence needed, lunge depth, outside line, wet and wall caution |
| consistency | ragged | metronome | lap variation, mistakes, start reactions |
| tyres | uses them up | nurses them | worn-tyre caution in fights, lift on hot tyres, later planned stop |

Archetypes add two quirks: `pounce` (Opportunist: a target in trouble needs far less
evidence) and `wild` (Unpredictable: chance per opportunity of a higher-risk call).

Archetypes are dealt evenly over the grid by a hash of the driver id. **They are game
design, not a statement about any real person.**

## Overtake states
`LINE -> SETUP -> ATTACK -> COMMIT -> SIDE -> CLEAR -> LINE`, with `ABORT` from ATTACK / COMMIT.
- **SETUP** opportunity seen; both sides are scored 10x a second.
- **ATTACK** a side is chosen and held. One switch at most, only early and only if the door shuts.
- **COMMIT** close enough and braking zone near; late-braking lunge possible.
- **SIDE** overlap: room is given (existing side guard).
- **CLEAR** ahead, but holds its side until a car length clear, then returns to the line.
- **ABORT** tucks in, cools down; may become a switchback if the other car took a tight inside line.

Score = can it get alongside before braking + room on that side + inside/outside +
tyres - wet - no run-off - traffic. A side with no room or a car in it is impossible.

## Defence
One move per straight, to the inside of the actual next corner, decided once and held.
Never onto a side the attacker already occupies, never under blue flags or neutralisation.

## Seeded randomness
Each driver has its own generator from (race seed, driver id). `?aiseed=123` forces a seed.

## Changed while building
- A committed inside move may finish under braking. The old code made an attacker brake to stay behind even when it was a car's width to the side.
- The outside car may concede a corner (`_cede`); never in opening-lap traffic, never below 85% of its plan.
- Covering happens late on the straight. Early covering made the defender EASIER to pass (24/40 against 15/40).
- Boxed-in cars back off only for a car AHEAD. It was mutual, and could lock side-by-side rows at 37 km/h.

## Tuning (`AI_RC` in ai.js)
`need` lower = more moves · `pull` seconds before braking a move starts · `range` how far back · `cool` pause after a failed move · `coverWhen`, `cover`, `coverLane` defending. Characters: the table in personality.js.

## Known limits
- Tyre wear depends on distance, so tyre management changes decisions and pit timing, not wear.
- Many moves are still abandoned before braking.
- The Defender covers more, but is not proven harder to pass.

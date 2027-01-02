# Time Trial and ghost racing (2.2, BUILD 155)

Home, **Time Trial**, pick a circuit, **Start**. Alone on the track against your own best lap.

| File | What it does |
|---|---|
| `timetrial.js` | The rules (does a lap count?) and the record book. No page, no three.js. Tests: `node tests/timetrial_test.js` |
| `trialui.js` | Setup, the extra lines in the timing panel, your laps, the leaderboard |
| `main.js`, "Time Trial" | Starts a session, feeds the judge, records the ghost |

## Decisions

1. **No second clock.** A Time Trial is a practice session with its own rules on top. Lap time, sectors, live delta and the track-limits call are the game's own code.
2. **The ghost is a recording, not a second car.** The race replay's recorder stores place, rotation and speed 20 times a second. Nothing is simulated, and it can't touch you.
3. **Same conditions every lap.** Weather is fixed. Tyres start each run warm and never wear: softs in the dry, inters in the damp, full wets in the wet.
4. **Like against like.** Bests and ghosts are kept per circuit, car, conditions and kind of start.
5. **Its own book.** Nothing goes into lap records, career, season or points.

## Starts

- **Rolling:** you begin at speed on a straight 350 to 930 m before the line. The clock starts at the line.
- **Standing:** pole position and the lights. The clock starts when they go out. That lap counts as a standing one; the laps after it are flying laps.
- **R** or **P** (Restart on a phone): back to the start at once, repaired.

## When a lap doesn't count

| Reason | Rule |
|---|---|
| Track limits | The game's own: all wheels over the line for 0.75 s at speed |
| Cut the track | Off the road, and 6 m further round the lap than you drove |
| Wrong way | 12 m back from the furthest point you reached. A spin alone is fine |
| Missed part of the track | 24 checkpoints a lap, in order |
| Crash, pit lane, autopilot, car put back | As they happen |

You're told at once, the time is struck through, and the reason stays up until the next lap.

## Delta and sectors

- Against your personal best, or your last lap if that's your ghost. Green ahead, red behind, white within 0.05 s.
- Sector colours: purple beats your best ever, green your best today, yellow neither.
- A slower lap never replaces your best. Its sectors can still be your best ones: the setup screen adds them up to the lap you could do.

## Saving

- `outlap_trial` (localStorage): name, setup, bests and the leaderboard. Up to 60 lines a circuit, one for each name, car, conditions and start.
- `outlap_trial_ghosts` (IndexedDB; beta `_beta`): about 70 KB per best. Up to 300.
- Damaged lines are dropped, the rest kept. A newer version's file is left alone. Storage full: the lap counts, and you're told it wasn't saved.
- Every entry already has an id, version, build, input (keyboard, touch, pad), aids and whole milliseconds, so an online board could use it. There is no server and no online ranking.

## Measured

| What | Result |
|---|---|
| A clean lap counts | 24 of 24 circuits in the dry, 5 wet, 5 damp |
| First rolling lap against the second | within 0.3 s in the dry |
| Ghost against the real lap | within 0.1 cm and 0.1 degrees all the way round |
| Phone layout, Chrome on an M1 | 55 fps |

## Known limits

- The leaderboard is on this device only.
- Cars differ, as they do in a race. Choose the same car to compare drivers.
- These laps also feed the Driving Coach. A best lap here becomes your reference in practice for that tyre.
- Lap times move in steps of 1/120 s (0.008 s), as everywhere in the game.
- The ghost carries your car's shape in blue, whatever car you chose.
- Name and car come from the setup screen, not from your career.

# Race replay and highlights (2.2, BUILD 154)

Every race is recorded. After the flag: **Watch replay** on the results, or later from **Records and statistics, Replays**.

| File | What it does |
|---|---|
| `replay.js` | Recorder, player, highlight finder, saving. No page, no three.js. Tests: `node tests/replay_test.js` |
| `replayui.js` | The viewer, the Replays list, the button on the results |
| `main.js`, "race replay" | Hands the recorder the cars; puts recorded poses back into the cars; cameras |

## Decisions

1. **No second simulation.** The race draws cars from their pose. A replay writes recorded poses into the same car objects, so tyres, wings, lights, spray, rain, night and the cameras are the race's own code. Physics, AI and race control don't run.
2. **Few snapshots, good curves.** 10 a second, 20 bytes a car. Between two snapshots each car follows a curve through both places, leaving and arriving in the direction and at the speed it really had.
3. **Highlights are worked out afterwards, from the recording.** The race pays nothing for them, and they can only say what was recorded.
4. **IndexedDB, not localStorage.** A small card per replay for the list; the recording is read only when you open it. Name: `outlap_replays` (beta: `outlap_replays_beta`).
5. **Recording only reads.** It never writes to a car, a result, points, a career or a save.

## Recording

- Per car: place, race distance (exact, not the 1.6 m steps the tower uses), heading, speed, steering, pedals, tyre, DRS, pits, stopped, out, finished, off the road, facing backwards, wing damage. Per snapshot: wetness, rain, race control, safety car.
- As it happens: contact between cars (over 7 m/s closing) and hits on the barrier.
- It goes on after you finish, until the field is home.
- **Limits:** 16 MB in memory (Light: 7 MB). A race that reaches it loses every other old snapshot, one piece at a time, and goes on at half the rate. A 90-minute race: 12.7 MB kept.
- Setting: Settings, Graphics and controls, **Replays On / Light / Off**. Light is 5 snapshots a second, and the default on phones.
- Kept: the newest 10 up to 80 MB (phones: 6, 35 MB). Storage full: the oldest makes room. No room at all: you're told, and can still watch until the next race.

## Highlights

| Event | Counts only if |
|---|---|
| Overtake | Both on track and racing, neither in the pits or 8 s out of them, neither retired or finished, no safety car. Still ahead 3 s later and clear by half a car. Straight back again: neither counts |
| New leader | Held 3 s, with the reason: start, pit stop, retirement |
| Battle | Under 0.6 s apart for 12 s or more, after lap 1. Takes you to the closest moment |
| Contact, crash | One per coming-together. A scrape along the wall doesn't count |
| Spin | Facing backwards for 0.35 s or more while moving |
| Pit stop, drive-through | With the tyres that went on |
| Safety car, VSC, red flag, restart | From race control |
| To the line | Under 0.4 s apart at the flag (1 s for the podium or you) |
| Finish, podium | Only if recorded. A race ended early has none |

The first 20 s are one event, "The start". **Highlights** shows the best 24, yours first. **All events** shows everything.

## Viewer

- Keys: Space play, left and right 5 s, N and P next and previous event, C camera, Home start, Esc back.
- Cameras: Broadcast, Trackside, Chase, Onboard, Cockpit. Trackside has 19 to 41 places a circuit, inside the barrier, and only cuts to one with a clear view along the road. That covers 91 to 99% of each lap; elsewhere it shows Broadcast.
- Engine sound of the car you follow at 1x and 0.5x. No engineer radio.

## Measured

| What | Result |
|---|---|
| Recorded place against the real one, 7 full races | average under 0.1 cm, 99% within 0.3 cm |
| Overtakes checked against a separate log, 7 races | all true after the fixes |
| Cost to the race | 0.3% of the physics work, about 0.01 ms a frame |
| Race fps, before and with recording (M1, Chrome, high) | dry 60.7 and 60.7, heavy rain 52.3 and 52.7, full grid 60.7 and 60.7 |
| Replay fps, wet night race | 60.7 at 1x and at 4x |
| Opened and closed 8 times | same geometry and texture counts |
| 4 to 5 laps, 22 laps | 1.6 to 2.8 MB, 8.5 MB |

## Known limits

- Races only, not practice or qualifying.
- A race resumed from a save is recorded from where you picked it up. The viewer says so.
- After "End race now" or a retirement the rest is a projection, so the replay stops there.
- Sparks, tyre smoke and the pit crew's moves aren't recorded. Spray and dust are drawn fresh, so they differ a little each time.
- Steering wheel and hands only in your own car's cockpit.
- If a circuit is rebuilt in a later version, its old replays say they no longer fit.
- Replays stay on this device. No video export.

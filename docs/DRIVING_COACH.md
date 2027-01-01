# Driving Coach (2.2, BUILD 145)

Records your laps, compares each clean one with your best, and says where the time went and what to change.

| File | Job |
|---|---|
| `coach.js` | Recorder, comparison, advice, saving, ghost position. Pure logic: no page, no 3D. |
| `coachui.js` | Driving Analysis screen, one-line tip after a lap, ghost car. Displays only. |
| `main.js` | About 60 lines (search `HAS_COACH`): feeds the car's numbers in, says when a lap ends or can't count, opens the screen. |
| `tests/coach_test.js` | `node tests/coach_test.js`. No browser, no randomness. |

Reused, not duplicated: lap clock, sector times, lap-deleted flag, first-lap-off-the-grid flag, line crossing, track distance, tyre / temperature / wet grip figures.

## Interface

```
COACH.start(track, id)      new session          COACH.feed(...)     every physics step
COACH.spoil(reason)         lap can't count      COACH.lap({...})    over the line
COACH.laps / .bad / .history() / .refs()         COACH.ghostRef() / .ghostAt()
```

## Telemetry

One sample every ~5 m of lap (Barcelona: 927), interpolated to the exact mark, so frame rate and speed don't matter. Buffers are allocated once per lap; `feed` allocates nothing.

| Channel | Meaning | Saved as |
|---|---|---|
| `t` | seconds since the line | 0.1 ms steps, 2 bytes |
| `v` | speed, m/s | 0.01 m/s, 2 bytes |
| `thr` `brk` `str` | throttle, brake, steering | 1 byte each |
| `lat` | metres from the centre line, + = right | 0.1 m, 1 byte |
| `g` | grip now, as a share of a perfect dry car (tyre wear, temperature, wet, car, damage) | 1 byte |
| `wet` | track wetness | 1 byte |
| `flags` | DRS, slipstream, car close ahead, contact or yellow, off track | 1 byte |

World position isn't stored: distance + `lat` gives it back (that's how the ghost is placed).
Per lap: time, sectors, tyre, team, driving aids, mode, tyre state, average grip and wetness, date.

Kept in memory: 12 laps a session (never dropping the best). 

### Laps that don't count

Deleted lap · track limits · pit lap · safety car, VSC or red flag · autopilot · crash · car recovered or reset (R) · race resumed mid-lap · first lap off the grid (crosses the line under 60% of flying speed). They are never a reference and never in the history. The screen lists them with the reason.

## Analysis

1. **Corners.** Bends come from the track's curvature (the rule that places the kerbs). Close neighbours become one section. Turn numbers come from a hand-made table; a bend not in it is named by place ("Left-hander at 1.71 km").
2. **Reference.** Fastest saved lap in like conditions, else the one closest on grip.
   - *Like for like:* under 1.5% grip difference, same tyre, team and aids.
   - *Adjusted:* something differs. Compared, and the screen says what.
   - *Refused:* slicks vs inters vs wets, wetness over 0.25 apart, or grip over 10% apart. Lap and sector gaps still shown.
3. **Zones.** The lap is cut once per corner, just before the next braking point, so a poor exit is charged to the corner that caused it. Zone losses add up to the lap gap.
4. **Grip allowance.** What less grip costs, per corner: a share of `sqrt(ref grip / this grip) - 1`, 1.15 under braking, 0.2 in a corner, plus 1.25 times the corner's downforce share (fast corners lose far more than slow ones). Fitted to one steady driver, 7 laps on ageing tyres, 8 circuits, 633 corners. Typical error 0.05 s a corner. Time gained or lost because only one lap had DRS or a tow is taken out too.
5. **Findings**, each only over a threshold: braking point 7 m, lowest and exit speed 3 km/h, back on throttle (over 60%, averaging 80% for the next 60 m) 10 m, apex line 1 m, coasting 25 m (the trace is sampled every 5 m, so less is noise). On worn tyres, a slower corner with nothing wrong on the pedals or the line is called a mistake only if you used less than 97% of the grip share your best lap used there (the car's physics reports it). In tests, clean laps scored 1.00 to 1.04 and spoilt corners 0.49 to 0.94. Only the part grip doesn't explain counts.
6. **Top three.** Corners that lost 0.04 s or more, biggest first. No visible cause: shown only from 0.10 s, and the card says the cause isn't clear. Contact or yellow flag there: left out and listed.
7. **One tip per corner**, from the strongest finding, with your reference lap's number.

**Measured** = the game's lap clock (lap, sectors). **Estimated** = anything per corner.

## Saving

`outlap_coach:<circuit>` and `outlap_coach_index`. No other key is touched.

`{ v:1, len, n, refs:{ soft:{time, sectors, meta, at, data}, "wet@2":{...} }, hist:[{t,s,c,w,m,d}] }`

- Best lap per tyre (wets also by wetness), at most 4 a circuit; last 40 clean lap times.
- One lap is about 9–21 KB. Limit 700 KB in all; the circuit saved longest ago goes first.
- Storage full: makes room from its own saves only, then carries on without saving.
- Broken save: dropped. One unreadable lap: skipped. Newer version's save: never overwritten. Circuit geometry changed: traces dropped, history kept.

## Ghost

Your best lap for these conditions as a see-through car, in practice and qualifying. 2 draw calls, no shadow, no collisions, fades out when it's on top of you. **G** or the GHOST button turns it off. Not in races.

## Known limits

- Turn numbers were matched by hand from general knowledge of the circuits, not checked against official maps. Madrid has none, and Jeddah, Miami, Las Vegas and Abu Dhabi only some.
- Braking points are good to about 3 m.
- The grip allowance is an estimate. A small pedal mistake (under about 0.1 s) on worn tyres can still be missed.
- It compares you with yourself, so it can't teach a line you've never driven.
- Closing the game drops the session's laps; best laps and history stay.
- Analysis opens from the pause and results screens only, not the main menu.

## Later

Compare with an AI lap or the ideal line · best-sectors "perfect lap" · ghost in time-attack races · export / share a ghost · analysis from the main menu · brake and throttle traces.

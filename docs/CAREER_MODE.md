# Driver Career (2.2, BUILD 146)

A career runs over many seasons. It sits on top of Season mode: the championship engine is the same one, run in a second save slot.

| File | Job |
|---|---|
| `career.js` | `CareerManager` and all the rules: reputation, objectives, contracts, milestones, saving, export / import. Pure logic: no page, no 3D. |
| `careerui.js` | Career home, new career, season review and offers, reputation box on the race results. |
| `main.js` | The bridge (search `driver career (2.2`): step in and out of the career, pass each result on, start / resume / finish its seasons. |
| `tests/career_test.js` | `node tests/career_test.js`. No browser, no randomness. |

## Data model

Career save, `outlap_career`:

```
v, id, created, updated, status (active | retired), phase (ready | season | review)
profile    { name, code, number, country }          who you are
contract   { team, seat, length, left, from }       where you drive: seat = a grid seat id such as "ALB"
settings   { difficulty, raceDist }                 this career's own, free play keeps its own
goals      [ up to 3 ids ]
rep, peak                                           reputation in hundredths (3000 = 30.0)
season     { num, index, team, seat, repStart, objectives } | null
history    [ { num, index, team, seat, pos, champ, teamPos, stats, objectives, repStart, repEnd, raceRep, lines } ]
offers     { list, notes } | null
milestones [ { id, season, round, gp, v? } ]
```

- **You and your seat are separate.** `profile` never touches the driver list. In a career session main.js lays your name, code and number over the seat (`Object.create(seat)`); `DRIVERS` is unchanged.
- **Results are stored once**, in Season mode's records. The career points to them by season number and keeps totals only.
- **Titles, wins, podiums, poles, best results, teammate records** are added up on request (`totals()`), not stored a second time.
- **The season in progress is never added up as it goes.** `readSeason` works it out again from the recorded rounds every time. The same round can't count twice.

| Storage key | Holds |
|---|---|
| `outlap_career` / `_bak` | career / the save before it |
| `outlap_career_season` / `_race` | the career's season / race in progress (Season mode's are `f1sim_season` / `f1sim_race`) |
| `outlap_career_archive` | up to 20 finished careers |
| `outlap_career_damaged` | copy of a save that couldn't be read |
| `outlap_seasons` | Past Seasons, shared; career seasons carry a `careerId` |

## Reputation (0 to 100, starts at 30)

Judged against what your car should do **at that circuit**: `carPace` ranks the 11 cars there, and car #3 should finish P5–P6. All numbers are in the `REP` table.

| Each race | |
|---|---|
| Win / podium / points finish (the best one) | +0.50 / +0.30 / +0.10 |
| Each place above or below the car's range | ±0.06, at most +0.72 (12 places) or −0.48 (8 places) |
| Pole | +0.20 |
| Each qualifying place above or below | ±0.03, at most ±0.24 |
| Teammate: race / qualifying | ±0.15 / ±0.05 |
| Each 5 s of penalties | −0.10, at most −0.50 |
| Crash / disqualification | −0.50 / −1.00 |
| Every 5th clean race in a row | +0.30 |
| Every 5th race in a row at or above expectation | +0.50 |

| End of season | |
|---|---|
| Champion / top 3 | +8 / +4 |
| Each championship place above or below the car | ±0.60, at most ±6 |
| Teammate over the season | ±2 |
| Main objective / each other objective | ±3 / ±1.5 |

- Finishing is worth nothing by itself. Doing exactly what the car should, outside the points, is 0.
- Mechanical failure: no change. Skipped qualifying: no change. Race ended early: gains count for the share you drove, losses in full.

## Team expectations

Tier comes from the gap to the quickest car in `TEAM_PACE`: front within 1.0%, midfield within 2.3%, the rest developing. No team is named in the rules. Objectives are in `objectivesFor`, scaled to the calendar length.

- **Front:** championship place (main), wins, podiums
- **Midfield:** championship place (main), points finishes, qualifying
- **Developing:** beat your teammate (main), better second half, points finishes, few races lost

## Contracts

When a contract ends, `makeOffers` decides:

- **Renewal** if you met the main objective, or your reputation is within 10 of what the team looks for. Two seasons if you met it and have the reputation.
- **Other teams** (up to 3) if your reputation reaches theirs (15 for the slowest car to 80 for the quickest) and a seat is free. "Free" is 60% likely, fixed per career and season, so reloading doesn't change it; certain at 10 above.
- **1 to 3 seasons**, longer the further you are above their mark. No outside offers while a contract runs.
- **Always at least one offer.**

**Moving team = taking over a seat.** You replace the lower-rated of the team's two drivers; your old seat goes back to its usual driver. The grid is always the same 22 seats, two a team.

## Saving, damage, upgrades

- Every save is read back. If it fails, the career screen says so and suggests an export.
- Damaged career: the backup is used and you're told. Both damaged: a copy is kept and you can start again. Season mode's keys are never read or written.
- Season file missing: past seasons stay; that season restarts at round 1 with the reputation it began with.
- A loaded or imported save is never trusted: `cleanCareer` / `cleanSeason` build a new object field by field. Points are added up again from the results.
- Newer version's save: left alone, never overwritten.

**Changing the save format:** raise `VER`, add `MIGRATE[old] = save => ({ ...changed, v: old + 1 })`, add a test. `upgrade` runs the steps one at a time and stops if one is missing. Version 1 is the first, so there are no steps yet.

**Export file:** `{ kind:'outlap-career', format:1, exported, check, body:{ career, season, seasons } }`. `check` catches damage and casual edits; it is not security. A race in progress is not included. Import is all or nothing: if any part can't be written, everything goes back as it was. Season numbers already in use are changed.

## Later: real transfers (drivers swapping teams)

Not built. Today a driver's team is read from the shared list in about 25 places. To let AI drivers move:

1. **A line-up per season:** `season.lineup = { ALB:'ferrari', ... }`, saved with the season. Missing = today's list, so old saves work.
2. **One way in:** `rosterFor(season)` returns 22 derived drivers. `startSession`, `restoreRace`, qualifying, standings and past seasons use it, never `DRIVERS`.
3. **A check before use:** 22 different drivers, 11 teams, two each. If it fails, use the standard grid.
4. **Then a transfer market** between seasons, seeded by career id.
5. **Invented drivers** (yours, or rookies) become extra ids with their own skill and wet skill. `profile` is already separate for this.

Do step 2 alone first, with no visible change, and compare season results before and after.

## Known limits

- The driver you replace sits out that season.
- Your car's wet pace uses the seat's wet-skill rating, as in Season mode.
- Reputation ignores the AI level: an easy setting builds it faster.
- Autopilot laps count, and a race can still be restarted from the pause menu.
- Any crash that ends your race counts as yours, even if someone hit you.
- One active career at a time.

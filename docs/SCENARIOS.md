# Scenarios (2.2, BUILD 156)

Home, **Scenarios**, pick one, read the briefing, **Start**. Ten short races with one job to do.

| File | What it does |
|---|---|
| `scenarios.js` | The definitions (data), the objective engine, the saved results. No page, no three.js. Tests: `node tests/scenarios_test.js` |
| `scenarioui.js` | List, briefing, objectives while you drive, results |
| `main.js`, "Scenarios" | Sets the race up from a definition and reports what happens to the objectives |

## Decisions

1. **The normal race, set up differently.** Same cars, AI, tyres, weather, safety car, pit stops and stewards. A mid-race start uses the same rebuild that brings back a saved race.
2. **Your AI level counts.** Scenarios run at the level in Settings, and the qualifying target follows it. The level is kept with your best result.
3. **Fixed seat.** Each scenario has its own driver and car, so the balance is the same for everyone. Your own driver is back when you leave.
4. **Nobody breaks down by chance.** Random failures are off. Crashes are not.
5. **Nothing else is touched.** No points, career, season, lap records or replays. Only its own file, and the driving coach's laps as in every mode.

## The ten

| Scenario | Circuit, car | Start | To complete it | Bonus stars |
|---|---|---|---|---|
| Last-Lap Defence, Medium | Austria, Sainz | 3rd, lap 19 of 20 | Stay 3rd to the flag | Never lose it. No contact or penalties |
| Overtake Challenge, Easy | Monza, Piastri | 9th, lap 17 of 20 | Gain 3 places | Gain 4. No contact or penalties |
| Wet-Weather Survival, Medium | Spa, Gasly | 11th on the grid, 3 laps | Finish, no spins, off the road 3 times at most | 10th. Never off, no contact |
| Comeback Drive, Medium | Bahrain, Russell | Last of 16, 5 laps | Top 10 | 8th. No penalties |
| Pit Strategy, Medium | Austria, Leclerc | 3rd, lap 24 of 30, stop still owed | Stop, top 7 | 5th. No penalties |
| Safety-Car Restart, Medium | Interlagos, Hamilton | 4th behind the safety car, lap 17 of 20 | Podium | 2nd. No contact or penalties |
| Qualifying Sprint, Medium | Silverstone, Norris | 3 flying laps | One clean lap under the target | A tougher target. Do it on the first lap |
| Podium Chase, Hard | Montreal, Verstappen | 5th on the grid, 5 laps | Podium | 2nd. No penalties |
| Hold the Lead, Easy | Monaco, Alonso | 1st, lap 14 of 20 | Lead for 3 minutes | Never lose it. No contact or penalties |
| Rain Gamble, Hard | Zandvoort, Lawson | 6th, lap 13 of 18 | Stop for rain tyres, top 5 | 4th. No spins or penalties |

## Objectives

`finish`, `gain`, `beat`, `laps`, `lap`, `hold`, `pit`, `clean`, and `all` (several as one). Each is open, done or failed, and never changes once decided.

- **hold:** in the place or better. Lose it and you have a few seconds to take it back.
- **clean:** contact is a hit of more than 7 m/s. Off the road is all four wheels over the line for a quarter of a second. A spin is pointing the wrong way while moving.
- Places are the classified ones, so penalties count. Retiring or being disqualified fails a scenario, whatever was already done.
- A scenario ends at the flag, or as soon as everything is decided.

## Stars

One for completing it, one for each bonus earned while completing it. Bonuses add up over several tries. Completing gives a badge; stars give a rank (Rookie to Complete). Nothing is locked.

Saved in `outlap_scenarios` on this device. A damaged file is kept aside as `outlap_scenarios_damaged`. A file from a newer version is never written over.

## Balance

Played by a test driver as fast as the AI around it, one that passes on the straights. Pro 44%, final settings unless noted.

| Scenario | Completed |
|---|---|
| Last-Lap Defence | 11 of 16 |
| Overtake Challenge | 5 of 6 |
| Wet-Weather Survival | 4 of 4 |
| Comeback Drive | 5 of 5 |
| Pit Strategy | 3 of 3 stopping at once, 0 of 1 waiting three laps |
| Safety-Car Restart | 6 of 6 |
| Qualifying Sprint | 1 of 1 |
| Podium Chase | 3 of 6 |
| Hold the Lead | 5 of 5 |
| Rain Gamble | 4 of 4 stopping at the end of lap 15, 0 of 2 later |

A test driver never spins on its own, so Wet-Weather Survival and every "clean" bonus are harder for a person than this shows.

## Adding one

Add an entry to `DEFS` in `scenarios.js`. `SCEN.check()` says what is wrong with it, and the tests run it on every entry. Then play it a few times.

## Limits

- No replay of a scenario.
- Leaving from the pause menu does not count as an attempt.
- If the perfect lap at Silverstone changes (car or track work), `ref` in Qualifying Sprint has to be measured again.

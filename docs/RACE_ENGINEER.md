# Race Engineer (2.2, BUILD 149)

Tells you what the game already knows: tyres, weather, gaps, pit stops, safety cars, the championship. Races only.

| File | Job |
|---|---|
| `engineer.js` | The rules, the strategy advice, the message list, the radio queue. Pure logic: no page, no sound, no randomness, no network. |
| `main.js` | `engineerSnap()` collects the facts twice a second. `engineerEst()` works out pit-stop numbers once a lap. `engineerPump()` puts calls on screen and on the radio. |
| `audio.js` | Unchanged player. New: `radioBusy()`, so calls don't overlap. |
| `racecontrol.js` | Its calls now go through the same queue. |
| `tests/engineer_test.js` | `node tests/engineer_test.js` |

## Settings

ENGINEER button (main menu and pause menu): **On** (text and voice), **Text only**, **Off** (only race control's orders, as text). Before this build "Off" only muted the voice, so an old "Off" setting becomes "Text only". Radio volume and sound switches work as before.

## The radio queue

Every radio call goes through one queue, the game's older calls too.

| Priority | Label | What | Waits for |
|---|---|---|---|
| 1 | RACE CONTROL | safety car, VSC, red flag, penalties, give the place back | the current call to finish |
| 2 | STRATEGY | pit stops, tyres | 1.5 s of silence |
| 3 | WEATHER | rain, drying | 2 s |
| 4 | RACE | positions, rivals, championship | 14 s since the last call |
| 5 | | good lap, last lap | 25 s |

- Nothing is cut off, not even for a safety car: it goes next.
- A call that has waited too long is dropped (3 to 30 s, by type). A newer version replaces the old one.
- The same words aren't repeated within 45 s. Each call also has its own cooldown, in seconds or laps (`CAT`).
- At most 6 calls wait. Race control is never the one pushed out.

## Strategy advice

Once a lap, between 45% of a lap and 450 m before the pit entry. `strategy()` returns **box**, **stay** or **extend**, in this order:

1. Puncture: box.
2. Wrong tyres for the track about a lap from now: box.
3. Stop still owed, 3 laps or fewer left: box.
4. Safety car or VSC: box if a stop is owed (after 20% of the race) or if it pays. Otherwise stay.
5. Planned stop due: box. Extend if tyres are above 55%, or if rain is due within 7 laps (one stop, not two).
6. Tyres gone: box if a stop pays, else stay and manage.

**Does a stop pay?** `net = time won back on fresh tyres − pit-lane time − traffic`

- Tyres: `stopGain`, from the game's own grip and wear numbers. The best stop lap comes from the AI's planner (`planStops`).
- Pit lane: `projPitLoss`, x0.5 under a safety car, x0.65 under a VSC, plus 2.6 s for the stop and any repairs.
- Traffic: 8 s plus 2 s for each place lost, 24 s at most.

**How sure is it?** Doubt = 3 s + 25% of the average of gain and cost. If `net` is smaller than that, the call says "Close call". Numbers are given as "about".

### Checked against real races

Six pairs of simulated races: same start, one with a stop on lap 6 or 8, one without.

| Circuit | Places lost | Predicted net | What happened |
|---|---|---|---|
| Austria 1 | 4 | −20 s | −26 s |
| Austria 2 | 6 | −24 s | −27 s |
| Austria 3 | 5 | −22 s | −24 s |
| Austria 4 | 8 | −27 s | −11 s |
| Bahrain | 3 | −15 s | −16 s |
| Monaco | 7 | −23 s | −26 s |

Right call (don't stop) in all six. The size was inside the stated doubt (about 8 s) in five; Austria 4 was 16 s out, because that car passed the traffic more easily. The traffic figure was fitted to these same races, so this shows it fits, not that it will always be this close. No pair tested a stop that pays.

## Messages

| Id | When |
|---|---|
| `e_box`, `e_box_close` | planned stop due, or tyres gone and a stop pays / too close to say |
| `e_inter`, `e_wet`, `e_slick` | those tyres will be right about a lap from now |
| `e_owe` | compulsory stop not made, 3 laps or fewer left |
| `e_puncture` | puncture |
| `box_cheap`, `e_stay_sc` | 3 s into a safety car or VSC: worth stopping / not |
| `e_stay_worn` | tyres gone, a stop doesn't pay |
| `e_extend`, `e_extend_rain` | stop due but tyres good / rain close |
| `e_window` | 2 laps before the best stop lap |
| `e_change` | another tyre is over 2 s quicker than the one you planned |
| `e_undercut` | car ahead 0.4–2.8 s, hasn't stopped, and one lap on fresh tyres is worth more than the gap |
| `e_overcut`, `cover_ahead`, `cover_behind` | a car you're racing pits: go long if your tyres are good, else cover |
| `e_deg1`, `e_deg2` | tyre life below 55% / 32% |
| `e_hot` | above 0.98 (softs 0.92) for 5 s |
| `e_cold` | below 0.45 as the race goes green |
| `e_rain`, `e_drying`, `e_heavier` | tyre change due within 3.5 laps |
| `e_pass` | place gained on track and held 3 s |
| `e_chase` | car behind at 1.2–4 s, gaining 0.3 s a lap or more |
| `e_attack`, `e_defend` | within 1.3 / 1.1 s for 5 s, with a reason: fresher tyres or DRS |
| `e_mate` | teammate within 1.2 s for 8 s |
| `e_lap1`, `e_out`, `e_best`, `e_last` | end of lap one, out of the pits, your best lap, last lap |
| `e_champ_up`, `e_champ_dn`, `e_title` | closing laps of a season race: what this finish would mean |

The older calls (safety car, VSC, restarts, penalties, lunges, title rival) keep their triggers. Thresholds are in `CFG`, cooldowns and spoken lines in `CAT`.

## Voice

New lines are fixed words, so they can be recorded; names and numbers are in the text. Until they're recorded, your device's own voice reads them. To record all lines in one voice, double-click `tools/Make Engineer Voice.command` on a Mac. It uses the Mac's built-in voice and commits the files. No real team radio is used.

## Known limits

- Races only. Silent in practice and qualifying.
- The rain forecast is the game's real plan for the weather, so it's more reliable than a real one.
- Traffic is one simple rule, measured with computer drivers. If you pass quickly, a stop pays better than it says.
- It doesn't know your fuel, engine or driving style: the game doesn't model them.
- Fresh-tyre advice doesn't count tyre sets. There's no limit in the game.

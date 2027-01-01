# QA report: Outlap 2.2 beta (BUILD 152, backlog updated for 153)

1 January 2027. Compared with the live game, BUILD 141 (`v2.1-baseline`).

## 1. Summary

**Good to go to the beta. Not yet to the live game.** Three things stand between the beta and launch: a check on a real iPhone and Android phone, a decision on beta careers (they don't move to the live game by themselves), and your own play test.

- No P0 bugs. No data loss found.
- 4 P1 bugs found, 4 fixed. 3 of the 4 are in the live game too.
- 1 P2 bug fixed on the way. 4 P2 and 9 P3 were left; section 7 says where each stands.
- Same speed as the live game in every scene, and a memory leak in the live game is gone.

How things were tested. Every line in this report uses one of these:

| Tag | Means |
|---|---|
| **Read** | Read the code. Weakest proof. |
| **Auto** | The real game code run by a script, no screen |
| **Browser** | In real Chrome on your M1 Mac, or real Firefox 155 in a test machine |
| **Played** | Driven in real time in Chrome, by a small bot pressing the real arrow keys |

Nobody human has played this build yet. P1-1 and P1-2 were found in that Chrome race and fixed after it, so those two fixes are proven by script (Auto), not replayed on screen.

## 2. Feature matrix

| Area | Result | How | What was done |
|---|---|---|---|
| Practice | Pass | Played, Auto | 2 laps in the rain, all 4 cameras |
| Qualifying | Pass, P3s | Played, Auto | Full session, P13 of 22 |
| Grand Prix | Pass after fix | Played, Auto | 5 laps in real time; 26 more races by script, all 24 circuits |
| Race starts | Pass | Played, Auto | Right grid order in every race |
| AI overtaking, defending | Pass | Auto | 17 to 96 passes a race, no car stuck or jumping |
| Safety car, VSC, red flag | Pass | Auto | Came up by chance in the races, plus forced tests |
| Pit stops | Pass | Played, Auto | One by keyboard; up to 56 a race by script |
| Wet racing | Pass after fix | Auto, Browser | Wet, rain arriving, drying |
| Classification, points | Pass after fix | Played, Auto | 22 classified, 101 points, every race |
| Season | Pass | Auto | Season to the end, titles, past seasons |
| Career | Pass | Played, Auto | New career to round 2 by mouse and keys; full seasons, offers, contracts and history by script |
| Save, refresh, restart | Pass | Browser, Auto | Practice, qualifying, grid, mid-race, tab killed |
| Career export and import | Pass | Auto | Not tried through the real file window |
| Damaged saves | Pass after fix | Auto | 171 starts, 9 kinds of damage in each save file |
| Storage full or blocked | Pass | Auto | Race finishes, you are told it wasn't saved |
| Save systems kept apart | Pass | Auto | Season, career and beta never touch each other |
| Live saves opened in 2.2 | Pass | Auto | A mid-race save resumes at the same spot |
| Driving Coach | Pass after fix | Auto, Played | 137 statements checked on 7 circuits, 0 untrue |
| Race Engineer | Pass after fix | Auto, Played | 397 checks in 9 races, 0 untrue |
| Undercut advice | Partly | Auto | Did not come up in these races. Only its own unit tests |
| Engineer voice | Partly | Auto | Right clip at the right time. Nobody has listened |
| Graphics, all states | Pass | Browser | Day, night, rain, full grid, garage, cockpit, TV |
| Chrome, computer | Pass | Played | No errors in the whole session |
| Firefox 155, computer | Pass | Browser | Keys, rain, night, save and reload. Speed not measured |
| Phone and tablet layout | Pass, P3 | Browser | 5 sizes, touch with two fingers, in desktop Chrome |
| Real Android phone | **Not tested** | | |
| Real iPhone, Safari | **Not tested** | | Safari's engine couldn't run here |
| Tilt steering | **Not tested** | | Needs a real phone |
| Game controller | **Not tested** | Auto only | No controller plugged in |
| Reduced motion | Pass | Browser | Firefox |

Test totals on BUILD 152: 65 of 66 game tests passed. The other, `quali_rain_test`, fails at random about 1 time in 6, on the old code too. Unit tests: career 93, coach 77, engineer 122, all pass.

## 3. Bugs fixed in BUILD 152

**P1-1. Last car never gets to finish.** Also live.
Do this: be last in a race and let everyone else take the flag. It said "RACE OVER, ALL OTHERS OUT", stopped after 3 seconds, and scored you a lap down even if you were on the lead lap.
Now you drive to the line. A parked car is stopped after 200 seconds.

**P1-2. Radio sent you after a car 12 places ahead.** Also live.
Do this: start a season race from mid-grid. On lap 1 it said "PIA 1.0s ahead, DRS range, go get him". PIA was leading, you were 13th, and DRS was off.
Now it speaks only about the next car, and names DRS only when it's on. Untrue calls: live 5 of 14, new 0 of 11.

**P1-3. Coach said things that weren't so.** 2.2 only.
Do this: 6 laps on one set of softs at Monza.
- It could say "You braked -1 m later".
- It could say "You rolled for 15 m more" when it was 1 m.
- It told you to carry more speed in corners that were slower only because of worn tyres. On laps with no mistake: 9 such cards in 8 laps before, 2 in 14 now.

**P1-4. One kind of damaged settings file stopped the game starting.** Also live.
Do this: set `outlap_race_prefs`, `outlap_gfx` or `outlap_audio` to `null` in the browser's storage and reload. Very rare, but there was no way out of it for a player.

**P2-1. Autopilot stayed on slicks in heavy rain.** Also live.
Do this: autopilot on (T), rain arriving fast. Same race, old and new: Silverstone 21st to 1st, Austria 14th to 7th.

## 4. Speed and memory

M1 Mac, Chrome, 2880 pixels wide, 22 cars. Old and new took turns in the same tab, so the Mac treats both alike.

| Scene | Live 141 fps | New 152 fps |
|---|---|---|
| Day, high | 55.7 | 59.0 |
| Heavy rain, high | 60.7 | 60.7 |
| Full grid, high | 60.7 | 60.7 |
| Night, high * | 46.7 | 46.7 |
| Monaco, high * | 40.3 | 40.0 |
| Cockpit, high * | 35 | 38 |
| Day, low | 59.3 | 59.0 |
| Heavy rain, low * | 35.7 | 39.7 |

\* Taken while the Mac had slowed its own graphics down. Compare across the row, not down the column. Rain and grid also read about 36 and 31 for both versions during that spell.

- Full race played: **60.0 fps** over 29,615 frames. The slowest 1% took 19 ms.
- The game's own work: about 5 ms a frame in both.
- Draw calls: day 530 to 485, rain 489 to 487. Triangles: day 218k to 328k, rain 481k to 629k.
- One picture in heavy rain on high costs more than before: 13.8 to 21.8 ms in this test, 13.3 to 15.6 in the last one. Your Mac copes. A weaker computer has less room.
- Memory, 9 sessions on 4 circuits: the new build returns to the same numbers. The live game keeps about 8 more textures every time round.
- High and low were each forced and measured. The steps in between are picked by Auto and were not measured one by one.

## 5. Pictures

![Game states](qa/states.jpg)

![Firefox 155](qa/firefox.jpg)

The results picture is from before P1-1 was fixed: it shows the wrong "+1 lap".

## 6. Files that need tidying

| File | Lines | Why |
|---|---|---|
| `main.js` | 7,810 | Everything meets here: screens, pits, weather, season, radio. Split pits, weather and strategy, season and saves, and HUD first |
| `trackbuilder.js` | 2,728 | Track shape and scenery in one file |
| `ai.js` | 1,454 | Works well. Split racecraft from line following before adding more |
| `index.html` | 1,116 | Old styles still sit beside `ui.css` |

Old and new radio calls also live in two places (`main.js` and `engineer.js`). That's how P1-2 was missed.

## 7. Backlog after BUILD 153

| # | Was | Bug | Now |
|---|---|---|---|
| 1 | P2 | Careers made in the beta stay in the beta | **Open.** Copy over at launch |
| 2 | P2 | "Loading 3D engine…" forever when 3D can't start | Fixed. three.js now ships with the game (`vendor/three`), and a message with **Try again** says what's wrong |
| 3 | P2 | Heavy rain needs a stronger graphics chip | Fixed in part. The rain was not the cause: cars, shadows and trees were. Scenery hidden by the fog and tree shadows with no sun are no longer drawn. Spa in the wet: 22.9 to 19.9 ms, half the triangles. At most 0.05% of the picture's pixels change. Weaker computer still to try |
| 4 | P2 | Coach on worn tyres | Fixed. It now reads how much of the tyres' grip you used, and compares that with your best lap. Mistakes under about 0.1 s can still be missed |
| 5 | P3 | Lap out of the pits counted in qualifying | Fixed |
| 6 | P3 | "Tyre at the stop" in qualifying | Fixed. Box in qualifying and you get the same tyre fresh, or pick with 1 to 5 |
| 7 | P3 | Last session's numbers behind the tyre screen | Fixed |
| 8 | P3 | Title rival before anyone has points | Fixed |
| 9 | P3 | "Closing, 23.3 a lap" | Fixed. Over 4 s a lap it says he's much quicker |
| 10 | P3 | "Save and go" covered a row on phones | Fixed |
| 11 | P3 | "Laps done" on two lines | Fixed |
| 12 | P3 | Pinch zoom blocked | Kept on purpose: zooming by accident while steering is worse |
| 13 | P3 | Leftovers | Removed: one setting, three styles, three downloaded files |

Two tests fail at random, on old builds too: `quali_rain_test` (tolerance too tight) and `boxcall_test` (when the random weather starts wet, autopilot calls the stop before the test does).

Storage is fine for now: about 3 KB a round, so dozens of seasons fit. The beta and live game share the same 5 MB.

## 8. Recommendation

**Push it to the beta. Hold the live launch until these are done:**

1. iPhone in Safari and an Android phone in Chrome, 10 minutes each: start a race, tilt and touch steering, rain, lock the screen and come back, close the tab and resume.
2. Play one career weekend yourself with sound on. Listen to the engineer, and see if the coach matches how the lap felt.
3. Copy the beta career over (backlog item 1).

Nice to have: a controller, Firefox and Safari on your Mac, and a weaker laptop in heavy rain.

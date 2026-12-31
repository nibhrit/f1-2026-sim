# OUTLAP design system and screens (2.2, BUILD 150)

Styles live in `ui.css`, loaded after the inline styles in `index.html`. The home
screen is `homeui.js`. No framework, no new library, no new font: Titillium Web
was already loaded for the race display and is now used everywhere.

## Colour

| Name | Value | Means |
|---|---|---|
| `--hot` | `#ff6a1f` | The next thing to do. One main button per screen |
| `--text` (white) | `#f3f5f7` | Text, and *you*: your row, your choice, the selected option |
| `--text-2`, `--text-3` | `#b4bdc9`, `#8b96a5` | Supporting text, faint notes |
| `--bg`, `--surface`, `-2`, `-3` | `#090b0e` to `#28303b` | Page, panel, button, hover |
| `--best` | purple | Best lap or sector of anyone |
| `--better` | green | Improved, gained, met |
| `--slower` | yellow | Slower, or needs attention |
| `--danger` | red | Lost, damaged, penalty |
| `--team` | set by script | The team in view |

Orange is the accent because the other racing colours already mean something.
Team colours and liveries come from the game data and are not part of this file.

## Type, spacing, shape

- Sizes: 12, 14, 16, 19, 26, 42 px, plus large race numbers. Nothing meant to be read is below 11 px.
- Sentence case. Capitals only for driver codes and race-control messages.
- Spacing: 4, 8, 12, 16, 24, 36 px. Corners: 4 px.
- Numbers that change use fixed-width figures, so they don't jitter.

## Pieces

- `.btn`, `.btn.accent` (next step), `.btn.small`, `.btn.selected`
- `.seg`: a row of choices where one is on
- `.back-link`: way back, always first on the page. Escape does the same
- `.wk`: the weekend strip (practice, qualifying, race, championship)
- `.res-row`: a line in any table of drivers. `.me` is you
- `.hud-panel`: race display panels

## Screens

- **Home:** career first. With a career: next race, circuit, season strip, position, reputation, last race, and a button straight into the next session. Without one: New career. Below: Grand Prix (weekend, practice, qualifying, race), Season, Garage, Records and statistics. Settings open in a side sheet.
- **Career home:** next race, championship table, reputation with every team's asking level marked, objectives, goals, recent results with reasons, contract, totals, milestones.
- **Garage:** the car fills the screen. Team, pace, best circuits, driver, "Race as", camera, tyres.
- **Weekend:** the strip on the results and pause screens shows where you are. The tyre screen before a race also shows the starting grid.
- **Records and statistics:** seasons, totals (career and Season mode), lap records.

## Race display: order of importance

1. Position, speed, gear, current lap time
2. Delta, gaps ahead and behind, DRS, rev lights
3. Tyre (compound, life, temperature in words), next stop, lap count
4. Running order, sectors, map, weather
5. Only when needed: damage, stop due, penalties, messages

On phones the car panel becomes one strip above the speed, so the road stays clear between the pedals.

## Accessibility checklist

| Check | State |
|---|---|
| Every control is a real button, slider or input with a name | Tested (`ui_game_test`) |
| Everything reachable by keyboard: Tab, arrows, Space, Enter, Escape | Tested in Chrome |
| Visible focus ring | 3 px white with a dark halo |
| Focus moves to the heading when a screen opens | Yes |
| Settings sheet: focus goes in, stays in, comes back | Yes |
| Selected options announced (`aria-pressed`), sliders read as words | Yes |
| Race messages announced politely | Yes (`role="log"`) |
| Text contrast | Lowest pair measured 5.9:1 (needed: 4.5:1) |
| Colour is never the only signal | Tyre letter and "cold / good / too hot", +/− on gaps, words for damage |
| Reduced motion | Turntable, globe, confetti and animations stop |
| Touch targets | 44 px or more on touch devices (garage camera buttons: 40 px) |
| Not covered | Browser pinch-zoom stays off, as before, because it clashes with the pedals. Not tested with a real screen reader. The driving itself needs sight |

## Tests

`ui_game_test` (kept with the test harness, outside this repo) presses every
button on every screen, runs every mode, goes back by button and by Escape, and
checks there are no page errors.

# OUTLAP visuals: premium motorsport realism (2.2, BUILD 151)

`visuals.js` holds the shared look: colour conversion, wet surfaces, light,
colour grades, spray, glows, beams and scenery joining. It reads the simulation
and never writes to it, and has its own random numbers so drawing can't change a race.

## Four old faults found on the way

1. **No colour conversion while driving.** Post-processing skipped the step that
   turns linear light into screen colours; the pause screen applied it. The race
   looked harsh and dark, and changed when you paused.
2. **The road was lit from underneath.** Its faces pointed down, so tarmac was near black.
3. **A hole in the sky.** The sky dome was cut off by the view distance. It now moves with the camera.
4. **Trees tested for visibility as if they all stood at the map's origin.** They could vanish, and those behind you were always drawn.

Shadows also sat at sea level, so they slid away from the car on hilly circuits. Fixed.

## Art direction

- Order of attention: your car, the road, rivals, light and weather, buildings, camera effects.
- One strong light, weaker fill. By day a warm sun and cool sky; at night, floodlights from above.
- Colour belongs to the cars. Crowds, walls and city windows are kept quieter.
- Effects follow the simulation: spray, sheen and visibility come from the real wetness.
- Team liveries and logos are unchanged.

### Materials

| Surface | Metal | Roughness | Notes |
|---|---|---|---|
| Car paint | 0.08 | 0.50 + clear coat | One plain layer in Smooth mode and on phones |
| Carbon | 0.15 | 0.36 | Very dark twill weave |
| Tyre rubber | 0 | 0.80 to 0.86 | |
| Rims | 1 | 0.28 | |
| Brake discs | 0.1 | 0.60 | Glow with heat |
| Visor, mirrors | 0.9 | 0.08 | |
| Tarmac | 0 | photo map | Wet: darker, 0.26, puddles at 0.045 |
| Kerbs | 0 | worn map | Wet: 0.16 |
| Steel barrier | 0.25 | 0.45 | Barriers are lit now; they used to be flat colour |

New colours in code are sRGB hexes passed through `VIS.lin()`.

### Colour grades (`VIS.GRADES`)

Day, overcast, sunset (Japan, Brazil, USA), night, rain, fog. Rain and fog blend
in with wetness. Applied in the existing last pass, so there is no extra pass.
The HUD is HTML on top and is never graded.

## The ten techniques

| | Had | Added | Decision |
|---|---|---|---|
| A. Modelling | Detailed car, stands, landmarks | Brake ducts, endplate lights; on your car also vanes, louvres, strakes, wheel nuts. Fence posts, better trees and palms, start lights, marshal light panels | Done |
| B. Materials | PBR with sky reflections | Calibrated values, carbon weave, wet surfaces, water ripples | Done |
| C. Shadows | One sun map following the car | Right height, centred ahead, steadier edges, contact shadow, tree shadows (top two levels) | Done, same map size |
| D. Fewer draws | Trees, lamps, posts | Static scenery joined by material, instances split into 200 m squares, one shadow shape per car | Done |
| E. Lights that glow | Brake light, some windows | Tail lights with glow, flashing in the wet; brake discs; floodlights; start lights; flag panels | Done |
| F. Mirror reflections | None | Trial: +1.0 ms a frame (about 9%) at 720 x 389 in Monaco | **Not used.** The water is glimpsed over a barrier. Ripples plus sky reflection do the job |
| G. Light in the air | None | Soft cones under floodlights, faded near the camera | Night only, top two levels. No true volumetric light |
| H. Rain | Falling rain, fog | Spray per car, wet road and puddles, red smear of tail lights, drops on the lens in cockpit and T-cam, grey sky, shorter view | Done |
| I. Speed blur | One radial blur | Edges only; centre stays sharp; none on board or with reduced motion | Same pass |
| J. Grading | Tone mapping only | Six grades | Same pass |

## Quality levels

The existing controller (`GFX`, Auto / Sharp / Smooth) still decides. Nothing new to set.

| | Levels 0-1 | Levels 2-3 | Levels 4+ (Smooth) |
|---|---|---|---|
| Resolution | full to 1.75x | 1.5x | 1.25x and below |
| Shadows | 1024 | 768 / 512 | off, contact shadow only |
| Bloom | on | on at 2 | off |
| Tree shadows, beams | on | off | off |
| Spray | 100% | 80 / 60% | 45% and below |
| Lens drops | on | on | off |
| Paint | clear coat | clear coat | plain (set when the car is built) |

Phones use plain paint, a third of the spray points, fewer trees and posts.
Changing level costs one longer frame (about 20 ms), not a freeze.

## Measurements

Apple M1, Chrome, 2880 x 1556, Sharp. Old (BUILD 150) and new in the same page,
taking turns on the same frozen moment, waiting for the GPU each time. Median ms per frame.

| Scene | Old | New | Draw calls | Triangles | Textures |
|---|---|---|---|---|---|
| Day, Spain | 13.2 | 13.4 | 430 → 400 | 194k → 296k | 163 → 130 |
| Night, Singapore | 13.5 | 13.5 | 439 → 399 | 218k → 252k | 150 → 119 |
| Heavy rain, Spa | 13.3 | 15.6 | 332 → 488 | 453k → 629k | 172 → 139 |
| Full grid, Monza | 16.8 | 17.5 | 773 → 611 | 924k → 1535k | 183 → 164 |
| Monaco | 15.0 | 13.7 | 654 → 393 | 257k → 266k | 160 → 155 |
| Full grid, Smooth | 13.7 | 14.4 | 597 → 596 | 871k → 948k | 188 → 175 |

Real driving, 8 s each, one run (screen limit 60 fps):

| Scene | Old average / slowest 1% | New |
|---|---|---|
| Day | 59.6 / 36 | 59.9 / 46 |
| Night | 59.9 / 47 | 59.0 / 23 |
| Rain | 60.0 / 54 | 59.9 / 47 |
| Full grid | 55.6 / 19 | 57.4 / 18 |

The "slowest 1%" is a handful of frames and moves a lot between runs: read it as
"about the same". The M1 also changes clock speed mid-test, so numbers from
separate runs are not comparable.

Memory: nine sessions in a row on three circuits. The texture count on each
circuit was the same every time (186, 169, 177), and geometry settled after the
first visit. An old leak of one texture per session (the grass detail sheet) is fixed.

## Known limits

- Tested on one Mac. Phone mode was run at phone size inside Chrome, not on a phone.
- Reflections show the sky and lamps, not other cars or buildings.
- Buildings are still simple blocks.
- Tree shadows add triangles at Monza and Spa.
- Spray is drawn only; it doesn't affect what the AI can see.

## Next

1. Distant cars as one simple mesh each: the biggest saving left on a full grid.
2. Building fronts with depth: balconies, ground floors, rooftop details.
3. Drying line in the wet, following where cars have driven.
4. Test on two real phones and a Windows laptop.

## Assets

No new files, fonts, libraries or downloads. Everything added is drawn in code.
The ground photos in `assets/tex` were already in the game.

## What heavy rain leaves out (BUILD 153)

- Fog comes in to 400 to 900 m, so scenery wholly behind it is not drawn (`VIS.hideFar`, 4 times a second). Clear weather: everything is drawn.
- Over 0.6 wetness the sun is down 80%, so trees stop casting shadows (back on under 0.5).
- Spa, heavy rain: 661k to 315k triangles, 580 to 301 draw calls, 22.9 to 19.9 ms. Same frozen frame with and without: at most 0.05% of pixels differ by more than 12 of 255.
- Tried and dropped: reading the puddle and spray noise from a texture. 2 ms slower on an M1.

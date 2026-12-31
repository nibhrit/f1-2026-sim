#!/bin/bash
# Outlap — records the race engineer's radio lines with your Mac's own voice
# (the built-in `say` command), into voice/ next to index.html. The game plays
# these through Web Audio with a radio filter, which works on iPhone home-screen
# apps too. Double-click this file in Finder. Run it again to re-record.
cd "$(dirname "$0")/.." || exit 1
OUT="voice"
mkdir -p "$OUT"

# best British male voice installed (System Settings > Accessibility > Spoken
# Content > System Voice > Manage Voices adds the "Enhanced"/"Premium" ones)
VOICE=""
LIST="$(say -v '?' | sed -E 's/ {2,}[a-z]{2}_[A-Z]{2}.*//')"
for v in "Jamie (Premium)" "Jamie (Enhanced)" "Daniel (Enhanced)" "Arthur (Enhanced)" "Oliver (Enhanced)" "Jamie" "Daniel" "Arthur" "Oliver"; do
  if printf '%s\n' "$LIST" | grep -qx "$v"; then VOICE="$v"; break; fi
done
if [ -z "$VOICE" ]; then VOICE="$(say -v '?' | grep -E 'en_GB' | head -1 | sed -E 's/ {2,}[a-z]{2}_[A-Z]{2}.*//')"; fi
if [ -z "$VOICE" ]; then VOICE="$(say -v '?' | grep -E 'en_' | head -1 | sed -E 's/ {2,}[a-z]{2}_[A-Z]{2}.*//')"; fi
echo "Voice: ${VOICE:-system default}"

# id|line  (several lines per id = variants, picked at random in the game)
LINES=$(cat <<'EOF'
test|Radio check. Loud and clear.
vsc|Virtual safety car, virtual safety car. Keep the delta positive, no overtaking.
vsc|V S C, V S C. Slow down, stay positive on the delta.
vsc_end|V S C ending. Get ready to go.
vsc_end|V S C ending, be ready for green.
sc|Safety car, safety car. Slow down and close up to the queue. No overtaking.
sc|Safety car deployed. Keep the delta positive, catch the pack.
sc_in|Safety car in this lap. Safety car in this lap.
sc_in|Safety car is coming in this lap. Get ready for the restart.
sc_lights|Safety car lights are out. Leader controls the pace, stay sharp.
sc_lights|Lights out on the safety car. Watch the leader, be ready.
sc_lights_you|Safety car lights are out. You control the restart. Your call.
restart_go|He's gone! Go, go, go. No overtaking before the line.
restart_go|Leader is going. Full power, pass after the line.
green|Green flag. Push now.
green|Track is clear. Green, green, green.
red|Red flag, red flag. The race is stopped. We can change tyres and fix the car.
resume_grid|Standing restart. Back on the grid, watch the lights.
resume_sc|We're resuming behind the safety car.
debris|Debris on track. Careful.
box_cheap|Box this lap for a cheap stop. Your call.
box_cheap|Cheap stop available. Box, box if you want it.
cover_ahead|The car ahead has pitted. Box this lap to cover?
cover_behind|The car behind has pitted. Box this lap to cover the undercut?
unlap|You're a lap down. You can overtake the safety car and unlap yourself.
failure|We've lost the car. Pull over safely. Sorry, mate.
give_back|No overtaking! Give the place back, now.
give_back|You can't pass under the safety car. Give that place back.
give_back_sc|You passed the safety car! Drop back behind it, now.
dt|Drive-through penalty. Serve it within three laps. Box when you choose.
dt_last|Last lap to serve the drive-through. Box this lap, box this lap.
b_lunge|Car on the inside! Leave him room.
b_lunge|He's diving down the inside, leave room.
b_counter|He's past. Switchback on the exit, get him back.
b_counter|Lost it. Cut back on the exit, he'll be weak on the straight.
b_mistake|He's locked up! Go, go, go!
b_mistake|He's run wide! Go for it!
b_attack|He's covering the inside. Try the outside, or set up the switchback.
b_defend|He's all over you. Cover the inside into the braking zones.
car_boxing|Car ahead is boxing.
car_boxing|Car in front is pitting this lap.
give_back_track|You gained that off the track. Give the place back.
give_back_yellow|You passed under yellow. Give the place back.
champion|That's it! You are the world champion! Get in there!
champion|World champion! Nobody can catch you now. Brilliant job!
champion_team|And that's the constructors' title for the team. Champions!
title_rival|That's the title gone to your rival, I'm afraid. Let's finish the job well.
can_clinch|You can win the title this weekend. Keep it clean.
title_decider|Final race, title decider. Everything on the line.
e_box|Box this lap. Box, box.
e_box|Box, box. Fresh tyres are ready.
e_box_close|We could box this lap. It is close, your call.
e_inter|Box this lap for inters. Box, box.
e_inter|Inters are the tyre now. Box, box.
e_wet|Box this lap for full wets. Box, box.
e_slick|Track is dry enough. Box for slicks.
e_owe|You still have to make your stop. Box this lap.
e_puncture|Puncture. Box this lap, bring it home carefully.
e_stay_sc|Stay out. A stop does not pay here.
e_stay_worn|Stay out. The tyres are going, but a stop costs too much. Look after them.
e_extend|Tyres look good. Extend the stint.
e_extend_rain|Rain is coming. Try to extend this stint, so we only stop once.
e_window|Pit window is opening.
e_change|We are looking at a different tyre for the stop.
e_undercut|Undercut is on. Box this lap?
e_overcut|He has boxed. Stay out and push, we can overcut him.
e_deg1|Tyres are starting to drop off.
e_deg2|Tyres are nearly gone.
e_hot|Tyres are overheating. Ease off in the fast corners.
e_cold|Tyres are cold. Build them up before you push.
e_rain|Rain is on the way. Be ready to change tyres.
e_drying|Track is drying. Slicks are coming soon.
e_heavier|Rain is getting heavier. Full wets may be next.
e_pass|Good move.
e_pass|Nice pass. Keep going.
e_pass|That is the place. Well done.
e_chase|Car behind is closing on you.
e_attack|You are quicker than him. Attack.
e_attack|He is there for the taking. Go for it.
e_defend|Car right behind. Defend the inside.
e_mate|That is your teammate. Race him clean.
e_lap1|That is lap one done. Settle in.
e_out|Out of the pits. Tyres are cold, bring them in.
e_champ_up|This result helps us in the championship. Bring it home.
e_champ_dn|We need more points for the championship. Push.
e_title|As it stands, you win the championship. Stay calm, bring it home.
e_best|Good lap. That is your best so far.
e_last|Last lap. Bring it home.
EOF
)

TMP="$(mktemp -d)"
JSON="{\"lines\":{"
FIRST=1
PREV=""
N=0
while IFS='|' read -r ID TEXT; do
  [ -z "$ID" ] && continue
  if [ "$ID" != "$PREV" ]; then
    [ -n "$PREV" ] && JSON="$JSON],"
    JSON="$JSON\"$ID\":["
    N=0; PREV="$ID"
  else
    JSON="$JSON,"
  fi
  N=$((N+1))
  F="${ID}_${N}.m4a"
  if [ -n "$VOICE" ]; then say -v "$VOICE" -r 205 -o "$TMP/a.aiff" "$TEXT"; else say -r 205 -o "$TMP/a.aiff" "$TEXT"; fi
  afconvert -f m4af -d aac -b 64000 "$TMP/a.aiff" "$OUT/$F" >/dev/null 2>&1
  JSON="$JSON\"$F\""
  echo "  $F  — $TEXT"
done <<< "$LINES"
JSON="$JSON]},\"voice\":\"$VOICE\"}"
printf '%s\n' "$JSON" > "$OUT/manifest.json"
rm -rf "$TMP"

if command -v git >/dev/null 2>&1 && [ -d .git ]; then
  git add "$OUT" >/dev/null 2>&1 && git commit -q -m "Engineer radio: recorded voice lines ($VOICE)" >/dev/null 2>&1 && echo "Committed. Now push this branch the way you usually do."
fi
echo ""
echo "Done — $(ls "$OUT"/*.m4a | wc -l | tr -d ' ') radio lines in $OUT/. You can close this window."

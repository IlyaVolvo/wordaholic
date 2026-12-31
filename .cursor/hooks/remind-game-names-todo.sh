#!/bin/bash
# Remind later about the hardcoded game-name TODO. Do not start the cleanup.
cat >/dev/null
TODO=".cursor/TODO-hardcoded-game-names.md"
if [[ ! -f "$TODO" ]]; then
  echo '{}'
  exit 0
fi
python3 - <<'PY'
import json
print(json.dumps({
  "additional_context": (
    "OPEN TODO reminder: the user asked to be reminded later about duplicated "
    "hardcoded game names in Wordaholic. Canonical sources are each game's "
    "registration.js (id and name) and app/games-layout.js. How-to-play labels "
    "already use registered names. The list is in .cursor/TODO-hardcoded-game-names.md. "
    "At the start of this conversation, briefly remind the user about this open TODO "
    "unless they already asked to work on it. Do not start the cleanup unless they ask."
  )
}))
PY

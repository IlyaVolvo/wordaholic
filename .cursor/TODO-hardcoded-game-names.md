# TODO: remove duplicated game names

Remind later. Do not start this cleanup unless asked.

Canonical sources:
- Each `games/<group>/<id>/registration.js` owns `id` and `name`
- `app/games-layout.js` owns the generated id list
- How-to-play labels already use the registered name via `app/help/how-to-play.js`

Display names: PolyWordlot, Hydra, TransWord, Lettrix
Ids: `polywordlot`, `polyhydra`, `transword`, `letterix`

## 1. Duplicate display-name maps

- [ ] `app/updates/manifest.js` — `gameNames`
- [ ] `app/shell/map-geo.js` — `GEO_GAME_LABELS`
- [ ] `scripts/word-report.js` — `GAMES`
- [ ] `scripts/letter-frequency.js` — `name: 'Lettrix'`

## 2. Hardcoded display names in UI and pages

- [ ] Game headers: `games/g1/polywordlot/src/components/Game.tsx` (`PolyWordlot`), `games/g1/polyhydra/src/components/Game.tsx` (`Hydra`), `games/g3/letterix/src/Game.tsx` (`Lettrix`), `games/g2/transword/index.html` (`TransWord`)
- [ ] Page titles: `games/g1/polywordlot/index.html`, `games/g1/polyhydra/index.html`, `games/g3/letterix/index.html`, `games/g2/transword/index.html`
- [ ] Help topic `title` fields in all four `help/topic.js` files
- [ ] Hydra help copy: `Play it like PolyWordlot`, `Statistics for your Hydra games.`
- [ ] Lettrix boot/error copy in `games/g3/letterix/src/App.tsx`
- [ ] TransWord admin/investigate copy: `games/g2/transword/admin/index.html`, `admin.js`, `game.js`
- [ ] `public/index.html` meta description
- [ ] `app/help/site/topic.js` — PolyWordlot / Hydra inspiration lines
- [ ] `app/play/iphone-sim.html` picker labels

## 3. Duplicated game-id lists

- [ ] `app/shell/map-geo.js` — `GEO_GAME_IDS`
- [ ] `scripts/stats-games.js` and `scripts/stats-page.js` short labels (`wordlot`, `hydra`, `trans`, `ltrix`)
- [ ] `app/shell/offline-prep.js`
- [ ] `app/updates/service-worker.js`
- [ ] `scripts/build-languages-catalog.js`
- [ ] `app/i18n/language-config.js` — `polywordlotLengths()` / `polyhydraLengths()`
- [ ] `games/g1/shared/languageLoader.ts`
- [ ] `scripts/build.js`, `scripts/sync-dicts.js`, `scripts/build-transword.js`, `scripts/dev.js`, `scripts/serve.js`
- [ ] `app/storage/export-records.js`, `app/storage/idb.js`, `app/shell/site-backup.js`
- [ ] `app/shell/map.js` icon fallback `GAME_ICONS.polywordlot`
- [ ] `scripts/verify-words.js`

## 4. Per-game hardcoded ids

- [ ] PolyWordlot and Hydra stats payloads still write `'polywordlot'` / `'polyhydra'`; Lettrix already uses `GAME_ID`
- [ ] TransWord still writes `'transword'` in stats and word-report payloads
- [ ] `setLanguageMessagesGame('polywordlot')` / `('polyhydra')`
- [ ] `setSessionActive('polyhydra', …)`
- [ ] Word-report payloads in PolyWordlot and Hydra

Keep as canonical, do not treat as duplicates:
- `games/*/registration.js`
- `app/games-layout.js`
- `app/game-registry.js` imports of those registration files
- `language.json` section keys (`polywordlot`, `polyhydra`, `transword`, `letterix`)

Lower priority unless asked:
- Comments, type names such as `StoredHydra`
- Historical `app/announcements.json` text
- README / docs
- `scripts/build-help-shots.js` artwork labels
- `package.json` `build:*` / `dev:*` script names
- Vite `base` / `outDir` paths

## After the cleanup

- [ ] Run `npm run build`
- [ ] Revert unrelated `app/announcements.json` HEAD→commit stamps
- [ ] Verify the changed UI in the browser

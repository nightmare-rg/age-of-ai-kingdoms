# Age of AI: Kingdoms

![An Imperial Age town on a coastal map](docs/screenshots/town.jpg)

A browser real-time strategy game inspired by **Age of Empires II**, built for **phones and desktop**.
Single player against computer opponents — no install, no server.

**▶ Play (single player):** https://nightmare-rg.github.io/age-of-ai-kingdoms/

> **LAN multiplayer (beta):** this fork adds multiplayer for several devices in your own network, or [over the internet with an invite code](docs/internet-multiplayer.md). It needs the small host server from this repo running on a computer, NAS or server, so it is not available on the GitHub Pages version above. The mode is in beta; expect rough edges. See [LAN multiplayer](#lan-multiplayer-beta).

This is a fork of [robjos1-coder/age-of-ai-kingdoms](https://github.com/robjos1-coder/age-of-ai-kingdoms). See [What this fork adds](#what-this-fork-adds).

## At a glance

- Six ages up to the **Industrial Age**, 10 civilizations, about 60 unit types and 120 technologies
- Railways whose trains lay their own track, steam ferries for 300 units, naval mines
- Day, night and weather: rain, mist and snow, can be turned off per device
- Single player against the AI, or **multiplayer** with friends and AI players in teams: in your own network, or over the internet with an invite code
- Multiplayer extras: chat, traders and trade ships between allies with escorts, plunder
- Maps up to 512 × 512, including Islands with the same land for every player; towns start in random, fair places
- Building and unit styles per civilization, new Imperial Age look
- Save and load, also in multiplayer
- Runs in the browser on phone, tablet and desktop

| | |
|---|---|
| ![Match with the Town Center selected](docs/screenshots/match.jpg) | ![Imperial Age buildings up close](docs/screenshots/imperial-age.jpg) |
| A match on a coastal map | Imperial Age: bright plaster, blue slate roofs |
| ![Multiplayer lobby](docs/screenshots/lobby.jpg) | ![Pause overlay in a multiplayer game](docs/screenshots/pause.jpg) |
| Lobby with teams, AI players, invite code, saved games and chat | Pause overlay in a multiplayer game |
| ![Industrial Age town](docs/screenshots/industrial-age.jpg) | ![Industrial Age army next to the town](docs/screenshots/industrial-army.jpg) |
| Industrial Age: brick, iron, glass and chimneys | Riflemen, Dragoons, Gatling Guns and Howitzers |
| ![Train leaving a station and laying track](docs/screenshots/train-station.jpg) | ![Planned railway route between two stations](docs/screenshots/railway-route.jpg) |
| Train Station: the crew lays the track ahead of the train | The dots show the planned route to the other station |
| ![Freight train with goods wagons](docs/screenshots/freight-train.jpg) | ![Steam Ferry next to a Transport Ship](docs/screenshots/steam-ferry.jpg) |
| A trader's goods travel by freight train | Steam Ferry for up to 300 units, next to the old Transport Ship |
| ![Industrial Age town at night with lit windows](docs/screenshots/night.jpg) | ![Snow-covered town](docs/screenshots/snow.jpg) |
| Night: windows light up | Snow settles on roofs and ground |
| ![Naval mines floating next to an Ironclad](docs/screenshots/naval-mines.jpg) | |
| Naval mines: four of them, look closely | |

## LAN multiplayer (beta)

Works inside your own network and is in **beta**. One machine runs the host, every device opens it in the browser:

```bash
npm install
npm run build
npm run host            # serves the game and the multiplayer server on port 5300
# or with Docker:  docker compose up -d --build
```

Then open `http://<host-ip>:5300` on each device (Mac, iPad, phone) and choose **LAN Multiplayer (beta)** in the main menu. The host's machine name works too, for example `http://<name>.local:5300` on a Mac.

- **Lobby owner**: the first player sets map, rules and AI players, starts the game and loads saves. Everyone else picks their own civilization and team.
- **Chat**: always open in the lobby, and the conversation goes on in the game. There, press Enter or the button at the bottom left. Messages show name and time and fade after two minutes; opening the chat shows the history. On tablets and phones it stays above the on-screen keyboard.
- **Trade between allies** (multiplayer, with a team mate): research *Travelling Merchants* at the Market, then train Traders there (for an ally on another island: Trade Cogs, from Dock to Dock). They bring up to 200 of a resource per trip and fetch another one back, loading for 3 seconds at every stop. You set the number of trips, can stop them or call them home, and can forbid allies to fetch from you at the Market. An ally always keeps 100 of each resource. Select only riders and tap a trader (warships for a Trade Cog): they escort it, take the blows and drive attackers off.
- **Plunder** (multiplayer): whoever kills an enemy trader gets its cargo, whoever destroys an enemy Town Center gets 25 % of the owner's resources.
- **Pause**: the game stops for all with an overlay showing who paused. Only that player or the lobby owner can resume.
- **Saving**: the host saves every minute and when it stops. The pause menu has a save button, the lobby lists the saved games, and a loaded game starts paused.

![Two traders with an escort of knights reach an ally's town, chat at the bottom left](docs/screenshots/trade-chat.jpg)

Details in [docs/lan-multiplayer.md](docs/lan-multiplayer.md). This port has no access control and no encryption: use it in a trusted home network only.

### Over the internet

The host can open a second, separate port where friends need a random invite code. It is off by default and belongs behind HTTPS.

1. The lobby owner clicks **Create invite code** and sends the link or the code. It is valid for 2 hours and can be replaced or turned off. For friends who play regularly the server can have a [fixed link](docs/internet-multiplayer.md#feste-links) that goes straight into the lobby.
2. Friends open the link, enter a name and click **Join**. They pick their own civilization and team; everything else stays with the owner, who can also remove them.

Setup and security notes: [docs/internet-multiplayer.md](docs/internet-multiplayer.md).

## Features

- **Six ages** — Dark, Feudal, Castle, Imperial, Renaissance and Industrial — with the AoE2 "two buildings + resources" advancement rule; buildings change style each age.
- **10 civilizations** (Britons, Franks, Teutons, Mongols, Byzantines, Japanese, Vikings, Saracens, Persians, Chinese) with bonuses, unique units and unique technologies.
- **~60 unit types**: militia → champion line, spearman → halberdier, archers, skirmishers, cavalry archers, hand cannoneers, scouts → hussars, knights → paladins, camels, rams, mangonels/onagers, scorpions, bombard cannons, trebuchets (pack/unpack), monks, fishing ships, transports, galleys/galleons, fire galleys, cannon galleons, and 10 unique units.
- **~120 technologies**: Loom, Wheelbarrow, farming/woodcutting/mining upgrades, Blacksmith attack & armour lines, University, Monastery, unit upgrade lines, Conscription, unique techs.
- AoE2-style **combat**: melee/pierce armour, attack bonuses, counters, splash damage, high-ground bonus, garrisoned buildings firing arrows.
- **Economy**: sheep herding, deer, boar (fight back!), berries, farms with auto-reseed, shore & deep fishing, gold, stone, market trading with dynamic prices.
- **Monks & relics**: healing, conversion ("wololo"), relics generate gold in Monasteries.
- **Walls & gates** (foot archers can man stone walls), watch towers, castles, town bell, garrisoning, transports, stances, patrol, attack-move, attack ground, formations, control groups.
- **Victory**: conquest, wonder (Industrial Age, hold 30 minutes), or all relics (hold 15 minutes).
- **Maps**: Arabia, Black Forest, Lakes, Coastal, Highland, Oasis, Islands — 9 sizes, up to 6 players, teams, 5 AI difficulties.
- **Fog of war**, explored terrain, minimap, autosave + 3 save slots, classic cheat codes (`lumberjack`, `robin hood`, `marco`, `aegis`…) plus `einstein`: everything researched and straight to the Industrial Age.
- Default-on **realistic graphics**, with photographic PBR textures, detailed instanced models, natural HDR daylight, soft shadows, animated foliage, and reflective water. The original art style remains selectable in Settings.
- **Day, night and weather**: shadows wander with the sun, windows light up in the evening, and sunshine gives way to rain, light mist or snow (mostly on Highland, where it settles). Everyone in a match sees the same sky. It is only for the eye: sight, combat and economy stay the same. **Settings → Weather, day and night** turns it off.
- Animated units, fire/smoke/dust effects, drifting cloud shadows.
- Installable as an app (PWA) and works offline after the first load.

## What this fork adds

All additions are by [nightmare-rg](https://github.com/nightmare-rg) on top of the original project:

- **LAN multiplayer (beta)**: host-authoritative Node server (`server/`), lobby with teams, AI players you add or remove yourself, pause for all with an overlay, saving and loading, chat, rejoin after a lost connection, compressed state updates. Docker image for a home server or NAS.
- **Single-player autosaves on the host**: when the page comes from the LAN host, single-player games are saved there every minute too. A browser that forgets its data (private window, children's browser) offers **Continue** again after a reload; **Load Game** lists the last 20 games of all devices.
- **Internet multiplayer (beta)**: the lobby owner creates an invite code or link; guests join through a separate port and cannot change the game setup.
- **Multiplayer chat** in the lobby and in the game, with name and time, on every device.
- **Traders and Trade Cogs** exchange resources between allies in multiplayer, riders and warships escort them. If the ally lives overseas, the trader drives (or takes the train) to your Dock, a ship brings it to an allied Dock, and it goes on from there by train or on the road. Raided traders lose their cargo, a destroyed Town Center costs 25 % of the resources. See [above](#lan-multiplayer-beta).
- **Random, fair starts**: every game puts the towns in new random places, with the nearest enemy about equally far for everyone (allies may be close or far). Each town gets the same berries, gold, stone, wood and animals at the same distances, and the gold, stone and deer out on the map are shared out evenly too.
- **Distance to the water**: about 18 to 28 tiles on Islands (less on small islands), about 12 to 22 on Lakes and Coastal where there is room.
- **Smarter computer opponents**: they play under the same fog of war as you. They scout first, compare strength before attacking, retreat from lost fights and go for the weaker enemy after a defeat. They ring their town with walls, gates and towers, help their allies and, in multiplayer, trade with them. They send repair crews, take refuge in castles and towers when outnumbered, and patrol with idle warships.
- **Fight for the Wonder**: once a Wonder is finished, every player learns where it stands (victory rule "Standard"). Enemy computer opponents set out within one to two minutes, however weak they are, do not retreat and keep sending new waves. Weaker armies run past the defenders straight at the Wonder. On island maps they build transports first and cross in spite of enemy warships. Allied ones guard it, also by ship.
- **Repair crew**: a villager command (own icon) that keeps repairing damaged own buildings while idle.
- **Bigger maps**: Huge (216), Giant (256), Enormous (320), Colossal (400) and Ludicrous (512).
- **Active choices stand out**: whatever is switched on or chosen is filled green with a tick, on every device. Switches say ON or OFF, and a trader on the road shows what it really brings and fetches ([screenshot](docs/screenshots/active-choices.jpg)).
- **Higher population limits**: 250, 300, 400 and 500 in addition to the original 75 to 200.
- **Black Forest** is really forested now (the density value was inverted).
- **Minimap** draws unexplored land dark grey, so the map edge stays visible.
- Faster map generation (about 3×).
- **Runs better on big maps**: only what is in view is drawn, path search is much cheaper, and saves of the biggest maps fit into the browser storage.
- **Regional styles**: buildings and units look different per civilization. The western Imperial Age has bright plaster walls on a stone base and blue slate roofs with dormers.
- **Islands map**: every player starts on a big island of their own, the only way to the enemy is by sea (Dock, Transport Ships, warships). All islands have the same amount of land (4 % difference at most). The AI builds a fleet and lands troops. Option **"Teams on islands"** (single player and LAN lobby): team mates share one big island, or every player keeps an own island.
- **Auto ferry**: select land units and click a spot or an enemy on another island. Free transport ships pick them up at the nearest shore, sail over and the units carry on with the order.
- **Renaissance (5th age)**: research it at the Town Center in the Imperial Age (needs two Castle Age buildings, 1500 food + 1200 gold). Adds Musketeer (Barracks), Cuirassier (Stable), Field Cannon (Siege Workshop), Frigate (Dock) and the Bank (up to 2, 0.5 gold/s, needs a Market). Every production building gets a Renaissance upgrade (Printing Press, Seed Drill, Sawmill, Blast Mining, Copper Sheathing, Pike and Shot, Paper Cartridges, Remount, Rifled Barrels, Steel Plate, Star Forts, Gunnery, Reformation, Limbers, Banking, Bastions). Buildings get a sandstone and terracotta look; games can also start in the Renaissance. The AI advances and uses it too.
- **Industrial Age (6th age)**: research it at the Town Center in the Renaissance. It is meant to be hard to reach: 10,000 of every resource, plus a Bank and a University.
  - Units: Rifleman (Barracks), Dragoon (Stable), Gatling Gun and Howitzer (Siege Workshop), Ironclad (Dock).
  - Factory (up to 2): delivers 1.5 food or gold per second, your choice.
  - 21 new technologies, for example Telegraph, Dynamite, Bessemer Steel and Gun Batteries.
  - Watch Towers and Castles fire exploding cannonballs instead of arrows, for at least twice the damage. Gun Batteries adds another 50 %. Garrisoned soldiers fire rifles.
  - All buildings get an industrial look, different in four regions of the world. Games can start in this age, and the AI uses it too, including the railway, Steam Ferries and mines.
- **Railway** (Industrial Age): build a Train Station (up to 4), press *Send Train* and pick another station, your own or an ally's, on the same land. The train carries up to 20 units and its crew lays missing track on the way, for 3 wood and 2 gold per tile. Trains and track can be attacked. In multiplayer, traders and their escort take the train by themselves once the line to the ally is complete and faster than walking.
- **Steam Ferry** (Industrial Age, Dock): turns Transport Ships into ferries for up to 300 units. If a ferry sinks, everyone aboard is lost.
- **Naval Mines** (Industrial Age, Dock): after the research, warships lay mines (50 wood, 50 gold each). A mine blows up when an enemy ship comes within 2.5 tiles. It floats so deep that you only spot it when you look closely. The AI lays them off its own Docks.
- **Siege repair**: villagers repair your own damaged siege weapons, by right-click, tap or the Repair command. A full repair costs half the price of a new one. Computer opponents do it too.
- **Ship repair**: damaged ships within 5 tiles of your own or an ally's Dock are repaired by themselves, for free, about 50 seconds from wreck to new. It pauses for 5 seconds after every hit. Badly damaged AI warships sail home for it.
- **Transport upgrades** at the Dock, one per age: Larger Hulls (Feudal), Reinforced Hulls (Castle), Great Transports (Imperial). Each adds +5 units (5 → 20) plus HP, armour or speed.
- **Archers on stone walls**: foot archers and crossbowmen can man stone walls (one per segment, a group spreads out), shoot from the top with +1 range and step down on the home side with Exit.
- **More fish**: about three to five times more fish on water maps.
- **Gatherers move on**: villagers and fishing ships walk to the next patch of the same resource when theirs runs out (same island or water only).
- **Regrowth**: felled trees grow back after about 5 minutes, mined-out gold and stone after about 10 minutes (same tile), fish come back after about 90 seconds elsewhere in the same water.

## Controls

**Touch:** tap to select · tap ground/enemy/resource to command · two-finger drag to scroll · pinch to zoom · twist to rotate · long-press + drag to box-select · long-press a button for info.
**Mouse/keyboard:** left-click select, drag box, right-click command, arrows scroll, wheel zoom, PageUp/PageDown rotate, grid hotkeys (Q W E R…), `.` idle villager, `,` army, `H` Town Center, Ctrl+1–9 groups, `Enter` cheat/chat.

The minimap starts small at the bottom of the screen; tap it to expand along the left edge, then tap or drag the larger map to move the camera. Close it with × or tap outside. Selection information starts as a compact card with health, combat stats and a brief status (food remaining for sheep). Tap the card to open full details or the training queue. Bottom panels sit flush with the screen edge; stats and command labels use the lower strip while action buttons remain above the phone's home indicator. With villagers selected, tapping a claimed sheep gathers food; with no villagers selected, the sheep can still be selected and moved.

## Development

```bash
npm install
npm run dev        # http://localhost:5299
npm run build      # production build in dist/
npm run check:viewport  # rotation, camera proportions and canvas sizing regression checks
npm run check:interaction  # mobile sheep commands and food harvesting regression checks
npm run check:mp   # multiplayer server with two headless clients, repair crew
npm run check:ai      # computer opponents
npm run check:trade   # traders between allies, raids, Town Center loot
npm run check:devices  # chat with the on-screen keyboard on simulated iPads, Android tablets and phones (after a build)
npm run check:tradedevices  # a trade played by touch on simulated tablets and phones (after a build)
npm run check:lobby    # lobby chat with two browsers (after a build)
npm run check:autosave # single-player autosaves on the LAN host (after a build)
npm run check:android  # the same on an Android emulator or connected device
npm run check:cheats  # the `einstein` cheat: all technologies and the last age, for every civilization
npm run check:wishes  # fish, moving on, regrowth, wall archers, Islands and team islands
npm run check:perf    # path search, ships meeting head-on, size of saves on the biggest map
node --import tsx scripts/simtest.ts 30 arabia 42   # headless AI-vs-AI soak test
```

Open `#gallery`, `#gallery=buildings` or `#gallery=misc` on the dev server to browse every model.
Add `-realism` to preview the new art, for example `#gallery=buildings-realism`, `#gallery=misc-realism`, or `#gallery=people:villager-realism`.
The building/resource galleries include a model selector for close inspection.
Animated people also have a focus selector. Add a villager appearance to inspect it, for example `#gallery=people:villager:f1-realism` for a woman or `#gallery=people:villager:m2-realism` for a man.
On the dev server, add `?graphicsStats` to log average frame rate, rendering CPU time and triangle count every four seconds while testing settings.

### Realistic graphics

**Settings → Realistic graphics** is on by default, including for existing preferences that predate this option. It switches immediately during a match and is saved locally. The game simulation, collision sizes, save format and GUI artwork are unchanged.

The realistic world uses local 1K photographic scans packed into padded texture atlases: color, OpenGL normals and ambient occlusion/roughness/metalness. Ground surfaces blend grass, mud, sand, forest litter, snow and rock; greener maps use a separate lush grass scan. Material textures cover timber, masonry, plaster, roofs, bark, metal, linen, leather and wool. Higher polygon geometry adds leaf canopies and branches, rounded people and animals, sheep fleece, framed windows, roof courses, coopered barrels, paving, ship rigging and curved sails. Sheep render about 18% smaller than in classic mode without changing their gameplay size.

Water uses two animated normal layers, depth-dependent color/transparency, shoreline foam, HDR reflections and periodically refreshed planar reflections of the world. Fog of war applies to terrain, models and reflections.

Realistic people use slimmer adult proportions, smaller anatomically shaped heads, fitted hair, shaped hands, collars, garment seams and aprons. Women's blouses are muted teal, visibly distinct from every skin tone. Gold and stone are fractured, partly buried rock outcrops with mineral seams on their faces rather than smooth rocks with oversized nuggets.

AoE4 screenshots informed the softer daylight, greener coastal terrain and atmospheric depth at the wide RTS camera angle. **Settings → Atmospheric haze** is also on by default. Haze is calculated per vertex in the existing world shaders, blended before fog of war, and scales with camera zoom. It adds no render pass, framebuffer or texture sampling. Turning it off applies immediately without rebuilding the world.

Quality controls pixel density, shadows, texture resolution and reflection resolution/update rate. Trees use fewer, larger leaf groups at wider zooms and on lower quality settings, preserving canopy coverage. High uses full atlases and 4096px shadows close up, dropping to 2048px at wider views; Medium halves atlas dimensions and uses smaller reflections; Low uses quarter-size atlases, reduced ground vegetation and environment reflections without a planar reflection pass or shadows. The first realistic load downloads roughly 25 MB of local textures and lighting, then the PWA caches them for offline use.

Run `npm run check:graphics` to validate both model libraries. To regenerate the bundled scans, install Pillow and run `python scripts/import-realism-assets.py`. The importer caches downloads in ignored `.asset-cache/`; it is not used by the running game. Exact sources and original download URLs are recorded in `public/realism/sources.json`.

## Deployment

Pushing to `main` builds and publishes to GitHub Pages via `.github/workflows/deploy.yml`
(set **Settings → Pages → Source: GitHub Actions** once).

## Credits

- Inspired by and forked in spirit from [alexvilelabah/age-of-ai](https://github.com/alexvilelabah/age-of-ai) (MIT). The original music tracks in `public/music/` come from that project.
- Extra medieval music (Settings → Extra music tracks) by RandomMind, CodeManu and Spring, released [CC0](https://creativecommons.org/publicdomain/zero/1.0/) on [OpenGameArt](https://opengameart.org). See [music credits](public/music/CREDITS.md).
- Built with [Three.js](https://threejs.org) and [Vite](https://vitejs.dev).
- Photographic surface scans and daylight environment from [Poly Haven](https://polyhaven.com), licensed [CC0](https://polyhaven.com/license). Asset import powered by the [Poly Haven API](https://polyhaven.com/our-api). See [the source manifest](public/realism/sources.json) and [asset credits](public/realism/CREDITS.md).
- Age of Empires is a trademark of Microsoft; this is an unaffiliated fan project with original code and art.

## License

MIT

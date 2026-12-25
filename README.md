# 🚀 Space Qwen 2027

A local, no-cloud space trading game — the soul of *Freelancer* and *The Wing Commander* trade runs, with the stress removed. Built entirely on Bart's local AI studio (GMKTec EVO-X2 + RTX 5090 over LAN). No accounts, no telemetry, no cloud — just you, your freighter, and sixteen star systems.

![genre](https://img.shields.io/badge/genre-space%20trading-35e0ff) ![stack](https://img.shields.io/badge/stack-Three.js%20%2B%20Python%20stdlib-ffb347) ![cloud](https://img.shields.io/badge/cloud-none-8ad0a0)

## The loop

Study the galactic chart → **buy low, fly, sell high** → take delivery contracts → upgrade your cargo, engine, scanner, and shields → climb from a cramped **Sparrow** all the way to a **Merchant Capital**. Prices react to your trades, so a big dump really moves the market. No combat, no fail states — contracts just expire.

- **16 star systems**, ~40 ports, 3 factions (United Stars, Kestrel Guild, Free Traders)
- **10 commodities** with living supply/demand economies
- **5 ships**, 4 upgrade tracks, delivery missions
- **Free flight** mode — launch from any port and fly around the system (WASD + mouse-drag camera), with a **tactical minimap** and **click-to-fly autopilot**
- Auto-saves locally; everything runs on your machine

## Running it

```powershell
python server.py
# then open http://127.0.0.1:5500/
```

Or use the desktop shortcut (`launch_spaceqwen.vbs`), which starts the server if needed and opens the game in its own window.

- `server.py` — Python 3.11 stdlib HTTP server (static files + tiny JSON save API on `:5500`)
- `static/` — the game: `index.html`, `css/`, `js/` (`data.js` economy, `scene3d.js` Three.js visuals, `game.js` controller), vendored `three.min.js`
- `tests/test_smoke.py` — 9 smoke tests

## Controls

| Where | Input |
|---|---|
| Star map | Click a system → pick a port → SET COURSE |
| Free flight | **W/S** throttle · **A/D** turn · **↑/↓** climb/dive · **SHIFT** boost |
| Free flight camera | **Drag mouse** to orbit/pan · release to ease back |
| Minimap | Click a planet/station to **autopilot** there |
| Docking | Fly near a station → **DOCK** (or press **E**) |

## The art pipeline (all local)

Every planet, station, and the intro cutscene was painted by the studio's own tools:

- **Flux schnell** on the RTX 5090 (via QwenMovieStudio `POST /api/comfy/frame`) generated the equirectangular planet textures, faction station backdrops, title key art, and the 5 cutscene keyframes.
- **Kokoro TTS** (`bm_george` narrator) voiced the intro.
- **ffmpeg** stitched the keyframes into a 32-second Ken Burns intro with crossfades and narration (`static/textures/intro.mp4`).

Build scripts live in `tools/` (`gen-art.ps1`, `gen-art2.ps1`, `build-intro.ps1`, `make-icon.ps1`).

---

*Part of the [QwenGravity](https://github.com/btrahan1) local AI studio. Built by Bart and his local AI chief of staff.*
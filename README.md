# ✈️ GREASED

**Grease it on.** A browser airliner landing game built with Three.js. Fly the D777 down the approach, keep it on the glideslope, and touch down as smoothly as you can.

**Play it:** https://greased-game.web.app (desktop and phone, upright or sideways)

## Features

- **10 challenges:** Calm Day, Crosswind, Gusty Storm, Fog, Night, Wet Runway, Short Runway, Engine Failure, Windshear and Go-Around. In Go-Around a jet taxis onto the runway, so you fly a lap through rings and land again.
- **Scoring out of 100 (grades S to F):** sink rate, g-load, touchdown point, centreline, bounces and stopping on the runway. Tail strikes and nose-first touchdowns cost points.
- **Leaderboard:** best landing per challenge and an overall total. It is kept per device, or shared by every player when a Supabase project is connected.
- **Pilot assists, on by default:** auto-throttle, flare help, auto-brake and auto-steer, for relaxed arcade handling. Turn them off for a harder flight.
- **Detailed aircraft:** landing gear that retracts with opening doors, moving flaps and spoilers, spinning engine fans and thrust reversers.
- **A living airport:** a glass terminal with jet bridges, parked jets and ground crew, PAPI lights, signs and taxiways. Around it are towns, woods, lakes, birds and traffic.
- **Phone friendly:** touch controls (throttle lever, stick, rudder, brake), a vertical layout, and lighter graphics on mobile.

## Controls

| | Keyboard | Touch |
|---|---|---|
| Pitch | `S` nose up · `W` nose down | Stick (right thumb) |
| Bank | `A` / `D` | Stick |
| Throttle | `+` / `−` | Lever (left thumb) |
| Rudder | `Q` / `E` | Rudder slider |
| Brake | `Space` | BRAKE |
| Flaps · Gear · Reverse | `F` / `Shift+F` · `G` · `R` | Buttons |
| Camera · Pause | `C` · `P` | CAM · ❚❚ |

## Run it locally

```bash
npm install
npm run dev            # http://localhost:5173 (also on your LAN for phone testing)
npm run build          # typecheck + production build into dist/
npm run sim:test       # headless flight-model checks (autoland, all challenges, drop tests)
npm run handling:test  # roll/pitch response with and without assists
```

## Shared leaderboard (optional)

1. Create a free project at [supabase.com](https://supabase.com) and run [`supabase/schema.sql`](supabase/schema.sql) in its SQL editor.
2. Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

Without these, scores are stored in the browser on each device.

## Deploy

The game is a static site. `npm run deploy` builds it and publishes to Firebase Hosting (see `firebase.json`). Any static host that serves `dist/` also works.

## Project layout

| Path | What |
|---|---|
| `src/sim/` | Deterministic flight model at a fixed 120 Hz (6-DOF, aero with stall and ground effect, engines, gear, brakes). No DOM or Three.js, so a flight can be replayed from its inputs. |
| `src/config/` | Aircraft data, runways, challenges, the go-around circuit and the airport layout |
| `src/input/`, `src/ui/` | Keyboard and multi-touch controls, pilot assists |
| `src/render/` | Scene, sky, terrain and scenery, runway and lights, terminal area, aircraft model and livery, cameras |
| `src/hud/` | Canvas HUD (speed and altitude tapes, glideslope, guidance) |
| `src/game/` | Game loop and scoring |
| `src/net/` | Leaderboard storage (local or Supabase) |
| `src/audio/` | Synthesised engine, wind and touchdown sounds, spoken callouts |

Built with TypeScript, Vite and Three.js.

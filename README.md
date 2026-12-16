# VIPER-16 // Fighter Jet Cockpit Combat Simulator

A zero-dependency 3D WebGL fighter jet cockpit simulator you can play right in your browser.

## Features
- **3D Cockpit & Green HUD**: Rotating pitch ladder, velocity vector, airspeed & altitude tapes, heading compass, targeting boxes, gun lead pipper, and animated flight stick & throttle.
- **6-DOF Jet Flight Physics**: Pitch, roll, rudder yaw, throttle/afterburner, airbrake, G-force, Angle of Attack (`AOA`), and stall behavior.
- **Sweeping Radar & Tactical Maps**:
  - **Left MFD**: Sweeping radar (`4km / 8km / 14km` zoom) showing enemy fighters, mountain/obstacle hazards, SAM towers, and incoming missiles.
  - **Right MFD & Full Map (`M`)**: Top-down tactical theater map and Radar Warning Receiver (`RWR`).
- **3 Playable Maps**:
  - **Red Canyon** — Desert mesas, winding canyon corridor & radar towers
  - **Alpine Peaks** — Snowy mountain ranges & high-altitude passes
  - **Island Strait** — Open ocean, volcanic islands & naval radar platforms
- **Combat & Audio**: 20mm Vulcan cannon, lock-on heat-seeking missiles, flare countermeasures, enemy jet & SAM AI, and procedural Web Audio sound effects.

## Controls
| Key | Action |
| --- | --- |
| `W` / `S` (or `↑` / `↓`) | Pitch nose down / up |
| `A` / `D` (or `←` / `→`) | Roll wings left / right |
| `Q` / `E` | Rudder yaw left / right |
| `Shift` / `Ctrl` | Throttle up / down (hold `Shift` for Afterburner) |
| `B` | Toggle airbrake |
| `Space` / Left Click | Fire 20mm cannon |
| `Tab` | Lock nearest enemy target |
| `X` / `Enter` / Right Click | Launch homing missile (when locked) |
| `C` | Deploy flares |
| `[` / `]` | Radar range zoom |
| `M` | Full tactical map |
| `H` / `P` | Controls help / Pause |

## Run Locally
Double-click `launch.bat` or run:
```powershell
python server.py
```
Then open `http://127.0.0.1:8765/index.html`.

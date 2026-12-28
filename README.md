# Journey — Meridian-1

A real-time WebGPU chronicle of orbital propulsion and deep-space flight.

**Live:** [https://journey.guniqueg.com](https://journey.guniqueg.com)

---

## Experience

*Journey* follows **Meridian-1** from a quiet night sky through pad assembly, ignition, upper-atmosphere twilight plume expansion, Earthrise, a three-day translunar coast, lunar flyby, and departure onto an interstellar trajectory.

The experience runs along a single normalized timeline (`0` → `1`) divided into eight continuous acts:

| Act | Name | Highlights |
| --- | --- | --- |
| `00` | **Threshold** | Title frame and opening starfield |
| `01` | **Night Sky** | Tilt down toward Launch Complex 01 |
| `02` | **Assembly** | Pad structure, booster mating, stacking, and cryogenic propellant load |
| `03` | **Liftoff** | Main ignition, pitchover, Max-Q, and upper ascent |
| `04` | **Twilight Plume** | High-altitude sunlit exhaust veil, MECO, stage separation, and fairing jettison |
| `05` | **Earthrise** | Parking orbit insertion and translunar injection (TLI) burn |
| `06` | **Translunar** | Keplerian coast across 378,000 km and lunar periapsis flyby |
| `07` | **Beyond** | Deep-space kick stage acceleration (16.6 km/s) toward a distant world |

### Controls & Navigation

- **Scroll / Touch:** Spring-damped timeline scrubbing across the full flight.
- **Auto-cruise:** Engages automatically at liftoff; pause or resume from the HUD pill or by pressing `Space`.
- **Keyboard:** `ArrowDown` / `j` and `ArrowUp` / `k` step along the timeline; `PageDown` / `PageUp` jump further; `Home` / `End` seek to start or finish; `Space` advances pre-liftoff or toggles auto-cruise in flight.
- **Chapter Rail & Telemetry:** Jump directly to any act from the side rail while live mission clock, altitude/distance, and velocity track the flight. The HUD recedes automatically during designated silent windows and respects `prefers-reduced-motion`.
- **URL Parameters:**
  - `?t=<0..1>` — Deep-link to a specific normalized timeline position (e.g. `?t=0.62`).
  - `?paused` — Start with auto-cruise paused.
  - `?debug` — Show the diagnostic overlay (backend, FPS, quality tier, timeline state).

---

## Tech Stack

- **3D & Shaders:** [Three.js](https://threejs.org/) (`0.188.0`) via `three/webgpu` (`WebGPURenderer`) and **TSL** (`three/tsl`) node materials, with automatic WebGL fallback when WebGPU is unavailable.
- **Rendering & Post-Processing:** ACES Filmic tone mapping, dynamic IBL environment reflections, shadow mapping, bloom, radial solar shafts, and film grain—plus layer-1 normal/depth prepass, GTAO, and wet-pad screen-space reflections on WebGPU. An adaptive frame-time/GPU-timer budget adjusts quality (`ultra`, `high`, `balanced`) at runtime, and planetary textures automatically fall back to `public/planets/small/` on constrained or coarse-pointer devices.
- **Frontend:** TypeScript (`^5.8.2`), vanilla DOM/CSS UI, and `@fontsource-variable/mona-sans`.
- **Build Tooling:** Vite (`^6.2.0`) targeting `esnext`, managed with `pnpm`.

---

## Local Setup

Requires [Node.js](https://nodejs.org/) and [pnpm](https://pnpm.io/).

```bash
pnpm install
pnpm dev
```

Vite serves the app locally at `http://localhost:5173`.

### Available Commands

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the Vite development server |
| `pnpm build` | Type-check (`tsc --noEmit`) and build the production bundle to `dist/` |
| `pnpm preview` | Serve the production `dist/` build locally for verification |
| `pnpm typecheck` | Run TypeScript type checking without emitting files |

---

## Production Build & Deployment

`pnpm build` produces a self-contained static site in `dist/`, including compiled JS/CSS bundles, self-hosted Mona Sans font files, and the WebP planetary texture atlases from `public/planets/`.

- **Hosting:** Deployed on Vercel using its Vite preset (`pnpm build` → `dist/`), with pushes to `main` publishing to [https://journey.guniqueg.com](https://journey.guniqueg.com). The `dist/` output can also be served from any static host or CDN over HTTPS; no server runtime or SPA fallback routes are required, and asset paths respect Vite's `BASE_URL`.

### Offline Asset Tooling (Optional)

The lunar flyby sunlight/shadow strip (`public/planets/strip.webp`) is pre-baked and checked into `public/planets/`. If `SUN` in `src/scene/flightPath.ts` or the Moon's orientation in `src/scene/models/CelestialBodies.ts` changes, it can be rebaked from SLDEM2015 JP2 tiles with:

```bash
python3 scripts/bake-moon-strip.py <source-dir>
```

Requires Python 3 with `numpy`, `Pillow`, and `libopenjp2` (see header comments in `scripts/bake-moon-strip.py` for the expected tile filenames).

---

## Asset Credits

Planetary imagery is sourced from public NASA and partner datasets (see [`public/planets/credits.txt`](public/planets/credits.txt)):

- **Earth Surface & Water Mask:** [Blue Marble Next Generation (July 2004)](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/) — NASA Earth Observatory.
- **Earth Elevation:** [GEBCO Elevation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/topography-bathymetry-maps/) — NASA Earth Observatory (packed with the water mask and city lights).
- **Earth City Lights:** [Black Marble 2016](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/) — NASA Earth Observatory, Suomi NPP VIIRS.
- **Earth Clouds:** [Blue Marble 2002 Cloud Composite](https://assets.science.nasa.gov/content/dam/science/esd/eo/content-feature/bluemarble/images/cloud_combined_2048.jpg) — NASA Earth Observatory.
- **Moon Color & Elevation:** [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/) — NASA Goddard Scientific Visualization Studio (Ernie Wright), using LROC WAC color (NASA/GSFC/Arizona State University) and LOLA elevation (NASA/GSFC/MIT) (`lroc_color_poles_8k.tif`, `ldem_16_uint.tif`).
- **Moon Flyby Lighting Strip:** [SLDEM2015](https://imbrium.mit.edu/DATA/SLDEM2015/) — LOLA and SELENE Kaguya teams (NASA/GSFC/MIT/JAXA), baked into `strip.webp` via `scripts/bake-moon-strip.py`.

All planetary maps have been resampled and encoded as WebP. Fine weather and regolith detail are procedural approximations, and the destination exoplanet is an artistic rendering.

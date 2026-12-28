# Journey

Journey is a cinematic, scroll-driven spaceflight in eight acts. Watch a rocket come together on the launch pad, follow its expanding plume through twilight, then look back at Earth as you coast past the Moon toward a distant exoplanet.

**Live site** ・ [journey.guniqueg.com](https://journey.guniqueg.com)

## Fly the route

Scroll or swipe forward and backward to control the flight. The camera, rocket, atmospheric effects, and story text follow the same timeline. Let auto-cruise carry you through parts of the flight, or use the on-screen controls to pause cruise, jump ahead, or replay.

Use ↓ and ↑ (or `j` and `k`) for small steps, Page Down and Page Up for larger jumps, and Home or End to reach either end of the flight.

## Run locally

Journey uses TypeScript, Three.js, and Vite. Three.js’s `WebGPURenderer` uses WebGPU when available and falls back to WebGL 2.

Install Node.js and pnpm, then run the following commands.

```sh
git clone https://github.com/xsqu1znt/journey.git
cd journey
pnpm install
pnpm dev
```

Open the local URL printed by Vite. To inspect a scene, append `?t=0.5&paused` to start halfway through the timeline with auto-cruise paused.

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the Vite development server |
| `pnpm typecheck` | Check TypeScript without emitting files |
| `pnpm build` | Type-check and build the site into `dist/` |
| `pnpm preview` | Serve the production build locally |

## Deployment

Vercel builds the site with `pnpm build` and serves `dist/` using its Vite preset. The project is linked to this repository; pushes to `main` deploy to [journey.guniqueg.com](https://journey.guniqueg.com).

## Project layout

- `src/main.ts` connects the timeline, renderer, and story overlay.
- `src/scroll/` and `src/timeline/` handle input, cruise speed, and act timing.
- `src/engine/` manages rendering, lighting, and post-processing.
- `src/scene/` defines the flight path, camera, models, and visual effects.
- `src/ui/` and `src/styles/` contain the story text, controls, and styling.
- `public/planets/` holds the planet textures. `scripts/bake-moon-strip.py` bakes sunlight and shadows into the lunar strip.

## Imagery credits

Earth uses NASA Earth Observatory’s Blue Marble and Black Marble imagery and GEBCO elevation data. The Moon uses NASA Goddard’s CGI Moon Kit and SLDEM2015 terrain data. Fine weather and lunar regolith are procedural approximations. The exoplanet is an artistic rendering.

See the [full asset credits and source links](public/planets/credits.txt).

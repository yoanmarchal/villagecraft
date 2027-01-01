# Project Guidelines

VillageCraft — a Vite + React + TypeScript app that procedurally generates a 3D voxel village with Three.js (`@react-three/fiber`, `@react-three/drei`; `three-bvh-csg` for hollow wall shells). Functional spec (French): [spec.md](spec.md).

## Build and test

- `npm run dev` (Vite), `npm run build` (`tsc -b && vite build`, fails on type errors), `npm run typecheck`, `npm test` (Vitest; tests sit next to the code as `*.test.ts`; `npm run test:watch`); `npm run perf` measures build and click cost by grid size (`perf/`, not part of `npm test`).
- `npm run lint` — oxlint, type-aware, `--deny-warnings` ([.oxlintrc.json](.oxlintrc.json)). Fix findings rather than disabling rules; a justified `eslint-disable-next-line` with a comment is acceptable. `oxlint --fix` wrongly drops `` `${…}` as keyof … `` casts that `tsc` needs — use `as const` there.
- `npm run fmt` / `npm run fmt:check` — oxfmt ([.oxfmtrc.json](.oxfmtrc.json)): single quotes, 120 columns, LF everywhere. Format before committing: CI fails otherwise.
- CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs format check, lint, typecheck, tests and build on `dev` and on PRs; the Pages deploy (`deploy.yml`, on `main`) runs lint + tests first. Node 26.

## Core rules

- **Grid**: [src/villageGrid.ts](src/villageGrid.ts) owns the cells and reruns `recomputeProceduralLogic()` (rules in [src/villageRules.ts](src/villageRules.ts)) after any mutation — never patch `cell.type` directly. Then call `useGridControllerStore.getState().commit()` (undo snapshot + scene refresh), never the refresh callback. Keep the `import.meta.hot?.accept(() => window.location.reload())` line at the end of `villageGrid.ts`.
- **Neighbours**: query them through `getCell()` / `hasOccupiedCell()` on a `CellLookup` ([src/utils/cellUtils.ts](src/utils/cellUtils.ts)), never the raw grid array; the lookup is rebuilt per recompute, don't cache it across mutations.
- **Two towns**: square or round ([src/town.ts](src/town.ts), [docs/village-rules.md](docs/village-rules.md)). Builders always work straight; the round town is bent when parts are merged. Use `hasColumn()` / `neighbourColumn()` instead of comparing with the grid size, and check both towns after a change to the grid, the ground or the colliders.
- **Shape only**: procedural results depend on the shape of the village, never on click order (tested for windows and arches).
- **Builders are pure**: cells are not React meshes; each `BlockType` has a parts builder in `src/render/cells/` returning `Part[]`, merged per material by [src/render/buildVillage.ts](src/render/buildVillage.ts). Builders and `cellUtils` never read `useControlStore`: a new style value goes into the store slice, `RenderSettings` and `pickRenderSettings()`. Per-cell variation is deterministic (hash of coordinates), never `Math.random()`. The build runs in a Web Worker ([src/render/villageWorker.ts](src/render/villageWorker.ts)): nothing it imports may touch the DOM, React or a store.
- **Scale**: one cell = one storey = `CELL_METERS` ([src/config/scale.ts](src/config/scale.ts), 3.36 m). Architecture follows the cell; anything people-sized (doors, steps, railings, furniture, props, the walker) is written in metres with `meters()` or placed with `HUMAN_SCALE`, never as a bare fraction of a cell. `config/scale.test.ts` reloads the modules at several cell sizes: extend it when you add a people-sized dimension.
- **Walk colliders**: a builder change that moves a wall, floor, opening or stair must be mirrored in [src/walk/cellColliders.ts](src/walk/cellColliders.ts) (same `CellContext`); `cellColliders.test.ts` walks real builds through doors and up stairs.
- **Geometry**: every geometry is built in [src/render/geometry/](src/render/geometry/) through `getGeo()` ([src/render/geometryCache.ts](src/render/geometryCache.ts)) and is shared — never mutate one. Keep small decorative parts cheap (a cell is ~1.8 k vertices). Parts are cached per building (`buildingSignature()`): a builder must not read cells outside its building and the ring around it. Fine detail (stones, tiles, cobbles, furniture) is marked `asDetail()` and hidden far away: give what it covers a base of its average colour ([docs/rendering.md](docs/rendering.md)). If `mergeParts` reads a new part field, add it to `partDigest`; the merged vertex format is also read by `growMaterial.ts` — change both together.
- **Flat path**: on flat ground `CellContext.groundAt` is null and builders must do exactly what they did before (most tests cover that path); never bake the building level into `toWorldPosition`.
- **Interiors are meant to be seen**: never hide or cull them. Parts lit by the room lamp are marked explicitly (`'room'` / `'shell'`, `asInterior()`), never guessed from position.
- **Shaders**: keep code that uses screen derivatives branch-free and NaN-free (one NaN pixel blacks out the frame through bloom); shader variants need distinct `customProgramCacheKey`s.
- **Two styles**: painted code lives behind `VC_PAINTED` / `renderStyle`; with it off, the realistic picture must stay pixel-identical. Effects between the scene and `ColorGrade` keep the alpha channel: it carries the ink ids.
- **On-demand rendering**: the canvas uses `frameloop="demand"` — anything animated must keep calling `invalidate()`.
- **Persisted defaults**: a new default never reaches existing users by itself — bump the store `version` and extend `migrateControlState()` in [src/store/controlStore.ts](src/store/controlStore.ts) (tested).
- **Tests**: geometry tests intercept the real builders during `buildVillage` with `vi.mock` (see `furnitureParts.test.ts`).

## Performance budget (phone and PC)

The app must run smoothly on a phone and on a PC: 60 frames per second aimed for, 45 at the very least, on both. [src/render/qualityBudget.ts](src/render/qualityBudget.ts) lowers the quality when a machine cannot keep up ([docs/rendering.md](docs/rendering.md)); it is a safety net, not a licence to spend.

Before presenting any change to rendering, geometry or the build, measure it A/B on the same machine (the change, then `git stash` for the baseline): `npm run perf` (build, click, GPU memory, meshes) and `npm run perf:fps` (frames per second on the real GPU, 12 × 12 and 20 × 20). A desktop GPU hides what a phone pays: report every loss, even small, and say which device was measured. A loss of a few per cent is acceptable when the visual gain is worth it; a clear drop or a slower click is a regression: fix it or drop the change, even when another metric improved. Instancing stones and tiles (`InstancedBufferGeometry`, per-instance matrix, shape rebuilt in the vertex shader) halved GPU memory but cost 13 % of the frame rate at 20 × 20 (and the user saw 244 → ~100 fps) and up to +40 ms per click: it was reverted.

## Do not reintroduce

User decisions and past bugs that no test guards — details in the linked docs.

- Stone relief stays real geometry: no shader bump or parallax for stones ([docs/exterior.md](docs/exterior.md)).
- No painted roof pattern: tiles and slates are geometry.
- Masonry beds must not run as straight lines (unequal courses, tall stones, `BED_SLACK`); joints as tight as possible (`MASONRY_JOINT`).
- Quoins: continuous chains at square (or nearly square) salient corners only — none on rounded corners; no trim strip on `Wall` cells.
- No "interior corner roundness" setting: two cells of a straight facade always meet sharp ([docs/interiors.md](docs/interiors.md)).
- L stairs stay 0.3 wide (0.2 was too narrow) ([docs/interiors.md](docs/interiors.md)).
- Keep `ColorGrade` rather than `BrightnessContrast` + `HueSaturation`, and noise after tone mapping ([docs/rendering.md](docs/rendering.md)).
- Keep the `EffectComposer` key on the AO pass (Metal blit error) and `n8ao` out of the startup chunk.

## Where the rest lives

Read the file for the area you touch first: each one records how it works, and the approaches the user already rejected.

- [docs/tooling.md](docs/tooling.md) — lint setup, formatting, blame-ignore.
- [docs/rendering.md](docs/rendering.md) — rendering pipeline, chunk cache, render settings, geometry cache and vertex format, on-demand rendering, ambient occlusion and build chunks, sky, landscape, light, surface detail, post chain.
- [docs/exterior.md](docs/exterior.md) — stone facing, quoins, parapets and merlons, roofs and spires, joinery, openings.
- [docs/interiors.md](docs/interiors.md) — hollow blocks, rounded junctions, interior light, furniture, doors, fireplaces, stairs.
- [docs/terrain.md](docs/terrain.md) — sloping terrain, terrain shape, building levels, plinth, river ([docs/water-plan.md](docs/water-plan.md) for its decisions).
- [docs/village-rules.md](docs/village-rules.md) — grid, `BlockType`s, towers, ramparts, roof ridges, arches, paving, windows, generation, grid size.
- [docs/app.md](docs/app.md) — grid controller and undo, share links, persistence, scene interaction and raycasting, loading screen, toolbar, control panel, the `window.villagecraft` API and the MCP server ([tools/mcp/](tools/mcp/README.md)).
- [docs/painted-style-plan.md](docs/painted-style-plan.md) — painted style inspired by Shadeland: analysis, steps, decisions (both passes done, remaining gaps listed at the end; painted is the default since 2027).
- [docs/walk.md](docs/walk.md) — first-person walk mode: walker physics (`src/walk/`), collision volumes built from each `CellContext` in the worker (`cellColliders`), doors that open on approach, pointer-lock controls, next steps.

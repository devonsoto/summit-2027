# Summit 2027

A personal planning app for 2027: set goals through a short research-backed walkthrough, plan races, see the whole year on one calendar, and check in once a week. Everything you complete earns elevation, which builds a mountain. A hiker climbs it as you go, and each achieved goal or finished race earns a snowboard run back down.

Built with Vite, React, TypeScript and D3 (modular packages: `d3-shape`, `d3-scale`, `d3-ease`, `d3-interpolate`, `d3-contour`). The mountain is drawn on a plain 2D canvas: no WebGL and no 3D library. There is no backend: the plan is stored in the browser's `localStorage` and can be exported and imported as JSON.

## Features

- **Goals** set through seven short steps, each backed by an entry on "Research" page, which also has a sport-psychology section.
- **Races** with A / B / C priority, a countdown to the next one, and results.
- **Calendar** of all of 2027 on one page, with fresh-start dates marked.
- **Weekly check-in**: four questions, one per ISO week.
- **The mountain**: a real, seeded terrain you can turn. Drag it (or use the arrow keys when it is focused) to look around the summit; "Reset view" puts it back, and your angle is remembered on this device (under its own key, `summit-2027:view`, so it is not part of the plan or its backups). It stands in a landscape of foothills and forest, and is shaded from a light that moves with your progress, from moonlight at the start to a low sunrise at the top, with cast shadows, cool blue shade, snow, rock and trees. What you have earned is in full colour; the rest is a blueprint with contour rings above a glowing build line. Camps at 25%, 50% and 75% get a tent when you reach them.
- **Mental plan for each race**: optional notes for six moments (weeks before, race week, race morning, during, when it hurts, after), each with collapsible guidance drawn from sport-psychology research. A race with a written "when it hurts" plan is marked "Mental plan ready". That section carries a plain safety note: it is about the ordinary discomfort of hard effort, not a reason to push through warning signs.
- **The descent**: a carved snowboard run for each goal achieved or race finished (skip it with Escape or a click; it is replaced by a plain state change when your device asks for reduced motion).
- **Progress**: an elevation profile chart of planned versus earned points across the year, readable by keyboard, with a table underneath.
- **Backups**: "Download backup" and "Restore from backup" in Settings (a JSON file). Backups from the first version of the app still load.

The thinking behind the motion and feedback is written up in [`docs/DESIGN_NOTES.md`](docs/DESIGN_NOTES.md).

## Run it locally

Requires Node 22.12 or newer (the versions of Vite and Vitest in the lockfile need it; `package.json` declares this under `engines`, which Vercel also reads).

```bash
npm install       # once
npm run dev       # development server; open the http://localhost:5173 address it prints
npm test          # unit tests (Vitest)
npm run build     # type-check, then build the static site into dist/
npm run preview   # serve the built site locally
```

## Deploy to Vercel

The app is a static site, so no `vercel.json` is needed.

**From a Git repository:** push this folder to GitHub (or GitLab / Bitbucket), then in Vercel choose *Add New → Project* and import the repository. Vercel detects the settings; if you need to enter them by hand:

| Setting | Value |
| --- | --- |
| Framework preset | Vite |
| Build command | `npm run build` |
| Output directory | `dist` |
| Install command | `npm install` |

**From the command line:**

```bash
npm i -g vercel
vercel          # preview deployment; accept the detected Vite settings
vercel --prod   # production deployment
```

`vite.config.ts` sets `base: './'`, so the built files also work from a sub-path or any other static host.

## How it works

### Elevation

| Action | Points |
| --- | --- |
| Milestone ticked off | 1 |
| Weekly check-in | 1 |
| Race finished | 5 |
| Goal achieved | 10 |

Camps mark the way: Trailhead (0%), Base Camp (25%), High Camp (50%), The Ridge (75%) and Summit (100%). Each is announced once, the first time you reach it.

The constants live in `src/lib/points.ts`. The mountain is built in proportion to *points earned ÷ points planned*, where "planned" is everything currently in the plan: every goal and its milestones, every race, and the 52 weekly check-ins. Undoing something takes its points back. Goals archived before being achieved, and races marked DNS / DNF, are left out of the plan so they do not hold the mountain back.

### Goals

"New goal" opens seven short steps: name it, why it matters, what is in your control, best outcome and main obstacle, if–then plans, milestones, and a confidence check. Only the title and deadline are required. Each step has a "Why this step" panel whose content comes from `src/data/research.ts`; the same entries are listed in full on "Research" page. No research claim, name or citation is written in the UI code. The same holds for the sport-psychology guidance, which comes from `src/data/sportPsych.ts`; athlete examples there are paraphrased with a source link and shown under the study of the same technique.

Skipped steps stay visible: each goal shows how many of the seven steps are in good shape and what is still thin.

### Calendar and dates

The calendar shows all of 2027 with weeks starting on Monday. Dates are handled as local `YYYY-MM-DD` strings throughout (`src/lib/dates.ts`); the code never parses such a string with `new Date(...)`, which would read it as UTC. Fresh-start dates (1 January, the first of each month, the first Monday of each month, and an optional birthday) get a subtle marker. Imported backups follow the same rule as the forms: goal deadlines and race dates must fall in 2027.

### Weekly check-in

One check-in per ISO week. 2027 has 52 ISO weeks; week 1 starts on Monday 4 January 2027 (1–3 January belong to the last ISO week of 2026). A week can be checked in once it has started, and earlier weeks can be filled in late. The app can be used before 2027 to plan; check-ins open when week 1 starts.

### Your data

Saved under the `summit-2027:data` key in `localStorage`, with a schema version (`src/lib/storage.ts` validates and migrates it). The current schema is version 2, which records when each race was finished; version 1 data is migrated on load, and a completed item that has no date falls back to its planned date. Use *Settings → Download backup* for a backup, and *Restore from backup* to restore it or move to another device. Clearing the browser's site data deletes the plan, so keep a backup.

## Project layout

```
src/
  data/research.ts     the verified research entries (the only source of research text)
  data/sportPsych.ts   sport-psychology techniques and sourced athlete examples (the only source of that text)
  lib/                 pure logic with unit tests beside each module (testdata.ts holds test builders)
    dates.ts           local-date helpers, ISO weeks, month grids
    points.ts          scoring and progress
    checkins.ts        check-in window, streaks, goals without progress
    goals.ts           which planning steps are still thin
    calendar.ts        what sits on each day, fresh-start dates
    terrain.ts         the mountain as a seeded heightfield, and what stands on it: trail, descent line, camps, trees, contours
    project3d.ts       the orbit camera: projection, painter's order, view-angle limits
    shading.ts         sun position, hillshade, cast shadow, occlusion, snow and rock colour
    sky.ts, random.ts  the sky for each height; seeded random numbers and noise
    sportPsych.ts      the UI's doorway to the sport-psychology file; mental-plan validation
    camps.ts           Trailhead, Base Camp, High Camp, The Ridge, Summit
    profile.ts         the planned and earned series behind the elevation profile chart
    reducer.ts         every state change
    storage.ts         load, save, validate, migrate, import
    principles.ts      the UI's only doorway to the research file
    ids.ts, motion.ts  id generation; reduced-motion check and shared animation timings
  state/               store (reducer + context + persistence) and UI context
  components/          the views, dialogs and the chart
  components/scene/    the mountain: canvas renderer and the interactive component
docs/DESIGN_NOTES.md   the game-design and motivation sources behind the feedback, with what each one changed
  styles.css           hand-written CSS, no UI library
```

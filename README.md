# Summit 2027

A personal planning app for 2027: set goals through a short research-backed walkthrough, plan races, see the whole year on one calendar, and check in once a week. Everything you complete earns elevation, which builds a mountain. A hiker climbs it as you go, and each achieved goal or finished race earns a snowboard run back down.

Built with Vite, React, TypeScript and D3 (modular packages: `d3-shape`, `d3-scale`, `d3-ease`, `d3-interpolate`, `d3-contour`). The mountain is drawn on a plain 2D canvas: no WebGL and no 3D library. The plan is stored in the browser's `localStorage` and can be downloaded and restored as a JSON backup. It needs no backend; signing in to the optional sync (below) keeps a copy in a Supabase project so a phone and a computer stay in step. The app can be installed to a phone's home screen and works offline.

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

The calendar shows all of 2027 with weeks starting on Monday. Dates are handled as local `YYYY-MM-DD` strings throughout (`src/lib/dates.ts`); the code never parses such a string with `new Date(...)`, which would read it as UTC. Fresh-start dates (1 January, the first of each month, the first Monday of each month, and an optional birthday) get a subtle marker. Restored backups follow the same rule as the forms: goal deadlines and race dates must fall in 2027.

### Weekly check-in

One check-in per ISO week. 2027 has 52 ISO weeks; week 1 starts on Monday 4 January 2027 (1–3 January belong to the last ISO week of 2026). A week can be checked in once it has started, and earlier weeks can be filled in late. The app can be used before 2027 to plan; check-ins open when week 1 starts.

### Your data

Saved under the `summit-2027:data` key in `localStorage`, with a schema version (`src/lib/storage.ts` validates and migrates it). The current schema is version 3. Version 2 recorded when each race was finished; version 3 adds each race's optional mental plan and changes no existing data. It was bumped so that an older copy of the app (for example one still cached on another device) refuses a version 3 plan instead of loading it and dropping the mental plans. Version 1 and 2 data are migrated on load, and a completed item that has no date falls back to its planned date. Use *Settings → Download backup* for a backup, and *Restore from backup* to restore it or move to another device. Clearing the browser's site data deletes the plan, so keep a backup.

## Sync across devices (optional)

Sync is off unless the site is built with two settings. Copy `.env.example` to `.env.local` for local work, or add them in Vercel under *Project → Settings → Environment Variables*, then redeploy:

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…
```

Both are public by design: the publishable key only lets a signed-in user reach their own row. Without them the app is local-only and Settings says so.

**What it needs in Supabase.** Email + password sign-in, and one table, `public.planner_state`: `user_id uuid` (primary key, default `auth.uid()`, references `auth.users` on delete cascade), `data jsonb`, `schema_version int`, and `updated_at timestamptz` set by a trigger on every insert and update. Row-level security allows a signed-in user to select, insert, update and delete only the row where `user_id = auth.uid()`. For the emailed links (confirm sign-up, reset password) to come back to the app, the site's address must be the project's *Site URL* or in its list of allowed redirect URLs (*Authentication → URL Configuration*).

**How it behaves.**

- `localStorage` stays the source of truth. The app renders from it and works offline; sync only copies the same document (the one Download backup gives you) to and from the account.
- Sign in with email and password under *Settings → Sync across devices*. Passwords rather than emailed sign-in links, because an app installed on an iPhone home screen has storage separate from Safari, so a link opened from the mail app would sign in the wrong one.
- A change on this device is uploaded about 1.5 seconds after the last edit. The synced copy is checked when you sign in, when the app loads, when it comes back into view, and when the connection returns.
- The header chip says where things stand: *Local only*, *Synced*, *Syncing…*, *Offline, saved on this device*, *Sync error*, *Sync paused: choose a version*, or *Sync paused* (the stored plan could not be read).
- When each side may replace the other, exactly:
  - *The device takes the synced copy* only when the plan on the device is identical to what it last synced (so it is an older version of the same plan), or when the device is empty and nobody emptied it there.
  - *The device uploads over a synced copy* only when you changed the plan on that device (the app records every change made in it) and the synced copy is still the exact version the device last saw. The upload is conditional on that version, so a change made elsewhere a moment earlier is noticed, not overwritten.
  - *The device also uploads without asking on a first sync when there is nothing to overwrite*: the account has no synced copy yet, or only an empty one. That includes a plan made before you ever signed in. (The exception is a plan last synced by another account: see below.)
  - *In every other case where the two differ, the app asks which to keep*: both changed; first sign-in on a device that already has a plan while the account has a different one; a plan that differs from the synced copy with no record of you changing it; or a plan that was last synced by a different account (that one also offers "keep this device local and sign out", and nothing is uploaded to the new account before you choose).
  - An empty plan is never uploaded over a synced copy that has content unless you emptied it on that device (Reset everything, or deleting the last item). Resetting on a signed-in device does empty the synced copy and, after them, your other devices; the reset dialog says so.
- **Backups.** Whenever the app replaces a plan with a different one after asking, and whenever an emptied synced copy clears a device, the plan that was replaced is first added to a list of backups on that device (when, why, which side, how many goals, races and check-ins), with Download and Delete for each under *Settings → Sync across devices*. Up to 10 are kept. A backup you have not downloaded is only ever removed by you. When the list is full, the oldest backup you have already downloaded is dropped to make room for a new one; if none has been downloaded, sync stops and asks you to download or delete one instead of going on. If a backup cannot be saved, the step that needed it does not happen. A backup this version of the app cannot read (for example one saved by a newer version) is kept exactly as stored and listed with *Download as stored* and *Delete*; a backup list that cannot be read at all is copied to `summit-2027:sync:backups:unreadable` before anything is written.
- What a backup does not cover: the ordinary case of a device with no changes of its own taking a newer synced copy keeps no backup, because the plan it replaces is the older version of the same plan. The one exception: if the incoming copy has none of the goals or races the device has (so it is probably a different plan, for instance one started afresh after the synced copy was deleted), the device's plan is backed up first.
- If the plan stored on a device cannot be read when the app starts (or is missing although that device had synced one), the app opens empty as before, any unreadable text is kept (and can be downloaded from the sync section) until the matter is settled, and sync does nothing until you press *Resume sync*. After that it takes the synced copy if the device is still empty, and asks if you have made a plan there in the meantime.
- A synced copy goes through the same validation and migration as an imported backup before it is used. One saved by a newer version of the app (a higher schema number), or one that fails validation, is refused, and nothing is changed on either side.
- Signing out leaves the plan on the device. *Delete synced copy* removes the row in the account and signs that device out. Any other device that had synced sees, the next time it syncs, that the copy is gone (it first checks that its own sign-in is still valid and looks a second time): it turns sync off, signs out and keeps its plan, without uploading it again. Signing in again on any device starts a new synced copy from that device.
- Network, permission and storage errors never touch the plan on the device; they show in the chip and in Settings. If the service ever accepts an upload without moving the row's `updated_at` (the trigger is missing), that is reported as a sync error rather than "Synced", because changes from another device could then go unnoticed; after three such uploads sync stops trying until you press *Sync now*.

Limits worth knowing: sync works on the whole plan, not item by item, so "which version?" means one whole plan or the other (the other is in the backups). A device running an older build of the app drops fields it does not know when it loads a plan, so add new fields with a schema bump if they must survive a round trip through an old client.

The rule itself is a pure function with its tests (`decideSync` in `src/lib/sync.ts`). Uploads are conditional on the `updated_at` the device last saw, so a copy changed elsewhere a moment ago is noticed rather than overwritten. Sync keeps its own bookkeeping under `summit-2027:sync` (the backups under `summit-2027:sync:backups`, the session under `summit-2027:sync:auth`); the plan under `summit-2027:data` and its schema are untouched. The Supabase library is a separate chunk that is only loaded for sync.

## Install on a phone

The app is a PWA: `public/manifest.webmanifest`, icons generated from `public/favicon.svg` (`npm run icons`), and a service worker (built by `vite-plugin-pwa`) that keeps the app shell available offline and offers a reload when a new version is ready. The worker only caches the site's own built files (the sync code chunk is cached the first time a page loads it, so someone who never signs in never downloads it); requests to Supabase are never cached.

- **iPhone or iPad (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu → *Install app*, or the *Install Summit* button in Settings when the browser offers it.

The installed app has its own storage, separate from the browser tab. Sign in to sync in both (or download a backup and restore it there) to bring the plan across.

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
    sync.ts            sync rule (decideSync), bookkeeping, status wording: pure
    syncEngine.ts      runs the rule against a remote store; syncRemote.ts is the Supabase table adapter
    syncLoader.ts      loads syncRuntime.ts (Supabase client + engine) on demand
    principles.ts      the UI's only doorway to the research file
    ids.ts, motion.ts  id generation; reduced-motion check and shared animation timings
  state/               store (reducer + context + persistence), UI context, and sync.tsx (sync provider)
  pwa.ts               service-worker registration, update and install prompts
  components/          the views, dialogs and the chart
  components/scene/    the mountain: canvas renderer and the interactive component
docs/DESIGN_NOTES.md   the game-design and motivation sources behind the feedback, with what each one changed
  styles.css           hand-written CSS, no UI library
```

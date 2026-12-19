# Design notes: game feel, feedback and the limits of gamification

Round 2 of Summit 2027 added a D3-built mountain, a descent with "game feel", camps, and an elevation profile chart. These are the principles that shaped it, each with the source it comes from and the concrete change it drives in the app.

How each source was read, in December 2026:

- **Read directly:** the MDA paper, the Pichlmair & Johansen survey, Swink's 2007 article, the d3-ease documentation, and Cameron, Banko & Pierce (2001).
- **Read only through a summary or record page, not the original:** the "Juice It or Lose It" talk (GDC Vault session page and the survey's account of it; the talk was not watched), Swink's book *Game Feel* (only his article), the twelve principles of animation (Wikipedia's summary of Johnston & Thomas), Deci, Koestner & Ryan 1999 (the abstract, from a university repository page), Kao's juiciness study (as reported in the survey), and Silverman & Barasch (the authors' own INSEAD article and a Psychology Today summary; the journal paper was not read).

Each section says which applies. The wording is paraphrase, not quotation.

**The guardrail that overrides everything else.** The app's own research page includes self-determination theory. Feedback in this app must be *informational* (it tells you something true about your own progress) and never *controlling* (it tries to make you do something). So: no invented points, no loot, no nagging, no guilt, and nothing is ever taken away for a missed week.

---

## 1. Start from the feeling, then work back to the rules

**Source.** Hunicke, LeBlanc & Zubek, "MDA: A Formal Approach to Game Design and Game Research" (developed at the GDC Game Design and Tuning Workshop, 2001–2004). <https://users.cs.northwestern.edu/~hunicke/MDA.pdf>

**Idea.** A designer builds mechanics, which produce run-time behaviour (dynamics), which produce a feeling (aesthetics). The player meets these in the opposite order: feeling first. So decide the feeling, then choose mechanics that produce it.

**In the app.** The target feelings are *challenge* (a climb with a visible top) and *discovery* (a mountain that does not exist until you build it), two of the paper's eight kinds of fun. Mechanics were chosen backwards from that: the peak is drawn as a blueprint and filled in layer by layer; camps mark the way; the sky moves from night to sunrise as you climb.

## 2. Watch the feedback loops, especially the ones that punish whoever is behind

**Source.** Same MDA paper, the Monopoly example: the leader gets ever stronger, the gap widens, and the players who are behind lose interest.

**Idea.** A loop that rewards the leader and penalises the trailer makes people give up.

**In the app.** Nothing compounds and nothing is lost. A missed week does not remove elevation, each camp is announced once and never again, and the chart shows the gap to plan as a plain number ("3 behind") rather than a warning. The one loop that does bite is shown honestly as a design note for the owner: adding a new goal raises "planned", so the percentage drops. That is real information about the plan, so it is kept.

## 3. Polish has three jobs, and only one of them is "juice"

**Source.** Pichlmair & Johansen, "Designing Game Feel: A Survey" (2020), arXiv:2011.09201. <https://arxiv.org/pdf/2011.09201>

**Idea.** The survey separates polish into *tuning* (things behave predictably), *juicing* (amplifying feedback so an action feels significant and its importance is signalled) and *streamlining* (acting on what the person meant, removing friction).

**In the app.**
- Tuning: one shared set of durations and easing curves (`--dur-*`, `--ease-*` in `styles.css`; `DURATION` in `src/lib/motion.ts`), so everything moves the same way.
- Juicing: reserved for the two real events, a goal achieved and a race finished.
- Streamlining: the page scrolls to the mountain before a ride; focus lands on the new goal's card after saving; the ride can be skipped with Escape or a click and never blocks input.

## 4. Scale the response to the size of the achievement

**Source.** Same survey: amplification exists to signal *how important* an event is; and Jonasson & Purho's talk "Juice It or Lose It" (GDC Europe 2012, Independent Games Summit), where a plain game is made satisfying on stage by layering feedback. Session record: <https://gdcvault.com/play/1016487/> (I read the session description and the survey's account of the talk, not the talk itself.)

**Idea.** If everything is celebrated equally, nothing is.

**In the app.** Four sizes of response, matched to the points:
| Event | Points | Response |
| --- | --- | --- |
| Milestone or check-in | 1 | The hiker takes a few steps; a small "+1" rises and fades |
| Camp reached | n/a | A quiet one-line note, once ever per camp |
| Race finished | 5 | The full descent, modest camera move |
| Goal achieved | 10 | The full descent, a closer camera move and a larger heading |

## 5. Too much juice hides what matters

**Source.** Same survey: heavy effects can make it hard to see which parts of a system matter, and it reports a study (Kao) in which moderate juiciness did better than both none and extreme. Swink gives the same advice: add only what is essential. <https://www.gamedeveloper.com/design/game-feel-the-secret-ingredient> (Steve Swink, "Game Feel: The Secret Ingredient", 2007.)

**In the app.** No screen shake, no confetti, no sound, no looping animation anywhere. Snow is thrown only at turn apexes and at the stop. The camera moves by at most 14%. The parallax on the ranges is a few pixels. Everything outside the hero is still unless you touch it.

## 6. Context and metaphor make motion mean something

**Source.** Swink (2007), as above: of the six layers he lists (input, response, context, polish, metaphor, rules), *context* gives motion meaning and *metaphor* sets expectations about how a thing should move.

**In the app.** The metaphor is literal and consistent: points are elevation, the plan is a mountain, a finished race is a run down it. The scene has real context so the hiker's position can be read at a glance: strata lines every 22 units of height, a tree line, a snow line, three camps and a trailhead sign. The chart on the Progress page uses the same vocabulary (an "elevation profile" with the camps as heights).

## 7. Anticipation, then action, then follow-through

**Source.** The twelve principles of animation, from Johnston & Thomas, *The Illusion of Life* (1981), as summarised at <https://en.wikipedia.org/wiki/Twelve_basic_principles_of_animation>.

**Idea.** A movement reads as intentional when it is prepared (anticipation), and as having weight when loose parts keep going after the body stops (follow-through). Squash and stretch conveys weight while keeping volume constant.

**In the app.** The descent has three beats: a 380 ms crouch before the drop (the rider squashes to 76% height and widens to roughly keep volume), the ride, and a 520 ms sliding stop where the board swings across the slope, a fan of snow keeps travelling, and the rider settles with a slight overshoot. A newly reached camp's tent "pitches" up from the ground with the same overshoot curve.

## 8. Slow in, slow out; and move along arcs

**Source.** Same twelve principles (slow in and slow out; arcs), and the D3 easing documentation, which describes easing as distorting time to control apparent motion, most often for slow-in, slow-out. <https://d3js.org/d3-ease>

**In the app.** Nothing moves linearly. The ride uses `easePolyInOut` (ease into speed, ease out to the run-out); climbs and the walk back use `easeCubicInOut`; the settle uses `easeBackOut`. The descent line is a Catmull-Rom curve through alternating turn apexes, so the rider travels in arcs, never in straight segments, and the trail is a monotone curve so the hiker never loses height. The hiker's walk is paced by distance along the path, not by height, so he does not speed up on steep sections.

## 9. Rewards that feel controlling undermine the motivation you started with

**Source.** Deci, Koestner & Ryan (1999), "A meta-analytic review of experiments examining the effects of extrinsic rewards on intrinsic motivation", *Psychological Bulletin*, 125(6), 627–668. doi:10.1037/0033-2909.125.6.627. Abstract read via <https://pure.ewha.ac.kr/en/publications/a-meta-analytic-review-of-experiments-examining-the-effects-of-ex/>.

**Idea.** Across 128 experiments, tangible rewards that were expected and tied to doing, finishing or performing a task reduced people's free-choice interest in it, while positive feedback increased both free-choice behaviour and reported interest.

**Caveat.** These were mostly short laboratory tasks with tangible rewards such as money or prizes. Points in a personal planner are not the same thing, and the finding has been disputed (Cameron, Banko & Pierce 2001, *The Behavior Analyst* 24(1), argue the negative effects are narrower: <https://pmc.ncbi.nlm.nih.gov/articles/PMC2731358>). It is used here as a reason for caution, not as proof that points are harmful.

**In the app.** Elevation is a *measure*, not a prize: every point corresponds to something you chose and did, the scoring is published on the Settings page, and there is nothing to spend, unlock or lose. No badges beyond the four camps, which are simply quarter-marks of your own plan. All celebration copy states what happened ("Goal achieved", "High Camp reached. 50% of the planned elevation is behind you") and never tells you what to do next.

## 10. A broken streak demotivates, so do not rub it in

**Source.** Silverman & Barasch, "On or Off Track: How (Broken) Streaks Affect Consumer Decisions", *Journal of Consumer Research* 49(6), 2023, doi:10.1093/jcr/ucac029, as described by the authors at <https://knowledge.insead.edu/marketing/consumer-streaks-are-motivating-key-keeping-them-alive> and by Art Markman at <https://www.psychologytoday.com/us/blog/ulterior-motives/202306/how-broken-streaks-sap-motivation>. (I read those two accounts, not the paper.)

**Idea.** Seeing an intact streak makes people more likely to continue; seeing a broken one highlighted makes them less likely to. The harm is smaller when the streak can be repaired, and counting weekly rather than daily is gentler. The authors advise against announcing a break.

**Caveat.** This one comes from Markman's Psychology Today summary, not from the authors' article: he notes that the studies used very short streaks in lab settings, so how people respond to long-running streaks is less clear.

**In the app.** The streak is weekly, not daily. It does not break while the current week is still open. A missed week can be filled in late, which repairs the streak. There is no notification, colour change or message when a streak ends, and the check-in page shows "longest" and "done N of 52" next to it so one number never carries the whole story. Points earned are never removed.

## 11. Clear goals and immediate, legible feedback

**Source.** MDA (mechanics should make the intended dynamics visible) together with Swink's *response* layer (the system should react at once and readably to what you did).

**In the app.** Every tick has an immediate, visible consequence in the same place: the number changes, the hiker moves, the mountain grows. The header now always says what is next and how far away it is ("High Camp in 3 pts"). The elevation profile answers the two questions a plan raises, "where should I be by now?" and "where am I?", as a dashed planned line and a solid earned area with a "today" rule.

## 12. A chart should say one thing plainly

**Source.** General data-visualisation practice rather than a single reference: label directly, avoid decoration, never rely on colour alone.

**In the app.** The profile has two series only, labelled at their ends instead of in a detached legend; planned is dashed and earned is solid and filled, so they differ by shape as well as colour; races are flags and deadlines are diamonds on their own rows; filled means done. It can be read week by week with the arrow keys, announces the focused week to assistive technology, and has a month-by-month table underneath.

---

## Round 3: the mountain as terrain

The same principles, applied to a mountain you can turn:

- **Context (6).** The peak is now a heightfield with ridges, gullies and a shoulder, shaded from a light source, so height and steepness can be read from any side. The light is tied to progress: a high, cool moon at the start, a low, warm sun at the summit. Lambertian shading, a soft cast shadow, darker gullies and a slight fade with distance do the work that outlines did in the flat version.
- **Legible feedback (11).** Built ground is solid and lit; unbuilt ground is a wire blueprint above a flat "deck" at the build height, ringed by the orange build line (a `d3-contour` at that height). The hiker stands on that line.
- **Streamlining (3).** Dragging turns the mountain and nothing else; a vertical swipe on a phone still scrolls the page. A click is told apart from a drag by distance moved, so skipping a ride never fights with looking around. The angle is kept where it is left and remembered.
- **Restraint (5).** No inertia, no auto-rotation. The only automatic camera move is during a ride, when the camera turns just far enough to keep the rider in view and then returns to the angle it was left at. With reduced motion there is no camera move at all, but dragging still works.
- **Staging (7).** The peak fills about three quarters of the scene and stands in a landscape of foothills that fade into the distant ranges, so the eye goes to the summit first. What is not built yet is the same relief drawn as a blueprint with contour rings; a thin glowing line marks the height reached.
- **Honesty about the trade.** The terrain is drawn as small flat cells. At rest they are a few pixels across and read as a smooth surface with a faint texture; while the mountain is moving it is drawn coarser to keep up, and looks blockier until it settles.

## What was deliberately left out

- Sound: left out by design.
- Screen shake, confetti, combo counters, levels, XP, leaderboards, daily login rewards.
- Reminders or notifications of any kind.
- Any message triggered by *not* doing something.

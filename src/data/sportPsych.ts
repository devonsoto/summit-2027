// Summit 2027 — sport-psychology principles for race preparation and race day.
// Research references were checked against publisher, repository or index
// records in December 2026; summaries are paraphrases. Athlete examples are
// paraphrased from pages that were opened and read, and each one sits under a
// principle whose cited peer-reviewed study covers that same technique.
// Self-contained on purpose: no imports.

export type RaceMoment =
  | 'weeks-before'
  | 'race-week'
  | 'race-morning'
  | 'during'
  | 'when-it-hurts'
  | 'after';

export interface AthleteExample {
  athlete: string;
  sport: string;
  note: string; // 1–2 sentences, own words, only what the source supports
  sourceTitle: string; // publication + headline
  sourceDate?: string; // as printed
  url: string;
  kind: 'own-words' | 'reported'; // athlete's own account vs third-party report
}

export interface SportPrinciple {
  id: string;
  name: string;
  summary: string;
  howTo: string;
  appUse: string;
  citation: string;
  url?: string;
  evidenceNote?: string;
  moments: RaceMoment[];
  examples: AthleteExample[];
}

export const ATHLETE_DISCLAIMER: string =
  'Athlete examples only illustrate what a technique looks like in practice; they are anecdotes, not evidence that the technique works or that it explains that athlete\u2019s results.';

export const SPORT_PRINCIPLES: SportPrinciple[] = [
  {
    id: 'self-talk',
    name: 'Self-talk',
    summary:
      'Planned phrases you say to yourself can improve sport performance, and in one endurance experiment two weeks of practising motivational phrases let cyclists ride longer to exhaustion while rating the effort as lower.',
    howTo:
      'Write two short phrases before race day, one for the middle of the race and one for the hardest part, and practise saying them in your hard training sessions so they are automatic when you need them.',
    appUse:
      "Shown as guidance in the \"Weeks before\", \"During the race\" and \"When it hurts\" sections of each race's mental plan, where you can write your cue phrases in your own words.",
    citation:
      'Hatzigeorgiadis, A., Zourbanos, N., Galanis, E., & Theodorakis, Y. (2011). Self-talk and sports performance: A meta-analysis. Perspectives on Psychological Science, 6(4), 348–356. Endurance trial: Blanchfield, A. W., Hardy, J., de Morree, H. M., Staiano, W., & Marcora, S. M. (2014). Talking yourself out of exhaustion: The effects of self-talk on endurance performance. Medicine & Science in Sports & Exercise, 46(5), 998–1007.',
    url: 'https://doi.org/10.1177/1745691611413136',
    evidenceNote:
      'The meta-analysis (32 studies, 62 effect sizes) found a moderate overall effect (ES = 0.48), larger for fine-motor and newly learned tasks than for gross-motor ones, and larger when people were trained in the technique. The endurance trial was small (24 people, lab cycling: 637 to 750 seconds in the self-talk group, no change in controls), so it shows promise rather than proof for race conditions.',
    moments: ['weeks-before', 'during', 'when-it-hurts'],
    examples: [
      {
        athlete: 'Courtney Dauwalter',
        sport: 'Ultramarathon running',
        note:
          'In a long profile she describes telling herself during the worst stretches that everything is fine and that she is fine, and reminding herself before races that the discomfort is what will make her better.',
        sourceTitle: 'The Ringer — "Inside the Pain Cave" (Mirin Fader)',
        sourceDate: 'August 30, 2022',
        url: 'https://www.theringer.com/2022/08/30/sports/courtney-dauwalter-ultra-running-marathon',
        kind: 'own-words',
      },
    ],
  },
  {
    id: 'imagery',
    name: 'Imagery (mental rehearsal)',
    summary:
      'Rehearsing a performance in your mind, without moving, produces a small but reliable improvement in later performance.',
    howTo:
      'In the weeks before a race, spend a few minutes several times a week picturing specific parts of the day in detail: the start, each transition or key climb, a bad patch and how you respond, and the finish.',
    appUse:
      "Shown as guidance in the \"Weeks before\", \"Race week\" and \"Race morning\" sections of each race's mental plan, where you can note what you will rehearse in your head.",
    citation:
      'Toth, A. J., McNeill, E., Hayes, K., Moran, A. P., & Campbell, M. (2020). Does mental practice still enhance performance? A 24 year follow-up and meta-analytic replication and extension. Psychology of Sport and Exercise, 48, 101672.',
    url: 'https://doi.org/10.1016/j.psychsport.2020.101672',
    evidenceNote:
      'Across 37 studies the effect was small (r = 0.131) and depended on how long people practised, the type of task and the type of imagery. Imagery adds to physical training; it does not replace it. A systematic review of endurance studies (McCormick, Meijen & Marcora, 2015) also found imagery among the interventions that consistently helped.',
    moments: ['weeks-before', 'race-week', 'race-morning'],
    examples: [
      {
        athlete: 'Jude Bellingham',
        sport: 'Football',
        note:
          'He told his club\u2019s channel that he likes to visualise the match beforehand, including the pitch, the grass and his positions, that he has done so throughout his career, and that it leaves him calmer going in.',
        sourceTitle:
          'Real Madrid official site — "Bellingham: \u2018He marcado dos buenos goles gracias al juego de equipo\u2019"',
        sourceDate: '7 October 2023',
        url: 'https://www.realmadrid.com/es-ES/noticias/futbol/primer-equipo/actualidad/bellingham-he-marcado-dos-buenos-goles-gracias-al-juego-de-equipo',
        kind: 'own-words',
      },
      {
        athlete: 'Cristiano Ronaldo',
        sport: 'Football',
        note:
          'According to WHOOP\u2019s write-up of the podcast episode, he pictures moments such as arriving at the stadium, the warm-up and the game itself before matches, because rehearsing them in advance makes him feel readier when they come.',
        sourceTitle:
          'WHOOP Podcast — "How Cristiano Ronaldo trains, recovers, and stays at the top"',
        sourceDate: 'Originally published May 15, 2024',
        url: 'https://www.whoop.com/au/en/thelocker/podcast-272-cristiano-ronaldo-the-worlds-best-footballer-like-youve-never/',
        kind: 'reported',
      },
      {
        athlete: 'Kristian Blummenfelt',
        sport: 'Triathlon',
        note:
          'Ahead of the Paris 2024 Games he said he visualises winning the race, in particular the finish line. That is picturing the outcome, whereas the how-to above recommends rehearsing the process.',
        sourceTitle:
          'Olympics.com — "Kristian Blummenfelt exclusive: \u2018In one way you have to be robotic\u2019"',
        url: 'https://olympics.com/en/news/kristian-blummenfelt-exclusive-tour-de-france-olympics-legacy-gold',
        kind: 'own-words',
      },
    ],
  },
  {
    id: 'pre-performance-routine',
    name: 'Pre-performance routine',
    summary:
      'Doing the same short sequence of actions and thoughts before you perform improves performance, with and without pressure.',
    howTo:
      'Fix a race-morning sequence (wake time, breakfast, kit check, warm-up) and a 20-second start-line routine such as one slow breath, one cue phrase and a look at the first landmark, then rehearse both before key training sessions.',
    appUse:
      "Shown as guidance in the \"Weeks before\" and \"Race morning\" sections of each race's mental plan; the race-morning box asks for your routine step by step.",
    citation:
      'Rupprecht, A., Tran, U., & Gröpel, P. (2024). The effectiveness of pre-performance routines in sports: A meta-analysis. International Review of Sport and Exercise Psychology, 17(1), 39–64. (Published online 2021.)',
    url: 'https://doi.org/10.1080/1750984X.2021.1944271',
    evidenceNote:
      'Based on 112 effect sizes: a small gain in before-and-after studies (standardised mean change 0.31) and moderate gains in experiments under low pressure (g = 0.64) and under pressure (g = 0.70). The studies are mostly of skills with a few seconds to prepare, such as a serve, putt or kick, so using a routine for a race start is this app\u2019s extension of the evidence, not a finding of the meta-analysis.',
    moments: ['weeks-before', 'race-morning'],
    examples: [
      {
        athlete: 'Cristiano Ronaldo',
        sport: 'Football',
        note:
          'According to WHOOP\u2019s write-up of the podcast episode, the deep breath he takes before a free kick or penalty is a deliberate habit that settles him, and one he practises in training so it is there in matches.',
        sourceTitle:
          'WHOOP Podcast — "How Cristiano Ronaldo trains, recovers, and stays at the top"',
        sourceDate: 'Originally published May 15, 2024',
        url: 'https://www.whoop.com/au/en/thelocker/podcast-272-cristiano-ronaldo-the-worlds-best-footballer-like-youve-never/',
        kind: 'reported',
      },
    ],
  },
  {
    id: 'process-goals-race-day',
    name: 'Process goals on race day',
    summary:
      'In sport studies, goals about what you do (your pacing, form, fuelling) improved performance far more than goals about your result relative to others.',
    howTo:
      'For each race write three things you fully control, for example a pace or effort cap for the first third, a fuelling interval and a form cue, and judge the day against those as well as the clock.',
    appUse:
      "Shown as guidance in the \"Race week\" and \"During the race\" sections of each race's mental plan, in the same form as the race's goal time, so you can write the process cues you will hold to.",
    citation:
      'Williamson, O., Swann, C., Bennett, K. J. M., Bird, M. D., Goddard, S. G., Schweickle, M. J., & Jackman, P. C. (2024). The performance and psychological effects of goal setting in sport: A systematic review and meta-analysis. International Review of Sport and Exercise Psychology, 17(2), 1050–1078. (Published online 2022.)',
    url: 'https://doi.org/10.1080/1750984X.2022.2116723',
    evidenceNote:
      'Reported effects were d = 1.36 for process goals, 0.44 for performance goals and 0.09 for outcome goals across 27 studies, but results varied widely, 20 of the 27 studies were not randomised, and the outcome-goal figure rests on two studies.',
    moments: ['race-week', 'during'],
    examples: [],
  },
  {
    id: 'reappraise-nerves',
    name: 'Reading nerves as readiness',
    summary:
      'Treating a pounding heart as a sign you are ready, rather than trying to calm down, improved performance in pressured tasks, and athletes who see a demanding event as a challenge they have the resources for tend to perform better than those who see it as a threat.',
    howTo:
      'When the nerves arrive on race morning, say to yourself that this is your body getting ready, then list two pieces of training that prove you can meet the day.',
    appUse:
      "Shown as guidance in the \"Race morning\" section of each race's mental plan.",
    citation:
      'Brooks, A. W. (2014). Get excited: Reappraising pre-performance anxiety as excitement. Journal of Experimental Psychology: General, 143(3), 1144–1158. See also Hase, A., O\u2019Brien, J., Moore, L., & Freeman, P. (2019). The relationship between challenge and threat states and performance: A systematic review. Sport, Exercise, and Performance Psychology, 8(2), 123–144.',
    url: 'https://doi.org/10.1037/a0035325',
    evidenceNote:
      'The Brooks experiments used singing, public speaking and maths, not sport. The Hase review (38 studies) supports the benefit of a challenge state but notes inconsistent measures and designs. A separate systematic review of choking interventions (Gröpel & Mesagno, 2019) found no effect for reappraisal cues, so treat this as plausible and low-cost rather than established for racing.',
    moments: ['race-morning'],
    examples: [],
  },
  {
    id: 'attentional-focus',
    name: 'Where you put your attention',
    summary:
      'In endurance exercise, attending to things you can act on, such as cadence, technique and relaxing, can improve pacing or economy without making the effort feel harder, while dwelling on how bad your body feels tends to raise perceived effort and pure distraction tends to slow you down.',
    howTo:
      'Run a repeating check every kilometre or every few minutes: pace or effort, one form cue, drop the shoulders, then eyes back on the course.',
    appUse:
      "Shown as guidance in the \"During the race\" and \"When it hurts\" sections of each race's mental plan; the during-the-race box asks what you will pay attention to.",
    citation:
      'Brick, N. E., MacIntyre, T. E., & Campbell, M. J. (2016). Thinking and action: A cognitive perspective on self-regulation during endurance performance. Frontiers in Physiology, 7, 159. See also Brick, N., MacIntyre, T., & Campbell, M. (2014). Attentional focus in endurance activity: New paradigms and future directions. International Review of Sport and Exercise Psychology, 7(1), 106–134.',
    url: 'https://doi.org/10.3389/fphys.2016.00159',
    evidenceNote:
      'These are narrative reviews, not meta-analyses, and the 2014 review stresses that more than three decades of research on association versus dissociation had not reached consensus because of inconsistent definitions and methods.',
    moments: ['during', 'when-it-hurts'],
    examples: [],
  },
  {
    id: 'relax-the-face',
    name: 'Relax the face',
    summary:
      'In a lab study, trained runners used slightly less oxygen at the same speed when they smiled than when they frowned or ran normally, and frowning made the effort feel harder.',
    howTo:
      'When a hard patch starts, unclench the jaw and smile for a few seconds at a time instead of grimacing.',
    appUse:
      "Shown as guidance in the \"During the race\" and \"When it hurts\" sections of each race's mental plan, where it can be one of your cues.",
    citation:
      'Brick, N., McElhinney, M., & Metcalfe, R. S. (2018). The effects of facial expression and relaxation cues on movement economy, physiological, and perceptual responses during running. Psychology of Sport and Exercise, 34, 20–28.',
    url: 'https://pure.ulster.ac.uk/en/publications/the-effects-of-facial-expression-and-relaxation-cues-on-movement--2/',
    evidenceNote:
      'A single study of 24 trained runners doing six-minute runs at a moderate intensity; the oxygen-cost differences were small (d of about 0.2), heart rate did not differ, and it has not been tested at race intensity or duration.',
    moments: ['during', 'when-it-hurts'],
    examples: [
      {
        athlete: 'Eliud Kipchoge',
        sport: 'Marathon running',
        note:
          'An article about his sub-two-hour marathon reports that he once said smiling and being happy can trigger the mind to feel the legs.',
        sourceTitle:
          'South China Morning Post — "Why Eliud Kipchoge smiles during sub-two hour marathon – the science behind the historic grin" (Mark Agnew)',
        url: 'https://www.scmp.com/sport/outdoor/trail-running/article/3032776/why-eliud-kipchoge-smiles-during-sub-two-hour-marathon',
        kind: 'reported',
      },
    ],
  },
  {
    id: 'perception-of-effort',
    name: 'Protect your perception of effort',
    summary:
      'Arriving mentally tired makes the same physical effort feel harder and brings exhaustion sooner, even though heart, lungs and muscles respond the same way.',
    howTo:
      'Keep the day before and the morning of a race free of demanding mental work and avoidable decisions: settle logistics, kit and pacing plan earlier in the week.',
    appUse:
      "Shown as guidance in the \"Race week\" and \"Race morning\" sections of each race's mental plan; the race-week box asks what you will settle early.",
    citation:
      'Marcora, S. M., Staiano, W., & Manning, V. (2009). Mental fatigue impairs physical performance in humans. Journal of Applied Physiology, 106(3), 857–864.',
    url: 'https://doi.org/10.1152/japplphysiol.91324.2008',
    evidenceNote:
      'A crossover study of 16 people: after 90 minutes of a demanding cognitive task, cycling time to exhaustion fell from about 754 to 640 seconds and perceived exertion was higher. It is a lab test to exhaustion, not a race, though a later systematic review (McCormick, Meijen & Marcora, 2015) reached the same conclusion about mental fatigue.',
    moments: ['race-week', 'race-morning'],
    examples: [],
  },
  {
    id: 'pressure-proofing',
    name: 'Pressure-proofing',
    summary:
      'A systematic review of ways to stop athletes underperforming under pressure found the most support for a pre-performance routine and for practising under mild, realistic pressure beforehand.',
    howTo:
      'Add a little pressure to a few key sessions, for example a timed effort with a training partner watching or a rehearsal race in full kit, and use your start-line routine each time.',
    appUse:
      "Shown as guidance in the \"Weeks before\" and \"Race morning\" sections of each race's mental plan; the weeks-before box asks what you will practise in training.",
    citation:
      'Gröpel, P., & Mesagno, C. (2019). Choking interventions in sports: A systematic review. International Review of Sport and Exercise Psychology, 12(1), 176–201.',
    url: 'https://doi.org/10.1080/1750984X.2017.1408134',
    evidenceNote:
      'The review covered 47 studies up to April 2017 and 13 interventions; routines, quiet-eye training, left-hand contractions and acclimatisation had the most support, while goal setting, neurofeedback and reappraisal cues showed no effect on choking. The review was not specific to endurance events.',
    moments: ['weeks-before', 'race-morning'],
    examples: [],
  },
  {
    id: 'mindfulness',
    name: 'Mindfulness and acceptance',
    summary:
      'Regular mindfulness practice, noticing sensations and thoughts without fighting them, improved athletes\u2019 mindfulness and psychological measures, with early signs of a performance benefit in precision sports.',
    howTo:
      'Practise for a few minutes most days in the build-up; in a race, when discomfort rises, name what you feel, let it be there, and return to your next process cue.',
    appUse:
      "Shown as guidance in the \"Weeks before\" and \"When it hurts\" sections of each race's mental plan.",
    citation:
      'Bühlmayer, L., Birrer, D., Röthlin, P., Faude, O., & Donath, L. (2017). Effects of mindfulness practice on performance-relevant parameters and performance outcomes in sports: A meta-analytical review. Sports Medicine, 47(11), 2309–2321.',
    url: 'https://doi.org/10.1007/s40279-017-0752-9',
    evidenceNote:
      'Only nine trials with 290 athletes, rated fair in quality. The performance result comes from shooting and dart throwing alone, so there is no direct evidence here for endurance racing, and the authors call for better trials.',
    moments: ['weeks-before', 'when-it-hurts'],
    examples: [],
  },
  {
    id: 'self-compassion-after-setbacks',
    name: 'Self-compassion after setbacks',
    summary:
      'A one-week self-compassion programme reduced self-criticism, rumination and worry about mistakes in self-critical athletes, and the effect was still present a month later.',
    howTo:
      'After a bad race or missed session, write three lines: what happened, what you would say to a training partner in the same position, and the one thing you will change next time.',
    appUse:
      "Shown as guidance in the \"After\" section of each race's mental plan, which asks how you will look back on the race whatever the result.",
    citation:
      'Mosewich, A. D., Crocker, P. R. E., Kowalski, K. C., & DeLongis, A. (2013). Applying self-compassion in sport: An intervention with women athletes. Journal of Sport & Exercise Psychology, 35(5), 514–524.',
    url: 'https://doi.org/10.1123/jsep.35.5.514',
    evidenceNote:
      'One randomised study of 51 self-critical varsity women athletes; it measured self-criticism, rumination and concern over mistakes, not performance, and has not been shown in men or in professional athletes. The example below describes accepting imperfection, which is close to but not the same as the programme that was tested.',
    moments: ['after'],
    examples: [
      {
        athlete: 'Jude Bellingham',
        sport: 'Football',
        note:
          'Speaking on World Mental Health Day, he said he keeps his confidence up by reassuring himself and by accepting that he will not be perfect in every action or win every game.',
        sourceTitle: 'Laureus — "Jude Bellingham on World Mental Health Day"',
        sourceDate: '10 October 2025',
        url: 'https://www.laureus.com/news/jude-bellingham-on-world-mental-health-day',
        kind: 'own-words',
      },
    ],
  },
  {
    id: 'psychological-skills-overall',
    name: 'Mental skills are trainable',
    summary:
      'A systematic review of endurance studies found that imagery, self-talk and goal setting consistently improved performance, and a review of 30 meta-analyses across sport found a moderate overall benefit of performance-enhancing psychological factors.',
    howTo:
      'Pick one skill for this training block, practise it in sessions for several weeks, and note after each race whether you actually used it.',
    appUse:
      "Shown as guidance in the \"Weeks before\" and \"After\" sections of each race's mental plan. A race with a written \"When it hurts\" plan is marked \"Mental plan ready\" on its card.",
    citation:
      'McCormick, A., Meijen, C., & Marcora, S. (2015). Psychological determinants of whole-body endurance performance. Sports Medicine, 45(7), 997–1015. See also Lochbaum, M., Stoner, E., Hefner, T., Cooper, S., Lane, A. M., & Terry, P. C. (2022). Sport psychology and performance meta-analyses: A systematic review of the literature. PLOS ONE, 17(2), e0263408.',
    url: 'https://doi.org/10.1007/s40279-015-0319-6',
    evidenceNote:
      'McCormick and colleagues reviewed 46 studies but rated only one intervention study as strong quality, found few placebo comparisons and few studies in real competition, and could not say whether learning several skills beats learning one. The Lochbaum review reports d = 0.51 overall, drawing heavily on correlational work and student samples.',
    moments: ['weeks-before', 'after'],
    examples: [],
  },
];

// Summit 2027 — evidence base for the goal-setting flow.
// Every reference below was checked against a publisher, repository, university
// or encyclopedia record in December 2026. Summaries are paraphrases, not quotes.
// Details that could not be confirmed (some DOIs, page ranges, birth years) are
// deliberately left out rather than guessed.
// Not cited on purpose: the so-called Harvard/Yale "written goals" study, which
// is an urban legend with no underlying data.

export type Era = 'historical' | 'living';
export type Field = 'psychology' | 'philosophy';
export type Step =
  | 'specific'
  | 'why'
  | 'control'
  | 'obstacle'
  | 'ifthen'
  | 'milestones'
  | 'confidence'
  | 'review'
  | 'calendar';

export interface Principle {
  id: string; // kebab-case, unique
  name: string;
  thinker: string;
  era: Era; // living vs deceased, as verified for the named thinker
  field: Field;
  years: string;
  summary: string; // 1–2 plain sentences, own words
  appUse: string; // how Summit 2027 applies it
  citation: string; // full reference
  url?: string; // DOI or stable link
  evidenceNote?: string;
  steps: Step[]; // which app steps it supports (at least one)
}

export const PRINCIPLES: Principle[] = [
  {
    id: 'goal-setting-theory',
    name: 'Specific, challenging goals with feedback',
    thinker: 'Edwin Locke (with Gary Latham)',
    era: 'living',
    field: 'psychology',
    years: 'b. 1938',
    summary:
      "Decades of studies summarised by Locke and Latham show that clear, difficult goals tend to produce better performance than vague aims such as trying your best, provided you are committed, capable of the task and can see feedback on how you are doing.",
    appUse:
      'Each goal asks for a measurable target and a date, and the app shows progress against it so the goal always comes with feedback.',
    citation:
      'Locke, E. A., & Latham, G. P. (2002). Building a practically useful theory of goal setting and task motivation: A 35-year odyssey. American Psychologist, 57(9), 705–717.',
    url: 'https://doi.org/10.1037/0003-066X.57.9.705',
    evidenceNote:
      'Most of the supporting work comes from workplace and laboratory tasks. In sport the picture is less clear-cut: a meta-analysis by Williamson et al. (2024; published online 2022) found no reliable advantage of specific over non-specific goals, so treat specificity as helpful rather than guaranteed.',
    steps: ['specific'],
  },
  {
    id: 'self-efficacy',
    name: 'Self-efficacy',
    thinker: 'Albert Bandura',
    era: 'historical',
    field: 'psychology',
    years: '1925–2021',
    summary:
      'Bandura argued that belief in your own ability to carry out the required actions shapes whether you start, how hard you try and how long you persist, and that the strongest source of that belief is your own past successes.',
    appUse:
      'Every goal gets a 1–10 confidence rating; a low rating prompts you to shrink the next step until it feels doable, and completed milestones are shown back to you as proof of capability.',
    citation:
      'Bandura, A. (1977). Self-efficacy: Toward a unifying theory of behavioral change. Psychological Review, 84(2), 191–215.',
    url: 'https://doi.org/10.1037/0033-295X.84.2.191',
    evidenceNote:
      'Confidence and performance influence each other, so a high rating is partly a result of past success as well as a cause of future success.',
    steps: ['confidence'],
  },
  {
    id: 'proximal-subgoals',
    name: 'Proximal subgoals',
    thinker: 'Albert Bandura (with Dale Schunk)',
    era: 'historical',
    field: 'psychology',
    years: '1925–2021',
    summary:
      'In an experiment with schoolchildren, those who worked toward near-term subgoals built skill, confidence and interest more effectively than those given only a far-off goal or no goal.',
    appUse:
      'A year-long goal is broken into dated milestones, so there is always a nearby target to hit and a visible step up the mountain when you reach it.',
    citation:
      'Bandura, A., & Schunk, D. H. (1981). Cultivating competence, self-efficacy, and intrinsic interest through proximal self-motivation. Journal of Personality and Social Psychology, 41(3), 586–598.',
    url: 'https://doi.org/10.1037/0022-3514.41.3.586',
    evidenceNote:
      'The original study involved schoolchildren learning arithmetic; applying it to adult training and life goals is a reasonable extension rather than a direct test.',
    steps: ['milestones', 'confidence'],
  },
  {
    id: 'self-determination-theory',
    name: 'Self-determination theory',
    thinker: 'Edward Deci (with Richard Ryan)',
    era: 'historical',
    field: 'psychology',
    years: '1942–2026',
    summary:
      'Deci and Ryan proposed that people pursue goals more persistently and with greater well-being when the pursuit satisfies basic needs for autonomy, competence and relatedness, and when the reasons for the goal are their own rather than imposed.',
    appUse:
      'The "why" step asks whether a goal is something you genuinely want or something you feel you should do, and nudges you to reframe or drop goals that are purely external pressure.',
    citation:
      'Deci, E. L., & Ryan, R. M. (2000). The "what" and "why" of goal pursuits: Human needs and the self-determination of behavior. Psychological Inquiry, 11(4), 227–268.',
    url: 'https://doi.org/10.1207/S15327965PLI1104_01',
    evidenceNote:
      'Edward Deci died in February 2026; his co-author Richard Ryan is still active. Much of the evidence is correlational and based on self-report.',
    steps: ['why'],
  },
  {
    id: 'self-concordant-goals',
    name: 'Self-concordant goals',
    thinker: 'Kennon Sheldon (with Andrew Elliot)',
    era: 'living',
    field: 'psychology',
    years: 'living; birth year not verified',
    summary:
      'Sheldon and Elliot found that people put more sustained effort into goals that match their own interests and values, are therefore more likely to attain them, and gain more well-being from attaining them.',
    appUse:
      'Goals you mark as something you want, with a written "why", are tagged "Yours"; a goal with an empty "why", or one you marked as a "should", is flagged for a rethink on its card and at the last step of the walkthrough.',
    citation:
      'Sheldon, K. M., & Elliot, A. J. (1999). Goal striving, need satisfaction, and longitudinal well-being: The self-concordance model. Journal of Personality and Social Psychology, 76(3), 482–497.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/10101878/',
    evidenceNote:
      'Based on longitudinal studies that relied on self-reported goal progress and well-being.',
    steps: ['why'],
  },
  {
    id: 'mental-contrasting',
    name: 'Mental contrasting (WOOP)',
    thinker: 'Gabriele Oettingen',
    era: 'living',
    field: 'psychology',
    years: 'b. 1953',
    summary:
      'Picturing the outcome you want and then deliberately thinking about the main obstacle inside you that stands in the way builds more commitment than positive daydreaming alone, as long as you believe the goal is achievable. WOOP stands for Wish, Outcome, Obstacle, Plan.',
    appUse:
      'After describing the best outcome of a goal, you name the most likely inner obstacle, which then feeds straight into your if-then plan.',
    citation:
      'Oettingen, G. (2012). Future thought and behaviour change. European Review of Social Psychology, 23(1), 1–63.',
    url: 'https://doi.org/10.1080/10463283.2011.643698',
    evidenceNote:
      'Effects are real but modest. Meta-analyses report small-to-moderate effects (about g = 0.28 for health behaviour in Cross & Sheffield, 2019; g = 0.34 for mental contrasting with implementation intentions in Wang, Wang & Gai, 2021), and the latter warns that publication bias may mean the true effect is smaller. When expectations of success are low, the technique tends to reduce commitment rather than raise it.',
    steps: ['obstacle'],
  },
  {
    id: 'implementation-intentions',
    name: 'Implementation intentions (if-then plans)',
    thinker: 'Peter Gollwitzer',
    era: 'living',
    field: 'psychology',
    years: 'b. 1950',
    summary:
      'Deciding in advance exactly when, where and how you will act, in the form "if situation X arises, then I will do Y", makes follow-through far more likely than a good intention on its own.',
    appUse:
      'The walkthrough asks for at least one if-then plan, written next to your named obstacle, for example what you will do if a session is missed; a goal without a complete plan is flagged until you add one.',
    citation:
      'Gollwitzer, P. M. (1999). Implementation intentions: Strong effects of simple plans. American Psychologist, 54(7), 493–503. See also Gollwitzer, P. M., & Sheeran, P. (2006). Implementation intentions and goal achievement: A meta-analysis of effects and processes. Advances in Experimental Social Psychology, 38, 69–119.',
    url: 'https://doi.org/10.1037/0003-066X.54.7.493',
    evidenceNote:
      'The 2006 meta-analysis pooled 94 independent tests and found a medium-to-large effect (d = 0.65). Results vary by study and setting, and if-then plans help most when you are already committed to the goal.',
    steps: ['ifthen'],
  },
  {
    id: 'progress-monitoring',
    name: 'Monitoring progress',
    thinker: 'Benjamin Harkin, Thomas Webb, Paschal Sheeran and colleagues',
    era: 'living',
    field: 'psychology',
    years: 'active researchers; birth years not verified',
    summary:
      'A meta-analysis of 138 experiments (about 20,000 participants) found that prompting people to check their progress more often improved goal attainment, with bigger gains when progress was physically recorded or shared with others.',
    appUse:
      'A short weekly check-in records where each goal stands, and every check-in is written down in the app and moves the climber on the mountain.',
    citation:
      'Harkin, B., Webb, T. L., Chang, B. P. I., Prestwich, A., Conner, M., Kellar, I., Benn, Y., & Sheeran, P. (2016). Does monitoring goal progress promote goal attainment? A meta-analysis of the experimental evidence. Psychological Bulletin, 142(2), 198–229.',
    url: 'https://doi.org/10.1037/bul0000025',
    evidenceNote:
      'The average effect on goal attainment was small-to-medium (d = 0.40). Summit 2027 stores data in this browser only, so it supplies the recording part but not the public-reporting part; telling a friend or training partner is up to you.',
    steps: ['review'],
  },
  {
    id: 'progress-principle',
    name: 'The progress principle (small wins)',
    thinker: 'Teresa Amabile (with Steven Kramer)',
    era: 'living',
    field: 'psychology',
    years: 'b. 1950',
    summary:
      'Analysing roughly 12,000 daily diary entries from 238 employees, Amabile and Kramer found that making headway on meaningful work, even a small step, was the event most associated with good days, while setbacks dominated the worst days.',
    appUse:
      'Milestones, race finishes and check-ins each add to the mountain immediately, so small steps are made visible instead of waiting for the big finish.',
    citation:
      'Amabile, T. M., & Kramer, S. J. (2011). The Progress Principle: Using Small Wins to Ignite Joy, Engagement, and Creativity at Work. Harvard Business Review Press. See also Amabile, T. M., & Kramer, S. J. (2011). The power of small wins. Harvard Business Review, 89(5).',
    url: 'https://www.hbs.edu/faculty/Pages/item.aspx?num=40244',
    evidenceNote:
      'The research is a diary study of knowledge workers at seven companies, so it is observational and from the workplace; its use for personal and athletic goals is an extrapolation. The same study found setbacks weigh more heavily than progress.',
    steps: ['milestones'],
  },
  {
    id: 'fresh-start-effect',
    name: 'The fresh start effect',
    thinker: 'Hengchen Dai and Katherine Milkman (with Jason Riis)',
    era: 'living',
    field: 'psychology',
    years: 'active researchers; birth years not verified',
    summary:
      'People are more likely to take up aspirational behaviour right after a temporal landmark such as the start of a week, month, year or semester, a birthday or a holiday; the pattern showed up in diet-related searches, gym visits and goal commitments.',
    appUse:
      'The full-year calendar marks natural fresh starts (New Year\'s Day, the first of each month, the first Monday of each month and, if you set it, your birthday) and suggests them as days to start or restart a goal.',
    citation:
      'Dai, H., Milkman, K. L., & Riis, J. (2014). The fresh start effect: Temporal landmarks motivate aspirational behavior. Management Science, 60(10), 2563–2582.',
    url: 'https://doi.org/10.1287/mnsc.2014.1901',
    evidenceNote:
      'The evidence comes from archival field data, so it shows when people tend to begin, not that a well-timed start makes a goal more likely to be completed.',
    steps: ['calendar'],
  },
  {
    id: 'planning-fallacy',
    name: 'The planning fallacy',
    thinker: 'Daniel Kahneman (with Amos Tversky)',
    era: 'historical',
    field: 'psychology',
    years: '1934–2024',
    summary:
      'Kahneman and Tversky coined the term in 1979 for the tendency to underestimate how long our own tasks will take; the experiments cited here, by Buehler, Griffin and Ross (1994), confirmed it and showed that people focus on their plan for this task and overlook how long similar tasks took them before.',
    appUse:
      'When you date a milestone or a race, the app prompts you to leave buffer time, and for milestones it asks you to base the date on how long something similar actually took you.',
    citation:
      'Buehler, R., Griffin, D., & Ross, M. (1994). Exploring the "planning fallacy": Why people underestimate their task completion times. Journal of Personality and Social Psychology, 67(3), 366–381.',
    url: 'https://doi.org/10.1037/0022-3514.67.3.366',
    evidenceNote:
      'The citation is to the experiments by Buehler, Griffin and Ross, run mostly with students estimating academic tasks. Kahneman and Tversky are credited only with coining the term (1979); the cited paper is not theirs.',
    steps: ['calendar', 'milestones'],
  },
  {
    id: 'habit-formation',
    name: 'Habits take time to form',
    thinker: 'Phillippa Lally and colleagues',
    era: 'living',
    field: 'psychology',
    years: 'active researcher; birth year not verified',
    summary:
      'Tracking 96 volunteers who repeated a new daily behaviour, Lally and colleagues found that automaticity built up gradually, taking a median of 66 days and anywhere from 18 to 254 days, and that missing a single day did not derail the process.',
    appUse:
      'The weekly check-in reminds you that a missed day or session is normal, and the streak is not broken while the current week is still open.',
    citation:
      'Lally, P., van Jaarsveld, C. H. M., Potts, H. W. W., & Wardle, J. (2010). How are habits formed: Modelling habit formation in the real world. European Journal of Social Psychology, 40(6), 998–1009.',
    url: 'https://doi.org/10.1002/ejsp.674',
    evidenceNote:
      'The 66-day figure is a median from the 39 participants whose data fitted the model well, over a 12-week study with self-reported automaticity. It is a rough guide with a very wide range, not a deadline.',
    steps: ['review'],
  },
  {
    id: 'process-goals-in-sport',
    name: 'Process goals over outcome goals',
    thinker: 'Ollie Williamson, Christian Swann and colleagues',
    era: 'living',
    field: 'psychology',
    years: 'active researchers; birth years not verified',
    summary:
      'A meta-analysis of 27 sport studies found that goals about what you do (process) improved performance most, goals about personal standards (performance) helped moderately, and goals about beating others (outcome) had almost no effect.',
    appUse:
      'For every race or result you want, the app asks you to add process goals you fully control, such as sessions per week, alongside the outcome.',
    citation:
      'Williamson, O., Swann, C., Bennett, K. J. M., Bird, M. D., Goddard, S. G., Schweickle, M. J., & Jackman, P. C. (2024). The performance and psychological effects of goal setting in sport: A systematic review and meta-analysis. International Review of Sport and Exercise Psychology, 17(2), 1050–1078. (Published online 2022.)',
    url: 'https://doi.org/10.1080/1750984X.2022.2116723',
    evidenceNote:
      'Reported effects were d = 1.36 for process, 0.44 for performance and 0.09 for outcome goals, but results varied widely between studies, most studies were not randomised, and the outcome-goal estimate rests on only two studies. The authors note goal setting could occasionally hurt performance.',
    steps: ['control', 'specific'],
  },
  {
    id: 'aristotle-telos-habituation',
    name: 'Purpose and virtue through habit',
    thinker: 'Aristotle',
    era: 'historical',
    field: 'philosophy',
    years: '384–322 BCE',
    summary:
      'Aristotle held that every pursuit aims at some end, that the highest end is a flourishing life judged as a whole, and that the character needed for it is built by repeatedly doing the right actions until they become second nature.',
    appUse:
      'The "why" step asks what larger kind of life each goal serves, and the year view treats repeated small actions as the thing that builds the person who finishes.',
    citation:
      'Aristotle, Nicomachean Ethics, Book I (especially I.7, 1097a–1098b) and Book II.1 (1103a–1103b).',
    evidenceNote: 'A philosophical argument, not an empirical finding.',
    steps: ['why', 'review'],
  },
  {
    id: 'dichotomy-of-control',
    name: 'The dichotomy of control',
    thinker: 'Epictetus',
    era: 'historical',
    field: 'philosophy',
    years: 'c. 50–c. 135 CE',
    summary:
      'Epictetus opens his handbook by separating what is up to us, our own judgements, choices and efforts, from what is not, such as results, reputation and other people, and advises putting our energy only into the first.',
    appUse:
      'The "control" step sorts each goal into what you control (training, preparation, effort) and what you do not (weather, competitors, finishing place), and keeps your commitments on the controllable side.',
    citation: 'Epictetus, Enchiridion (Handbook), chapter 1; compiled by Arrian, c. 125 CE.',
    evidenceNote:
      'A philosophical principle; the sport-psychology findings on process goals point in a similar direction.',
    steps: ['control'],
  },
  {
    id: 'obstacle-as-the-way',
    name: 'Turning the obstacle into the path',
    thinker: 'Marcus Aurelius',
    era: 'historical',
    field: 'philosophy',
    years: '121–180 CE',
    summary:
      'Marcus Aurelius observed that outside events can block an action but not our judgement or intent, and that the mind can adapt so that whatever stands in the way becomes material for the next move.',
    appUse:
      'The "obstacle" step frames each named obstacle as something to plan around and learn from rather than a reason to stop.',
    citation: 'Marcus Aurelius, Meditations, Book 5, section 20.',
    evidenceNote: 'A philosophical reflection, not an empirical finding.',
    steps: ['obstacle'],
  },
  {
    id: 'evening-review',
    name: 'The evening review',
    thinker: 'Seneca',
    era: 'historical',
    field: 'philosophy',
    years: 'c. 4 BCE–65 CE',
    summary:
      'Seneca describes a nightly practice he learned from the philosopher Sextius: before sleep, go back over the day, ask which fault you resisted and where you improved, and judge yourself honestly but without harshness.',
    appUse:
      'The weekly check-in asks a similar set of questions: what moved forward, what got in the way, what is in your control next week, and one next action.',
    citation: 'Seneca, On Anger (De Ira), Book 3, section 36.',
    evidenceNote:
      'A philosophical practice; modern evidence on progress monitoring (Harkin et al., 2016) is consistent with it.',
    steps: ['review'],
  },
  {
    id: 'james-habit',
    name: 'Habit as the engine of character',
    thinker: 'William James',
    era: 'historical',
    field: 'psychology',
    years: '1842–1910',
    summary:
      'James argued that repeated actions wear paths into the nervous system, and advised starting a new habit with as much momentum as possible, avoiding lapses while it is young, and acting on a resolution at the first real opportunity.',
    appUse:
      'New goals are launched with a concrete first action on the calendar, and reviews focus on keeping the streak of small actions going.',
    citation:
      'James, W. (1890). The Principles of Psychology (Chapter IV, "Habit").',
    url: 'https://psychclassics.yorku.ca/James/Principles/prin4.htm',
    evidenceNote:
      'Written before modern experimental methods. His warning that a single lapse undoes much progress is stricter than later data suggest: Lally et al. (2010) found one missed day made little difference.',
    steps: ['review'],
  },
  {
    id: 'frankl-meaning',
    name: 'Meaning as the deepest motive',
    thinker: 'Viktor Frankl',
    era: 'historical',
    field: 'psychology',
    years: '1905–1997',
    summary:
      'Drawing on his survival of Nazi concentration camps, Frankl argued that the search for meaning is a primary human drive, and that purpose can be found in a task, in care for another person, or in the stance taken toward unavoidable hardship.',
    appUse:
      'The "why" step asks who or what each goal is for, so that there is a reason to keep going when training gets hard.',
    citation:
      "Frankl, V. E. (2006). Man's Search for Meaning. Beacon Press. (Original work published 1946.)",
    evidenceNote:
      'A memoir and clinical philosophy (logotherapy) rather than a controlled study. Frankl was a psychiatrist; the work is often read as existential philosophy.',
    steps: ['why'],
  },
];

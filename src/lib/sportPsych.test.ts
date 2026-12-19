import { describe, expect, it } from 'vitest';
import { ATHLETE_DISCLAIMER, SPORT_PRINCIPLES } from '../data/sportPsych';
import { safeUrl } from './principles';
import { RACE_MOMENTS, hasHurtPlan, momentHasExamples, plannedMoments, sanitiseMentalPlan, sportPrinciplesFor } from './sportPsych';

describe('sport psychology data contract', () => {
  it('has unique ids and the required text on every principle', () => {
    expect(SPORT_PRINCIPLES.length).toBeGreaterThan(0);
    expect(new Set(SPORT_PRINCIPLES.map((p) => p.id)).size).toBe(SPORT_PRINCIPLES.length);
    for (const p of SPORT_PRINCIPLES) {
      for (const key of ['id', 'name', 'summary', 'howTo', 'appUse', 'citation'] as const) {
        expect(p[key].trim().length, `${p.id}.${key}`).toBeGreaterThan(0);
      }
      expect(p.moments.length, `${p.id}.moments`).toBeGreaterThan(0);
      for (const m of p.moments) expect(RACE_MOMENTS.map((x) => x.moment)).toContain(m);
      if (p.url !== undefined) expect(safeUrl(p.url), `${p.id}.url`).not.toBeNull();
      // The app is built now, so no description of it may still be a suggestion.
      expect(p.appUse.startsWith('Could be used'), `${p.id}.appUse`).toBe(false);
    }
    expect(ATHLETE_DISCLAIMER.trim().length).toBeGreaterThan(20);
  });

  it('every athlete example names its source with an http(s) link and a kind', () => {
    const examples = SPORT_PRINCIPLES.flatMap((p) => p.examples.map((e) => ({ ...e, principle: p.id })));
    for (const e of examples) {
      for (const key of ['athlete', 'sport', 'note', 'sourceTitle', 'url'] as const) expect(e[key].trim().length, `${e.principle}.${key}`).toBeGreaterThan(0);
      expect(safeUrl(e.url), `${e.principle} ${e.athlete}`).not.toBeNull();
      expect(['own-words', 'reported']).toContain(e.kind);
    }
  });

  it('every moment of a race has at least one principle behind it', () => {
    expect(RACE_MOMENTS.map((m) => m.moment)).toEqual(['weeks-before', 'race-week', 'race-morning', 'during', 'when-it-hurts', 'after']);
    for (const { moment } of RACE_MOMENTS) expect(sportPrinciplesFor(moment).length, moment).toBeGreaterThan(0);
    expect(RACE_MOMENTS.some((m) => momentHasExamples(m.moment))).toBe(SPORT_PRINCIPLES.some((p) => p.examples.length > 0));
  });
});

describe('sanitiseMentalPlan', () => {
  it('keeps known moments with text, trimmed', () => {
    expect(sanitiseMentalPlan({ 'when-it-hurts': '  If my legs go at 15k, then I count to 100.  ', during: 'Smooth' })).toEqual({
      'when-it-hurts': 'If my legs go at 15k, then I count to 100.',
      during: 'Smooth',
    });
  });

  it('drops unknown moments, blanks and non-text, and returns undefined when nothing is left', () => {
    expect(sanitiseMentalPlan({ during: '   ', after: 7, nonsense: 'x', __proto__: 'y' })).toBeUndefined();
    for (const bad of [null, undefined, 'plan', 4, [], ['during']]) expect(sanitiseMentalPlan(bad)).toBeUndefined();
    expect(sanitiseMentalPlan({ after: 'ok', during: null })).toEqual({ after: 'ok' });
  });

  it('caps very long text', () => {
    expect(sanitiseMentalPlan({ during: 'x'.repeat(5000) })?.during).toHaveLength(2000);
  });
});

describe('race readiness', () => {
  it('needs a written plan for when it hurts', () => {
    expect(hasHurtPlan({})).toBe(false);
    expect(hasHurtPlan({ mentalPlan: { during: 'Smooth' } })).toBe(false);
    expect(hasHurtPlan({ mentalPlan: { 'when-it-hurts': '  ' } })).toBe(false);
    expect(hasHurtPlan({ mentalPlan: { 'when-it-hurts': 'Count to 100' } })).toBe(true);
  });

  it('counts the moments that have something written', () => {
    expect(plannedMoments({})).toBe(0);
    expect(plannedMoments({ mentalPlan: { during: 'a', after: 'b', 'race-week': ' ' } })).toBe(2);
  });
});

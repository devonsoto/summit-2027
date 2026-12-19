import { describe, expect, it } from 'vitest';
import { PRINCIPLES } from '../data/research';
import type { Step } from '../data/research';
import { FRESH_START_PRINCIPLE_ID, freshStartPrinciples, principlesByEra, principlesFor, safeUrl } from './principles';

const STEPS: Step[] = ['specific', 'why', 'control', 'obstacle', 'ifthen', 'milestones', 'confidence', 'review', 'calendar'];

describe('research data contract', () => {
  it('has entries with unique ids and the required text fields', () => {
    expect(PRINCIPLES.length).toBeGreaterThan(0);
    expect(new Set(PRINCIPLES.map((p) => p.id)).size).toBe(PRINCIPLES.length);
    for (const p of PRINCIPLES) {
      for (const key of ['id', 'name', 'thinker', 'years', 'summary', 'appUse', 'citation'] as const) {
        expect(p[key].trim().length, `${p.id}.${key}`).toBeGreaterThan(0);
      }
      expect(['historical', 'living']).toContain(p.era);
      expect(['psychology', 'philosophy']).toContain(p.field);
      expect(p.steps.length, `${p.id}.steps`).toBeGreaterThan(0);
      for (const step of p.steps) expect(STEPS).toContain(step);
      if (p.url !== undefined) expect(safeUrl(p.url), `${p.id}.url`).not.toBeNull();
    }
  });

  it('every step of the app has at least one principle behind it', () => {
    for (const step of STEPS) expect(principlesFor(step).length, step).toBeGreaterThan(0);
  });

  it('fresh-start markers quote exactly the fresh-start entry', () => {
    expect(freshStartPrinciples().map((p) => p.id)).toEqual([FRESH_START_PRINCIPLE_ID]);
  });

  it('splits cleanly into historical and living', () => {
    expect(principlesByEra('historical').length + principlesByEra('living').length).toBe(PRINCIPLES.length);
  });
});

describe('safeUrl', () => {
  it('only lets http(s) through', () => {
    expect(safeUrl('https://doi.org/10.1000/x')).toBe('https://doi.org/10.1000/x');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('')).toBeNull();
    expect(safeUrl(undefined)).toBeNull();
  });
});

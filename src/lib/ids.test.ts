import { describe, expect, it } from 'vitest';
import { newId } from './ids';

describe('newId', () => {
  it('returns non-empty, unique strings', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newId()));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(id.length).toBeGreaterThan(8);
  });
});

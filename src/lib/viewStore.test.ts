import { describe, expect, it } from 'vitest';
import { PITCH_MAX } from './project3d';
import { VIEW_KEY, loadView, saveView } from './viewStore';

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}
const throwing = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };

describe('view angle storage', () => {
  it('uses its own key, separate from the plan', () => {
    expect(VIEW_KEY).toBe('summit-2027:view');
    expect(VIEW_KEY).not.toBe('summit-2027:data');
  });

  it('saves, loads and forgets', () => {
    const storage = memory();
    expect(loadView(storage)).toBeNull();
    expect(saveView({ yaw: 1.2, pitch: 0.3 }, storage)).toBe(true);
    expect(loadView(storage)).toEqual({ yaw: 1.2, pitch: 0.3 });
    expect(saveView(null, storage)).toBe(true);
    expect(storage.map.has(VIEW_KEY)).toBe(false);
  });

  it('clamps what it reads and ignores anything unusable', () => {
    expect(loadView(memory({ [VIEW_KEY]: '{"yaw":-1,"pitch":9}' }))).toEqual({ yaw: Math.PI * 2 - 1, pitch: PITCH_MAX });
    for (const bad of ['{broken', 'null', '"left"', '[]', '{"yaw":"a","pitch":1}', '{"yaw":1e999,"pitch":0.2}']) {
      expect(loadView(memory({ [VIEW_KEY]: bad }))).toBeNull();
    }
  });

  it('survives storage that is missing or throws', () => {
    expect(loadView(null)).toBeNull();
    expect(saveView({ yaw: 1, pitch: 0.3 }, null)).toBe(false);
    expect(loadView(throwing)).toBeNull();
    expect(saveView({ yaw: 1, pitch: 0.3 }, throwing)).toBe(false);
  });
});

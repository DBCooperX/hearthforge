// Battle pacing: a played turn (companion, monster) is followed by a pause long enough for its steps and dice.
import { describe, expect, it } from 'vitest';
import { dieHoldMs, isBattleSpeed, leadInMs, tableSpeed, turnPauseMs } from '../../shared/battlePace';

describe('turnPauseMs', () => {
  it('always leaves a beat, even for a turn that did nothing', () => {
    expect(turnPauseMs({ tiles: 0, rolls: 0 }, 'normal')).toBeGreaterThanOrEqual(500);
  });
  it('grows with the walk and with every die thrown', () => {
    const base = turnPauseMs({ tiles: 0, rolls: 0 }, 'normal');
    const walk = turnPauseMs({ tiles: 4, rolls: 0 }, 'normal');
    const attack = turnPauseMs({ tiles: 4, rolls: 1 }, 'normal');
    const multi = turnPauseMs({ tiles: 4, rolls: 3 }, 'normal');
    expect(walk).toBeGreaterThan(base);
    expect(attack).toBeGreaterThan(walk + 1000);
    expect(multi).toBeGreaterThan(attack + 2000);
  });
  it('gives a single attack longer than a die takes to fly (900 ms)', () => {
    expect(turnPauseMs({ tiles: 0, rolls: 1 }, 'normal')).toBeGreaterThan(1500);
  });
  it('is capped so a huge turn never stalls the table', () => {
    expect(turnPauseMs({ tiles: 500, rolls: 50 }, 'normal')).toBeLessThanOrEqual(9000);
  });
  it('is about half as long at Fast', () => {
    const n = turnPauseMs({ tiles: 3, rolls: 2 }, 'normal');
    const f = turnPauseMs({ tiles: 3, rolls: 2 }, 'fast');
    expect(f).toBeLessThan(n * 0.6);
    expect(f).toBeGreaterThan(n * 0.3);
  });
  it('ignores nonsense counts', () => {
    expect(turnPauseMs({ tiles: -5, rolls: -2 }, 'normal')).toBe(turnPauseMs({ tiles: 0, rolls: 0 }, 'normal'));
  });
});

describe('table speed', () => {
  it('is Normal with nobody who chose, and when anyone chose Normal or has not said', () => {
    expect(tableSpeed([])).toBe('normal');
    expect(tableSpeed(['fast', 'normal'])).toBe('normal');
    expect(tableSpeed(['fast', undefined])).toBe('normal');
  });
  it('is Fast only when everyone present chose it', () => {
    expect(tableSpeed(['fast'])).toBe('fast');
    expect(tableSpeed(['fast', 'fast'])).toBe('fast');
  });
  it('accepts only the two speeds', () => {
    expect(isBattleSpeed('fast')).toBe(true);
    expect(isBattleSpeed('turbo')).toBe(false);
    expect(isBattleSpeed(undefined)).toBe(false);
  });
  it('shortens the lead-in and the die hold at Fast, and the hold when more dice wait', () => {
    expect(leadInMs('fast')).toBeLessThan(leadInMs('normal'));
    expect(dieHoldMs('fast', false)).toBeLessThan(dieHoldMs('normal', false));
    expect(dieHoldMs('normal', true)).toBeLessThan(dieHoldMs('normal', false));
  });
});

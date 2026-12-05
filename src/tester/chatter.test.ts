import {describe, expect, it} from 'vitest';
import {chatterStats, createChatterState, feedChatter, suspiciousKeys, type ChatterEvent} from './chatter';

const run = (events: ChatterEvent[]) => events.reduce(feedChatter, createChatterState());
const tap = (id: string, down: number, up: number): ChatterEvent[] => [
  {id, type: 'down', time: down},
  {id, type: 'up', time: up},
];

describe('chatter', () => {
  it('flags a press shortly after release', () => {
    const s = run([...tap('a', 0, 40), ...tap('a', 55, 90)]);
    expect(chatterStats(s, 50)).toEqual([{id: 'a', presses: 2, chatters: 1, shortestGap: 15}]);
    expect(suspiciousKeys(s, 50)).toHaveLength(1);
  });
  it('does not flag slow presses', () => {
    const s = run([...tap('a', 0, 80), ...tap('a', 300, 380), ...tap('a', 700, 760)]);
    expect(suspiciousKeys(s, 50)).toHaveLength(0);
    expect(chatterStats(s, 50)[0].shortestGap).toBe(220);
  });
  it('applies the threshold when reading', () => {
    const s = run([...tap('a', 0, 40), ...tap('a', 100, 140)]);
    expect(suspiciousKeys(s, 50)).toHaveLength(0);
    expect(suspiciousKeys(s, 60)).toHaveLength(1);
  });
  it('ignores OS key repeat and down while held', () => {
    const s = run([{id: 'a', type: 'down', time: 0}, {id: 'a', type: 'down', time: 30, repeat: true}, {id: 'a', type: 'down', time: 31}, {id: 'a', type: 'up', time: 100}]);
    expect(chatterStats(s, 50)).toEqual([{id: 'a', presses: 1, chatters: 0, shortestGap: null}]);
  });
  it('keeps keys independent', () => {
    const s = run([{id: 'a', type: 'down', time: 0}, {id: 'a', type: 'up', time: 20}, ...tap('b', 25, 30), {id: 'a', type: 'down', time: 200}, {id: 'a', type: 'up', time: 260}]);
    expect(chatterStats(s, 50).find((x) => x.id === 'b')).toEqual({id: 'b', presses: 1, chatters: 0, shortestGap: null});
    expect(chatterStats(s, 50).find((x) => x.id === 'a')?.chatters).toBe(0);
  });
  it('sorts by chatter count', () => {
    const s = run([...tap('a', 0, 10), ...tap('a', 20, 30), ...tap('b', 0, 10), ...tap('b', 20, 30), ...tap('b', 40, 50)]);
    expect(suspiciousKeys(s, 50).map((x) => x.id)).toEqual(['b', 'a']);
  });
});

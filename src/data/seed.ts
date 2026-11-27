import seedJson from '../../docs/seed.json';
import type { Config, Seed } from '../domain/types';

export const seed = seedJson as unknown as Seed;

/** seed 전체를 엔진 입력으로. 깊은 복사해서 원본을 건드리지 않는다 */
export function configFromSeed(s: Seed = seed): Config {
  const c = structuredClone(s);
  return {
    program: c.program,
    settings: c.settings,
    params: c.params,
    bounds: c.safetyBounds,
    sessions: c.sessions,
    rules: c.rules,
    gatherings: c.gatherings,
    gatheringCard: c.gatheringCard,
    week1: c.week1,
  };
}

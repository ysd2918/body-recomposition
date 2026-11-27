import { describe, expect, it } from 'vitest';
import { builtinFoods, searchFoods } from './foods';

describe('내장 음식 목록', () => {
  it('약 150종, id 중복 없음, 값이 말이 된다', () => {
    expect(builtinFoods.length).toBeGreaterThanOrEqual(140);
    expect(new Set(builtinFoods.map((f) => f.id)).size).toBe(builtinFoods.length);
    for (const f of builtinFoods) {
      // 4·4·9 계산과 표시 kcal 차이가 크면 오타 (술은 알코올 칼로리라 제외)
      if (f.category === '술') continue;
      const calc = f.protein * 4 + f.carb * 4 + f.fat * 9;
      expect(Math.abs(calc - f.kcal), f.name).toBeLessThan(Math.max(60, f.kcal * 0.2));
    }
  });
  it('띄어쓰기 무시 검색', () => {
    expect(searchFoods(builtinFoods, '닭가슴').length).toBeGreaterThan(3);
    expect(searchFoods(builtinFoods, '돼지 국밥')[0].name).toBe('돼지국밥');
  });
});

import { timeToMin } from './date';
import type { AlcoholLog, DayLog, Food, MealLog, MealSlot, NutritionTotals, Plan, Settings } from './types';

export type FoodIndex = Map<string, Food>;

export function indexFoods(foods: Food[]): FoodIndex {
  const m = new Map<string, Food>();
  for (const f of foods) {
    m.set(f.id, f);
  }
  return m;
}

/** 이름으로도 찾기 (미분석 항목이 나중에 foods로 채워진 경우) */
function findFood(idx: FoodIndex, foodId: string | undefined, name: string): Food | undefined {
  if (foodId && idx.has(foodId)) return idx.get(foodId);
  for (const f of idx.values()) if (f.name === name) return f;
  return undefined;
}

export function emptyTotals(): NutritionTotals {
  return { kcal: 0, protein: 0, carb: 0, fat: 0, sodiumMg: 0, unanalyzed: [], itemCount: 0 };
}

export function mealTotals(meals: MealLog[], idx: FoodIndex, filter?: (m: MealLog) => boolean): NutritionTotals {
  const t = emptyTotals();
  for (const meal of meals) {
    if (filter && !filter(meal)) continue;
    for (const it of meal.items) {
      t.itemCount++;
      if (it.macros) {
        const q = it.qty || 1;
        t.kcal += it.macros.kcal * q;
        t.protein += it.macros.protein * q;
        t.carb += it.macros.carb * q;
        t.fat += it.macros.fat * q;
        t.sodiumMg += (it.macros.sodiumMg ?? 0) * q;
        continue;
      }
      const f = findFood(idx, it.foodId, it.name);
      if (!f) {
        t.unanalyzed.push(it.name);
        continue;
      }
      t.kcal += f.kcal * it.qty;
      t.protein += f.protein * it.qty;
      t.carb += f.carb * it.qty;
      t.fat += f.fat * it.qty;
      t.sodiumMg += f.sodiumMg * it.qty;
    }
  }
  t.kcal = Math.round(t.kcal);
  t.protein = Math.round(t.protein);
  t.carb = Math.round(t.carb);
  t.fat = Math.round(t.fat);
  t.sodiumMg = Math.round(t.sodiumMg);
  return t;
}

export function hasFoodLog(log: DayLog | undefined): boolean {
  return !!log && log.meals.some((m) => m.items.length > 0);
}

/** 모임 시각 전에 먹은 단백질 */
export function proteinBefore(meals: MealLog[], idx: FoodIndex, time: string): number {
  const limit = timeToMin(time);
  if (limit === null) return 0;
  return mealTotals(meals, idx, (m) => {
    const t = timeToMin(m.time);
    return t !== null && t < limit;
  }).protein;
}

/** 소주 1잔 (50ml, 16.5%)의 순수 알코올 g */
export const SOJU_GLASS_G = 6.5;
/** 알코올 1g ≈ 7kcal */
export const ALCOHOL_KCAL_PER_G = 7;

/** 순수 알코올(g) = ml × 도수 × 0.789. ml·도수가 없으면 종류별 소주잔 환산 × 잔 수 */
export function alcoholGrams(a: AlcoholLog, settings: Settings): number {
  if (a.ml && a.abv) return a.ml * (a.abv / 100) * 0.789;
  return (settings.alcoholSojuEquiv[a.kind] ?? 1) * a.count * SOJU_GLASS_G;
}

export function totalAlcoholGrams(alcohol: AlcoholLog[], settings: Settings): number {
  return Math.round(alcohol.reduce((s, a) => s + alcoholGrams(a, settings), 0) * 10) / 10;
}

export function alcoholKcal(alcohol: AlcoholLog[], settings: Settings): number {
  return Math.round(totalAlcoholGrams(alcohol, settings) * ALCOHOL_KCAL_PER_G);
}

export function sojuGlasses(alcohol: AlcoholLog[], settings: Settings): number {
  const g = alcohol.reduce((s, a) => s + alcoholGrams(a, settings), 0);
  return Math.round((g / SOJU_GLASS_G) * 10) / 10;
}

/** 하루 섭취 kcal = 음식 + 술 (술은 알코올 g × 7) */
export function dayKcal(log: DayLog, idx: FoodIndex, settings: Settings): { food: number; alcohol: number; total: number } {
  const food = mealTotals(log.meals, idx).kcal;
  const alcohol = alcoholKcal(log.alcohol, settings);
  return { food, alcohol, total: food + alcohol };
}

export interface Remaining {
  kcal: number | null; // 상한까지 남은 양 (음수면 초과)
  protein: number;
  carb: number | null;
  fat: number | null;
}

export function remaining(t: NutritionTotals, plan: Plan): Remaining {
  const n = plan.nutrition;
  return {
    kcal: n.kcal ? n.kcal[1] - t.kcal : null,
    protein: n.proteinG - t.protein,
    carb: n.carbG ? n.carbG[1] - t.carb : null,
    fat: n.fatG ? n.fatG[1] - t.fat : null,
  };
}

/** 다음 끼니 (현재 시각 이후 첫 슬롯) */
export function nextMeal(meals: MealSlot[], nowTime: string): MealSlot | null {
  const now = timeToMin(nowTime) ?? 0;
  for (const m of meals) {
    const t = timeToMin(m.time);
    if (t !== null && t > now) return m;
  }
  return null;
}

/** "단백질 38g 남음 → 21:30 운동 후에 그릭요거트 + 프로틴" 같은 한 줄 */
export function remainingHint(t: NutritionTotals, plan: Plan, nowTime: string): string[] {
  const out: string[] = [];
  if (plan.nutrition.mode === 'gathering' || plan.nutrition.mode === 'event') return out;
  const r = remaining(t, plan);
  const next = nextMeal(plan.meals, nowTime);
  const where = next ? `${next.time} ${next.slot}에` : '남은 끼니에';
  if (r.protein > 0) {
    const menu = r.protein >= 35 ? '닭가슴살 1팩 + 그릭요거트' : r.protein >= 20 ? '그릭요거트 + 프로틴 반 스쿱' : '달걀 2개 또는 우유 1잔';
    out.push(`단백질 ${r.protein}g 남음 → ${where} ${menu}`);
  } else {
    out.push('단백질 목표 달성');
  }
  if (r.kcal !== null) {
    if (r.kcal < 0) out.push(`칼로리 상한보다 ${-r.kcal}kcal 많음. 남은 끼니는 단백질·채소 위주로 가볍게`);
    else out.push(`칼로리 상한까지 ${r.kcal}kcal 남음`);
  }
  if (t.unanalyzed.length) out.push(`미분석 ${t.unanalyzed.length}개는 합계에서 빠져 있어요`);
  return out;
}

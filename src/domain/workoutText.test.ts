import { describe, expect, it } from 'vitest';
import { parseWorkoutText } from './workoutText';

describe('운동 텍스트 붙여넣기', () => {
  it('운동 기록 앱 형식 (부위 | 종목 (볼륨))', () => {
    const r = parseWorkoutText(`1. 하체 | 바벨 백스쿼트 (종목 볼륨 625kg)
1세트: 15kg × 15회
2세트: 40kg × 10회
2. 가슴 | 벤치프레스 (종목 볼륨 1,460kg)
1세트: 15kg × 20회
2세트: 55kg × 8회`);
    expect(r.unread).toEqual([]);
    expect(r.exercises.map((e) => e.name)).toEqual(['바벨 백스쿼트', '벤치프레스']);
    expect(r.exercises[0]).toMatchObject({ category: '하체', status: 'done' });
    expect(r.exercises[1].sets).toEqual([
      { kg: 15, reps: 20, rir: null },
      { kg: 55, reps: 8, rir: null },
    ]);
  });
  it('부위 없이, 소수점 무게, x 표기, 맨몸', () => {
    const r = parseWorkoutText('1. 덤벨 숄더프레스\n1세트: 12.5kg x 10회\n2. 풀업\n1세트: 8회\n메모 줄');
    expect(r.exercises[0].sets[0]).toEqual({ kg: 12.5, reps: 10, rir: null });
    expect(r.exercises[1].sets[0]).toEqual({ kg: null, reps: 8, rir: null });
    expect(r.unread).toEqual(['메모 줄']);
  });
  it('줄 끝의 RIR·여력도 읽는다', () => {
    const r = parseWorkoutText(['1. 벤치프레스', '1세트: 60kg × 6회 RIR 1', '2세트: 60kg × 6회 (여력 2)', '3세트: 60kg × 5회'].join('\n'));
    expect(r.exercises[0].sets.map((s) => s.rir)).toEqual([1, 2, null]);
  });
  it('세트가 없는 종목은 빼고, 못 읽은 줄을 알려준다', () => {
    const r = parseWorkoutText('1. 하체 | 레그프레스\n오늘 컨디션 좋음');
    expect(r.exercises).toEqual([]);
    expect(r.unread).toEqual(['오늘 컨디션 좋음']);
  });
});

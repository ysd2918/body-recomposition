// 운동 기록 앱에서 복사한 텍스트를 읽는다.
// 예)
// 1. 하체 | 바벨 백스쿼트 (종목 볼륨 625kg)
// 1세트: 15kg × 15회
// 2세트: 40kg × 10회
// 부위(하체 |)·볼륨 괄호는 없어도 된다. 맨몸은 "1세트: 12회". 줄 끝에 "RIR 2"·"여력 2"를 붙이면 여력도 읽는다.

import type { ExerciseLog } from './types';

const HEADER = /^\d+\s*[.)]\s*(?:([^|]+?)\s*\|\s*)?(.+?)(?:\s*\([^)]*\))?\s*$/;
const SET = /^(\d+)\s*세트\s*[:：]?\s*(?:([\d.,]+)\s*kg\s*[×xX*✕]\s*)?([\d]+)\s*회(?:.*?(?:RIR|rir|여력)\s*[:：]?\s*(\d))?/;

export interface ParsedWorkout {
  exercises: (ExerciseLog & { category?: string })[];
  unread: string[];
}

export function parseWorkoutText(text: string): ParsedWorkout {
  const exercises: ParsedWorkout['exercises'] = [];
  const unread: string[] = [];
  let cur: ParsedWorkout['exercises'][number] | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const s = SET.exec(line);
    if (s && cur) {
      const kg = s[2] ? Number(s[2].replace(/,/g, '')) : null;
      cur.sets.push({ kg: kg && Number.isFinite(kg) ? kg : null, reps: Number(s[3]), rir: s[4] !== undefined ? Number(s[4]) : null });
      continue;
    }
    const h = HEADER.exec(line);
    if (h && !/세트/.test(line)) {
      cur = { name: h[2].trim(), status: 'done', sets: [], ...(h[1] ? { category: h[1].trim() } : {}) };
      exercises.push(cur);
      continue;
    }
    unread.push(line);
  }
  return { exercises: exercises.filter((e) => e.sets.length), unread };
}

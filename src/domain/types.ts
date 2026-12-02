// 도메인 타입. React 의존 없음.

export type ISODate = string; // YYYY-MM-DD (Asia/Seoul)
export type Range = [number, number];

export type SessionType = 'lower' | 'upper' | 'full' | 'tennis' | 'hiit' | 'run' | 'cardio' | 'rest' | 'walk' | 'gathering';
export const SESSION_TYPES: SessionType[] = ['lower', 'upper', 'full', 'tennis', 'hiit', 'run', 'cardio', 'rest', 'walk', 'gathering'];
/** 유산소 계열 (기록의 cardio로 수행을 본다) */
export const CARDIO_TYPES: SessionType[] = ['hiit', 'run', 'cardio'];
export const STRENGTH_TYPES: SessionType[] = ['lower', 'upper', 'full'];
export type Equipment = 'gym' | 'home';
export type EquipmentChoice = Equipment | 'auto';
export type PhaseId = 'return' | 'build' | 'peak';
export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export const DAY_KEYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']; // getUTCDay 순서
export type NutritionMode = 'training' | 'rest' | 'gathering' | 'peakLoad' | 'event';

// ---------- seed / 설정 ----------

export interface Phase {
  id: PhaseId;
  label: string;
  from: ISODate;
  to: ISODate;
  defaultSets: number;
  rir: Range;
}

export interface TemplateDay {
  type: SessionType;
  minutes?: number;
  extraCardioMin?: number;
  mobilityMin?: number;
  note?: string;
}

export interface PeakDay {
  date: ISODate;
  type: SessionType;
  workoutTime?: string;
  minutes?: number;
  mobilityMin?: number;
  setsDelta?: number;
  rir?: Range;
  nutrition: {
    mode: NutritionMode;
    kcal?: Range;
    carbG?: Range;
    fatG?: Range;
    sodiumMg?: Range;
  };
  meals?: MealSlot[];
  note?: string;
}

export interface Program {
  startDate: ISODate;
  weddingDate: ISODate;
  lastStrengthDate: ISODate;
  alcoholFreeFrom: ISODate;
  weekStartsOn: DayKey;
  phases: Phase[];
  peakWeek: PeakDay[];
  peakNotes: string[];
  weekTemplate: Record<DayKey, TemplateDay>;
  measurementDays: Partial<Record<DayKey, ('weightKg' | 'waistCm')[]>>;
}

export interface MealSlot {
  slot: string;
  time: string;
  guide: string;
}

export interface Targets {
  kcalTraining: Range;
  kcalRest: Range;
  proteinG: number;
  carbTraining: Range;
  carbRest: Range;
  fatG: Range;
  stepsTarget: number;
  sleepTargetH: number;
  gatheringDayProteinBeforeG: number;
  /** 탄수화물·지방은 칼로리 안에서 자유. 지방 최소량과 운동일 운동 전후 탄수화물 최소량만 둔다 */
  fatMinG?: number;
  carbAroundTrainingG?: number;
}

export interface Goals {
  goalWeightKg: number;
  goalWaistCm: Range;
  weeklyLossKg: number;
}

export interface Settings {
  profile: { sex: string; birthYear: number; heightCm: number; startWeightKg: number; startWaistCm: number };
  goals: Goals;
  targets: Targets;
  schedule: { workoutTime: string; tennisDay: DayKey; tennisTime: string; weekendWorkoutTime: string };
  mealTimes: Record<string, MealSlot[]>;
  homeEquipment: string[];
  loadIncrementKg: { dumbbell: number; default: number };
  alcoholSojuEquiv: Record<string, number>;
  alcoholLimitSojuGlasses: number;
}

export type Params = Record<string, number>;

export interface SafetyBounds {
  kcalMin: number;
  kcalMax: number;
  proteinMinG: number;
  weeklyLossMaxKg: number;
  setsDelta: Range;
  loadPct: Range;
  setsRange: Range;
  maxConsecutiveStrengthDays: number;
  noStrengthDates: ISODate[];
}

export interface SessionExercise {
  name: string;
  reps: string;
  perSide?: boolean;
  note?: string;
}

export interface SessionDef {
  label: string;
  gym: SessionExercise[];
  home: SessionExercise[];
}

export interface Sessions {
  lower: SessionDef;
  upper: SessionDef;
  full: SessionDef;
  common: { warmup: string; homeSafety: string; firstWeekLoad: string };
}

// ---------- 규칙 ----------

export type CmpValue = number | string | boolean;
export interface Cmp {
  lt?: CmpValue;
  lte?: CmpValue;
  gt?: CmpValue;
  gte?: CmpValue;
  eq?: CmpValue;
}

export const CONDITION_FIELDS = [
  'sleepH', 'soreness', 'fatigue', 'gym', 'gathering',
  'prevAlcoholDrinks', 'prevKcalDiff', 'prevProteinG', 'prevMissedWorkout',
  'daysWithoutWorkout', 'dayOfWeek', 'session', 'equipment', 'phase',
  'allSetsHitWithRir2', 'missedRepsStreak', 'weeklyWeightChangeKg', 'weeklyWaistChangeCm', 'strengthTrendDown',
] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export const TARGET_KEYS = [
  'kcalTraining', 'kcalRest', 'proteinG', 'carbTraining', 'carbRest', 'fatG',
  'weeklyLossKg', 'stepsTarget', 'sleepTargetH', 'goalWeightKg', 'goalWaistCm',
] as const;
export type TargetKey = (typeof TARGET_KEYS)[number];
export const RANGE_TARGET_KEYS: TargetKey[] = ['kcalTraining', 'kcalRest', 'carbTraining', 'carbRest', 'fatG', 'goalWaistCm'];

export type NumOrParam = number | string; // "$name" 참조 허용

export interface Action {
  setsDelta?: NumOrParam;
  rirDelta?: NumOrParam;
  loadPct?: NumOrParam;
  swap?: Record<string, string>;
  session?: SessionType;
  defer?: boolean;
  kcalDelta?: NumOrParam;
  proteinDelta?: NumOrParam;
  stepsDelta?: NumOrParam;
  targetDelta?: { key: TargetKey; delta: NumOrParam };
  note?: string;
}

export type RuleStage = 'today' | 'tomorrow' | 'weekly';

export interface Rule {
  id: string;
  source: 'builtin' | 'judgment';
  stage: RuleStage;
  priority: number;
  when: Partial<Record<ConditionField, Cmp>>;
  then: Action;
  until?: ISODate;
  enabled: boolean;
  reason: string;
  createdBy?: string;
  group?: string;
  perExercise?: boolean;
}

export interface Gathering {
  date: ISODate;
  time: string;
  note: string;
}

export interface Seed {
  version: number;
  program: Program;
  settings: Settings;
  params: Params;
  safetyBounds: SafetyBounds;
  sessions: Sessions;
  rules: Rule[];
  gatherings: Gathering[];
  gatheringCard: string[];
  week1: { date: ISODate; type: SessionType; note?: string }[];
}

// ---------- 하루 기록 ----------

export interface Checkin {
  sleepH: number | null;
  soreness: number | null;
  fatigue: number | null;
  gym: boolean | null;
  weightKg?: number | null;
  waistCm?: number | null;
}

export interface SetLog {
  kg: number | null;
  reps: number | null;
  rir: number | null;
}

export type ExerciseStatus = 'done' | 'skipped' | 'pending';

export interface ExerciseLog {
  name: string;
  reps?: string; // 목표 횟수 (계획에서 복사)
  sets: SetLog[];
  status: ExerciseStatus;
}

export interface Macros {
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  sodiumMg?: number | null;
}

export interface FoodItemLog {
  foodId?: string;
  name: string;
  qty: number;
  unanalyzed?: boolean;
  /** 직접 입력한 영양값 (1인분 기준이 아니라 이 항목 전체) */
  macros?: Macros;
}

export interface MealLog {
  slot: string;
  time: string;
  items: FoodItemLog[];
}

export interface AlcoholLog {
  kind: string;
  count: number;
  /** 직접 입력: 마신 양(ml)과 도수(%). 있으면 count 대신 이 값으로 계산 */
  ml?: number | null;
  abv?: number | null;
}

export interface CardioLog {
  kind: string; // HIIT, 러닝, 걷기, 언덕 걷기, 자전거, 기타
  min: number;
  distanceKm?: number | null;
  note?: string;
}

export interface DayLog {
  exercises: ExerciseLog[];
  cardio: CardioLog[];
  tennis: { min: number; intensity: '가벼움' | '보통' | '강함' } | null;
  meals: MealLog[];
  steps: number | null;
  alcohol: AlcoholLog[];
  memo: string;
  skippedSecondRound?: boolean | null;
}

export type Verdict = '달성' | '부분' | '미달' | '해당 없음';

export interface Reflection {
  win: string;
  hard: string;
  tomorrow: string; // 내일 일정·제약
  hunger: number | null; // 1~5
  stress: number | null;
  motivation: number | null;
}

export interface Review {
  closedAt: string;
  reflection?: Reflection;
  verdicts: Record<string, Verdict>;
  comments: string[];
  cumulative: string[];
  consultNote: string;
  tomorrowDraft: Plan | null;
}

export interface DayRecord {
  date: ISODate;
  updatedAt: string;
  checkin: Checkin | null;
  gathering: { time: string; note: string } | null;
  /** 사용자가 직접 바꾼 그날 세션 (예: 테니스를 월요일로). 주간 틀보다 우선 */
  override?: { type: SessionType } | null;
  plan: Plan | null; // 마지막으로 확정된 계획 스냅샷
  log: DayLog;
  review: Review | null;
}

// ---------- 계획 ----------

export interface Reason {
  ruleId: string;
  text: string;
  detail?: string;
}

export interface PlanExercise {
  name: string;
  sets: number;
  reps: string;
  targetKg: number | null;
  rir: Range;
  perSide?: boolean;
  note?: string;
  lastKg?: number | null;
  reasons?: Reason[];
}

export interface Plan {
  date: ISODate;
  type: SessionType;
  baseType: SessionType;
  equipment: EquipmentChoice;
  phase: PhaseId | null;
  workoutTime: string | null;
  exercises: PlanExercise[];
  cardioMin: number;
  walkMin: number;
  mobilityMin: number;
  deferred: boolean; // 오늘 근력 세션을 미룸
  movedFrom?: string; // 재배치로 옮겨온 세션 설명
  nutrition: {
    mode: NutritionMode;
    kcal: Range | null;
    proteinG: number;
    carbG: Range | null;
    fatG: Range | null;
    sodiumMg: Range | null;
    stepsTarget: number;
  };
  meals: MealSlot[];
  notes: string[];
  reasons: Reason[];
  weekStrength: { planned: number; done: number };
}

export interface Food {
  id: string;
  name: string;
  serving: string;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  sodiumMg: number;
  category?: string;
  custom?: boolean;
  updatedAt?: string; // 내 음식만 (동기화용)
}

export interface NutritionTotals {
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  sodiumMg: number;
  unanalyzed: string[];
  itemCount: number;
}

// 엔진 입력 묶음
export interface Config {
  program: Program;
  settings: Settings;
  params: Params;
  bounds: SafetyBounds;
  sessions: Sessions;
  rules: Rule[];
  gatherings: Gathering[];
  gatheringCard: string[];
  week1: Seed['week1'];
}

export type RecordMap = Record<ISODate, DayRecord>;

// ---------- 판단 기록 (SPEC §5.2) ----------

export interface JudgmentExercise {
  name: string;
  sets: number;
  reps: string;
  targetKg: number | null;
  rir: Range;
}

export interface JudgmentTomorrow {
  type?: SessionType;
  equipment?: EquipmentChoice;
  exercises?: JudgmentExercise[];
  kcal?: Range;
  proteinG?: number;
  meals?: MealSlot[];
  note?: string;
}

export interface TargetChange {
  key: TargetKey;
  value: number | Range;
  reason: string;
}

export interface ParamChange {
  key: string;
  value: number;
  reason: string;
}

export interface RuleChange {
  op: 'add' | 'update' | 'disable';
  id: string;
  stage?: RuleStage;
  priority?: number;
  when?: Rule['when'];
  then?: Action;
  until?: ISODate | null;
  reason?: string;
}

export interface JudgmentFood {
  name: string;
  serving: string;
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
}

/** 검증을 통과한 항목만 담긴 판단 기록 */
export interface JudgmentRecord {
  date: ISODate;
  summary: string;
  tomorrow: JudgmentTomorrow | null;
  targets: TargetChange[];
  params: ParamChange[];
  rules: RuleChange[];
  foods: JudgmentFood[];
  memo: string;
}

export interface JudgmentIssue {
  section: 'tomorrow' | 'targets' | 'params' | 'rules' | 'foods' | 'memo';
  index: number | null;
  label: string;
  message: string;
}

/** 되돌리기용: 바꾼 값의 전·후 */
export interface UndoInfo {
  targets: { key: TargetKey; before: number | Range; after: number | Range }[];
  params: { key: string; before: number; after: number }[];
  rules: { id: string; before: Rule | null; after: Rule | null }[];
  foods: { name: string; before: Food | null; after: Food }[];
  fills: { date: ISODate; meal: number; item: number; before: FoodItemLog; after: FoodItemLog }[];
}

export interface AppliedJudgment {
  id: string;
  date: ISODate;
  appliedAt: string;
  raw: string;
  record: JudgmentRecord;
  excluded: JudgmentIssue[];
  undo: UndoInfo;
  revertedAt: string | null;
  revertSkipped?: string[];
}

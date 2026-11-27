# CLAUDE.md — Body recomposition

결혼식(2027-01-09) 전 바디 리컴포지션을 돕는 개인 코치 PWA. 사용자는 한 명(본인)이며 PC와 휴대폰에서 같이 쓴다.

## 기준 문서 (구현 전에 반드시 읽기)

- `docs/SPEC.md` — 기능 명세. 화면, 규칙 엔진, 상담 연동, 데이터 구조, 개발 단계
- `docs/seed.json` — 초기 데이터. 설정·목표, params, 안전 범위, 세션 종목(gym/home), 기본 규칙, 모임일, 1주차 계획
- `docs/claude-project-instructions.md` — Claude 채팅 쪽 지침. **판단 기록 JSON 형식은 이 문서와 SPEC §5.2가 계약이다.** 형식을 바꾸면 세 문서를 함께 고친다

## 기술 스택

- React + TypeScript(strict) + Vite, vite-plugin-pwa
- IndexedDB(Dexie), 테스트는 Vitest
- 배포: GitHub Actions → GitHub Pages, Vite `base: '/body-recomposition/'`
- 외부 런타임 의존 최소화. UI 라이브러리 없이 CSS(모듈 또는 단일 CSS)로 모바일 우선, 다크 모드 대응
- 서버 없음. AI API 호출 없음. 네트워크 요청은 GitHub Gist API(동기화)뿐

## 절대 규칙

- 사용자 기록(체중·식단 등)을 저장소에 커밋하지 않는다. seed.json 외의 개인 데이터 파일을 만들지 않는다
- Gist 토큰은 사용자가 설정 화면에서 직접 입력하고 그 기기 localStorage에만 저장한다. 코드·로그·내보내기 JSON에 토큰을 넣지 않는다
- 판단 기록은 `eval`/`Function` 없이 정해진 필드만 해석한다. 모르는 키·필드는 거부하고 이유를 보여준다
- 안전 범위(seed.json `safetyBounds`)는 규칙 결과와 판단 기록 모두에 마지막 단계로 적용한다
- 날짜는 Asia/Seoul 기준 `YYYY-MM-DD` 문자열로 다룬다 (UTC 변환으로 하루 밀리는 버그 주의)
- UI 문구는 한국어, 짧고 구체적으로. 그래프·차트는 만들지 않는다

## 구조 제안

```
src/
  domain/        # 순수 로직 (React 의존 없음) — 여기에 테스트 집중
    types.ts
    schedule.ts  # 주간 틀·단계·모임일·빠진 세션 재배치
    rules.ts     # 규칙 평가 (params 참조 "$name" 해석, group·perExercise·until)
    nutrition.ts # 음식 합계, 목표 대비
    review.ts    # 하루 마감 평가, 누적 점검 문장, 내일 계획 초안
    consult.ts   # 상담 메시지 생성
    judgment.ts  # 판단 기록 파싱·검증·미리보기 diff·적용·되돌리기
    bounds.ts    # 안전 범위
  data/          # seed 로딩, 음식 목록(foods.ts)
  db/            # Dexie 스키마, Gist 동기화
  ui/            # 화면: Today, Log, Close, Consult, Settings
```

## 작업 방식

- SPEC §8의 단계 순서로 진행한다. 각 단계가 끝나면 빌드·테스트를 통과시키고 커밋한 뒤 사용자에게 휴대폰에서 확인할 것을 알려준다
- `domain/`의 모든 규칙과 스케줄러 분기에는 Vitest 테스트를 붙인다. 특히: 모임일(11/28) 처리, 테니스 전날 하체 금지, 근력 3일 연속 금지, 수면·피로 규칙이 group으로 한 번만 적용되는지, 과식 규칙이 모임일에 걸리지 않는지, 판단 기록의 안전 범위 위반 거부
- 음식 목록은 한국에서 흔한 음식·식재료·편의점·프랜차이즈 메뉴 약 150종을 1인분 기준 근사치로 만든다. 확신이 낮은 값은 무리하게 정밀하게 쓰지 않는다
- SPEC과 충돌하거나 빠진 결정이 있으면 추측하지 말고 사용자에게 묻는다

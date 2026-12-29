# 하루말 통합 학습 아키텍처

## 설계 합의와 순서

학습자의 첫 독립 수행, 도움받은 성공, 즉시 수정, 다른 날의 회상을 구별한다. XP는 활동 보상이며 숙달 추정에 직접 사용하지 않는다. 문항 소유자가 채점하고 화면, 통계, 보상, 복습이 같은 결과를 사용한다. 같은 개념을 다른 모드에서 만났을 때의 연결은 검수된 지식 매핑을 거친다. 기록의 신뢰성을 먼저 검증한 뒤 복습 시점과 세션 구성을 바꾼다.

## Phase 1 · v187

| 책임 | 파일 및 완료 기준 |
| --- | --- |
| 채점 | `topik1.js`, `legacy-core.js`, `product-growth.js`에서 화면의 선택 순서를 보존한다. 숏츠 실사용 76장 × 24개 순열에서 표시 정답, 보상, 통계가 일치한다. |
| 원장 | `site-patch.js`에서 저장 보호 직후 `learning-bus.js`를 로드하고 `sw.js`에 포함한다. 같은 시도를 두 번 제출해도 저장과 구독 전달은 한 번이다. |
| 어댑터 | `beginner-grammar.js`, `growth-learning.js`, `writing-curriculum.js`, `travel-mode.js`, `vocab-test.js`, `vocab-flashcards.js`, `learning-features.js`가 원래 진도 저장과 함께 시도를 전달한다. |
| 조회 | `product-polish.js`의 전체와 영역별 분모는 동일한 채점 가능 이벤트다. 화면 23은 단어 2/3과 표현 2/2를 합쳐 4/5다. 과거 숏츠 누계는 따로 표시한다. 시간 표시는 0.1초 단위로 반올림한다. |
| 복습 | `learning-features.js`에서 숏츠, 문법, 성장 오답을 원래 활동으로 연결한다. 즉시 수정해도 첫 오답은 남는다. 문법과 성장의 복습 성공은 복습 탭에서 연 시도에 적용한다. |
| 학습 화면 | `practice-sessions.js`, `listening-transcripts.js`는 시험 중 대본을 막고 제출과 이탈 시 재생을 종료한다. 문법은 실제 획과 퀴즈를 요구한다. 쓰기 피드백 버튼은 본문 순서에 둔다. `learning-hub.js`와 CSS는 열람 단계, 현재 단계, 목표를 구분한다. 통계 언어 메뉴는 버튼에 붙이고 진도 초기화 후 언어를 보존한다. |
| 회귀 | `npm run test:quick`, `npm test`, `npm run check:runtime` 통과와 모바일 화면 확인을 PR 기준으로 삼는다. |

### LearningEventV2 계약

`HARUMAL_ENGINE.recordAnswer(event)`는 모드가 확정한 시도를 정규화하고 저장한 후 불변 객체를 반환한다. 중복 `attemptId`에는 기존 결과를 반환한다. `subscribe(fn)`은 해제 함수를 반환하고 `snapshot()`은 저장된 상태를 읽는다. 저장소와 구독 실패는 기존 모드의 진도 저장을 막지 않는다. V2는 공통 모델 이름이고 첫 직렬화 버전은 1이다.

| 필드 | 의미 |
| --- | --- |
| schemaVersion, eventId, eventType, attemptId, sessionId, sessionSlotId, attemptOrdinal | 1, 이벤트 ID, `attempt.submitted`, 재전송에도 같은 시도 ID, 세션과 문항 위치, 1부터 세는 시도 순번 |
| occurredAt, ts, localDate, timeZone | ISO 시각, epoch 밀리초, 현지 YYYY-MM-DD, IANA 시간대 |
| mode, skill, activityType, examLevel, questionId, contentId, contentRevision, contentFamilyId | 실행 경로, 영역, 과제 유형과 원본 식별자. 개정 정보를 모르면 null |
| primaryItemKey, itemKey, knowledgeIds, difficulty | 동일한 정규 키 두 이름, 검수된 지식 ID 배열, authored와 activityLevel |
| response, selectedOptionId, selectedIndex, correctIndex | response에 selectedDisplayedIndex, selectedSourceIndex, correctSourceIndex, choiceOrder를 저장한다. 인덱스는 0부터 시작하고 choiceOrder[표시 위치]가 원본 위치다. |
| outcome, gradable, correct | correct, incorrect, timed_out만 정답률에 반영한다. partially_correct, form_observed, needs_review, ungraded, skipped, invalid, interrupted의 correct는 null이다. |
| firstAttempt, assisted, answerRevealed, hintLevel, hintTypes | 최초 수행과 지원 증거를 구분한다. 문법의 quizCorrect는 완료 이력으로 유지한다. |
| durationMs, activeDurationMs, audioPlayCount, confidence | 측정하지 않은 값은 null이다. 자기보고는 confidence로 구분한다. |
| errorTags, l1InterferenceTags, evidenceQuality, schedulerEligible, rewardEligible | 오류와 증거 출처를 저장한다. 기본 자격은 객관적으로 채점한 비보조 첫 시도다. 실제 지급은 기존 보상 엔진이 결정한다. |

원본 ID는 NFC 정규화 후 앞뒤 공백을 없애고 연속 공백을 하나로 만든다. 단어 저장·시험·플래시카드는 `vocab:<표제어>`, 숏츠는 `shorts:<급수>:<카드 ID 또는 표제어>`, 시험·게임·랜덤은 `topik:<급수>:<영역>:<원본 ID>`를 쓴다. 기존 시험 복습의 명시적 키는 그대로 받는다. 나머지는 `<mode>:<원본 ID>`다. 표시 위치와 번역은 키에 넣지 않는다. 섞기 전후 순서는 response로만 추적한다.

### 저장과 복구

`harumalLearningEngineV1`은 schema 1, migratedFrom, events, theta(lex, gram, read, listen, write), cards, l1Profile.ja, daily, activeSession을 가진다. daily는 날짜별 answered, correct, sessionsCompleted, modes다. Phase 1은 시도와 일별 집계를 쓰며 theta와 cards는 예약한다. 옛 누계로 개별 정오를 추정하지 않는다. 채점 가능 시도는 `malbitLearningEventsV1`에도 초 단위로 기록한다. `malbitWrongReviewV3`와 `topikQuestV8.vocab` 등은 기존 소유자가 계속 관리한다.

`storage-guard.js`와 진행 파일은 원장, `harumalQuestionReportsV1`, `topikQuestTopik1Session`을 포함한다. 시도 합집합은 ID로 중복을 제거하고 신고는 문항별 최신 시각을 우선한다. 동시 진행 중인 서로 다른 시험은 섞지 않고 로컬 세션을 우선한다. 원장과 기존 키는 별도 localStorage 쓰기이므로 원자적 트랜잭션이 아니다. 장기 사용 전 용량, 동시 탭 충돌, 중단된 쓰기의 재조정 검증이 필요하다.

## Phase 2 · 지식 그래프와 FSRS-5

1. `resolveKnowledge(itemKey, contentRevision)`에 개념, 선행 관계, 동의 키를 등록한다. 매핑되지 않은 항목을 격리하고 순환과 동형어 충돌을 검사한다.
2. 여섯 원본인 `malbitWrongReviewV3.items`, `topikQuestV8.vocab`, `malbitBeginnerV1.grammarV1`, `harumalGrowthLearningV1.sessions`, `malbitStoryV1.episodes`, `harumalWritingCurriculumV1.attempts`를 읽기 전용으로 스캔한다. 이전 이벤트와 중복되는 증거를 제외하고 원본 키, 레코드 ID, 개정판을 migratedFrom에 체크포인트로 남긴다.
3. `schedule(event, card)`는 자격이 있는 회상만 FSRS-5에 반영한다. cards[itemKey]에는 s, d, reps, lapses, state, dueAt, lastAt, scaffold, ladder, lastErrors를 둔다. 시각이나 정오가 없는 누계는 초기 후보로만 등록한다. `due(now, limit)`는 모드 공통 큐를 반환한다.
4. 복구 사본을 만든 뒤 병행 기록과 시험 계산으로 항목 수, 누락, 중복, 날짜 경계, 재실행 결과를 비교한다. 중단 후 재개와 구버전 복귀를 확인한 뒤 조회를 전환한다. 기존 키는 보존한다.

### v188 구현과 검증 절차

- `learning-knowledge.js`는 로드된 문법·성장·숏츠·문제은행에서 그래프를 만든다. 검수된 숏츠의 단어 카드와 같은 표제어를 연결한다. 문법 선행 관계와 성장 단계, 문제은행 ID 연결은 `unverified`로 두고 이벤트에 자동 부여하지 않는다. 임의의 사용자 단어나 다른 개정판은 `unmappedKnowledge()`에서 현재 실행 중 격리된 키와 사유를 확인한다.
- `learning-scheduler.js`는 새로 제출된 자격 있는 답안에 적용한다. 이진 정오는 Again과 Good에 대응하며 목표 기억률은 90%다. 학습·재학습의 Again은 1분 뒤, 복습 간격은 기기 현지 날짜로 계산한다. 기존 명시적 복습 키는 유지한다.
- 이관은 명시적으로 실행한다. 먼저 `HARUMAL_ENGINE.phase2Diagnostics()`의 `trial`에서 원본별 수와 후보·증거·중복·현지 날짜별 수를 확인한다. `migratePhase2({limit:100})`은 변경된 레코드 최대 100개를 처리한다. 반환값의 `pending`이 0이 될 때까지 같은 호출로 이어서 처리할 수 있다. 인자 없이 호출하면 전부 처리한다.
- 변경되는 범위인 `migratedFrom`의 사전 사본과 체크포인트를 한 번의 원장 쓰기로 저장한다. `migratedFrom.phase2.sources`의 원본별 records에 증거나 후보를 보관한다. 중복이면 ID·개정 해시와 중복 표시만 남긴다. 원본의 답안 본문을 복사하지 않는다. 과거 증거는 통계·보상·카드에 재생하지 않는다.
- 이관 직후 같은 원본에서 `phase2Diagnostics()`의 `missing`과 `trial.added`가 0인지 확인한다. `rollbackPhase2()`는 이관 영역만 되돌려 이관 후 학습 기록을 보존한다. v187도 기존 schema 1의 events와 daily를 그대로 읽는다.
- `HARUMAL_ENGINE.reviewSummary(now,limit)`과 `MALBIT_REVIEW.shadow(now,limit)`은 기한 도래 목록과 활성 오답의 교집합과 차이를 보여 준다. 기존 오답 UI와 원본 쓰기 경로는 유지한다.

## Phase 3 · 적응형 5분 세션

`buildSession({budgetMs:300000, due, theta, goal, stage, l1})`은 복습과 새 개념을 교차 배치하고 같은 의미군의 연속 노출을 제한한다. `activeSession`에 슬롯, 순서, 남은 시간과 재개 위치를 저장한다. 인식 → 단서 회상 → 독립 산출 → 새 맥락 전이의 네 단계에서 독립 성공과 지연 회상을 확인할 때만 지원을 줄인다. 반복 실패 시 지원을 복원한다.

`diagnose(event, knowledgeIds, 'ja')`는 검수된 일본어 간섭 오답과 원본 선택지를 대조한다. 근거가 부족하면 태그를 비워 둔다. l1Profile.ja[tag]에는 n, err, ewma, lastErrAt을 집계한다. Phase 2의 검증된 큐, 활동별 소요 시간과 힌트 기록, 평가자 검수가 선행 조건이다.

향후 session.started, activity.presented, audio.played, hint.requested, attempt.evaluated, answer.revealed, attempt.corrected, activity.skipped, review.scheduled, session.interrupted, session.resumed, session.completed, exam.submitted를 별도 이벤트로 확장한다. 이들은 제출 횟수에 더하지 않는다. `window.render`의 26중 래핑을 조사하고 화면별로 `tqAfterRender`, `tqOnBodyChange`와 해제 가능한 구독으로 옮긴다. 화면 재진입, 뒤로 가기, 재개 시 중복 제출과 중복 보상이 없음을 검증한다.

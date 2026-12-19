# Todo 프로그램 테스트 계획

## 1. 테스트 범위
- **대상**: 간단 Todo 리스트 애플리케이션 (CLI 기반)
- **기능**: CRUD (생성, 조회, 수정, 삭제), 완료/미완료 토글, 데이터 영속성

## 2. 테스트 레벨별 전략

### 2.1 단위 테스트 (Unit Tests) - 커버리지 목표 80%+
| 모듈 | 테스트 대상 | 테스트 케이스 수 |
|------|------------|-----------------|
| `todo.py` | Todo 클래스, TodoList 클래스 | 15+ |
| `storage.py` | FileStorage, MemoryStorage | 10+ |
| `cli.py` | 명령어 파싱, 핸들러 | 8+ |

### 2.2 통합 테스트 (Integration Tests)
- CLI 전체 플로우 테스트
- 스토리지 백엔드 교체 테스트 (File ↔ Memory)
- 데이터 영속성 검증 (재시작 후 데이터 유지)

### 2.3 인수 테스트 (Acceptance Tests)
- 사용자 시나리오 기반 E2E 테스트
- 경계값/예외 상황 검증

## 3. 기능별 테스트 시나리오

### 3.1 Todo 생성 (Create)
| ID | 시나리오 | 입력 | 기대 결과 | 우선순위 |
|----|----------|------|-----------|----------|
| TC-C-01 | 정상 생성 | 제목: "할 일" | ID 반환, 리스트에 추가됨 | High |
| TC-C-02 | 빈 제목 생성 시도 | 제목: "" | 에러 반환, 추가 안됨 | High |
| TC-C-03 | 긴 제목 생성 | 제목: 200자 | 잘림 또는 에러 | Medium |
| TC-C-04 | 특수문자 포함 제목 | 제목: "테스트@#$%" | 정상 생성 | Low |

### 3.2 Todo 조회 (Read)
| ID | 시나리오 | 입력 | 기대 결과 | 우선순위 |
|----|----------|------|-----------|----------|
| TC-R-01 | 전체 조회 | - | 모든 Todo 반환 | High |
| TC-R-02 | 단일 조회 (존재) | 유효한 ID | 해당 Todo 반환 | High |
| TC-R-03 | 단일 조회 (미존재) | 없는 ID | None/에러 반환 | High |
| TC-R-04 | 필터링 (완료만) | filter=completed | 완료된 Todo만 반환 | Medium |
| TC-R-05 | 필터링 (미완료만) | filter=pending | 미완료 Todo만 반환 | Medium |

### 3.3 Todo 수정 (Update)
| ID | 시나리오 | 입력 | 기대 결과 | 우선순위 |
|----|----------|------|-----------|----------|
| TC-U-01 | 제목 수정 | ID + 새 제목 | 제목 변경됨, updated_at 갱신 | High |
| TC-U-02 | 없는 ID 수정 | 없는 ID + 제목 | 에러 반환 | High |
| TC-U-03 | 빈 제목으로 수정 | ID + "" | 에러 반환 | Medium |

### 3.4 Todo 삭제 (Delete)
| ID | 시나리오 | 입력 | 기대 결과 | 우선순위 |
|----|----------|------|-----------|----------|
| TC-D-01 | 정상 삭제 | 유효한 ID | 리스트에서 제거됨 | High |
| TC-D-02 | 없는 ID 삭제 | 없는 ID | 에러 반환 (또는 무시) | Medium |

### 3.5 완료 토글 (Toggle)
| ID | 시나리오 | 입력 | 기대 결과 | 우선순위 |
|----|----------|------|-----------|----------|
| TC-T-01 | 미완료 → 완료 | 유효한 ID | completed=True, updated_at 갱신 | High |
| TC-T-02 | 완료 → 미완료 | 유효한 ID | completed=False, updated_at 갱신 | High |
| TC-T-03 | 없는 ID 토글 | 없는 ID | 에러 반환 | High |

### 3.6 데이터 영속성 (Persistence)
| ID | 시나리오 | 절차 | 기대 결과 | 우선순위 |
|----|----------|------|-----------|----------|
| TC-P-01 | 파일 저장/로드 | 생성 → 재시작 → 조회 | 데이터 유지됨 | High |
| TC-P-02 | 동시 접근 | 다중 인스턴스 | 데이터 무결성 유지 | Medium |
| TC-P-03 | 손상된 파일 | 잘못된 JSON | 적절한 에러 처리 | Low |

## 4. 테스트 실행 환경
- **프레임워크**: pytest
- **실행 명령**: `pytest /Users/lee/projects/test1/tests/ -v --cov=src --cov-report=term-missing`
- **CI 통합**: GitHub Actions 또는 로컬 pre-commit hook

## 5. 테스트 데이터 관리
- 각 테스트는 독립적으로 실행되도록 fixtures 사용
- 임시 디렉토리 사용 (`tmp_path` fixture)
- 테스트 간 상태 공유 금지

## 6. 결함 관리
- 발견된 버그는 GitHub Issues에 등록
- 심각도: Critical / High / Medium / Low
- 재현 단계, 기대/실제 결과 명시

---
*작성자: QA팀장 모아 | 세션: [모아]-테스트계획수립 | Owner: 모아 | Project: 조사 | SessionID: qa-plan-001*
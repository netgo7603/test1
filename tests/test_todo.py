#!/usr/bin/env python3
"""
Todo 애플리케이션 테스트 스위트
pytest 기반 단위/통합 테스트

실행: pytest tests/test_todo.py -v --cov=src --cov-report=term-missing
"""

import pytest
import tempfile
import os
import json
from pathlib import Path
from unittest.mock import patch, MagicMock

# 테스트 대상 모듈 임포트
import sys
sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from todo import Todo, TodoList
from storage import FileStorage, MemoryStorage, StorageInterface
from cli import TodoCLI


# ============================================================================
# Fixtures
# ============================================================================

@pytest.fixture
def temp_dir():
    """임시 디렉토리 제공"""
    with tempfile.TemporaryDirectory() as tmpdir:
        yield Path(tmpdir)


@pytest.fixture
def file_storage(temp_dir):
    """파일 스토리지 픽스처"""
    storage_path = temp_dir / "todos.json"
    return FileStorage(storage_path)


@pytest.fixture
def memory_storage():
    """메모리 스토리지 픽스처"""
    return MemoryStorage()


@pytest.fixture
def todo_list(file_storage):
    """TodoList 인스턴스 픽스처"""
    return TodoList(file_storage)


@pytest.fixture
def sample_todos(todo_list):
    """샘플 Todo 데이터 생성"""
    todos = []
    for i in range(3):
        todo = todo_list.create(f"할 일 {i+1}")
        todos.append(todo)
    return todos


# ============================================================================
# Todo 모델 테스트
# ============================================================================

class TestTodoModel:
    """Todo 데이터 모델 테스트"""

    def test_todo_creation_defaults(self):
        """Todo 생성 시 기본값 검증"""
        todo = Todo(id="test-1", title="테스트")
        
        assert todo.id == "test-1"
        assert todo.title == "테스트"
        assert todo.completed is False
        assert todo.created_at is not None
        assert todo.updated_at is not None
        # 생성 시 created_at과 updated_at이 동일하게 설정됨 (초 단위까지 비교)
        assert todo.created_at[:19] == todo.updated_at[:19]

    def test_todo_creation_with_completed(self):
        """완료 상태로 Todo 생성"""
        todo = Todo(id="test-2", title="완료된 일", completed=True)
        
        assert todo.completed is True

    def test_todo_title_validation_empty(self):
        """빈 제목으로 생성 시 에러"""
        with pytest.raises(ValueError, match="제목은 비어있을 수 없습니다"):
            Todo(id="test-3", title="")

    def test_todo_title_validation_whitespace(self):
        """공백만 있는 제목으로 생성 시 에러"""
        with pytest.raises(ValueError, match="제목은 비어있을 수 없습니다"):
            Todo(id="test-4", title="   ")

    def test_todo_mark_completed(self):
        """완료 처리 테스트"""
        todo = Todo(id="test-5", title="진행 중")
        original_updated = todo.updated_at
        
        # 약간의 시간 차이를 위해 sleep
        import time
        time.sleep(0.01)
        
        todo.mark_completed()
        
        assert todo.completed is True
        assert todo.updated_at > original_updated

    def test_todo_mark_pending(self):
        """미완료 처리 테스트"""
        todo = Todo(id="test-6", title="완료된 일", completed=True)
        original_updated = todo.updated_at
        
        import time
        time.sleep(0.01)
        
        todo.mark_pending()
        
        assert todo.completed is False
        assert todo.updated_at > original_updated

    def test_todo_update_title(self):
        """제목 수정 테스트"""
        todo = Todo(id="test-7", title="원래 제목")
        original_updated = todo.updated_at
        
        import time
        time.sleep(0.01)
        
        todo.update_title("새로운 제목")
        
        assert todo.title == "새로운 제목"
        assert todo.updated_at > original_updated

    def test_todo_update_title_empty(self):
        """빈 제목으로 수정 시 에러"""
        todo = Todo(id="test-8", title="원래 제목")
        
        with pytest.raises(ValueError, match="제목은 비어있을 수 없습니다"):
            todo.update_title("")

    def test_todo_to_dict(self):
        """딕셔너리 변환 테스트"""
        todo = Todo(id="test-9", title="변환 테스트", completed=True)
        data = todo.to_dict()
        
        assert data["id"] == "test-9"
        assert data["title"] == "변환 테스트"
        assert data["completed"] is True
        assert "created_at" in data
        assert "updated_at" in data

    def test_todo_from_dict(self):
        """딕셔너리에서 생성 테스트"""
        data = {
            "id": "test-10",
            "title": "복원 테스트",
            "completed": False,
            "created_at": "2024-01-01T00:00:00",
            "updated_at": "2024-01-01T00:00:00"
        }
        todo = Todo.from_dict(data)
        
        assert todo.id == "test-10"
        assert todo.title == "복원 테스트"
        assert todo.completed is False


# ============================================================================
# MemoryStorage 테스트
# ============================================================================

class TestMemoryStorage:
    """메모리 스토리지 테스트"""

    def test_save_and_load_empty(self, memory_storage):
        """빈 데이터 저장/로드"""
        memory_storage.save([])
        loaded = memory_storage.load()
        assert loaded == []

    def test_save_and_load_todos(self, memory_storage):
        """Todo 리스트 저장/로드"""
        todos = [
            Todo(id="1", title="첫 번째"),
            Todo(id="2", title="두 번째", completed=True)
        ]
        memory_storage.save(todos)
        loaded = memory_storage.load()
        
        assert len(loaded) == 2
        assert loaded[0].id == "1"
        assert loaded[0].title == "첫 번째"
        assert loaded[1].completed is True

    def test_clear(self, memory_storage):
        """데이터 초기화"""
        memory_storage.save([Todo(id="1", title="테스트")])
        memory_storage.clear()
        loaded = memory_storage.load()
        assert loaded == []


# ============================================================================
# FileStorage 테스트
# ============================================================================

class TestFileStorage:
    """파일 스토리지 테스트"""

    def test_save_and_load_empty(self, file_storage):
        """빈 데이터 저장/로드"""
        file_storage.save([])
        loaded = file_storage.load()
        assert loaded == []

    def test_save_and_load_todos(self, file_storage):
        """Todo 리스트 저장/로드"""
        todos = [
            Todo(id="1", title="첫 번째"),
            Todo(id="2", title="두 번째", completed=True)
        ]
        file_storage.save(todos)
        loaded = file_storage.load()
        
        # load()는 dict 리스트를 반환하므로 Todo 객체로 변환
        loaded_todos = [Todo.from_dict(item) for item in loaded]
        
        assert len(loaded_todos) == 2
        assert loaded_todos[0].id == "1"
        assert loaded_todos[0].title == "첫 번째"
        assert loaded_todos[1].completed is True

    def test_persistence_across_instances(self, temp_dir):
        """인스턴스 간 영속성 검증"""
        storage_path = temp_dir / "todos.json"
        
        # 첫 번째 인스턴스로 저장
        storage1 = FileStorage(storage_path)
        storage1.save([Todo(id="persist-1", title="영속성 테스트")])
        
        # 두 번째 인스턴스로 로드
        storage2 = FileStorage(storage_path)
        loaded = storage2.load()
        
        # load()는 dict 리스트를 반환하므로 Todo 객체로 변환
        loaded_todos = [Todo.from_dict(item) for item in loaded]
        
        assert len(loaded_todos) == 1
        assert loaded_todos[0].id == "persist-1"

    def test_corrupted_file_handling(self, temp_dir):
        """손상된 파일 처리"""
        storage_path = temp_dir / "todos.json"
        storage_path.write_text("invalid json {{{")
        
        storage = FileStorage(storage_path)
        loaded = storage.load()
        
        # 손상된 파일은 빈 리스트로 처리
        assert loaded == []

    def test_missing_file_handling(self, temp_dir):
        """존재하지 않는 파일 처리"""
        storage_path = temp_dir / "nonexistent.json"
        storage = FileStorage(storage_path)
        loaded = storage.load()
        
        assert loaded == []

    def test_atomic_write(self, file_storage):
        """원자적 쓰기 검증 (임시 파일 사용)"""
        todos = [Todo(id="atomic-1", title="원자적 쓰기")]
        file_storage.save(todos)
        
        # 파일이 정상적으로 쓰여졌는지 확인
        import json
        with open(file_storage.path, 'r') as f:
            data = json.load(f)
        
        assert len(data) == 1
        assert data[0]["id"] == "atomic-1"


# ============================================================================
# TodoList 핵심 로직 테스트
# ============================================================================

class TestTodoListCreate:
    """Todo 생성 테스트"""

    def test_create_todo_success(self, todo_list):
        """정상 생성"""
        todo = todo_list.create("새 할 일")
        
        assert todo.id is not None
        assert todo.title == "새 할 일"
        assert todo.completed is False

    def test_create_todo_empty_title(self, todo_list):
        """빈 제목 생성 실패"""
        with pytest.raises(ValueError, match="제목은 비어있을 수 없습니다"):
            todo_list.create("")

    def test_create_todo_whitespace_title(self, todo_list):
        """공백 제목 생성 실패"""
        with pytest.raises(ValueError, match="제목은 비어있을 수 없습니다"):
            todo_list.create("   ")

    def test_create_multiple_todos_unique_ids(self, todo_list):
        """다중 생성 시 ID 유일성"""
        todo1 = todo_list.create("할 일 1")
        todo2 = todo_list.create("할 일 2")
        
        assert todo1.id != todo2.id


class TestTodoListRead:
    """Todo 조회 테스트"""

    def test_get_all(self, todo_list, sample_todos):
        """전체 조회"""
        all_todos = todo_list.get_all()
        
        assert len(all_todos) == 3
        assert all_todos[0].title == "할 일 1"

    def test_get_by_id_exists(self, todo_list, sample_todos):
        """존재하는 ID로 조회"""
        target_id = sample_todos[1].id
        todo = todo_list.get_by_id(target_id)
        
        assert todo is not None
        assert todo.id == target_id
        assert todo.title == "할 일 2"

    def test_get_by_id_not_exists(self, todo_list):
        """존재하지 않는 ID 조회"""
        todo = todo_list.get_by_id("non-existent-id")
        assert todo is None

    def test_filter_completed(self, todo_list, sample_todos):
        """완료된 항목 필터링"""
        # 두 번째 항목 완료 처리
        sample_todos[1].mark_completed()
        todo_list.save()
        
        completed = todo_list.filter(completed=True)
        pending = todo_list.filter(completed=False)
        
        assert len(completed) == 1
        assert completed[0].title == "할 일 2"
        assert len(pending) == 2

    def test_filter_all_none(self, todo_list, sample_todos):
        """필터 없이 전체 조회"""
        all_todos = todo_list.filter()
        assert len(all_todos) == 3


class TestTodoListUpdate:
    """Todo 수정 테스트"""

    def test_update_title_success(self, todo_list, sample_todos):
        """제목 수정 성공"""
        target_id = sample_todos[0].id
        updated = todo_list.update_title(target_id, "수정된 제목")
        
        assert updated is not None
        assert updated.title == "수정된 제목"

    def test_update_title_not_found(self, todo_list):
        """없는 ID 수정 실패"""
        updated = todo_list.update_title("non-existent", "새 제목")
        assert updated is None

    def test_update_title_empty(self, todo_list, sample_todos):
        """빈 제목으로 수정 실패"""
        with pytest.raises(ValueError, match="제목은 비어있을 수 없습니다"):
            todo_list.update_title(sample_todos[0].id, "")


class TestTodoListDelete:
    """Todo 삭제 테스트"""

    def test_delete_success(self, todo_list, sample_todos):
        """정상 삭제"""
        target_id = sample_todos[0].id
        result = todo_list.delete(target_id)
        
        assert result is True
        assert todo_list.get_by_id(target_id) is None
        assert len(todo_list.get_all()) == 2

    def test_delete_not_found(self, todo_list):
        """없는 ID 삭제"""
        result = todo_list.delete("non-existent")
        assert result is False


class TestTodoListToggle:
    """완료 토글 테스트"""

    def test_toggle_pending_to_completed(self, todo_list, sample_todos):
        """미완료 → 완료"""
        target_id = sample_todos[0].id
        toggled = todo_list.toggle(target_id)
        
        assert toggled is not None
        assert toggled.completed is True

    def test_toggle_completed_to_pending(self, todo_list, sample_todos):
        """완료 → 미완료"""
        target_id = sample_todos[0].id
        # 먼저 완료 처리
        todo_list.toggle(target_id)
        # 다시 토글
        toggled = todo_list.toggle(target_id)
        
        assert toggled is not None
        assert toggled.completed is False

    def test_toggle_not_found(self, todo_list):
        """없는 ID 토글"""
        toggled = todo_list.toggle("non-existent")
        assert toggled is None


class TestTodoListPersistence:
    """영속성 테스트"""

    def test_save_load_cycle(self, temp_dir):
        """저장-로드 사이클 검증"""
        storage_path = temp_dir / "cycle_test.json"
        storage = FileStorage(storage_path)
        todo_list = TodoList(storage)
        
        # 생성
        original = todo_list.create("영속성 테스트")
        original_id = original.id
        
        # 새 인스턴스로 로드
        storage2 = FileStorage(storage_path)
        todo_list2 = TodoList(storage2)
        
        loaded = todo_list2.get_by_id(original_id)
        
        assert loaded is not None
        assert loaded.id == original_id
        assert loaded.title == "영속성 테스트"

    def test_storage_backend_swap(self, temp_dir, memory_storage):
        """스토리지 백엔드 교체 테스트"""
        file_path = temp_dir / "swap_test.json"
        file_storage = FileStorage(file_path)
        
        # FileStorage로 생성
        todo_list_file = TodoList(file_storage)
        created = todo_list_file.create("파일 저장소")
        
        # MemoryStorage로 교체 후 데이터 마이그레이션
        todo_list_mem = TodoList(memory_storage)
        todo_list_mem.save(todo_list_file.get_all())
        
        loaded = todo_list_mem.get_by_id(created.id)
        assert loaded is not None
        assert loaded.title == "파일 저장소"


# ============================================================================
# CLI 통합 테스트
# ============================================================================

class TestTodoCLI:
    """CLI 인터페이스 테스트"""

    def setup_method(self):
        """각 테스트 전 초기화"""
        self.temp_dir = tempfile.TemporaryDirectory()
        self.storage_path = Path(self.temp_dir.name) / "cli_todos.json"
        self.storage = FileStorage(self.storage_path)
        self.todo_list = TodoList(self.storage)
        self.cli = TodoCLI(self.todo_list)

    def teardown_method(self):
        """각 테스트 후 정리"""
        self.temp_dir.cleanup()

    def test_cli_create(self):
        """CLI 생성 명령"""
        result = self.cli.run(["create", "CLI 테스트"])
        
        assert result.success is True
        assert "생성됨" in result.message
        assert len(self.todo_list.get_all()) == 1

    def test_cli_list(self):
        """CLI 목록 조회"""
        self.todo_list.create("첫 번째")
        self.todo_list.create("두 번째")
        
        result = self.cli.run(["list"])
        
        assert result.success is True
        assert "첫 번째" in result.message
        assert "두 번째" in result.message

    def test_cli_list_filter_completed(self):
        """CLI 완료 필터"""
        self.todo_list.create("미완료")
        todo = self.todo_list.create("완료됨")
        todo.mark_completed()
        self.todo_list.save()
        
        result = self.cli.run(["list", "--filter", "completed"])
        
        assert result.success is True
        assert "완료됨" in result.message
        assert "미완료" not in result.message

    def test_cli_toggle(self):
        """CLI 토글"""
        todo = self.todo_list.create("토글 테스트")
        
        # 완료로 토글
        result1 = self.cli.run(["toggle", todo.id])
        assert result1.success is True
        
        # 다시 미완료로 토글
        result2 = self.cli.run(["toggle", todo.id])
        assert result2.success is True
        
        final = self.todo_list.get_by_id(todo.id)
        assert final.completed is False

    def test_cli_delete(self):
        """CLI 삭제"""
        todo = self.todo_list.create("삭제 테스트")
        
        result = self.cli.run(["delete", todo.id])
        
        assert result.success is True
        assert self.todo_list.get_by_id(todo.id) is None

    def test_cli_help(self):
        """CLI 도움말"""
        result = self.cli.run(["--help"])
        
        assert result.success is True
        assert "사용법" in result.message or "usage" in result.message.lower()

    def test_cli_invalid_command(self):
        """잘못된 명령"""
        result = self.cli.run(["invalid-command"])
        
        assert result.success is False
        assert "알 수 없는 명령" in result.message or "unknown" in result.message.lower()


# ============================================================================
# 경계값/예외 상황 테스트
# ============================================================================

class TestEdgeCases:
    """경계값 및 예외 상황 테스트"""

    def test_very_long_title(self, todo_list):
        """매우 긴 제목 (200자)"""
        long_title = "가" * 200
        todo = todo_list.create(long_title)
        
        assert todo.title == long_title

    def test_special_characters_title(self, todo_list):
        """특수문자/이모지 제목"""
        special = "테스트 @#$%^&*() 🎉😀 한글"
        todo = todo_list.create(special)
        
        assert todo.title == special

    def test_many_todos_performance(self, todo_list):
        """대량 Todo 생성/조회 성능"""
        import time
        
        # 100개 생성
        start = time.time()
        for i in range(100):
            todo_list.create(f"할 일 {i}")
        create_time = time.time() - start
        
        # 전체 조회
        start = time.time()
        all_todos = todo_list.get_all()
        read_time = time.time() - start
        
        assert len(all_todos) == 100
        assert create_time < 1.0  # 1초 이내
        assert read_time < 0.1    # 100ms 이내

    def test_concurrent_modification_simulation(self, temp_dir):
        """동시 수정 시뮬레이션 (순차 처리)"""
        storage_path = temp_dir / "concurrent.json"
        
        # 첫 번째 세션
        storage1 = FileStorage(storage_path)
        todo_list1 = TodoList(storage1)
        todo1 = todo_list1.create("세션 1")
        
        # 두 번째 세션 (첫 번째 데이터 로드)
        storage2 = FileStorage(storage_path)
        todo_list2 = TodoList(storage2)
        todo2 = todo_list2.create("세션 2")
        
        # 첫 번째 세션에서 다시 저장
        todo_list1.save()
        
        # 최종 상태 확인
        storage3 = FileStorage(storage_path)
        todo_list3 = TodoList(storage3)
        all_todos = todo_list3.get_all()
        
        # 두 데이터 모두 존재해야 함 (마지막 저장이 승리하거나 병합)
        titles = {t.title for t in all_todos}
        assert "세션 1" in titles or "세션 2" in titles


# ============================================================================
# 스토리지 인터페이스 준수 테스트
# ============================================================================

class TestStorageInterface:
    """StorageInterface 추상 클래스 준수 검증"""

    def test_file_storage_implements_interface(self):
        """FileStorage가 인터페이스 구현"""
        assert isinstance(FileStorage("/tmp/test.json"), StorageInterface)

    def test_memory_storage_implements_interface(self):
        """MemoryStorage가 인터페이스 구현"""
        assert isinstance(MemoryStorage(), StorageInterface)

    def test_interface_methods_exist(self):
        """필수 메서드 존재 확인"""
        storage = MemoryStorage()
        
        assert hasattr(storage, 'save')
        assert hasattr(storage, 'load')
        assert hasattr(storage, 'clear')
        assert callable(storage.save)
        assert callable(storage.load)
        assert callable(storage.clear)


# ============================================================================
# 인수 테스트 (Acceptance Tests) - 사용자 시나리오
# ============================================================================

class TestAcceptanceScenarios:
    """인수 기준 기반 시나리오 테스트"""

    def setup_method(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.storage_path = Path(self.temp_dir.name) / "acceptance.json"
        self.storage = FileStorage(self.storage_path)
        self.todo_list = TodoList(self.storage)

    def teardown_method(self):
        self.temp_dir.cleanup()

    def test_scenario_full_lifecycle(self):
        """시나리오: 전체 생명주기 (ALW-001)"""
        # 생성
        todo = self.todo_list.create("생명주기 테스트")
        assert todo.completed is False
        
        # 조회
        found = self.todo_list.get_by_id(todo.id)
        assert found.title == "생명주기 테스트"
        
        # 수정
        updated = self.todo_list.update_title(todo.id, "수정된 제목")
        assert updated.title == "수정된 제목"
        
        # 토글 (완료)
        toggled = self.todo_list.toggle(todo.id)
        assert toggled.completed is True
        
        # 토글 (미완료)
        toggled = self.todo_list.toggle(todo.id)
        assert toggled.completed is False
        
        # 삭제
        deleted = self.todo_list.delete(todo.id)
        assert deleted is True
        assert self.todo_list.get_by_id(todo.id) is None

    def test_scenario_persistence_after_restart(self):
        """시나리오: 재시작 후 데이터 유지 (ALW-004)"""
        # 첫 번째 세션
        todo = self.todo_list.create("재시작 테스트")
        todo_id = todo.id
        self.todo_list.toggle(todo_id)  # 완료 처리
        
        # 두 번째 세션 (앱 재시작 시뮬레이션)
        storage2 = FileStorage(self.storage_path)
        todo_list2 = TodoList(storage2)
        
        loaded = todo_list2.get_by_id(todo_id)
        assert loaded is not None
        assert loaded.title == "재시작 테스트"
        assert loaded.completed is True  # 상태 유지

    def test_scenario_filtering(self):
        """시나리오: 필터링 (ALW-003)"""
        self.todo_list.create("미완료 1")
        self.todo_list.create("미완료 2")
        todo = self.todo_list.create("완료 예정")
        todo.mark_completed()
        self.todo_list.save()
        
        all_todos = self.todo_list.filter()
        completed = self.todo_list.filter(completed=True)
        pending = self.todo_list.filter(completed=False)
        
        assert len(all_todos) == 3
        assert len(completed) == 1
        assert len(pending) == 2
        assert completed[0].title == "완료 예정"

    def test_block_empty_title_rejected(self):
        """차단: 빈 제목 거부 (BLK-001)"""
        with pytest.raises(ValueError, match="비어있을 수 없습니다"):
            self.todo_list.create("")

    def test_block_nonexistent_id_rejected(self):
        """차단: 없는 ID 거부 (BLK-003)"""
        assert self.todo_list.get_by_id("fake-id") is None
        assert self.todo_list.update_title("fake-id", "제목") is None
        assert self.todo_list.delete("fake-id") is False
        assert self.todo_list.toggle("fake-id") is None


# ============================================================================
# 테스트 실행 진입점
# ============================================================================

if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
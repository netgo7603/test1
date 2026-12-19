#!/usr/bin/env python3
"""
Todo 핵심 도메인 모델
"""

from __future__ import annotations
import uuid
from dataclasses import dataclass, field, asdict
from datetime import datetime
from typing import Optional


@dataclass
class Todo:
    """할 일 항목"""
    id: str
    title: str
    completed: bool = False
    created_at: str = ""
    updated_at: str = ""

    def __post_init__(self):
        """초기화 후 검증 및 타임스탬프 설정"""
        if not self.title or not self.title.strip():
            raise ValueError("제목은 비어있을 수 없습니다")
        self.title = self.title.strip()
        # created_at과 updated_at을 동일하게 설정 (팩토리 메서드와 일관성 유지)
        now = datetime.now().isoformat()
        if not self.created_at:
            self.created_at = now
        if not self.updated_at:
            self.updated_at = now
        # 한쪽만 있으면 동기화
        if self.created_at and not self.updated_at:
            self.updated_at = self.created_at
        elif self.updated_at and not self.created_at:
            self.created_at = self.updated_at

    @classmethod
    def create(cls, title: str) -> Todo:
        """새 Todo 생성 (팩토리 메서드)"""
        now = datetime.now().isoformat()
        return cls(
            id=str(uuid.uuid4())[:8],
            title=title,
            completed=False,
            created_at=now,
            updated_at=now
        )

    def mark_completed(self) -> None:
        """완료 처리"""
        if not self.completed:
            self.completed = True
            self._touch()

    def mark_pending(self) -> None:
        """미완료 처리"""
        if self.completed:
            self.completed = False
            self._touch()

    def toggle(self) -> None:
        """완료 상태 토글"""
        if self.completed:
            self.mark_pending()
        else:
            self.mark_completed()

    def update_title(self, new_title: str) -> None:
        """제목 수정"""
        if not new_title or not new_title.strip():
            raise ValueError("제목은 비어있을 수 없습니다")
        self.title = new_title.strip()
        self._touch()

    def _touch(self) -> None:
        """수정 시간 갱신"""
        self.updated_at = datetime.now().isoformat()

    def to_dict(self) -> dict:
        """딕셔너리 변환 (직렬화)"""
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> Todo:
        """딕셔너리에서 생성 (역직렬화)"""
        return cls(**data)

    def __str__(self) -> str:
        status = "✓" if self.completed else "○"
        return f"[{status}] {self.title} (ID: {self.id})"


class TodoList:
    """할 일 목록 관리"""
    
    def __init__(self, storage: StorageInterface):
        self.storage = storage
        self._todos: list[Todo] = []
        self._load()

    def _load(self) -> None:
        """스토리지에서 데이터 로드"""
        data = self.storage.load()
        self._todos = []
        for item in data:
            if isinstance(item, dict):
                self._todos.append(Todo.from_dict(item))
            else:
                # 이미 Todo 객체인 경우
                self._todos.append(item)

    def _save(self) -> None:
        """스토리지에 데이터 저장"""
        data = [todo.to_dict() for todo in self._todos]
        self.storage.save(data)

    def create(self, title: str) -> Todo:
        """새 할 일 생성"""
        todo = Todo.create(title)
        self._todos.append(todo)
        self._save()
        return todo

    def get_all(self) -> list[Todo]:
        """전체 조회 (생성순 정렬)"""
        return sorted(self._todos, key=lambda t: t.created_at)

    def get_by_id(self, todo_id: str) -> Optional[Todo]:
        """ID로 단일 조회"""
        for todo in self._todos:
            if todo.id == todo_id:
                return todo
        return None

    def filter(self, completed: Optional[bool] = None) -> list[Todo]:
        """필터링 조회"""
        todos = self.get_all()
        if completed is not None:
            todos = [t for t in todos if t.completed == completed]
        return todos

    def update_title(self, todo_id: str, new_title: str) -> Optional[Todo]:
        """제목 수정"""
        todo = self.get_by_id(todo_id)
        if todo is None:
            return None
        todo.update_title(new_title)
        self._save()
        return todo

    def delete(self, todo_id: str) -> bool:
        """삭제"""
        todo = self.get_by_id(todo_id)
        if todo is None:
            return False
        self._todos.remove(todo)
        self._save()
        return True

    def toggle(self, todo_id: str) -> Optional[Todo]:
        """완료 토글"""
        todo = self.get_by_id(todo_id)
        if todo is None:
            return None
        todo.toggle()
        self._save()
        return todo

    def save(self, todos: Optional[list[Todo]] = None) -> None:
        """명시적 저장"""
        if todos is not None:
            self._todos = todos
        self._save()

    def __len__(self) -> int:
        return len(self._todos)

    def __iter__(self):
        return iter(self.get_all())


# 스토리지 인터페이스 (순환 임포트 방지를 위해 여기에 정의)
from abc import ABC, abstractmethod

class StorageInterface(ABC):
    """스토리지 추상 인터페이스"""
    
    @abstractmethod
    def save(self, data: list[dict]) -> None:
        """데이터 저장"""
        pass
    
    @abstractmethod
    def load(self) -> list[dict]:
        """데이터 로드"""
        pass
    
    @abstractmethod
    def clear(self) -> None:
        """데이터 초기화"""
        pass
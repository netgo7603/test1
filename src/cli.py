#!/usr/bin/env python3
"""
Todo CLI 인터페이스
"""

from __future__ import annotations
import sys
from dataclasses import dataclass
from typing import Optional
from pathlib import Path

# 로컬 임포트
sys.path.insert(0, str(Path(__file__).parent))
from todo import TodoList
from storage import FileStorage, MemoryStorage, create_storage


@dataclass
class CLIResult:
    """CLI 실행 결과"""
    success: bool
    message: str
    exit_code: int = 0


class TodoCLI:
    """Todo 명령줄 인터페이스"""
    
    def __init__(self, todo_list: TodoList):
        self.todo_list = todo_list
    
    def run(self, args: list[str]) -> CLIResult:
        """명령 실행"""
        if not args:
            return self._help()
        
        command = args[0]
        
        try:
            if command == "create":
                return self._create(args[1:])
            elif command == "list":
                return self._list(args[1:])
            elif command == "toggle":
                return self._toggle(args[1:])
            elif command == "delete":
                return self._delete(args[1:])
            elif command == "update":
                return self._update(args[1:])
            elif command in ("-h", "--help", "help"):
                return self._help()
            else:
                return CLIResult(False, f"알 수 없는 명령: {command}\n{self._get_usage()}", 1)
        except ValueError as e:
            return CLIResult(False, f"입력 오류: {e}", 1)
        except Exception as e:
            return CLIResult(False, f"실행 오류: {e}", 1)
    
    def _get_usage(self) -> str:
        return """사용법:
  todo create "할 일 내용"     # 새 할 일 생성
  todo list                     # 전체 목록
  todo list --filter completed  # 완료된 것만
  todo list --filter pending    # 미완료만
  todo toggle <ID>              # 완료/미완료 토글
  todo update <ID> "새 제목"    # 제목 수정
  todo delete <ID>              # 삭제
  todo --help                   # 도움말"""

    def _help(self) -> CLIResult:
        return CLIResult(True, self._get_usage())
    
    def _create(self, args: list[str]) -> CLIResult:
        if not args:
            return CLIResult(False, "제목을 입력하세요: todo create \"할 일\"", 1)
        
        title = " ".join(args)
        todo = self.todo_list.create(title)
        return CLIResult(True, f"생성됨: [{todo.id}] {todo.title}")
    
    def _list(self, args: list[str]) -> CLIResult:
        filter_type = None
        if args:
            if args[0] in ("-f", "--filter") and len(args) > 1:
                filter_type = args[1]
            elif args[0].startswith("--filter="):
                filter_type = args[0].split("=")[1]
        
        if filter_type == "completed":
            todos = self.todo_list.filter(completed=True)
            header = "=== 완료된 할 일 ==="
        elif filter_type == "pending":
            todos = self.todo_list.filter(completed=False)
            header = "=== 미완료 할 일 ==="
        else:
            todos = self.todo_list.get_all()
            header = "=== 전체 할 일 ==="
        
        if not todos:
            return CLIResult(True, f"{header}\n(없음)")
        
        lines = [header]
        for todo in todos:
            status = "✓" if todo.completed else "○"
            lines.append(f"  [{status}] {todo.id}  {todo.title}")
        
        return CLIResult(True, "\n".join(lines))
    
    def _toggle(self, args: list[str]) -> CLIResult:
        if not args:
            return CLIResult(False, "ID를 입력하세요: todo toggle <ID>", 1)
        
        todo_id = args[0]
        toggled = self.todo_list.toggle(todo_id)
        
        if toggled is None:
            return CLIResult(False, f"Todo를 찾을 수 없습니다: {todo_id}", 1)
        
        status = "완료" if toggled.completed else "미완료"
        return CLIResult(True, f"변경됨: [{toggled.id}] {toggled.title} → {status}")
    
    def _update(self, args: list[str]) -> CLIResult:
        if len(args) < 2:
            return CLIResult(False, "사용법: todo update <ID> \"새 제목\"", 1)
        
        todo_id = args[0]
        new_title = " ".join(args[1:])
        
        updated = self.todo_list.update_title(todo_id, new_title)
        
        if updated is None:
            return CLIResult(False, f"Todo를 찾을 수 없습니다: {todo_id}", 1)
        
        return CLIResult(True, f"수정됨: [{updated.id}] {updated.title}")
    
    def _delete(self, args: list[str]) -> CLIResult:
        if not args:
            return CLIResult(False, "ID를 입력하세요: todo delete <ID>", 1)
        
        todo_id = args[0]
        deleted = self.todo_list.delete(todo_id)
        
        if not deleted:
            return CLIResult(False, f"Todo를 찾을 수 없습니다: {todo_id}", 1)
        
        return CLIResult(True, f"삭제됨: {todo_id}")


def create_todo_list(backend: str = "file", **kwargs) -> TodoList:
    """TodoList 팩토리"""
    storage = create_storage(backend, **kwargs)
    return TodoList(storage)
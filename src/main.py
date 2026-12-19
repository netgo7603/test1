#!/usr/bin/env python3
"""
Todo 애플리케이션 진입점
"""

from __future__ import annotations
import sys
from pathlib import Path

# src 모듈 경로 추가
sys.path.insert(0, str(Path(__file__).parent))

from cli import TodoCLI, create_todo_list


def main() -> int:
    """메인 진입점"""
    # 기본 설정: 파일 스토리지 (홈 디렉토리)
    import os
    default_path = Path.home() / ".todo" / "todos.json"
    
    # 환경 변수로 스토리지 백엔드/경로 제어 가능
    backend = os.environ.get("TODO_BACKEND", "file")
    storage_path = os.environ.get("TODO_PATH", str(default_path))
    
    try:
        todo_list = create_todo_list(backend, path=storage_path)
    except Exception as e:
        print(f"스토리지 초기화 실패: {e}", file=sys.stderr)
        return 1
    
    cli = TodoCLI(todo_list)
    
    # 명령행 인수 처리
    args = sys.argv[1:]
    result = cli.run(args)
    
    # 출력
    if result.message:
        print(result.message)
    
    return result.exit_code


if __name__ == "__main__":
    sys.exit(main())
#!/usr/bin/env python3
"""
스토리지 구현체 (파일/메모리)
"""

from __future__ import annotations
import json
import os
import tempfile
import shutil
from pathlib import Path
from typing import List, Dict
from abc import ABC, abstractmethod

# 순환 임포트 방지를 위해 Todo 타입만 임포트
from typing import TYPE_CHECKING
if TYPE_CHECKING:
    from todo import Todo


class StorageInterface(ABC):
    """스토리지 추상 인터페이스"""
    
    @abstractmethod
    def save(self, data: List[Dict]) -> None:
        """데이터 저장"""
        pass
    
    @abstractmethod
    def load(self) -> List["Todo"]:
        """데이터 로드 (Todo 객체 리스트 반환)"""
        pass
    
    @abstractmethod
    def clear(self) -> None:
        """데이터 초기화"""
        pass


class FileStorage(StorageInterface):
    """파일 기반 스토리지 (JSON)"""
    
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
    
    def save(self, data: List[Dict]) -> None:
        """원자적 쓰기 (임시 파일 + rename)"""
        # Todo 객체를 dict로 변환
        serializable_data = []
        for item in data:
            if hasattr(item, 'to_dict'):
                serializable_data.append(item.to_dict())
            else:
                serializable_data.append(item)
        
        # 임시 파일에 먼저 쓰기
        with tempfile.NamedTemporaryFile(
            mode='w',
            encoding='utf-8',
            dir=self.path.parent,
            delete=False,
            suffix='.tmp'
        ) as tmp:
            json.dump(serializable_data, tmp, ensure_ascii=False, indent=2)
            tmp_path = tmp.name
        
        try:
            # 원자적 이동 (rename은 POSIX에서 원자적)
            shutil.move(tmp_path, self.path)
        except Exception:
            # 실패 시 임시 파일 정리
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
    
    def load(self) -> List[Dict]:
        """파일에서 로드 (dict 리스트 반환)"""
        if not self.path.exists():
            return []
        
        try:
            with open(self.path, 'r', encoding='utf-8') as f:
                content = f.read().strip()
                if not content:
                    return []
                data = json.loads(content)
                return data
        except (json.JSONDecodeError, OSError):
            # 손상된 파일이나 읽기 오류 시 빈 리스트 반환
            return []
        except (json.JSONDecodeError, OSError):
            # 손상된 파일이나 읽기 오류 시 빈 리스트 반환
            return []
    
    def clear(self) -> None:
        """파일 삭제로 초기화"""
        try:
            self.path.unlink(missing_ok=True)
        except OSError:
            pass


class MemoryStorage(StorageInterface):
    """메모리 기반 스토리지 (테스트/캐시용)"""
    
    def __init__(self):
        self._data: List["Todo"] = []
    
    def save(self, data: List[Dict]) -> None:
        """메모리에 저장 (깊은 복사)"""
        import copy
        self._data = copy.deepcopy(data)
    
    def load(self) -> List["Todo"]:
        """메모리에서 로드 (깊은 복사)"""
        import copy
        return copy.deepcopy(self._data)
    
    def clear(self) -> None:
        """메모리 초기화"""
        self._data.clear()


def create_storage(backend: str = "file", **kwargs) -> StorageInterface:
    """스토리지 팩토리 함수"""
    if backend == "file":
        path = kwargs.get("path", "todos.json")
        return FileStorage(path)
    elif backend == "memory":
        return MemoryStorage()
    else:
        raise ValueError(f"지원하지 않는 스토리지 백엔드: {backend}")
/**
 * Todo Web Store (순수 ES 모듈 — 브라우저 및 Node.js 단위 테스트 공용)
 *
 * 저장 키: todo-web:v1:items
 * 백업 키: todo-web:v1:corrupted-backup
 * 항목 스키마: { id: string(UUID), text: string, done: boolean, createdAt: ISO-8601 }
 */

export const STORAGE_KEY = 'todo-web:v1:items';
export const BACKUP_KEY = 'todo-web:v1:corrupted-backup';
const PROBE_KEY = 'todo-web:v1:__probe__';

export const MESSAGES = {
  EMPTY_INPUT: '할 일 내용을 입력해 주세요.',
  CORRUPTED_JSON: '저장된 데이터가 손상되어 목록을 초기화했습니다.',
  INVALID_ROOT: '저장 데이터 형식이 올바르지 않아 초기화했습니다.',
  PARTIAL_RECOVERY: (count) => `일부 손상된 항목(${count}건)을 제외하고 복구했습니다.`,
  MEMORY_FALLBACK: '브라우저 저장소가 비활성화되어 새로고침 시 데이터가 유지되지 않습니다.',
  QUOTA_EXCEEDED: '브라우저 저장 공간이 부족해 변경 사항을 저장하지 못했습니다.',
  IMPORT_INVALID_JSON: '유효한 JSON 파일이 아닙니다. 기존 목록을 유지합니다.',
  IMPORT_INVALID_SCHEMA: '지원하지 않는 JSON 형식입니다. 기존 목록을 유지합니다.',
};

/**
 * RFC4122 v4 UUID 생성
 * @returns {string}
 */
export function generateId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * QuotaExceededError 여부 판별
 * @param {unknown} error
 * @returns {boolean}
 */
export function isQuotaExceededError(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = /** @type {{ name?: string, code?: number }} */ (error);
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

const ISO_8601_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * 유효한 ISO-8601 타임스탬프 문자열 검증 (정규식 + Date.parse 병행)
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidIsoTimestamp(value) {
  if (typeof value !== 'string' || !ISO_8601_TIMESTAMP_RE.test(value)) {
    return false;
  }
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

/**
 * 단일 할 일 항목 스키마 엄격 검증
 * @param {unknown} item
 * @returns {boolean}
 */
export function isValidTodoItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return false;
  }
  const candidate = /** @type {Record<string, unknown>} */ (item);
  if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) {
    return false;
  }
  if (typeof candidate.text !== 'string' || candidate.text.trim().length === 0) {
    return false;
  }
  if (typeof candidate.done !== 'boolean') {
    return false;
  }
  if (!isValidIsoTimestamp(candidate.createdAt)) {
    return false;
  }
  return true;
}

/**
 * 입력 텍스트 검증 (BLK-001, BLK-002)
 * @param {unknown} rawText
 * @returns {{ ok: boolean, text?: string, message?: string }}
 */
export function validateTodoText(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { ok: false, message: MESSAGES.EMPTY_INPUT };
  }
  return { ok: true, text: rawText };
}

/**
 * 배열에서 유효한 항목만 필터링하고 중복 id를 제거
 * @param {unknown[]} list
 * @returns {{ validItems: Array<{id: string, text: string, done: boolean, createdAt: string}>, droppedCount: number }}
 */
export function filterValidItems(list) {
  const seenIds = new Set();
  const validItems = [];
  let droppedCount = 0;

  for (const entry of list) {
    if (!isValidTodoItem(entry)) {
      droppedCount += 1;
      continue;
    }
    const item = /** @type {{id: string, text: string, done: boolean, createdAt: string}} */ (entry);
    if (seenIds.has(item.id)) {
      droppedCount += 1;
      continue;
    }
    seenIds.add(item.id);
    validItems.push({
      id: item.id,
      text: item.text,
      done: item.done,
      createdAt: item.createdAt,
    });
  }

  return { validItems, droppedCount };
}

/**
 * JSON 파일 가져오기용 엄격 파서 (손상·비호환 파일은 전체 거부)
 * @param {string} rawText
 * @returns {{ ok: boolean, items?: Array<{id: string, text: string, done: boolean, createdAt: string}>, errorCode?: string, message?: string }}
 */
export function parseImportJson(rawText) {
  if (typeof rawText !== 'string') {
    return { ok: false, errorCode: 'INVALID_JSON', message: MESSAGES.IMPORT_INVALID_JSON };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, errorCode: 'INVALID_JSON', message: MESSAGES.IMPORT_INVALID_JSON };
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: MESSAGES.IMPORT_INVALID_SCHEMA };
  }

  const seenIds = new Set();
  const normalized = [];
  for (const entry of parsed) {
    if (!isValidTodoItem(entry)) {
      return { ok: false, errorCode: 'INVALID_SCHEMA', message: MESSAGES.IMPORT_INVALID_SCHEMA };
    }
    const item = /** @type {{id: string, text: string, done: boolean, createdAt: string}} */ (entry);
    if (seenIds.has(item.id)) {
      return { ok: false, errorCode: 'INVALID_SCHEMA', message: MESSAGES.IMPORT_INVALID_SCHEMA };
    }
    seenIds.add(item.id);
    normalized.push({
      id: item.id,
      text: item.text,
      done: item.done,
      createdAt: item.createdAt,
    });
  }

  return { ok: true, items: normalized };
}

/**
 * 안전한 기본 localStorage 조회
 * @param {() => Storage | null | undefined} [storageProvider]
 * @returns {{ storage: Storage | null, accessible: boolean }}
 */
function resolveStorage(storageProvider) {
  try {
    const storage = storageProvider
      ? storageProvider()
      : typeof globalThis !== 'undefined' && 'localStorage' in globalThis
        ? globalThis.localStorage
        : null;

    if (!storage) {
      return { storage: null, accessible: false };
    }

    // 읽기 접근 확인
    storage.getItem(STORAGE_KEY);

    // 쓰기 접근 확인 (QuotaExceededError는 저장소 비활성이 아님)
    try {
      storage.setItem(PROBE_KEY, '1');
      storage.removeItem(PROBE_KEY);
    } catch (writeErr) {
      if (!isQuotaExceededError(writeErr)) {
        return { storage: null, accessible: false };
      }
    }

    return { storage, accessible: true };
  } catch {
    return { storage: null, accessible: false };
  }
}

/**
 * Todo 저장소 인스턴스 생성
 * @param {{ storageProvider?: () => Storage | null | undefined, logger?: { warn: (...args: unknown[]) => void }, now?: () => string, idGenerator?: () => string }} [options]
 */
export function createTodoStore(options = {}) {
  const logger = options.logger ?? console;
  const now = options.now ?? (() => new Date().toISOString());
  const idGenerator = options.idGenerator ?? generateId;

  let { storage, accessible } = resolveStorage(options.storageProvider);
  let memoryFallback = !accessible;
  /** @type {Array<{id: string, text: string, done: boolean, createdAt: string}>} */
  let items = [];
  /** @type {string | null} */
  let lastSerialized = null;

  /**
   * 손상 원본 백업 시도
   * @param {string} raw
   */
  function backupCorrupted(raw) {
    if (!storage || memoryFallback) {
      return;
    }
    try {
      storage.setItem(BACKUP_KEY, raw);
    } catch (err) {
      logger.warn('[todo-store] Failed to write corrupted backup:', err);
    }
  }

  /**
   * 저장소에 직렬화 기록
   * @param {Array<{id: string, text: string, done: boolean, createdAt: string}>} nextItems
   * @returns {{ ok: boolean, errorCode?: string, fallbackActivated?: boolean, message?: string }}
   */
  function persist(nextItems) {
    const serialized = JSON.stringify(nextItems);
    if (memoryFallback || !storage) {
      items = nextItems;
      lastSerialized = serialized;
      return { ok: true };
    }

    try {
      storage.setItem(STORAGE_KEY, serialized);
      items = nextItems;
      lastSerialized = serialized;
      return { ok: true };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        return {
          ok: false,
          errorCode: 'QUOTA_EXCEEDED',
          message: MESSAGES.QUOTA_EXCEEDED,
        };
      }
      // SecurityError 등 저장소 접근 불가로 전환된 경우 인메모리 폴백
      memoryFallback = true;
      storage = null;
      items = nextItems;
      lastSerialized = serialized;
      return {
        ok: true,
        fallbackActivated: true,
        message: MESSAGES.MEMORY_FALLBACK,
      };
    }
  }

  /**
   * 저장소에서 항목 로드 및 손상 복구
   * @returns {{ items: Array<{id: string, text: string, done: boolean, createdAt: string}>, notice: string | null, status: string, droppedCount: number, isMemoryFallback: boolean }}
   */
  function load() {
    if (memoryFallback || !storage) {
      return {
        items: getItems(),
        notice: MESSAGES.MEMORY_FALLBACK,
        status: 'memory-fallback',
        droppedCount: 0,
        isMemoryFallback: true,
      };
    }

    let raw;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch (err) {
      memoryFallback = true;
      storage = null;
      logger.warn('[todo-store] Storage unavailable on load, switching to memory fallback:', err);
      return {
        items: getItems(),
        notice: MESSAGES.MEMORY_FALLBACK,
        status: 'memory-fallback',
        droppedCount: 0,
        isMemoryFallback: true,
      };
    }

    if (raw === null || raw === undefined || raw === '') {
      items = [];
      lastSerialized = raw ?? null;
      return {
        items: getItems(),
        notice: null,
        status: 'ok',
        droppedCount: 0,
        isMemoryFallback: false,
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      logger.warn('[todo-store] Corrupted JSON in storage, resetting to []:', err);
      backupCorrupted(raw);
      items = [];
      const resetRes = persist([]);
      if (!resetRes.ok) {
        lastSerialized = null;
      }
      return {
        items: getItems(),
        notice: MESSAGES.CORRUPTED_JSON,
        status: 'corrupted-json',
        droppedCount: 0,
        isMemoryFallback: memoryFallback,
      };
    }

    if (!Array.isArray(parsed)) {
      logger.warn('[todo-store] Non-array root in storage, resetting to []');
      backupCorrupted(raw);
      items = [];
      const resetRes = persist([]);
      if (!resetRes.ok) {
        lastSerialized = null;
      }
      return {
        items: getItems(),
        notice: MESSAGES.INVALID_ROOT,
        status: 'invalid-root',
        droppedCount: 0,
        isMemoryFallback: memoryFallback,
      };
    }

    const { validItems, droppedCount } = filterValidItems(parsed);
    items = validItems;

    if (droppedCount > 0) {
      logger.warn(`[todo-store] Dropped ${droppedCount} corrupted record(s) during load.`);
      backupCorrupted(raw);
      persist(validItems);
      return {
        items: getItems(),
        notice: MESSAGES.PARTIAL_RECOVERY(droppedCount),
        status: 'partial-recovery',
        droppedCount,
        isMemoryFallback: memoryFallback,
      };
    }

    lastSerialized = raw;
    return {
      items: getItems(),
      notice: null,
      status: 'ok',
      droppedCount: 0,
      isMemoryFallback: false,
    };
  }

  /**
   * 다른 탭이 수정한 최신 저장소 상태와 동기화 (구버전 덮어쓰기 방지)
   */
  function syncBeforeWrite() {
    if (memoryFallback || !storage) {
      return;
    }
    try {
      const currentRaw = storage.getItem(STORAGE_KEY) ?? null;
      if (currentRaw !== lastSerialized) {
        load();
      }
    } catch {
      // 읽기 실패 시 persist()에서 처리
    }
  }

  /**
   * 현재 항목 수 및 완료 수 반환 (O(n) 순회, 배열 복사 없음)
   */
  function getCounts() {
    let done = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].done) {
        done += 1;
      }
    }
    return { total: items.length, done };
  }

  /**
   * 현재 항목의 얕은 불변 복사본 반환
   */
  function getItems() {
    return items.map((item) => ({ ...item }));
  }

  /**
   * 새 할 일 추가 (목록 끝 Append)
   * @param {string} rawText
   */
  function addItem(rawText) {
    const validation = validateTodoText(rawText);
    if (!validation.ok) {
      return { ok: false, errorCode: 'EMPTY_INPUT', message: validation.message };
    }

    syncBeforeWrite();

    const newItem = {
      id: idGenerator(),
      text: /** @type {string} */ (validation.text),
      done: false,
      createdAt: now(),
    };

    const nextItems = [...items, newItem];
    const res = persist(nextItems);
    if (!res.ok) {
      return res;
    }

    return {
      ok: true,
      item: { ...newItem },
      fallbackActivated: Boolean(res.fallbackActivated),
      message: res.message,
    };
  }

  /**
   * 완료 상태 토글 (대상 done만 반전, 타 항목 및 id/text/createdAt 불변)
   * @param {string} id
   */
  function toggleItem(id) {
    syncBeforeWrite();

    const index = items.findIndex((item) => item.id === id);
    if (index === -1) {
      return { ok: false, errorCode: 'NOT_FOUND', message: '항목을 찾을 수 없습니다.' };
    }

    const target = items[index];
    const updated = {
      id: target.id,
      text: target.text,
      done: !target.done,
      createdAt: target.createdAt,
    };

    const nextItems = items.map((item, i) => (i === index ? updated : item));
    const res = persist(nextItems);
    if (!res.ok) {
      return res;
    }

    return {
      ok: true,
      item: { ...updated },
      fallbackActivated: Boolean(res.fallbackActivated),
      message: res.message,
    };
  }

  /**
   * 개별 항목 삭제
   * @param {string} id
   */
  function deleteItem(id) {
    syncBeforeWrite();

    const target = items.find((item) => item.id === id);
    if (!target) {
      return { ok: false, errorCode: 'NOT_FOUND', message: '항목을 찾을 수 없습니다.' };
    }

    const nextItems = items.filter((item) => item.id !== id);
    const res = persist(nextItems);
    if (!res.ok) {
      return res;
    }

    return {
      ok: true,
      deletedItem: { ...target },
      fallbackActivated: Boolean(res.fallbackActivated),
      message: res.message,
    };
  }

  /**
   * 현재 목록 JSON 문자열 내보내기
   * @returns {string}
   */
  function exportJson() {
    return JSON.stringify(items, null, 2);
  }

  /**
   * JSON 문자열 가져오기 (손상/비호환 시 기존 목록 훼손 없이 거부)
   * @param {string} rawText
   */
  function importJson(rawText) {
    const parsed = parseImportJson(rawText);
    if (!parsed.ok) {
      return parsed;
    }

    const nextItems = /** @type {Array<{id: string, text: string, done: boolean, createdAt: string}>} */ (
      parsed.items
    );
    const res = persist(nextItems);
    if (!res.ok) {
      return res;
    }

    return {
      ok: true,
      items: getItems(),
      count: nextItems.length,
      fallbackActivated: Boolean(res.fallbackActivated),
      message: res.message,
    };
  }

  return {
    load,
    getItems,
    getCounts,
    addItem,
    toggleItem,
    deleteItem,
    exportJson,
    importJson,
    isMemoryFallback: () => memoryFallback,
  };
}

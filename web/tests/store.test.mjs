import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_KEY,
  BACKUP_KEY,
  MESSAGES,
  generateId,
  isQuotaExceededError,
  isValidIsoTimestamp,
  isValidTodoItem,
  validateTodoText,
  filterValidItems,
  parseImportJson,
  createTodoStore,
} from '../js/store.js';

/**
 * 테스트용 인메모리 Storage 모킹 헬퍼
 */
function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
    _dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

const silentLogger = {
  warn() {},
};

describe('Schema & Input Validation', () => {
  it('generateId() produces valid UUID v4 strings with uniqueness', () => {
    const id1 = generateId();
    const id2 = generateId();
    assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    assert.notEqual(id1, id2);
  });

  it('validateTodoText rejects empty and whitespace-only strings (BLK-001, BLK-002)', () => {
    for (const bad of ['', ' ', '   ', '\t\t', '\n\r', '\u3000\u3000', null, undefined]) {
      const res = validateTodoText(bad);
      assert.equal(res.ok, false);
      assert.equal(res.message, MESSAGES.EMPTY_INPUT);
    }
  });

  it('validateTodoText accepts valid text including long strings, special chars, and emojis (ALW-101)', () => {
    const longText = 'a'.repeat(1000);
    const special = '🚀 [긴급] <script>alert(1)</script> @#$%^&*()';
    assert.deepEqual(validateTodoText('장보기'), { ok: true, text: '장보기' });
    assert.deepEqual(validateTodoText(longText), { ok: true, text: longText });
    assert.deepEqual(validateTodoText(special), { ok: true, text: special });
  });

  it('isValidTodoItem strictly validates {id, text, done, createdAt}', () => {
    const valid = {
      id: '01947c9e-3a41-7b2c-9d10-1a2b3c4d5e6f',
      text: '장보기',
      done: false,
      createdAt: '2026-12-19T10:00:00.000Z',
    };
    assert.equal(isValidTodoItem(valid), true);

    assert.equal(isValidTodoItem(null), false);
    assert.equal(isValidTodoItem([]), false);
    assert.equal(isValidTodoItem({ ...valid, id: '' }), false);
    assert.equal(isValidTodoItem({ ...valid, id: 123 }), false);
    assert.equal(isValidTodoItem({ ...valid, text: '   ' }), false);
    assert.equal(isValidTodoItem({ ...valid, done: 'false' }), false);
    assert.equal(isValidTodoItem({ ...valid, done: 0 }), false);
    assert.equal(isValidTodoItem({ ...valid, createdAt: 'not-a-date' }), false);
    assert.equal(isValidTodoItem({ ...valid, createdAt: '2026' }), false);
    assert.equal(isValidTodoItem({ ...valid, createdAt: 'May 1 2026' }), false);

    // ISO-8601 정규식 + Date.parse 병행 검증 (DEF-003)
    for (const validIso of [
      '2026-12-19T10:00:00.000Z',
      '2026-12-19T10:00:00Z',
      '2026-12-19T19:00:00+09:00',
      '2026-12-19T10:00:00.5-05:00',
    ]) {
      assert.equal(isValidIsoTimestamp(validIso), true, `expected valid ISO: ${validIso}`);
    }
    for (const invalidIso of [
      '',
      '1',
      '2026',
      'May 1 2026',
      '2026-12-19',
      '2026-12-19 10:00:00',
      '2026-99-99T00:00:00Z',
      'not-a-date',
    ]) {
      assert.equal(isValidIsoTimestamp(invalidIso), false, `expected invalid ISO: ${invalidIso}`);
    }
  });

  it('filterValidItems removes corrupted entries and duplicate ids', () => {
    const input = [
      { id: '1', text: '정상 1', done: false, createdAt: '2026-12-19T10:00:00.000Z' },
      { id: '1', text: '중복 ID', done: true, createdAt: '2026-12-19T10:01:00.000Z' },
      { id: null, text: 123, done: 'yes' },
      { id: '2', text: '정상 2', done: true, createdAt: '2026-12-19T10:02:00.000Z' },
    ];
    const { validItems, droppedCount } = filterValidItems(input);
    assert.equal(droppedCount, 2);
    assert.equal(validItems.length, 2);
    assert.equal(validItems[0].id, '1');
    assert.equal(validItems[0].text, '정상 1');
    assert.equal(validItems[1].id, '2');
  });

  it('isQuotaExceededError detects standard quota exception shapes', () => {
    assert.equal(isQuotaExceededError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
    assert.equal(isQuotaExceededError({ code: 22 }), true);
    assert.equal(isQuotaExceededError({ name: 'SecurityError' }), false);
    assert.equal(isQuotaExceededError(null), false);
  });
});

describe('TodoStore CRUD & Write-Through Persistence', () => {
  it('adds items at the end (append) and persists standard schema immediately (ALW-001, ALW-201)', () => {
    const mockStorage = createMockStorage();
    let seq = 0;
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: silentLogger,
      idGenerator: () => `uuid-${++seq}`,
      now: () => '2026-12-19T10:00:00.000Z',
    });

    store.load();
    const r1 = store.addItem('장보기');
    const r2 = store.addItem('운동하기');

    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);

    const saved = JSON.parse(mockStorage.getItem(STORAGE_KEY));
    assert.deepEqual(saved, [
      { id: 'uuid-1', text: '장보기', done: false, createdAt: '2026-12-19T10:00:00.000Z' },
      { id: 'uuid-2', text: '운동하기', done: false, createdAt: '2026-12-19T10:00:00.000Z' },
    ]);
  });

  it('rejects empty/whitespace input without mutating storage (BLK-001, BLK-002)', () => {
    const mockStorage = createMockStorage();
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: silentLogger,
    });
    store.load();
    store.addItem('기존 항목');
    const before = mockStorage.getItem(STORAGE_KEY);

    for (const invalid of ['', '   ', '\t\n', '\u3000']) {
      const res = store.addItem(invalid);
      assert.equal(res.ok, false);
      assert.equal(res.errorCode, 'EMPTY_INPUT');
    }

    assert.equal(mockStorage.getItem(STORAGE_KEY), before);
    assert.equal(store.getItems().length, 1);
  });

  it('toggles only target item done flag without mutating other fields or items (ALW-003, ALW-004, BLK-101)', () => {
    const mockStorage = createMockStorage();
    let seq = 0;
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: silentLogger,
      idGenerator: () => `id-${++seq}`,
      now: () => `2026-12-19T10:00:0${seq}.000Z`,
    });

    store.load();
    store.addItem('항목 A');
    store.addItem('항목 B');
    store.addItem('항목 C');
    const initial = store.getItems();

    const t1 = store.toggleItem('id-2');
    assert.equal(t1.ok, true);
    assert.equal(t1.item.done, true);

    const afterTrue = store.getItems();
    assert.deepEqual(afterTrue[0], initial[0]);
    assert.deepEqual(afterTrue[2], initial[2]);
    assert.equal(afterTrue[1].id, initial[1].id);
    assert.equal(afterTrue[1].text, initial[1].text);
    assert.equal(afterTrue[1].createdAt, initial[1].createdAt);
    assert.equal(afterTrue[1].done, true);

    const t2 = store.toggleItem('id-2');
    assert.equal(t2.ok, true);
    assert.equal(t2.item.done, false);
    assert.deepEqual(store.getItems(), initial);
  });

  it('deletes only the specified item and persists remaining items (ALW-005)', () => {
    const mockStorage = createMockStorage();
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: silentLogger,
    });
    store.load();
    const a = store.addItem('첫 번째');
    const b = store.addItem('두 번째');

    const del = store.deleteItem(a.item.id);
    assert.equal(del.ok, true);
    assert.equal(del.deletedItem.text, '첫 번째');
    assert.equal(store.getItems().length, 1);
    assert.equal(store.getItems()[0].id, b.item.id);

    const del2 = store.deleteItem(b.item.id);
    assert.equal(del2.ok, true);
    assert.deepEqual(JSON.parse(mockStorage.getItem(STORAGE_KEY)), []);
  });
});

describe('Corrupted Data & Storage Failure Resilience', () => {
  it('backs up broken JSON and resets to [] with user notice (BLK-103 Case A)', () => {
    const broken = '{broken_json:::';
    const mockStorage = createMockStorage({ [STORAGE_KEY]: broken });
    const warnings = [];
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: { warn: (...args) => warnings.push(args) },
    });

    const loadRes = store.load();
    assert.equal(loadRes.status, 'corrupted-json');
    assert.equal(loadRes.notice, MESSAGES.CORRUPTED_JSON);
    assert.deepEqual(loadRes.items, []);
    assert.equal(mockStorage.getItem(BACKUP_KEY), broken);
    assert.equal(mockStorage.getItem(STORAGE_KEY), '[]');
    assert.ok(warnings.length > 0);
  });

  it('backs up non-array root and resets to [] with user notice (BLK-103 Case B)', () => {
    const nonArray = '"not-an-array"';
    const mockStorage = createMockStorage({ [STORAGE_KEY]: nonArray });
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: silentLogger,
    });

    const loadRes = store.load();
    assert.equal(loadRes.status, 'invalid-root');
    assert.equal(loadRes.notice, MESSAGES.INVALID_ROOT);
    assert.deepEqual(loadRes.items, []);
    assert.equal(mockStorage.getItem(BACKUP_KEY), nonArray);
    assert.equal(mockStorage.getItem(STORAGE_KEY), '[]');
  });

  it('recovers valid records from partially corrupted array and logs warning (BLK-103 Case C)', () => {
    const partial = JSON.stringify([
      { id: '1', text: '정상 항목', done: false, createdAt: '2026-12-19T10:00:00.000Z' },
      { id: null, text: 123, done: 'yes' },
    ]);
    const mockStorage = createMockStorage({ [STORAGE_KEY]: partial });
    const warnings = [];
    const store = createTodoStore({
      storageProvider: () => mockStorage,
      logger: { warn: (...args) => warnings.push(args) },
    });

    const loadRes = store.load();
    assert.equal(loadRes.status, 'partial-recovery');
    assert.equal(loadRes.droppedCount, 1);
    assert.equal(loadRes.items.length, 1);
    assert.equal(loadRes.items[0].text, '정상 항목');
    assert.equal(mockStorage.getItem(BACKUP_KEY), partial);
    assert.ok(warnings.length > 0);
  });

  it('falls back to in-memory mode when localStorage throws SecurityError (BLK-104)', () => {
    const store = createTodoStore({
      storageProvider: () => {
        const err = new Error('Storage access denied');
        err.name = 'SecurityError';
        throw err;
      },
      logger: silentLogger,
    });

    const loadRes = store.load();
    assert.equal(loadRes.isMemoryFallback, true);
    assert.equal(loadRes.notice, MESSAGES.MEMORY_FALLBACK);

    const added = store.addItem('메모리 폴백 테스트');
    assert.equal(added.ok, true);
    assert.equal(store.toggleItem(added.item.id).item.done, true);
    assert.equal(store.deleteItem(added.item.id).ok, true);
    assert.deepEqual(store.getItems(), []);
  });

  it('catches QuotaExceededError and rolls back state without silent loss (BLK-105)', () => {
    const backing = createMockStorage();
    let failWrites = false;
    const quotaStorage = {
      getItem: (k) => backing.getItem(k),
      removeItem: (k) => backing.removeItem(k),
      setItem: (k, v) => {
        if (failWrites && k === STORAGE_KEY) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        backing.setItem(k, v);
      },
    };

    const store = createTodoStore({
      storageProvider: () => quotaStorage,
      logger: silentLogger,
    });

    store.load();
    assert.equal(store.addItem('기존 일').ok, true);

    failWrites = true;
    const res = store.addItem('용량 초과 테스트');
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'QUOTA_EXCEEDED');
    assert.equal(res.message, MESSAGES.QUOTA_EXCEEDED);
    // 직전 상태로 롤백되어 UI-저장소 불일치 없음
    assert.equal(store.getItems().length, 1);
    assert.equal(store.getItems()[0].text, '기존 일');
  });

  it('rolls back toggle, delete, and importJson on QuotaExceededError (BLK-105)', () => {
    const backing = createMockStorage();
    let failWrites = false;
    const quotaStorage = {
      getItem: (k) => backing.getItem(k),
      removeItem: (k) => backing.removeItem(k),
      setItem: (k, v) => {
        if (failWrites && k === STORAGE_KEY) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        backing.setItem(k, v);
      },
    };

    const store = createTodoStore({
      storageProvider: () => quotaStorage,
      logger: silentLogger,
    });

    store.load();
    const added = store.addItem('원본 항목');
    assert.equal(added.ok, true);
    const snapshotBefore = store.getItems();
    const rawBefore = backing.getItem(STORAGE_KEY);

    failWrites = true;

    // 1. 토글 실패 시 롤백
    const toggleRes = store.toggleItem(added.item.id);
    assert.equal(toggleRes.ok, false);
    assert.equal(toggleRes.errorCode, 'QUOTA_EXCEEDED');
    assert.equal(toggleRes.message, MESSAGES.QUOTA_EXCEEDED);
    assert.deepEqual(store.getItems(), snapshotBefore);
    assert.equal(backing.getItem(STORAGE_KEY), rawBefore);

    // 2. 삭제 실패 시 롤백
    const deleteRes = store.deleteItem(added.item.id);
    assert.equal(deleteRes.ok, false);
    assert.equal(deleteRes.errorCode, 'QUOTA_EXCEEDED');
    assert.equal(deleteRes.message, MESSAGES.QUOTA_EXCEEDED);
    assert.deepEqual(store.getItems(), snapshotBefore);
    assert.equal(backing.getItem(STORAGE_KEY), rawBefore);

    // 3. JSON 불러오기 실패 시 롤백
    const importPayload = JSON.stringify([
      {
        id: '00000000-0000-4000-8000-000000000999',
        text: '가져올 항목',
        done: true,
        createdAt: '2026-12-19T12:00:00.000Z',
      },
    ]);
    const importRes = store.importJson(importPayload);
    assert.equal(importRes.ok, false);
    assert.equal(importRes.errorCode, 'QUOTA_EXCEEDED');
    assert.equal(importRes.message, MESSAGES.QUOTA_EXCEEDED);
    assert.deepEqual(store.getItems(), snapshotBefore);
    assert.equal(backing.getItem(STORAGE_KEY), rawBefore);
  });

  it('syncs external tab writes before local write to prevent stale overwrites (ALW-103)', () => {
    const sharedStorage = createMockStorage();
    const tabA = createTodoStore({ storageProvider: () => sharedStorage, logger: silentLogger });
    const tabB = createTodoStore({ storageProvider: () => sharedStorage, logger: silentLogger });

    tabA.load();
    tabA.addItem('공통 항목');
    tabB.load();

    tabA.addItem('탭A 작업');
    // tabB가 storage 이벤트를 놓친 상태에서 쓰기를 시도해도 최신 저장소를 병합
    tabB.addItem('탭B 작업');

    const texts = tabB.getItems().map((t) => t.text);
    assert.deepEqual(texts, ['공통 항목', '탭A 작업', '탭B 작업']);
  });
});

describe('JSON Export & Import (ALW-204)', () => {
  it('exports exact schema and restores identically on import', () => {
    const mockStorage = createMockStorage();
    const store = createTodoStore({ storageProvider: () => mockStorage, logger: silentLogger });
    store.load();
    const first = store.addItem('내보내기 1');
    store.addItem('내보내기 2');
    store.toggleItem(first.item.id);

    const exported = store.exportJson();
    const snapshot = store.getItems();

    // 모두 삭제 후 가져오기
    for (const item of snapshot) {
      store.deleteItem(item.id);
    }
    assert.equal(store.getItems().length, 0);

    const imp = store.importJson(exported);
    assert.equal(imp.ok, true);
    assert.deepEqual(store.getItems(), snapshot);
  });

  it('rejects malformed or schema-invalid JSON without altering existing items', () => {
    const mockStorage = createMockStorage();
    const store = createTodoStore({ storageProvider: () => mockStorage, logger: silentLogger });
    store.load();
    store.addItem('보존되어야 할 항목');
    const before = store.getItems();

    for (const badJson of ['{not json', '{"wrong": true}', '[{"id":"1","text":"x","done":"no"}]']) {
      const parsed = parseImportJson(badJson);
      assert.equal(parsed.ok, false);
      const res = store.importJson(badJson);
      assert.equal(res.ok, false);
    }

    assert.deepEqual(store.getItems(), before);
  });
});

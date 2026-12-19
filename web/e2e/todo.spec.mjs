import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, expect, chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const STORAGE_KEY = 'todo-web:v1:items';
const BACKUP_KEY = 'todo-web:v1:corrupted-backup';

/**
 * 콘솔 에러 / 미처리 예외 수집기
 */
function attachErrorCollector(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe('Browser Todo Web App — E2E-001 ~ E2E-018', () => {
  test('E2E-001: 기본 할 일 추가 (추가 버튼 클릭 및 Enter 키) [AC-001, AC-002]', async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.goto('/');

    const input = page.locator('#todo-input');
    const addBtn = page.locator('#todo-add-btn');

    await input.fill('장보기');
    await addBtn.click();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();

    await input.fill('운동하기');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();

    const items = page.locator('#todo-list .todo-item');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0).locator('.todo-text')).toHaveText('장보기');
    await expect(items.nth(1).locator('.todo-text')).toHaveText('운동하기');
    await expect(items.nth(0).locator('.todo-checkbox')).not.toBeChecked();
    await expect(items.nth(1).locator('.todo-checkbox')).not.toBeChecked();

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), STORAGE_KEY);
    expect(stored).toHaveLength(2);
    for (const item of stored) {
      expect(typeof item.id).toBe('string');
      expect(item.id.length).toBeGreaterThan(0);
      expect(typeof item.text).toBe('string');
      expect(item.done).toBe(false);
      expect(Number.isNaN(Date.parse(item.createdAt))).toBe(false);
    }
    expect(errors).toEqual([]);
  });

  test('E2E-002: 완료/미완료 양방향 토글 및 타 항목 독립성 [AC-008, AC-009, AC-010, BLK-101]', async ({ page }) => {
    await page.goto('/');
    const input = page.locator('#todo-input');

    for (const text of ['항목 A', '항목 B', '항목 C']) {
      await input.fill(text);
      await input.press('Enter');
    }

    const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);

    const itemB = page.locator('#todo-list .todo-item').nth(1);
    const checkboxB = itemB.locator('.todo-checkbox');

    // 미완료 -> 완료
    await checkboxB.click();
    await expect(checkboxB).toBeChecked();
    await expect(itemB).toHaveClass(/is-done/);

    const afterDone = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
    expect(afterDone[0]).toEqual(before[0]);
    expect(afterDone[2]).toEqual(before[2]);
    expect(afterDone[1].id).toBe(before[1].id);
    expect(afterDone[1].text).toBe(before[1].text);
    expect(afterDone[1].createdAt).toBe(before[1].createdAt);
    expect(afterDone[1].done).toBe(true);

    // 완료 -> 미완료 복원
    await checkboxB.click();
    await expect(checkboxB).not.toBeChecked();
    await expect(itemB).not.toHaveClass(/is-done/);

    const afterUndone = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
    expect(afterUndone).toEqual(before);
  });

  test('E2E-003: 개별 삭제, 이벤트 버블링 차단 및 빈 상태 전환 [AC-011, AC-012, AC-013, BLK-102]', async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.goto('/');
    const input = page.locator('#todo-input');

    await input.fill('첫 번째 일');
    await input.press('Enter');
    await input.fill('두 번째 일');
    await input.press('Enter');

    // 저장소 이중 쓰기 여부 추적
    await page.evaluate(() => {
      window.__setItemCount = 0;
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (...args) {
        if (args[0] === 'todo-web:v1:items') {
          window.__setItemCount += 1;
        }
        return orig.apply(this, args);
      };
    });

    await page.getByRole('button', { name: '첫 번째 일 삭제' }).click();

    const writeCountAfterFirstDelete = await page.evaluate(() => window.__setItemCount);
    expect(writeCountAfterFirstDelete).toBe(1);

    const remaining = page.locator('#todo-list .todo-item');
    await expect(remaining).toHaveCount(1);
    await expect(remaining.first().locator('.todo-text')).toHaveText('두 번째 일');
    await expect(remaining.first().locator('.todo-checkbox')).not.toBeChecked();

    await page.getByRole('button', { name: '두 번째 일 삭제' }).click();
    await expect(remaining).toHaveCount(0);
    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#empty-state')).toContainText('등록된 할 일이 없습니다');

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
    expect(stored).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('E2E-004: 빈 입력 및 공백 전용 입력 차단 [AC-003, AC-004, BLK-001, BLK-002]', async ({ page }) => {
    await page.goto('/');
    const input = page.locator('#todo-input');
    const addBtn = page.locator('#todo-add-btn');

    await input.fill('기존 항목');
    await input.press('Enter');
    const beforeStorage = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);

    for (const invalid of ['', '   ', '\t\t', '\u3000\u3000']) {
      await input.fill(invalid);
      await addBtn.click();
      await expect(input).toBeFocused();

      await input.fill(invalid);
      await input.press('Enter');
      await expect(input).toBeFocused();
    }

    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
    const afterStorage = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
    expect(afterStorage).toBe(beforeStorage);
    await expect(page.locator('#error-banner')).toBeVisible();
  });

  test('E2E-005: 한글 IME 조합 중 Enter 입력 시 중복 생성 방지 [AC-005, BLK-003]', async ({ page }) => {
    await page.goto('/');
    const input = page.locator('#todo-input');
    await input.focus();

    // IME 조합 시작 + 조합 중 Enter 발생 시 항목이 조기/중복 생성되지 않아야 함
    await input.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { data: '' }));
      el.value = '배포 점검';
      el.dispatchEvent(new InputEvent('input', { data: '검', isComposing: true, bubbles: true }));
      const composingEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(composingEnter);
    });

    await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);

    // 조합 완료 후 확정 Enter 1회 -> 단일 항목 1개만 생성되고 입력창 완전 초기화
    await input.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { data: '검' }));
      const commitEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        isComposing: false,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(commitEnter);
    });

    const items = page.locator('#todo-list .todo-item');
    await expect(items).toHaveCount(1);
    await expect(items.first().locator('.todo-text')).toHaveText('배포 점검');
    await expect(input).toHaveValue('');
  });

  test('E2E-006: XSS 공격 문자열 입력 시 스크립트 실행 차단 [AC-006, BLK-004]', async ({ page }) => {
    let dialogCount = 0;
    page.on('dialog', async (dialog) => {
      dialogCount += 1;
      await dialog.dismiss();
    });

    await page.goto('/');
    await page.evaluate(() => {
      window.__xssTriggered = false;
    });

    const payloads = [
      '<script>window.__xssTriggered=true;alert(1)</script>',
      '<img src=x onerror="window.__xssTriggered=true;alert(1)">',
      '" onmouseover="window.__xssTriggered=true',
      '<svg/onload=alert(1)>',
    ];

    const input = page.locator('#todo-input');
    for (const payload of payloads) {
      await input.fill(payload);
      await input.press('Enter');
    }

    const items = page.locator('#todo-list .todo-item');
    await expect(items).toHaveCount(4);

    for (let i = 0; i < payloads.length; i += 1) {
      await expect(items.nth(i).locator('.todo-text')).toHaveText(payloads[i]);
      await items.nth(i).hover();
    }
    await items.first().locator('.todo-checkbox').click();

    await page.reload();
    await page.evaluate(() => {
      if (typeof window.__xssTriggered === 'undefined') {
        window.__xssTriggered = false;
      }
    });

    for (let i = 0; i < payloads.length; i += 1) {
      await expect(page.locator('#todo-list .todo-item').nth(i).locator('.todo-text')).toHaveText(payloads[i]);
    }

    const xssTriggered = await page.evaluate(() => window.__xssTriggered);
    const childElementCount = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.todo-text')).reduce(
        (sum, el) => sum + el.children.length,
        0
      );
    });

    expect(dialogCount).toBe(0);
    expect(xssTriggered).toBe(false);
    expect(childElementCount).toBe(0);
  });

  test('E2E-007: 매우 긴 텍스트 및 특수문자·이모지 레이아웃 유지 [AC-007, ALW-101]', async ({ page }) => {
    await page.goto('/');
    const input = page.locator('#todo-input');

    const longWord = 'a'.repeat(500);
    const special = '🚀 [긴급] 2026-Q4 QA 검증: @#$%^&*()_+-=[]{}|;:\'",.<>?/ '.repeat(5);

    await input.fill(longWord);
    await input.press('Enter');
    await input.fill(special);
    await input.press('Enter');

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 360, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

      const deleteBtnBox = await page.locator('.todo-delete').first().boundingBox();
      expect(deleteBtnBox).not.toBeNull();
      expect(deleteBtnBox.x + deleteBtnBox.width).toBeLessThanOrEqual(vp.width);
    }

    await page.reload();
    await expect(page.locator('.todo-text').nth(0)).toHaveText(longWord);
    await expect(page.locator('.todo-text').nth(1)).toHaveText(special);
  });

  test('E2E-008: 페이지 새로고침 후 데이터 및 완료 상태 복원 [AC-014, AC-015, ALW-201, ALW-202]', async ({ page }) => {
    await page.goto('/');
    const input = page.locator('#todo-input');

    for (const text of ['우유 사기', '세금 납부', '메일 답장']) {
      await input.fill(text);
      await input.press('Enter');
    }

    await page.locator('#todo-list .todo-item').nth(1).locator('.todo-checkbox').click();
    await page.reload();

    const items = page.locator('#todo-list .todo-item');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0).locator('.todo-text')).toHaveText('우유 사기');
    await expect(items.nth(1).locator('.todo-text')).toHaveText('세금 납부');
    await expect(items.nth(2).locator('.todo-text')).toHaveText('메일 답장');
    await expect(items.nth(0).locator('.todo-checkbox')).not.toBeChecked();
    await expect(items.nth(1).locator('.todo-checkbox')).toBeChecked();
    await expect(items.nth(2).locator('.todo-checkbox')).not.toBeChecked();
  });

  test('E2E-009: 브라우저 종료 및 새 컨텍스트(동일 프로필) 재시작 후 복원 [AC-016, ALW-203]', async ({ baseURL }) => {
    const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'todo-e2e-009-'));
    try {
      // 1차 브라우저 세션
      const ctx1 = await chromium.launchPersistentContext(userDataDir, { headless: true });
      const page1 = await ctx1.newPage();
      await page1.goto(baseURL);
      await page1.locator('#todo-input').fill('브라우저 재시작 검증');
      await page1.locator('#todo-input').press('Enter');
      await page1.locator('#todo-input').fill('내일 회의 준비');
      await page1.locator('#todo-input').press('Enter');
      await page1.locator('#todo-list .todo-item').nth(0).locator('.todo-checkbox').click();
      await ctx1.close();

      // 2차 브라우저 세션(완전 종료 후 동일 프로필로 재시작)
      const ctx2 = await chromium.launchPersistentContext(userDataDir, { headless: true });
      const page2 = await ctx2.newPage();
      await page2.goto(baseURL);

      const items = page2.locator('#todo-list .todo-item');
      await expect(items).toHaveCount(2);
      await expect(items.nth(0).locator('.todo-text')).toHaveText('브라우저 재시작 검증');
      await expect(items.nth(0).locator('.todo-checkbox')).toBeChecked();
      await expect(items.nth(1).locator('.todo-text')).toHaveText('내일 회의 준비');
      await expect(items.nth(1).locator('.todo-checkbox')).not.toBeChecked();

      await ctx2.close();
    } finally {
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('E2E-010: 손상된 localStorage 데이터 로드 시 안전 복구 [AC-017, BLK-103]', async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.goto('/');

    // 케이스 A: 구문 손상 JSON
    await page.evaluate((key) => localStorage.setItem(key, '{broken_json:::'), STORAGE_KEY);
    await page.reload();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);
    await expect(page.locator('#notice-banner')).toBeVisible();
    const backupA = await page.evaluate((key) => localStorage.getItem(key), BACKUP_KEY);
    expect(backupA).toBe('{broken_json:::');

    // 케이스 B: 배열이 아닌 루트
    await page.evaluate((key) => localStorage.setItem(key, '"not-an-array"'), STORAGE_KEY);
    await page.reload();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);
    await expect(page.locator('#notice-banner')).toBeVisible();
    const backupB = await page.evaluate((key) => localStorage.getItem(key), BACKUP_KEY);
    expect(backupB).toBe('"not-an-array"');

    // 케이스 C: 부분 레코드 손상
    const partialPayload = JSON.stringify([
      { id: '1', text: '정상 항목', done: false, createdAt: '2026-12-19T10:00:00.000Z' },
      { id: null, text: 123, done: 'yes' },
    ]);
    await page.evaluate(([key, val]) => localStorage.setItem(key, val), [STORAGE_KEY, partialPayload]);
    await page.reload();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
    await expect(page.locator('.todo-text').first()).toHaveText('정상 항목');
    await expect(page.locator('#notice-banner')).toBeVisible();
    const backupC = await page.evaluate((key) => localStorage.getItem(key), BACKUP_KEY);
    expect(backupC).toBe(partialPayload);

    // 복구 이후 CRUD 정상 동작 확인
    await page.locator('#todo-input').fill('복구 후 추가');
    await page.locator('#todo-input').press('Enter');
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('E2E-011: localStorage 비활성 환경(SecurityError) 인메모리 폴백 [AC-018, BLK-104]', async ({ browser, baseURL }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      const deny = () => {
        throw new DOMException('Storage disabled', 'SecurityError');
      };
      Storage.prototype.getItem = deny;
      Storage.prototype.setItem = deny;
      Storage.prototype.removeItem = deny;
    });

    const page = await context.newPage();
    const errors = attachErrorCollector(page);
    await page.goto(baseURL);

    await expect(page.locator('#notice-banner')).toBeVisible();
    await expect(page.locator('#notice-banner')).toContainText('새로고침 시 데이터가 유지되지 않습니다');

    await page.locator('#todo-input').fill('메모리 폴백 테스트');
    await page.locator('#todo-input').press('Enter');
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);

    await page.locator('.todo-checkbox').first().click();
    await expect(page.locator('.todo-checkbox').first()).toBeChecked();

    await page.getByRole('button', { name: '메모리 폴백 테스트 삭제' }).click();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);
    expect(errors).toEqual([]);

    await context.close();
  });

  test('E2E-011b: window.localStorage getter SecurityError(쿠키 차단 재현) 인메모리 폴백 [AC-018, BLK-104]', async ({ browser, baseURL }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
    });

    const page = await context.newPage();
    const errors = attachErrorCollector(page);
    await page.goto(baseURL);

    await expect(page.locator('#notice-banner')).toBeVisible();
    await expect(page.locator('#notice-banner')).toContainText('새로고침 시 데이터가 유지되지 않습니다');

    await page.locator('#todo-input').fill('쿠키 차단 폴백 항목');
    await page.locator('#todo-input').press('Enter');
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);

    await page.locator('.todo-checkbox').first().click();
    await expect(page.locator('.todo-checkbox').first()).toBeChecked();

    await page.getByRole('button', { name: '쿠키 차단 폴백 항목 삭제' }).click();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);
    expect(errors).toEqual([]);

    await context.close();
  });

  test('E2E-012: localStorage 용량 초과(QuotaExceededError) 추가·토글·삭제·불러오기 롤백 [AC-019, BLK-105]', async ({ page }) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'todo-e2e-012-'));
    try {
      const errors = attachErrorCollector(page);
      await page.goto('/');

      await page.locator('#todo-input').fill('기존 일');
      await page.locator('#todo-input').press('Enter');
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);

      await page.evaluate(() => {
        Storage.prototype.setItem = function () {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        };
      });

      // 1. 추가 실패 롤백
      await page.locator('#todo-input').fill('용량 초과 테스트');
      await page.locator('#todo-add-btn').click();
      await expect(page.locator('#error-banner')).toBeVisible();
      await expect(page.locator('#error-banner')).toContainText('저장 공간이 부족');
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
      await expect(page.locator('.todo-text').first()).toHaveText('기존 일');

      // 2. 완료 토글 실패 시 체크박스 UI 원복
      const checkbox = page.locator('.todo-checkbox').first();
      await checkbox.click();
      await expect(page.locator('#error-banner')).toBeVisible();
      await expect(page.locator('#error-banner')).toContainText('저장 공간이 부족');
      await expect(checkbox).not.toBeChecked();
      await expect(page.locator('#todo-list .todo-item').first()).not.toHaveClass(/is-done/);

      // 3. 삭제 실패 시 항목 롤백 유지
      await page.getByRole('button', { name: '기존 일 삭제' }).click();
      await expect(page.locator('#error-banner')).toBeVisible();
      await expect(page.locator('#error-banner')).toContainText('저장 공간이 부족');
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
      await expect(page.locator('.todo-text').first()).toHaveText('기존 일');

      // 4. JSON 불러오기 실패 시 기존 목록 롤백 유지
      const importPath = path.join(tmpDir, 'quota-import.json');
      await fs.writeFile(
        importPath,
        JSON.stringify([
          {
            id: '00000000-0000-4000-8000-000000000777',
            text: '가져오기 실패 항목',
            done: true,
            createdAt: '2026-12-19T12:00:00.000Z',
          },
        ]),
        'utf-8'
      );
      await page.locator('#import-file-input').setInputFiles(importPath);
      await expect(page.locator('#error-banner')).toBeVisible();
      await expect(page.locator('#error-banner')).toContainText('저장 공간이 부족');
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
      await expect(page.locator('.todo-text').first()).toHaveText('기존 일');

      expect(errors).toEqual([]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('E2E-013: 다중 탭 동시 수정 시 상태 동기화 및 무결성 유지 [AC-020, ALW-103]', async ({ browser, baseURL }) => {
    const context = await browser.newContext();
    const tabA = await context.newPage();
    const tabB = await context.newPage();

    await tabA.goto(baseURL);
    await tabA.locator('#todo-input').fill('공통 항목');
    await tabA.locator('#todo-input').press('Enter');

    await tabB.goto(baseURL);
    await expect(tabB.locator('#todo-list .todo-item')).toHaveCount(1);

    // 탭 A에서 추가 + 토글
    await tabA.locator('#todo-input').fill('탭A 작업');
    await tabA.locator('#todo-input').press('Enter');
    await tabA.locator('#todo-list .todo-item').nth(0).locator('.todo-checkbox').click();

    // 탭 B에 storage 이벤트로 자동 반영
    await expect(tabB.locator('#todo-list .todo-item')).toHaveCount(2);
    await expect(tabB.locator('#todo-list .todo-item').nth(0).locator('.todo-checkbox')).toBeChecked();
    await expect(tabB.locator('#todo-list .todo-item').nth(1).locator('.todo-text')).toHaveText('탭A 작업');

    // 탭 B에서 추가
    await tabB.locator('#todo-input').fill('탭B 작업');
    await tabB.locator('#todo-input').press('Enter');

    // 탭 A에도 탭A 작업 + 탭B 작업 모두 유지
    await expect(tabA.locator('#todo-list .todo-item')).toHaveCount(3);
    const textsA = await tabA.locator('.todo-text').allTextContents();
    const textsB = await tabB.locator('.todo-text').allTextContents();
    expect(textsA).toEqual(['공통 항목', '탭A 작업', '탭B 작업']);
    expect(textsB).toEqual(['공통 항목', '탭A 작업', '탭B 작업']);

    // storage 이벤트 없이 저장소가 외부 변경된 레이스 상황에서 토글/삭제 시 DOM 재동기화 (DEF-002)
    await tabA.evaluate((key) => {
      const current = JSON.parse(localStorage.getItem(key) || '[]');
      // 첫 번째 항목(공통 항목) 외부 삭제 + 새 항목 외부 추가
      const next = [
        ...current.slice(1),
        {
          id: '00000000-0000-4000-8000-000000000888',
          text: '외부 추가 항목',
          done: false,
          createdAt: '2026-12-19T12:30:00.000Z',
        },
      ];
      localStorage.setItem(key, JSON.stringify(next));
    }, STORAGE_KEY);

    // 이미 삭제된 '공통 항목'을 tabA에서 토글 시도 -> NOT_FOUND 감지 후 renderAll()로 DOM 재동기화
    await tabA.locator('#todo-list .todo-item').nth(0).locator('.todo-checkbox').click();
    await expect(tabA.locator('.todo-text')).toHaveText(['탭A 작업', '탭B 작업', '외부 추가 항목']);

    // 외부에서 새 항목이 추가된 상태에서 삭제 시도 -> total 불일치 감지 후 renderAll()로 DOM 재동기화
    await tabA.evaluate((key) => {
      const current = JSON.parse(localStorage.getItem(key) || '[]');
      current.push({
        id: '00000000-0000-4000-8000-000000000889',
        text: '외부 추가 항목 2',
        done: false,
        createdAt: '2026-12-19T12:31:00.000Z',
      });
      localStorage.setItem(key, JSON.stringify(current));
    }, STORAGE_KEY);

    await tabA.getByRole('button', { name: '탭A 작업 삭제' }).click();
    await expect(tabA.locator('.todo-text')).toHaveText(['탭B 작업', '외부 추가 항목', '외부 추가 항목 2']);

    await context.close();
  });

  test('E2E-014: 대량 데이터(1,000개 항목) 로드 및 상호작용 성능 [AC-022, AC-023, ALW-104, BLK-201]', async ({ page }) => {
    await page.goto('/');

    // 1,000개 표준 스키마 항목 사전 주입
    await page.evaluate((key) => {
      const bulk = [];
      const baseTime = Date.parse('2026-12-19T00:00:00.000Z');
      for (let i = 1; i <= 1000; i += 1) {
        bulk.push({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          text: `대량 항목 #${String(i).padStart(4, '0')}`,
          done: false,
          createdAt: new Date(baseTime + i * 1000).toISOString(),
        });
      }
      localStorage.setItem(key, JSON.stringify(bulk));
    }, STORAGE_KEY);

    const loadStart = Date.now();
    await page.reload();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1000);
    const loadElapsed = Date.now() - loadStart;

    // #1001 추가 성능
    await page.locator('#todo-input').fill('대량 항목 #1001');
    const addStart = Date.now();
    await page.locator('#todo-add-btn').click();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1001);
    const addElapsed = Date.now() - addStart;

    // 첫 번째 항목 토글 성능
    const firstCheckbox = page.locator('#todo-list .todo-item').first().locator('.todo-checkbox');
    const toggleStart = Date.now();
    await firstCheckbox.click();
    await expect(firstCheckbox).toBeChecked();
    const toggleElapsed = Date.now() - toggleStart;

    // 마지막 항목 삭제 성능
    const lastDeleteBtn = page.locator('#todo-list .todo-item').last().locator('.todo-delete');
    await lastDeleteBtn.scrollIntoViewIfNeeded();
    const deleteStart = Date.now();
    await lastDeleteBtn.click();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1000);
    const deleteElapsed = Date.now() - deleteStart;

    console.log(
      `[E2E-014 Perf] load1000=${loadElapsed}ms, add=${addElapsed}ms, toggle=${toggleElapsed}ms, delete=${deleteElapsed}ms`
    );

    expect(loadElapsed).toBeLessThanOrEqual(2000);
    expect(addElapsed).toBeLessThanOrEqual(200);
    expect(toggleElapsed).toBeLessThanOrEqual(200);
    expect(deleteElapsed).toBeLessThanOrEqual(200);
  });

  test('E2E-015: 키보드 전용 전체 사용자 여정 및 포커스 복귀 [AC-026, AC-029, ALW-302, BLK-204]', async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.goto('/');

    const beforeFocusShot = await page.screenshot();

    async function assertActiveElementVisiblyFocused(expectedLabel) {
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) {
          return { valid: false, reason: 'focus-on-body-or-null' };
        }
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          valid: true,
          tag: el.tagName,
          id: el.id,
          className: typeof el.className === 'string' ? el.className : '',
          width: rect.width,
          height: rect.height,
          clip: style.clip,
          outlineWidth: parseFloat(style.outlineWidth),
          outlineStyle: style.outlineStyle,
          focusVisible: el.matches(':focus-visible'),
        };
      });

      expect(info.valid, `${expectedLabel}: activeElement가 body/null이 아니어야 함`).toBe(true);
      expect(info.width, `${expectedLabel}: 포커스 요소 width > 1`).toBeGreaterThan(1);
      expect(info.height, `${expectedLabel}: 포커스 요소 height > 1`).toBeGreaterThan(1);
      expect(info.clip, `${expectedLabel}: sr-only clip 적용 금지`).not.toBe('rect(0px, 0px, 0px, 0px)');
      expect(info.focusVisible, `${expectedLabel}: :focus-visible 매칭`).toBe(true);
      expect(info.outlineStyle, `${expectedLabel}: outline-style !== none`).not.toBe('none');
      expect(info.outlineWidth, `${expectedLabel}: outline-width >= 2px`).toBeGreaterThanOrEqual(2);

      const focusedShot = await page.screenshot();
      expect(
        Buffer.compare(beforeFocusShot, focusedShot),
        `${expectedLabel}: 포커스 전후 시각 변화(포커스 링 가시성) 확인`
      ).not.toBe(0);
      expect(info.id, `${expectedLabel}: 숨김 파일 입력에 포커스되면 안 됨`).not.toBe('import-file-input');

      return info;
    }

    // 첫 Tab부터 #todo-input 도달까지 모든 정지점의 가시성·포커스 링 검증 (DEF-001 회귀 방지)
    const visitedIds = [];
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const info = await assertActiveElementVisiblyFocused(`초기 Tab #${i + 1}`);
      visitedIds.push(info.id);
      if (info.id === 'todo-input') {
        break;
      }
    }
    expect(visitedIds).toEqual(['export-btn', 'import-btn', 'todo-input']);
    await expect(page.locator('#todo-input')).toBeFocused();

    await page.keyboard.type('키보드 일 1');
    await page.keyboard.press('Enter');
    await page.keyboard.type('키보드 일 2');
    await page.keyboard.press('Enter');
    await page.keyboard.type('키보드 일 3');
    await page.keyboard.press('Enter');

    // 추가 버튼 지나 첫 번째 체크박스로 Tab 이동 (모든 정지점 가시성 검증)
    await page.keyboard.press('Tab'); // #todo-add-btn
    const addBtnInfo = await assertActiveElementVisiblyFocused('추가 버튼 Tab');
    expect(addBtnInfo.id).toBe('todo-add-btn');

    await page.keyboard.press('Tab'); // item 1 checkbox
    await assertActiveElementVisiblyFocused('첫 번째 체크박스 Tab');
    const firstCheckbox = page.locator('#todo-list .todo-item').nth(0).locator('.todo-checkbox');
    await expect(firstCheckbox).toBeFocused();

    await page.keyboard.press('Space');
    await expect(firstCheckbox).toBeChecked();

    // 첫 번째 삭제 버튼으로 Tab 이동
    await page.keyboard.press('Tab');
    await assertActiveElementVisiblyFocused('첫 번째 삭제 버튼 Tab');
    const firstDeleteBtn = page.getByRole('button', { name: '키보드 일 1 삭제' });
    await expect(firstDeleteBtn).toBeFocused();

    // 1) 첫 번째 항목 삭제 (nextLi !== null) -> 포커스가 두 번째 항목 내부 컨트롤로 이동
    await page.keyboard.press('Enter');
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(2);
    await expect(page.getByRole('button', { name: '키보드 일 2 삭제' })).toBeFocused();

    // 2) 세 번째(마지막) 항목 삭제 버튼으로 Tab 이동
    await page.keyboard.press('Tab'); // item 3 checkbox
    await assertActiveElementVisiblyFocused('세 번째 체크박스 Tab');
    await page.keyboard.press('Tab'); // item 3 delete button
    await assertActiveElementVisiblyFocused('세 번째 삭제 버튼 Tab');
    await expect(page.getByRole('button', { name: '키보드 일 3 삭제' })).toBeFocused();

    // 마지막 항목 삭제 (nextLi === null && prevLi !== null) -> 이전 항목(키보드 일 2)으로 포커스 복귀
    await page.keyboard.press('Enter');
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '키보드 일 2 삭제' })).toBeFocused();

    // 3) 마지막 남은 항목 삭제 (nextLi === null && prevLi === null) -> 입력 필드로 포커스 복귀
    await page.keyboard.press('Enter');
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);
    await expect(page.locator('#todo-input')).toBeFocused();
    expect(errors).toEqual([]);
  });

  test('E2E-016: 스크린리더 시맨틱·ARIA·색 대비 및 axe-core WCAG 2.1 AA 스캔 [AC-027~032]', async ({ page }) => {
    await page.goto('/');
    await page.locator('#todo-input').fill('장보기');
    await page.locator('#todo-input').press('Enter');
    await page.locator('#todo-input').fill('청소하기');
    await page.locator('#todo-input').press('Enter');
    await page.locator('#todo-list .todo-item').nth(1).locator('.todo-checkbox').click();

    // label[for="todo-input"] 연결 확인 (BLK-203)
    const labelFor = await page.locator('label[for="todo-input"]').textContent();
    expect(labelFor?.trim().length).toBeGreaterThan(0);

    // 체크박스 상태 확인 (ALW-303)
    await expect(page.getByRole('checkbox', { name: '장보기' })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: '청소하기' })).toBeChecked();

    // 시맨틱 <button> + 항목 맥락 포함 삭제 버튼 이름 확인 (BLK-206)
    const del1 = page.getByRole('button', { name: '장보기 삭제' });
    const del2 = page.getByRole('button', { name: '청소하기 삭제' });
    await expect(del1).toBeVisible();
    await expect(del2).toBeVisible();
    expect(await del1.evaluate((el) => el.tagName)).toBe('BUTTON');
    expect(await del2.evaluate((el) => el.tagName)).toBe('BUTTON');

    // aria-live polite는 #status-announcer 단일화(#todo-summary 중복 제거: DEF-005), 오류 배너는 role=alert
    await expect(page.locator('#todo-summary')).not.toHaveAttribute('aria-live', /.+/);
    await expect(page.locator('#status-announcer')).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('#status-announcer')).toContainText('청소하기');
    await expect(page.locator('#error-banner')).toHaveAttribute('role', 'alert');

    // axe-core WCAG 2.1 AA 자동 스캔 (일반 상태: Critical / Serious 0건)
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    const seriousOrCritical = axeResults.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(seriousOrCritical).toEqual([]);
    expect(axeResults.violations).toEqual([]);

    // 빈 입력 오류 배너 노출 상태에서도 색 대비 및 WCAG 2.1 AA 위반 0건 확인
    await page.locator('#todo-add-btn').click();
    await expect(page.locator('#error-banner')).toBeVisible();
    const axeWithError = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axeWithError.violations).toEqual([]);
  });

  test('E2E-017: 모바일 반응형 뷰포트(360x800) 터치 타깃 및 오버플로 검증 [AC-024, AC-025, BLK-202]', async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');

    await page.locator('#todo-input').fill('모바일 테스트 할 일');
    await page.locator('#todo-add-btn').click();
    await page.locator('#todo-input').fill('긴 한글 텍스트가 모바일 화면에서 줄바꿈되는지 확인하는 항목입니다');
    await page.locator('#todo-add-btn').click();

    // 주요 터치 타깃 44x44px 이상 확인
    const addBox = await page.locator('#todo-add-btn').boundingBox();
    const cbBox = await page.locator('.todo-checkbox').first().boundingBox();
    const delBox = await page.locator('.todo-delete').first().boundingBox();

    expect(addBox.width).toBeGreaterThanOrEqual(44);
    expect(addBox.height).toBeGreaterThanOrEqual(44);
    expect(cbBox.width).toBeGreaterThanOrEqual(44);
    expect(cbBox.height).toBeGreaterThanOrEqual(44);
    expect(delBox.width).toBeGreaterThanOrEqual(44);
    expect(delBox.height).toBeGreaterThanOrEqual(44);

    // 토글 및 삭제 동작
    await page.locator('.todo-checkbox').first().click();
    await expect(page.locator('.todo-checkbox').first()).toBeChecked();
    await page.locator('.todo-delete').nth(1).click();
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);

    // 모바일 360px 가로 오버플로 없음
    const mobileOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.innerWidth);

    // 데스크톱 200% 확대 대응 (640px 뷰포트) 가로 오버플로 없음
    await page.setViewportSize({ width: 640, height: 400 });
    const zoomOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(zoomOverflow.scrollWidth).toBeLessThanOrEqual(zoomOverflow.innerWidth);
    expect(errors).toEqual([]);
  });

  test('E2E-018: 단순 JSON 파일 내보내기/불러오기 영속화 검증 [AC-021, ALW-204]', async ({ page }) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'todo-e2e-018-'));
    try {
      await page.goto('/');
      await page.locator('#todo-input').fill('내보내기 항목 1');
      await page.locator('#todo-input').press('Enter');
      await page.locator('#todo-input').fill('내보내기 항목 2');
      await page.locator('#todo-input').press('Enter');
      await page.locator('.todo-checkbox').first().click();

      const originalItems = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);

      // 1. JSON 내보내기 다운로드 캡처
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#export-btn').click();
      const download = await downloadPromise;
      const validFilePath = path.join(tmpDir, 'todos-valid.json');
      await download.saveAs(validFilePath);

      const exportedContent = JSON.parse(await fs.readFile(validFilePath, 'utf-8'));
      expect(exportedContent).toEqual(originalItems);

      // 2. 모든 항목 삭제
      await page.getByRole('button', { name: '내보내기 항목 1 삭제' }).click();
      await page.getByRole('button', { name: '내보내기 항목 2 삭제' }).click();
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(0);

      // 3. 정상 파일 불러오기 — #import-btn 클릭 핸들러(importFileInputEl.click()) 경유 검증
      const fileChooserPromise = page.waitForEvent('filechooser');
      await page.locator('#import-btn').click();
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles(validFilePath);
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(2);
      const restoredItems = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
      expect(restoredItems).toEqual(originalItems);

      // 4. hidden 파일 입력 직접 setInputFiles 회귀 및 손상/비호환 파일 거부·기존 목록 보존
      const invalidFilePath = path.join(tmpDir, 'todos-invalid.json');
      await fs.writeFile(invalidFilePath, JSON.stringify({ wrong: true }), 'utf-8');
      await page.locator('#import-file-input').setInputFiles(invalidFilePath);

      await expect(page.locator('#error-banner')).toBeVisible();
      await expect(page.locator('#todo-list .todo-item')).toHaveCount(2);
      const afterInvalid = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
      expect(afterInvalid).toEqual(originalItems);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

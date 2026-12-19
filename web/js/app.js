/**
 * Todo Web App UI 컨트롤러
 * - textContent 전용 렌더링 (XSS 차단: BLK-004)
 * - IME 조합 중 Enter 중복 생성 방지 (BLK-003)
 * - 삭제 버튼 이벤트 버블링 차단 (BLK-102)
 * - 증분 DOM 갱신으로 1,000개 항목 고성능 유지 (BLK-201)
 * - 삭제 후 포커스 복귀 (다음 항목 -> 이전 항목 -> 입력 필드: ALW-302)
 * - 다중 탭 storage 이벤트 동기화 (ALW-103)
 */

import { STORAGE_KEY, createTodoStore } from './store.js';

const formEl = /** @type {HTMLFormElement} */ (document.getElementById('todo-form'));
const inputEl = /** @type {HTMLInputElement} */ (document.getElementById('todo-input'));
const listEl = /** @type {HTMLUListElement} */ (document.getElementById('todo-list'));
const emptyStateEl = /** @type {HTMLElement} */ (document.getElementById('empty-state'));
const summaryEl = /** @type {HTMLElement} */ (document.getElementById('todo-summary'));
const noticeBannerEl = /** @type {HTMLElement} */ (document.getElementById('notice-banner'));
const errorBannerEl = /** @type {HTMLElement} */ (document.getElementById('error-banner'));
const announcerEl = /** @type {HTMLElement} */ (document.getElementById('status-announcer'));
const exportBtnEl = /** @type {HTMLButtonElement} */ (document.getElementById('export-btn'));
const importBtnEl = /** @type {HTMLButtonElement} */ (document.getElementById('import-btn'));
const importFileInputEl = /** @type {HTMLInputElement} */ (
  document.getElementById('import-file-input')
);

const store = createTodoStore();
/** @type {Map<string, HTMLLIElement>} */
const itemNodeMap = new Map();

let isComposing = false;
let announceToggle = false;

/**
 * 스크린리더 polite 영역 공지
 * @param {string} message
 */
function announce(message) {
  // 동일 메시지가 연속 호출되어도 스크린리더가 재낭독하도록 공백 토글
  announceToggle = !announceToggle;
  announcerEl.textContent = '';
  requestAnimationFrame(() => {
    announcerEl.textContent = announceToggle ? message : `${message}\u200B`;
  });
}

/**
 * 지속 안내 배너 표시 (인메모리 폴백, 데이터 복구 등)
 * @param {string | null} message
 */
function setNotice(message) {
  if (!message) {
    noticeBannerEl.textContent = '';
    noticeBannerEl.hidden = true;
    return;
  }
  noticeBannerEl.textContent = message;
  noticeBannerEl.hidden = false;
}

/**
 * 오류 알림 배너 표시 (role="alert")
 * @param {string | null} message
 */
function setError(message) {
  if (!message) {
    errorBannerEl.textContent = '';
    errorBannerEl.hidden = true;
    return;
  }
  errorBannerEl.textContent = message;
  errorBannerEl.hidden = false;
}

/**
 * 요약 카운트 및 빈 상태 UI 동기화
 */
function updateSummaryAndEmptyState() {
  const { total, done } = store.getCounts();
  summaryEl.textContent = `전체 ${total}개 · 완료 ${done}개`;
  emptyStateEl.hidden = total > 0;
}

/**
 * 단일 할 일 항목 <li> DOM 노드 생성 (innerHTML 절대 미사용)
 * @param {{ id: string, text: string, done: boolean, createdAt: string }} item
 * @returns {HTMLLIElement}
 */
function createTodoElement(item) {
  const li = document.createElement('li');
  li.className = item.done ? 'todo-item is-done' : 'todo-item';
  li.dataset.id = item.id;

  const checkboxId = `todo-cb-${item.id}`;

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.id = checkboxId;
  checkbox.className = 'todo-checkbox';
  checkbox.checked = item.done;

  const label = document.createElement('label');
  label.className = 'todo-label';
  label.htmlFor = checkboxId;

  const textSpan = document.createElement('span');
  textSpan.className = 'todo-text';
  textSpan.textContent = item.text;
  label.appendChild(textSpan);

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'todo-delete';
  deleteBtn.setAttribute('aria-label', `${item.text} 삭제`);

  const deleteBtnText = document.createElement('span');
  deleteBtnText.setAttribute('aria-hidden', 'true');
  deleteBtnText.textContent = '삭제';
  deleteBtn.appendChild(deleteBtnText);

  li.appendChild(checkbox);
  li.appendChild(label);
  li.appendChild(deleteBtn);

  return li;
}

/**
 * 전체 목록 렌더링 (초기 로드, 다중 탭 동기화, JSON 가져오기 시 DocumentFragment 일괄 삽입)
 */
function renderAll() {
  const items = store.getItems();
  itemNodeMap.clear();

  const fragment = document.createDocumentFragment();
  for (const item of items) {
    const li = createTodoElement(item);
    itemNodeMap.set(item.id, li);
    fragment.appendChild(li);
  }

  listEl.replaceChildren(fragment);
  updateSummaryAndEmptyState();
}

/**
 * 할 일 추가 처리
 */
function handleAdd() {
  const result = store.addItem(inputEl.value);
  if (!result.ok) {
    setError(result.message ?? '할 일을 추가하지 못했습니다.');
    inputEl.focus();
    return;
  }

  setError(null);
  if (result.fallbackActivated && result.message) {
    setNotice(result.message);
  }

  const item = /** @type {{ id: string, text: string, done: boolean, createdAt: string }} */ (
    result.item
  );
  // 다른 탭에서 미리 추가된 항목이 합쳐졌다면 전체 동기화, 아니면 O(1) 단일 append
  const { total } = store.getCounts();
  if (total !== itemNodeMap.size + 1) {
    renderAll();
  } else {
    const li = createTodoElement(item);
    itemNodeMap.set(item.id, li);
    listEl.appendChild(li);
    updateSummaryAndEmptyState();
  }

  inputEl.value = '';
  inputEl.focus();
  announce(`"${item.text}" 할 일이 추가되었습니다.`);
}

/**
 * 완료 토글 처리
 * @param {string} id
 * @param {HTMLInputElement} checkboxEl
 */
function handleToggle(id, checkboxEl) {
  const result = store.toggleItem(id);
  if (!result.ok) {
    if (result.errorCode === 'NOT_FOUND' || store.getCounts().total !== itemNodeMap.size) {
      renderAll();
    } else {
      // 저장 실패(QuotaExceededError 등) 시 체크박스 UI 원복
      checkboxEl.checked = !checkboxEl.checked;
    }
    setError(result.message ?? '상태를 변경하지 못했습니다.');
    return;
  }

  setError(null);
  if (result.fallbackActivated && result.message) {
    setNotice(result.message);
  }

  const item = /** @type {{ id: string, text: string, done: boolean, createdAt: string }} */ (
    result.item
  );
  const { total } = store.getCounts();
  const li = itemNodeMap.get(id);
  if (total !== itemNodeMap.size || !li) {
    renderAll();
  } else {
    li.classList.toggle('is-done', item.done);
    checkboxEl.checked = item.done;
    updateSummaryAndEmptyState();
  }

  announce(item.done ? `"${item.text}" 완료 처리되었습니다.` : `"${item.text}" 미완료로 변경되었습니다.`);
}

/**
 * 삭제 후 포커스 복귀 (다음 항목 -> 이전 항목 -> 입력 필드: AC-026 / E2E-015)
 * @param {string | null} nextId
 * @param {string | null} prevId
 */
function restoreFocusAfterDelete(nextId, prevId) {
  const focusTargetLi =
    (nextId ? itemNodeMap.get(nextId) : null) ??
    (prevId ? itemNodeMap.get(prevId) : null);

  if (focusTargetLi && focusTargetLi.isConnected) {
    const nextFocusEl = /** @type {HTMLElement | null} */ (
      focusTargetLi.querySelector('.todo-delete') ?? focusTargetLi.querySelector('.todo-checkbox')
    );
    if (nextFocusEl) {
      nextFocusEl.focus();
      return;
    }
  }
  inputEl.focus();
}

/**
 * 항목 삭제 처리 및 포커스 복귀 (다음 항목 -> 이전 항목 -> 입력 필드)
 * @param {string} id
 * @param {HTMLLIElement} li
 */
function handleDelete(id, li) {
  const nextLi = /** @type {HTMLLIElement | null} */ (li.nextElementSibling);
  const prevLi = /** @type {HTMLLIElement | null} */ (li.previousElementSibling);
  const nextId = nextLi?.dataset.id ?? null;
  const prevId = prevLi?.dataset.id ?? null;

  const result = store.deleteItem(id);
  if (!result.ok) {
    if (result.errorCode === 'NOT_FOUND' || store.getCounts().total !== itemNodeMap.size) {
      renderAll();
      if (result.errorCode === 'NOT_FOUND') {
        restoreFocusAfterDelete(nextId, prevId);
      }
    }
    setError(result.message ?? '항목을 삭제하지 못했습니다.');
    return;
  }

  setError(null);
  if (result.fallbackActivated && result.message) {
    setNotice(result.message);
  }

  const { total } = store.getCounts();
  if (total !== itemNodeMap.size - 1) {
    renderAll();
  } else {
    itemNodeMap.delete(id);
    li.remove();
    updateSummaryAndEmptyState();
  }

  restoreFocusAfterDelete(nextId, prevId);

  const deletedText = result.deletedItem?.text ?? '';
  announce(`"${deletedText}" 할 일이 삭제되었습니다.`);
}

/**
 * JSON 파일 내보내기 (ALW-204 / E2E-018)
 */
function handleExport() {
  const json = store.exportJson();
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'todos.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setError(null);
  announce('할 일 목록을 JSON 파일로 내보냈습니다.');
}

/**
 * JSON 파일 불러오기 (ALW-204 / E2E-018)
 * @param {File} file
 */
async function handleImportFile(file) {
  try {
    const text = await file.text();
    const result = store.importJson(text);
    if (!result.ok) {
      setError(result.message ?? '파일을 불러오지 못했습니다.');
      return;
    }

    setError(null);
    if (result.fallbackActivated && result.message) {
      setNotice(result.message);
    }
    renderAll();
    announce(`${result.count}개의 할 일을 불러왔습니다.`);
  } catch {
    setError('파일을 읽는 중 오류가 발생했습니다. 기존 목록을 유지합니다.');
  }
}

// IME 조합 상태 추적 (BLK-003)
inputEl.addEventListener('compositionstart', () => {
  isComposing = true;
});

inputEl.addEventListener('compositionend', () => {
  isComposing = false;
});

inputEl.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') {
    return;
  }
  if (event.isComposing || isComposing || event.keyCode === 229) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  handleAdd();
});

formEl.addEventListener('submit', (event) => {
  event.preventDefault();
  if (isComposing) {
    return;
  }
  handleAdd();
});

// 목록 이벤트 위임 (체크박스 토글 / 삭제 버튼 클릭 분리로 BLK-102 차단)
listEl.addEventListener('change', (event) => {
  const target = /** @type {HTMLElement | null} */ (event.target);
  if (!target || !target.matches('input.todo-checkbox')) {
    return;
  }
  const li = /** @type {HTMLLIElement | null} */ (target.closest('li.todo-item'));
  if (!li || !li.dataset.id) {
    return;
  }
  handleToggle(li.dataset.id, /** @type {HTMLInputElement} */ (target));
});

listEl.addEventListener('click', (event) => {
  const target = /** @type {HTMLElement | null} */ (event.target);
  if (!target) {
    return;
  }
  const deleteBtn = /** @type {HTMLButtonElement | null} */ (target.closest('button.todo-delete'));
  if (!deleteBtn) {
    return;
  }
  event.stopPropagation();
  const li = /** @type {HTMLLIElement | null} */ (deleteBtn.closest('li.todo-item'));
  if (!li || !li.dataset.id) {
    return;
  }
  handleDelete(li.dataset.id, li);
});

// JSON 내보내기 / 불러오기
exportBtnEl.addEventListener('click', () => {
  handleExport();
});

importBtnEl.addEventListener('click', () => {
  importFileInputEl.value = '';
  importFileInputEl.click();
});

importFileInputEl.addEventListener('change', async () => {
  const file = importFileInputEl.files?.[0];
  if (!file) {
    return;
  }
  await handleImportFile(file);
  importFileInputEl.value = '';
});

// 다중 탭 동기화 (ALW-103 / E2E-013)
window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== STORAGE_KEY) {
    return;
  }
  const loadRes = store.load();
  if (loadRes.notice) {
    setNotice(loadRes.notice);
  }
  renderAll();
});

// 초기 로드 실행
function init() {
  const loadResult = store.load();
  if (loadResult.notice) {
    setNotice(loadResult.notice);
  }
  renderAll();
}

init();

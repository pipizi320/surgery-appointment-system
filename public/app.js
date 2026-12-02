const form = document.querySelector('#request-form');
const formMessage = document.querySelector('#form-message');
const pendingList = document.querySelector('#pending-list');
const completedList = document.querySelector('#completed-list');
const toast = document.querySelector('#toast');
let allRequests = [];
let toastTimer;

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatDate(value) {
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function requestCard(item, completed = false) {
  const details = [item.specification && `规格：${escapeHtml(item.specification)}`, `数量：${item.quantity} ${escapeHtml(item.unit || '件')}`, item.requester && `申请人：${escapeHtml(item.requester)}`].filter(Boolean);
  return `<article class="request-card ${completed ? 'is-completed' : ''}">
    <div class="request-main"><div class="request-title-row"><h3>${escapeHtml(item.itemName)}</h3><span class="status-pill ${completed ? 'done' : 'waiting'}">${completed ? '已下发' : '待处理'}</span></div>
    <div class="request-meta">${details.map((detail) => `<span>${detail}</span>`).join('')}</div>
    ${item.notes ? `<p class="request-notes">备注：${escapeHtml(item.notes)}</p>` : ''}
    </div><div class="request-side"><time>${formatDate(completed ? item.completedAt : item.createdAt)}</time>
    ${completed ? '<span class="done-mark">✓ 已完成</span>' : `<button class="button dispatch-button" data-dispatch="${escapeHtml(item.id)}">已下发 <span aria-hidden="true">✓</span></button>`}</div>
  </article>`;
}

function render() {
  const pending = allRequests.filter((item) => item.status === 'pending');
  const completed = allRequests.filter((item) => item.status === 'dispatched');
  document.querySelector('#pending-count').textContent = pending.length;
  document.querySelector('#completed-count').textContent = completed.length;
  document.querySelector('#pending-badge').textContent = pending.length;
  document.querySelector('#updated-at').textContent = `更新于 ${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date())}`;
  pendingList.innerHTML = pending.length ? pending.map((item) => requestCard(item)).join('') : '<div class="empty-state"><span class="empty-icon">✓</span><strong>当前没有待处理申请</strong><span>有新申请时会自动显示在这里</span></div>';
  completedList.innerHTML = completed.length ? completed.slice(0, 20).map((item) => requestCard(item, true)).join('') : '<div class="empty-compact">完成下发的申请会显示在这里</div>';
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3000);
}

function receiveRequests(items, notify = false) {
  const oldPendingIds = new Set(allRequests.filter((item) => item.status === 'pending').map((item) => item.id));
  allRequests = items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  render();
  const hasNew = allRequests.some((item) => item.status === 'pending' && !oldPendingIds.has(item.id));
  if (notify && hasNew) showToast('收到新的配件申请');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  formMessage.textContent = '';
  const data = Object.fromEntries(new FormData(form));
  data.quantity = Number(data.quantity);
  try {
    const response = await fetch('/api/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '提交失败，请重试。');
    form.reset();
    form.elements.quantity.value = 1;
    form.elements.unit.value = '件';
    formMessage.textContent = '申请已提交，手术室后台已实时收到。';
    formMessage.classList.add('success');
  } catch (error) {
    formMessage.textContent = error.message;
    formMessage.classList.remove('success');
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((button) => {
    const active = button === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  document.querySelector('#apply-view').classList.toggle('hidden', tab.dataset.view !== 'apply');
  document.querySelector('#desk-view').classList.toggle('hidden', tab.dataset.view !== 'desk');
}));

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-dispatch]');
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/requests/${encodeURIComponent(button.dataset.dispatch)}/dispatch`, { method: 'PATCH' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '操作失败');
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
  }
});

async function connect() {
  const label = document.querySelector('#connection-label');
  try {
    const response = await fetch('/api/requests');
    if (!response.ok) throw new Error('连接失败');
    receiveRequests(await response.json());
    const events = new EventSource('/api/events');
    events.addEventListener('open', () => { label.textContent = '实时连接中'; });
    events.addEventListener('requests', (event) => receiveRequests(JSON.parse(event.data), true));
    events.addEventListener('error', () => { label.textContent = '正在重连'; });
  } catch {
    label.textContent = '连接失败';
    setTimeout(connect, 3000);
  }
}

connect();

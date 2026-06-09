'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  brains: [],
  presets: [],
  defaults: {},
  settings: { configured: false, llm: null },
  currentBrain: null,
  editConnectors: [], // working copy while editing
  chatHistory: [],
};

/* ------------------------------- API helpers ------------------------------ */
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

/* --------------------------------- toast ---------------------------------- */
let toastTimer;
function toast(msg, kind = '') {
  let el = $('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = 'toast'), 2600);
}

/* ------------------------- text <-> structure utils ----------------------- */
const linesToArr = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const arrToLines = (a) => (a || []).join('\n');

function textToKV(s, sep) {
  const out = {};
  for (const line of linesToArr(s)) {
    const i = line.indexOf(sep);
    if (i === -1) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + sep.length).trim();
    if (k) out[k] = v;
  }
  return out;
}
const kvToText = (obj, sep) =>
  Object.entries(obj || {}).map(([k, v]) => `${k}${sep}${v}`).join('\n');

/* ----------------------------- markdown render ---------------------------- */
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/_([^_]+)_/g, '<em>$1</em>');
}
function renderMarkdown(md) {
  if (!md) return '';
  const lines = md.split('\n');
  const html = [];
  let list = null; // 'ul' | 'ol'
  const closeList = () => { if (list) { html.push(`</${list}>`); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^### /.test(line)) { closeList(); html.push(`<h3>${inline(line.slice(4))}</h3>`); }
    else if (/^## /.test(line)) { closeList(); html.push(`<h2>${inline(line.slice(3))}</h2>`); }
    else if (/^\d+\.\s/.test(line)) {
      if (list !== 'ol') { closeList(); list = 'ol'; html.push('<ol>'); }
      html.push(`<li>${inline(line.replace(/^\d+\.\s/, ''))}</li>`);
    } else if (/^[-*]\s/.test(line)) {
      if (list !== 'ul') { closeList(); list = 'ul'; html.push('<ul>'); }
      html.push(`<li>${inline(line.slice(2))}</li>`);
    } else if (line.trim() === '') { closeList(); }
    else { closeList(); html.push(`<p>${inline(line)}</p>`); }
  }
  closeList();
  return html.join('\n');
}

/* -------------------------------- sidebar --------------------------------- */
function renderBrainList() {
  const list = $('#brainList');
  list.innerHTML = '';
  for (const b of state.brains) {
    const el = document.createElement('div');
    el.className = 'brain-item' + (state.currentBrain?.id === b.id ? ' active' : '');
    el.innerHTML = `<div class="bi-name">${esc(b.name)}</div>
      <div class="bi-meta">${b.type} · ${b.connectors?.length || 0} sources · ${
      b.lastSynthesizedAt ? 'synthesized' : 'not synthesized'
    }</div>`;
    el.onclick = () => selectBrain(b.id);
    list.appendChild(el);
  }
}

async function loadBrains() {
  state.brains = await api('GET', '/api/brains');
  renderBrainList();
}

/* ------------------------------ brain editor ------------------------------ */
async function selectBrain(id) {
  const brain = await api('GET', `/api/brains/${id}`);
  state.currentBrain = brain;
  state.editConnectors = JSON.parse(JSON.stringify(brain.connectors || []));
  state.chatHistory = [];
  $('#empty').classList.add('hidden');
  $('#editor').classList.remove('hidden');
  renderBrainList();
  populateEditor();
  switchTab('config');
}

function populateEditor() {
  const b = state.currentBrain;
  $('#brainName').value = b.name;
  $('#brainType').value = b.type;
  $('#subjDesc').value = b.subject?.description || '';
  $('#subjIdentities').value = kvToText(b.subject?.identities, '=');
  $('#subjLinks').value = arrToLines(b.subject?.links);

  renderConnectors();
  renderBrainDoc();
  renderChat();

  $('#synthMeta').textContent = b.lastSynthesizedAt
    ? `Last synthesized ${new Date(b.lastSynthesizedAt).toLocaleString()} · ${
        b.lastSynthesisStats?.toolCalls ?? 0
      } tool calls`
    : '';
}

function renderConnectors() {
  const wrap = $('#connectors');
  wrap.innerHTML = '';
  const noEl = $('#noConnectors');
  if (noEl) noEl.style.display = state.editConnectors.length ? 'none' : 'block';
  const tpl = $('#connectorTpl');
  state.editConnectors.forEach((c, idx) => {
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.id = c.id;
    $('.c-name', node).value = c.name || '';
    $('.c-kind', node).textContent = c.kind;
    $('.c-desc', node).value = c.description || '';
    $('.c-usage', node).value = c.usageGuidance || '';
    $('.c-enabled', node).checked = c.enabled !== false;

    const t = c.transport || { type: 'stdio' };
    $('.c-transport-type', node).value = t.type;
    $('.c-command', node).value = t.command || '';
    $('.c-args', node).value = arrToLines(t.args);
    $('.c-env', node).value = kvToText(t.env, '=');
    $('.c-url', node).value = t.url || '';
    $('.c-headers', node).value = kvToText(t.headers, ': ');
    applyTransportVisibility(node, t.type);
    if (c._note) $('.c-note', node).textContent = c._note;

    // wire updates back into state.editConnectors
    const update = () => syncConnectorFromDom(idx, node);
    $$('input, textarea, select', node).forEach((inp) => inp.addEventListener('input', update));
    $('.c-transport-type', node).addEventListener('change', (e) => {
      applyTransportVisibility(node, e.target.value);
      update();
    });
    $('.c-remove', node).addEventListener('click', () => {
      state.editConnectors.splice(idx, 1);
      renderConnectors();
    });
    wrap.appendChild(node);
  });
}

function applyTransportVisibility(node, type) {
  $('.t-stdio', node).classList.toggle('hidden', type !== 'stdio');
  $('.t-http', node).classList.toggle('hidden', type === 'stdio');
}

function syncConnectorFromDom(idx, node) {
  const c = state.editConnectors[idx];
  if (!c) return;
  c.name = $('.c-name', node).value;
  c.description = $('.c-desc', node).value;
  c.usageGuidance = $('.c-usage', node).value;
  c.enabled = $('.c-enabled', node).checked;
  const type = $('.c-transport-type', node).value;
  if (type === 'stdio') {
    c.transport = {
      type: 'stdio',
      command: $('.c-command', node).value.trim(),
      args: linesToArr($('.c-args', node).value),
      env: textToKV($('.c-env', node).value, '='),
    };
  } else {
    c.transport = {
      type,
      url: $('.c-url', node).value.trim(),
      headers: textToKV($('.c-headers', node).value, ':'),
    };
  }
}

function addConnector(kind) {
  const preset = state.presets.find((p) => p.kind === kind);
  const base = preset
    ? {
        kind: preset.kind,
        name: preset.label,
        description: preset.description,
        usageGuidance: preset.usageGuidance,
        transport: JSON.parse(JSON.stringify(preset.transport)),
        _note: preset.setupNote,
      }
    : { kind: 'custom', name: 'Custom', description: '', usageGuidance: '', transport: { type: 'stdio', command: '', args: [], env: {} } };
  base.id = crypto.randomUUID();
  base.enabled = true;
  state.editConnectors.push(base);
  renderConnectors();
}

function gatherPayload() {
  return {
    name: $('#brainName').value.trim() || 'Untitled brain',
    type: $('#brainType').value,
    subject: {
      description: $('#subjDesc').value.trim(),
      identities: textToKV($('#subjIdentities').value, '='),
      links: linesToArr($('#subjLinks').value),
    },
    connectors: state.editConnectors.map((c) => {
      const { _note, ...clean } = c;
      return clean;
    }),
  };
}

async function saveBrain() {
  const payload = gatherPayload();
  const updated = await api('PUT', `/api/brains/${state.currentBrain.id}`, payload);
  state.currentBrain = updated;
  state.editConnectors = JSON.parse(JSON.stringify(updated.connectors || []));
  await loadBrains();
  populateEditor();
  return updated;
}

/* -------------------------------- brain doc ------------------------------- */
function renderBrainDoc() {
  const el = $('#brainDoc');
  const md = state.currentBrain?.brainMarkdown;
  el.innerHTML = md
    ? renderMarkdown(md)
    : '<p class="muted">Not synthesized yet. Configure sources and click <strong>Synthesize brain</strong>.</p>';
}

/* ------------------------------- synthesize ------------------------------- */
let eventSource = null;
async function synthesize() {
  if (!state.settings.configured) {
    toast('Connect Portkey first', 'err');
    openPortkeyModal();
    return;
  }
  try {
    await saveBrain();
  } catch (err) {
    toast('Save failed: ' + err.message, 'err');
    return;
  }
  const log = $('#synthLog');
  log.classList.remove('hidden');
  log.innerHTML = '';
  const append = (cls, text) => {
    const div = document.createElement('div');
    div.className = `log-line ${cls}`;
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  };

  $('#synthBtn').disabled = true;
  if (eventSource) eventSource.close();
  eventSource = new EventSource(`/api/brains/${state.currentBrain.id}/synthesize`);
  let finished = false;

  eventSource.onmessage = (ev) => {
    let e;
    try { e = JSON.parse(ev.data); } catch { return; }
    switch (e.type) {
      case 'status': append('log-status', '• ' + e.message); break;
      case 'assistant': if (e.text) append('log-assistant', '🧠 ' + e.text.slice(0, 500)); break;
      case 'tool_call': append('log-tool', `→ ${e.name}(${JSON.stringify(e.args).slice(0, 200)})`); break;
      case 'tool_result': append('log-result', `  ↳ ${e.name}: ${e.preview}`); break;
      case 'captured': append('log-status', '✎ compiling structured brain…'); break;
      case 'error': append('log-error', '⚠ ' + e.message); break;
      case 'done':
        finished = true;
        append('log-done', '✓ Brain synthesized.');
        state.currentBrain = e.brain;
        state.editConnectors = JSON.parse(JSON.stringify(e.brain.connectors || []));
        renderBrainDoc();
        populateEditor();
        loadBrains();
        toast('Brain synthesized', 'ok');
        eventSource.close();
        $('#synthBtn').disabled = false;
        break;
      case 'fatal':
        finished = true;
        eventSource.close();
        $('#synthBtn').disabled = false;
        break;
    }
  };
  eventSource.onerror = () => {
    if (finished) return;
    append('log-error', '⚠ connection closed');
    eventSource.close();
    $('#synthBtn').disabled = false;
  };
}

/* ---------------------------------- chat ---------------------------------- */
function renderChat() {
  const log = $('#chatLog');
  log.innerHTML = '';
  for (const m of state.chatHistory) {
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    div.innerHTML = m.role === 'assistant' ? renderMarkdown(m.content) : esc(m.content);
    if (m.trace?.length) {
      const t = document.createElement('div');
      t.className = 'trace';
      t.textContent = 'sources: ' + m.trace.map((x) => x.name).join(', ');
      div.appendChild(t);
    }
    log.appendChild(div);
  }
  log.scrollTop = log.scrollHeight;
}

async function sendChat(message) {
  state.chatHistory.push({ role: 'user', content: message });
  renderChat();
  const log = $('#chatLog');
  const thinking = document.createElement('div');
  thinking.className = 'msg assistant thinking';
  thinking.textContent = 'thinking…';
  log.appendChild(thinking);
  log.scrollTop = log.scrollHeight;

  try {
    const history = state.chatHistory.filter((m) => m.role === 'user' || m.role === 'assistant').slice(0, -1);
    const res = await api('POST', `/api/brains/${state.currentBrain.id}/chat`, { message, history });
    state.chatHistory.push({ role: 'assistant', content: res.answer, trace: res.trace });
  } catch (err) {
    state.chatHistory.push({ role: 'assistant', content: '⚠ ' + err.message });
  }
  renderChat();
}

/* ----------------------------- portkey settings --------------------------- */
function updatePortkeyChip() {
  const chip = $('#portkeyChip');
  const txt = $('#portkeyChipText');
  if (state.settings.configured) {
    chip.classList.add('connected');
    chip.classList.remove('disconnected');
    txt.textContent = 'Portkey connected';
    chip.title = state.settings.llm?.model ? `Model: ${state.settings.llm.model}` : 'Connected';
  } else {
    chip.classList.add('disconnected');
    chip.classList.remove('connected');
    txt.textContent = 'Connect Portkey';
    chip.title = 'Connect your Claude credential to use any brain';
  }
}

async function loadSettings() {
  state.settings = await api('GET', '/api/settings');
  updatePortkeyChip();
}

function openPortkeyModal() {
  const llm = state.settings.llm || {};
  $('#pkKey').value = '';
  $('#pkKeyState').textContent = llm.portkeyApiKeySet ? '✓ set (leave blank to keep)' : 'not set';
  $('#pkVirtual').value = llm.virtualKey || state.defaults.llm?.virtualKey || '';
  $('#pkModel').value = llm.model || state.defaults.llm?.model || '';
  $('#pkBaseUrl').value = llm.baseURL || '';
  $('#pkConfig').value = llm.config || '';
  $('#pkStatus').textContent = '';
  $('#pkStatus').className = 'pk-status';
  $('#portkeyModal').classList.remove('hidden');
}
const closePortkeyModal = () => $('#portkeyModal').classList.add('hidden');

function gatherPortkey() {
  const llm = {
    model: $('#pkModel').value.trim(),
    virtualKey: $('#pkVirtual').value.trim(),
    baseURL: $('#pkBaseUrl').value.trim(),
    config: $('#pkConfig').value.trim(),
  };
  const key = $('#pkKey').value.trim();
  if (key) llm.portkeyApiKey = key; // blank => server keeps existing
  return { llm };
}

async function testPortkey() {
  const st = $('#pkStatus');
  st.className = 'pk-status busy';
  st.textContent = 'Testing connection to Bedrock via Portkey…';
  try {
    const res = await api('POST', '/api/settings/test', gatherPortkey());
    if (res.ok) { st.className = 'pk-status ok'; st.textContent = '✓ Connection works.'; }
    else { st.className = 'pk-status err'; st.textContent = '✗ ' + (res.error || 'failed'); }
  } catch (e) {
    st.className = 'pk-status err';
    st.textContent = '✗ ' + e.message;
  }
}

async function savePortkey() {
  const st = $('#pkStatus');
  st.className = 'pk-status busy';
  st.textContent = 'Saving…';
  try {
    state.settings = await api('PUT', '/api/settings', gatherPortkey());
    updatePortkeyChip();
    closePortkeyModal();
    toast(state.settings.configured ? 'Portkey connected' : 'Saved', 'ok');
  } catch (e) {
    st.className = 'pk-status err';
    st.textContent = '✗ ' + e.message;
  }
}

/* ---------------------------------- tabs ---------------------------------- */
function switchTab(name) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tabpane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== name));
}

/* --------------------------------- boot ----------------------------------- */
async function boot() {
  const defaults = await api('GET', '/api/defaults');
  state.defaults = defaults;
  state.presets = defaults.presets || [];
  const sel = $('#presetSelect');
  sel.innerHTML = state.presets.map((p) => `<option value="${p.kind}">${p.label}</option>`).join('');

  await loadSettings();
  await loadBrains();

  // Portkey modal wiring
  $('#portkeyChip').onclick = openPortkeyModal;
  $('#pkTestBtn').onclick = testPortkey;
  $('#pkSaveBtn').onclick = savePortkey;
  $('#pkCancelBtn').onclick = closePortkeyModal;
  $('#portkeyModal').addEventListener('click', (e) => {
    if (e.target.id === 'portkeyModal') closePortkeyModal();
  });

  $('#newBrainBtn').onclick = async () => {
    const brain = await api('POST', '/api/brains', { name: 'New brain', type: 'individual' });
    await loadBrains();
    selectBrain(brain.id);
  };
  $('#saveBtn').onclick = () => saveBrain().then(() => toast('Saved', 'ok')).catch((e) => toast(e.message, 'err'));
  $('#deleteBtn').onclick = async () => {
    if (!state.currentBrain || !confirm('Delete this brain?')) return;
    await api('DELETE', `/api/brains/${state.currentBrain.id}`);
    state.currentBrain = null;
    $('#editor').classList.add('hidden');
    $('#empty').classList.remove('hidden');
    await loadBrains();
  };
  $('#addConnectorBtn').onclick = () => addConnector($('#presetSelect').value);
  $('#synthBtn').onclick = synthesize;
  $$('.tab').forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));
  $('#chatForm').onsubmit = (e) => {
    e.preventDefault();
    const input = $('#chatInput');
    const msg = input.value.trim();
    if (!msg) return;
    input.value = '';
    sendChat(msg);
  };

  // First-run onboarding: prompt to connect Portkey once.
  if (!state.settings.configured) openPortkeyModal();
}

boot().catch((err) => {
  document.body.innerHTML = `<pre style="color:#ff6b6b;padding:24px">Failed to start UI: ${err.message}</pre>`;
});

/* BIO_VAULT // Core Terminal Logic: Navigation, MQTT, Supabase, Continuous Scan, Robot Drag & OpenRouter AI */
let mqttClient = null, templateRows = [], sheetRows = [], bgProductController = null;
let currentSection = 0, isContinuousVerify = false, continuousNextTimer = null, continuousWatchdog = null, sessionCapturedList = [];
const TOTAL_SECTIONS = 5, chatHistory = [];
const $ = id => document.getElementById(id);

/* ============ SECTION TRANSITION ENGINE ============ */
function goToSection(index) {
    currentSection = Math.max(0, Math.min(TOTAL_SECTIONS - 1, index));
    document.body.classList.toggle('product-only-mode', currentSection === 0);
    if (currentSection === 0 && $('chatPanel')) $('chatPanel').classList.add('closed');

    const warp = $('warpFlash');
    if (warp) { warp.classList.add('pulse'); setTimeout(() => warp.classList.remove('pulse'), 360); }

    document.querySelectorAll('.stage-section').forEach(el => {
        const idx = Number(el.dataset.section);
        el.classList.remove('active', 'passed', 'upcoming');
        el.classList.add(idx === currentSection ? 'active' : idx < currentSection ? 'passed' : 'upcoming');
    });
    document.querySelectorAll('.rail-item').forEach(b => b.classList.toggle('active', Number(b.dataset.rail) === currentSection));
    document.querySelectorAll('.mob-step[data-mob]').forEach(b => b.classList.toggle('active', Number(b.dataset.mob) === currentSection));
    if (bgProductController) bgProductController.focusSection(currentSection);
}
function nextSection() { if (currentSection < TOTAL_SECTIONS - 1) goToSection(currentSection + 1); }
function prevSection() { if (currentSection > 0) goToSection(currentSection - 1); }

function initSectionNavigation() {
    window.addEventListener('keydown', e => {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key)) { e.preventDefault(); nextSection(); }
        else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); prevSection(); }
        else if (e.key === 'Escape') goToSection(0);
    });

    let wheelAccum = 0, lastAt = 0;
    window.addEventListener('wheel', e => {
        if (e.target.closest('#chatPanel, .cyber-backdrop-modal.open')) return;
        const sc = e.target.closest('.table-shell, .live-stream-list, .section-inner');
        if (sc && sc.scrollHeight > sc.clientHeight + 4) {
            if (e.deltaY > 0 && sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2) return;
            if (e.deltaY < 0 && sc.scrollTop > 2) return;
        }
        const now = Date.now();
        if (now - lastAt < 720) { wheelAccum = 0; return; }
        wheelAccum += e.deltaY;
        if (Math.abs(wheelAccum) >= 42) {
            const dir = wheelAccum > 0 ? 1 : -1; wheelAccum = 0; lastAt = now;
            dir > 0 ? nextSection() : prevSection();
        }
    }, { passive: true });

    let sy = 0, sx = 0, target = null;
    window.addEventListener('touchstart', e => { if (e.touches.length === 1) { sy = e.touches[0].clientY; sx = e.touches[0].clientX; target = e.target; } }, { passive: true });
    window.addEventListener('touchend', e => {
        if (!target || target.closest('#chatPanel, #robotAvatar, .table-shell, .live-stream-list, input, button, select')) return;
        const dy = sy - e.changedTouches[0].clientY, dx = sx - e.changedTouches[0].clientX;
        if (Math.abs(dy) < 80 || Math.abs(dy) < Math.abs(dx) * 1.3) return;
        const sc = target.closest('.section-inner');
        if (sc && sc.scrollHeight > sc.clientHeight + 8) {
            if (dy > 0 && sc.scrollTop + sc.clientHeight < sc.scrollHeight - 4) return;
            if (dy < 0 && sc.scrollTop > 4) return;
        }
        dy > 0 ? nextSection() : prevSection();
    }, { passive: true });
}

/* ============ UI UTILITIES, CLOCK, THEME & KPIs ============ */
const formatDisplayDate = (d = new Date()) => d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function startLiveClock() {
    const tick = () => {
        if (!$('liveClock')) return;
        const n = new Date();
        const d = n.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
        const t = n.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).toUpperCase();
        $('liveClock').textContent = `${d} • ${t}`;
    };
    tick(); setInterval(tick, 1000);
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('biovault_cyber_theme', theme);
    document.querySelectorAll('.theme-btn').forEach(b => b.classList.toggle('active', b.dataset.setTheme === theme));
    if (bgProductController) bgProductController.setTheme(theme);
}
function initThemeSwitcher() {
    applyTheme(localStorage.getItem('biovault_cyber_theme') || 'core');
    document.querySelectorAll('.theme-btn').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.setTheme)));
}
function initSpotlightCards() {
    document.querySelectorAll('.spotlight-surface').forEach(el => {
        el.addEventListener('pointermove', e => {
            const r = el.getBoundingClientRect();
            el.style.setProperty('--mx', `${e.clientX - r.left}px`);
            el.style.setProperty('--my', `${e.clientY - r.top}px`);
        }, { passive: true });
    });
}

function animateCounter(el, target) {
    if (!el) return;
    const start = parseInt(el.textContent, 10) || 0;
    if (start === target) { el.textContent = target; return; }
    const t0 = performance.now();
    (function step(now) {
        const p = Math.min((now - t0) / 450, 1);
        el.textContent = Math.round(start + (target - start) * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(step);
    })(t0);
}

function updateTelemetryKPIs() {
    const total = templateRows.length, free = Math.max(0, 300 - total), pct = Math.min(100, Math.round((total / 300) * 100));
    animateCounter($('kpiTotal'), total); animateCounter($('kpiSheetCount'), sheetRows.length); animateCounter($('kpiFree'), free);
    if ($('kpiCapPct')) $('kpiCapPct').textContent = `${pct}%`;
    if ($('kpiBar')) $('kpiBar').style.width = `${Math.max(pct, total > 0 ? 4 : 0)}%`;
    if ($('enrollCapText')) $('enrollCapText').textContent = `${total} / 300`;
}

function setScannerState(state) {
    const s = $('scannerStage'); if (!s) return;
    s.classList.remove('scanning', 'verified', 'error');
    if (state) s.classList.add(state);
}

function showToast(txt) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = txt; document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(10px)'; t.style.transition = 'opacity .25s, transform .25s'; setTimeout(() => t.remove(), 260); }, 3200);
}

/* ============ OPENROUTER KEY MANAGEMENT ============ */
const getOpenRouterKey = () => (CHATBOT_API_KEY || '').trim() || (window.VITE_OPENROUTER_API_KEY || '').trim() || (localStorage.getItem('biovault_openrouter_key') || '').trim();
const updateKeyBadge = () => { $('aiSubtitle').textContent = getOpenRouterKey() ? 'OPENROUTER_LINKED // LIVE_DB' : 'TAP 🔑 TO SET API KEY'; };
function promptOpenRouterKey() { $('keyInput').value = localStorage.getItem('biovault_openrouter_key') || ''; $('keyModal').classList.add('open'); setTimeout(() => $('keyInput').focus(), 60); }
function closeKeyModal() { $('keyModal').classList.remove('open'); }
function saveKeyModal() {
    const k = $('keyInput').value.trim();
    if (k) { localStorage.setItem('biovault_openrouter_key', k); showToast('🔑 API_KEY_STORED'); }
    else { localStorage.removeItem('biovault_openrouter_key'); showToast('🔑 API_KEY_CLEARED'); }
    closeKeyModal(); updateKeyBadge();
}

/* ============ SUPABASE SYNC, RESULT SHEET & CSV ============ */
const supabaseHeaders = (extra = {}, isWrite = false) => ({ 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${SUPABASE_ANON_KEY}`, ...(isWrite ? { 'Content-Type': 'application/json' } : {}), ...extra });

async function fetchCloudTemplates() {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/fingerprint_templates?select=slot,name,sid,email,created_at&order=slot.asc`, { headers: supabaseHeaders() });
    if (!r.ok) throw new Error(`Templates HTTP ${r.status}`);
    templateRows = await r.json();
}
async function fetchTemporaryResultSheet() {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/attendance_result_sheet?select=*&order=verified_at.asc`, { headers: supabaseHeaders() });
    if (!r.ok) throw new Error(`ResultSheet HTTP ${r.status}`);
    sheetRows = await r.json();
}

function renderResultSheet() {
    updateTelemetryKPIs();
    const tbody = $('resultSheetBody');
    if (!sheetRows.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:26px;">RESULT SHEET IS EMPTY // SCAN A FINGERPRINT TO RECORD LATEST PRESENTS</td></tr>';
        return;
    }
    tbody.innerHTML = sheetRows.map((r, i) => {
        const ts = r.verified_at ? new Date(r.verified_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).toUpperCase() : 'NOW';
        return `<tr><td>${i + 1}</td><td><span class="mono">SLOT_${String(r.slot).padStart(2, '0')}</span></td><td><strong>${escapeHtml(r.name)}</strong></td><td>${escapeHtml(r.sid)}</td><td style="color:var(--muted);">${escapeHtml(r.email || '—')}</td><td><span class="status-badge">● ${escapeHtml(r.status || 'Present')}</span></td><td style="color:var(--green);">${ts}</td></tr>`;
    }).join('');
}

async function refreshAll() {
    const res = await Promise.allSettled([fetchCloudTemplates(), fetchTemporaryResultSheet()]);
    renderResultSheet();
    if (res[0].status === 'fulfilled' || res[1].status === 'fulfilled') {
        $('dbStatus').textContent = `DB: ONLINE (${templateRows.length} TPL | ${sheetRows.length} SHEET)`;
        $('dbDot').className = 'led online';
    } else {
        const err = res[0].reason || res[1].reason;
        $('dbStatus').textContent = `DB: ERR (${err?.message || 'OFFLINE'})`;
        $('dbDot').className = 'led offline';
    }
}

async function wipeSupabaseResultSheet() {
    const rpc = await fetch(`${SUPABASE_URL}/rest/v1/rpc/clear_attendance_result_sheet`, { method: 'POST', headers: supabaseHeaders({}, true) });
    if (rpc.ok) return true;
    const del = await fetch(`${SUPABASE_URL}/rest/v1/attendance_result_sheet?slot=gte.0`, { method: 'DELETE', headers: supabaseHeaders({ 'Prefer': 'return=representation' }, true) });
    if (del.ok) { const rows = await del.json(); return Array.isArray(rows) && rows.length > 0; }
    return false;
}

async function downloadAndClearResultSheet() {
    const btn = $('downloadPurgeBtn'), orig = btn.innerHTML;
    btn.disabled = true; btn.textContent = '⏳ EXPORTING & WIPING…';
    try {
        await fetchTemporaryResultSheet();
        if (!sheetRows.length) { showToast('⚠️ RESULT_SHEET_EMPTY // Nothing to download'); return; }
        const count = sheetRows.length, stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
        const qCsv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = ['S.No,Slot,Student Name,Student ID,Email,Status,Verified Timestamp', ...sheetRows.map((r, i) => [
            i + 1, r.slot, qCsv(r.name), qCsv(r.sid), qCsv(r.email), qCsv(r.status || 'Present'), qCsv(r.verified_at ? new Date(r.verified_at).toLocaleString('en-IN') : '')
        ].join(','))];

        const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }));
        const a = document.createElement('a'); a.href = url; a.download = `BIO_VAULT_Result_Sheet_${stamp}.csv`;
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);

        if (!(await wipeSupabaseResultSheet())) throw new Error('CSV downloaded, but Supabase RLS blocked row deletion.');
        sheetRows = []; renderResultSheet(); await refreshAll();
        if (bgProductController) bgProductController.setHardwareState('CSV EXPORTED');
        showToast(`✅ DOWNLOADED & WIPED // ${count} records moved to device`);
    } catch (err) { showToast(`❌ WIPE_ERR // ${err.message}`); }
    finally { btn.disabled = false; btn.innerHTML = orig; }
}

function openResetConfirm() { $('resetConfirmModal').classList.add('open'); }
function closeResetConfirm() { $('resetConfirmModal').classList.remove('open'); }
async function confirmResetSheet() {
    closeResetConfirm();
    try {
        if (!(await wipeSupabaseResultSheet()) && sheetRows.length > 0) { showToast('❌ WIPE_ERR // Check SQL permission'); return; }
        sheetRows = []; renderResultSheet(); await refreshAll();
        if (!isContinuousVerify) { setScannerState(''); $('verifyResult').textContent = 'STATUS: STANDBY // TOGGLE ON TO START CONTINUOUS SCAN'; }
        if (bgProductController) bgProductController.setHardwareState('SHEET WIPED');
        showToast('↺ SHEET_WIPED // Temporary result sheet emptied');
    } catch (err) { showToast(`❌ WIPE_ERR // ${err.message}`); }
}

/* ============ CONTINUOUS SCAN & MQTT BRIDGE ============ */
function dispatchVerifyCommand() {
    if (!mqttClient?.connected) return false;
    mqttClient.publish('biometric/fingerprint/command', JSON.stringify({ cmd: 'verify' }));
    setScannerState('scanning');
    $('verifyResult').innerHTML = '<strong style="color:var(--accent);">⏳ AUTO-SCAN ACTIVE // PLACE FINGER ON SENSOR…</strong>';
    if (bgProductController) bgProductController.setHardwareState('AUTO-SCAN ACTIVE');
    clearTimeout(continuousWatchdog);
    if (isContinuousVerify) continuousWatchdog = setTimeout(() => { if (isContinuousVerify) dispatchVerifyCommand(); }, 14000);
    return true;
}

function updateContinuousUI() {
    const btn = $('autoScanToggle');
    btn.classList.toggle('on', isContinuousVerify);
    btn.setAttribute('aria-pressed', String(isContinuousVerify));
    $('autoToggleTitle').textContent = isContinuousVerify ? 'CONTINUOUS ESP32 SCAN: ON ● LIVE' : 'CONTINUOUS ESP32 SCAN: OFF';
    $('autoToggleSub').textContent = isContinuousVerify ? 'Continuously taking students from ESP32 — tap to turn OFF' : 'Tap to turn ON & continuously verify students';
    if ($('globalAutoPill')) $('globalAutoPill').classList.toggle('on', isContinuousVerify);
}

function toggleContinuousVerify() {
    if (!isContinuousVerify) {
        if (!ensureMqttConnected()) return;
        isContinuousVerify = true; updateContinuousUI(); dispatchVerifyCommand();
        showToast('🟢 AUTO-SCAN ON // Continuously capturing students from ESP32');
    } else {
        isContinuousVerify = false; clearTimeout(continuousNextTimer); clearTimeout(continuousWatchdog);
        if (mqttClient?.connected) mqttClient.publish('biometric/fingerprint/command', JSON.stringify({ cmd: 'stop' }));
        updateContinuousUI(); setScannerState('');
        $('verifyResult').textContent = 'STATUS: STANDBY // TOGGLE ON TO START CONTINUOUS SCAN';
        if (bgProductController) bgProductController.setHardwareState('READY');
        showToast('⏹️ AUTO-SCAN OFF // Continuous ESP32 capture stopped');
    }
}

function renderSessionFeed() {
    if ($('sessionScanCount')) $('sessionScanCount').textContent = `${sessionCapturedList.length} CAPTURED`;
    $('liveStreamList').innerHTML = sessionCapturedList.length
        ? sessionCapturedList.map(i => `<div class="stream-item"><div><strong style="color:var(--green);">● ${escapeHtml(i.name)}</strong><div style="color:var(--muted);font-size:11px;">ID: ${escapeHtml(i.sid)} • SLOT_${i.slot}</div></div><span style="color:var(--accent);font-size:11px;">${i.time}</span></div>`).join('')
        : '<div class="sub" style="padding:18px 8px;text-align:center;">Waiting for ESP32 scans… Turn ON the continuous button to start logging students automatically.</div>';
}

function initMqtt() {
    if (typeof mqtt === 'undefined') { $('mqttStatus').textContent = 'MQTT: LIB ERR'; $('mqttDot').className = 'led offline'; return; }
    const brokerUrl = location.protocol === 'http:' ? 'ws://broker.hivemq.com:8000/mqtt' : 'wss://broker.hivemq.com:8884/mqtt';
    mqttClient = mqtt.connect(brokerUrl, { clientId: 'bv_web_' + Math.random().toString(16).slice(2, 10), protocolVersion: 4, clean: true, keepalive: 45, reconnectPeriod: 3000, connectTimeout: 18000 });

    const setMqtt = (txt, cls) => { $('mqttStatus').textContent = txt; $('mqttDot').className = 'led ' + cls; };
    mqttClient.on('connect', () => { setMqtt('MQTT: ONLINE', 'online'); ['enrolled', 'verified', 'deleted'].forEach(t => mqttClient.subscribe(`biometric/fingerprint/${t}`)); });
    mqttClient.on('reconnect', () => setMqtt('MQTT: RELINKING…', ''));
    mqttClient.on('offline', () => setMqtt('MQTT: OFFLINE', 'offline'));
    mqttClient.on('error', err => { console.error('MQTT error:', err); setMqtt('MQTT: ERROR', 'offline'); });

    mqttClient.on('message', async (topic, payload) => {
        let msg; try { msg = JSON.parse(payload.toString()); } catch { return; }
        if (topic.endsWith('enrolled')) {
            if (!msg.success) { showToast('❌ ENROLL_FAIL // Cloud fingerprint enrollment failed'); bgProductController?.setHardwareState('ENROLL FAILED'); return; }
            showToast(`✅ CLOUD_ENROLLED // ${msg.name} → SLOT_${msg.slot}`); bgProductController?.setHardwareState('GRANTED'); await refreshAll();
        } else if (topic.endsWith('verified')) {
            clearTimeout(continuousWatchdog);
            if (!msg.success) {
                setScannerState('error'); $('verifyResult').innerHTML = '<strong style="color:var(--red);">❌ ACCESS_DENIED // NO MATCH IN CLOUD</strong>'; bgProductController?.setHardwareState('DENIED');
            } else {
                const slot = msg.slot ?? '?';
                setScannerState('verified');
                $('verifyResult').innerHTML = `<span style="color:var(--green);font-weight:700;">✅ ADDED TO RESULT SHEET &amp; OLED</span><div style="margin-top:3px;color:var(--text);"><strong>${escapeHtml(msg.name || 'Student')}</strong> ${msg.sid ? `(${escapeHtml(msg.sid)})` : ''} • SLOT_${slot}</div>`;
                bgProductController?.setHardwareState('GRANTED'); showToast(`✅ PRESENT // ${msg.name || 'Student'} logged`);
                sessionCapturedList.unshift({ name: msg.name || 'Student', sid: msg.sid || '—', slot, time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) });
                renderSessionFeed(); await refreshAll();
            }
            if (isContinuousVerify) { clearTimeout(continuousNextTimer); continuousNextTimer = setTimeout(() => { if (isContinuousVerify) dispatchVerifyCommand(); }, 1600); }
        } else if (topic.endsWith('deleted')) {
            if (!msg.success) { showToast('❌ DELETE_FAIL // Cloud slot deletion failed'); return; }
            showToast(`🗑️ PURGED // Cloud SLOT_${msg.slot} removed from Supabase`); bgProductController?.setHardwareState('PURGED'); await refreshAll();
        }
    });
}

function ensureMqttConnected() { if (!mqttClient?.connected) { showToast('⏳ MQTT_LINKING // Retry in a moment'); return false; } return true; }
function sendEnroll() {
    if (!ensureMqttConnected()) return;
    const name = $('enrolName').value.trim(), sid = $('enrolSID').value.trim(), email = $('enrolEmail').value.trim();
    if (!name || !sid) { showToast('⚠️ INPUT_ERR // Fill at least Full Name and Student ID'); return; }
    mqttClient.publish('biometric/fingerprint/command', JSON.stringify({ cmd: 'enroll', name, sid, email }));
    bgProductController?.setHardwareState('ENROLLING'); showToast('⏳ TX_ENROLL // Place finger on scanner to upload template to Supabase');
    $('enrolName').value = $('enrolSID').value = $('enrolEmail').value = '';
}
function sendDelete() {
    if (!ensureMqttConnected()) return;
    const slot = parseInt($('delSlot').value, 10);
    if (isNaN(slot) || slot < 0 || slot > 299) { showToast('⚠️ INPUT_ERR // Enter a valid slot number (0–299)'); return; }
    mqttClient.publish('biometric/fingerprint/command', JSON.stringify({ cmd: 'delete', slot }));
    $('delSlot').value = ''; bgProductController?.setHardwareState('DELETING'); showToast(`⏳ TX_DELETE // Deleting cloud SLOT_${slot}…`);
}

/* ============ ROBOT TAP-TO-CHAT + DRAG ANYWHERE ============ */
function toggleChatPanel(forceOpen) {
    const panel = $('chatPanel'), bubble = $('robotBubble'); if (!panel) return;
    const open = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('closed');
    panel.classList.toggle('closed', !open);
    if (bubble) bubble.textContent = open ? 'CONSOLE_ACTIVE' : 'TAP TO CHAT';
}

function makeFreeDraggable(el, handle, onTap, minMove = 8) {
    let sx = 0, sy = 0, ol = 0, ot = 0, w = 0, h = 0, moved = false, pid = null;
    handle.addEventListener('pointerdown', e => {
        if ((e.pointerType === 'mouse' && e.button !== 0) || ['BUTTON', 'INPUT'].includes(e.target.tagName)) return;
        if (el.id === 'chatPanel' && window.innerWidth <= 640) return;
        pid = e.pointerId; moved = false; sx = e.clientX; sy = e.clientY;
        const r = el.getBoundingClientRect(); ol = r.left; ot = r.top; w = r.width; h = r.height;
    });
    window.addEventListener('pointermove', e => {
        if (pid !== e.pointerId) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!moved && Math.hypot(dx, dy) > minMove) {
            moved = true; el.style.right = 'auto'; el.style.bottom = 'auto'; el.style.transition = 'none';
        }
        if (moved) {
            el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, ol + dx)) + 'px';
            el.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, ot + dy)) + 'px';
        }
    });
    const finish = e => {
        if (pid !== e.pointerId) return;
        pid = null; el.style.transition = '';
        if (!moved && onTap) onTap();
    };
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
}

function initRobot() {
    try { init3DRobotScene(); } catch (e) { console.warn('Robot 3D fallback:', e); }
    const avatar = $('robotAvatar'), panel = $('chatPanel');
    makeFreeDraggable(avatar, avatar, () => toggleChatPanel(), 10);
    makeFreeDraggable(panel, $('chatPanelHead'), null, 4);
    avatar.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleChatPanel(); } });
    $('minBtn').onclick = () => toggleChatPanel(false);
    $('keyBtn').onclick = e => { e.stopPropagation(); promptOpenRouterKey(); };
    window.addEventListener('resize', () => {
        if (avatar.style.left) {
            const r = avatar.getBoundingClientRect();
            avatar.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, r.left)) + 'px';
            avatar.style.top = Math.max(8, Math.min(window.innerHeight - r.height - 8, r.top)) + 'px';
        }
    });
}

/* ============ OPENROUTER AI ASSISTANT ============ */
function say(text, who) {
    const d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text;
    $('log').appendChild(d); $('log').scrollTop = $('log').scrollHeight; return d;
}
function showTypingBubble() {
    const d = document.createElement('div'); d.className = 'msg bot';
    d.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';
    $('log').appendChild(d); $('log').scrollTop = $('log').scrollHeight; return d;
}

function localAnswer(q) {
    const l = q.toLowerCase();
    if (/how many|total|count|summary/.test(l))
        return `Cloud Summary (${formatDisplayDate()}):\n• Stored Cloud Templates: ${templateRows.length} / 300\n• Temporary Result Sheet Queue: ${sheetRows.length}\n• Sensor Local Flash: 0`;
    if (/result sheet|present|who/.test(l) && !/slot\s*\d+/.test(l))
        return sheetRows.length ? `Temporary Result Sheet (${sheetRows.length} present):\n` + sheetRows.map((r, i) => `${i + 1}. ${r.name} (${r.sid}) — Slot ${r.slot}`).join('\n') : 'The temporary result sheet is currently empty.';
    if (/template|list all|enrolled|students/.test(l))
        return templateRows.length ? `Cloud Templates in Supabase (${templateRows.length}):\n` + templateRows.map(t => `• Slot ${t.slot}: ${t.name} (${t.sid})`).join('\n') : 'No fingerprint templates are stored in Supabase yet.';
    const m = l.match(/slot\s*[#_:]?\s*(\d+)/);
    if (m) {
        const s = parseInt(m[1], 10), t = templateRows.find(r => Number(r.slot) === s), ok = sheetRows.some(r => Number(r.slot) === s);
        return t ? `${t.name} (ID: ${t.sid})\nCloud Slot: ${t.slot} | Email: ${t.email || '—'}\nIn Temporary Result Sheet: ${ok ? 'YES (Present)' : 'No'}` : `No cloud template is stored in Slot ${s}.`;
    }
    return null;
}

const SYSTEM = () => `You are Bio Vault AI for an ESP32 + optical biometric scanner system backed by Supabase.
Zero fingerprints are stored on the sensor; templates live in Supabase (fingerprint_templates) and verified scans go into the temporary attendance_result_sheet (which auto-wipes on CSV download).
Cloud Templates (${templateRows.length}):
${templateRows.map(t => `- Slot ${t.slot} | Name: ${t.name} | ID: ${t.sid} | Email: ${t.email}`).join('\n')}
Temporary Result Sheet (${sheetRows.length} rows):
${sheetRows.map(r => `- Slot ${r.slot} | Name: ${r.name} | ID: ${r.sid} | Status: ${r.status}`).join('\n')}`;

async function askAI(q) {
    const apiKey = getOpenRouterKey();
    if (!apiKey) throw new Error('No OpenRouter API key set. Paste it in CHATBOT_API_KEY in index.html or tap 🔑.');
    chatHistory.push({ role: 'user', content: q });
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'HTTP-Referer': window.location.origin || 'http://localhost', 'X-Title': 'Bio Vault AI' },
        body: JSON.stringify({ model: OPENROUTER_MODEL, messages: [{ role: 'system', content: SYSTEM() }, ...chatHistory.slice(-10)] })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
    const a = j.choices?.[0]?.message?.content?.trim() || '';
    if (!a) throw new Error('Empty reply from OpenRouter');
    chatHistory.push({ role: 'assistant', content: a });
    return a;
}

async function ask(q) {
    q = q.trim(); if (!q) return;
    say(q, 'me'); $('q').value = '';
    await refreshAll().catch(() => {});
    const local = localAnswer(q);
    if (local) { say(local, 'bot'); return; }
    const wait = showTypingBubble();
    try { wait.textContent = await askAI(q); }
    catch (e) { if (chatHistory.length && chatHistory.at(-1).role === 'user') chatHistory.pop(); wait.textContent = 'OpenRouter error: ' + e.message; }
}

/* ============ BOOTSTRAP ============ */
window.addEventListener('DOMContentLoaded', () => {
    $('send').onclick = () => ask($('q').value);
    $('q').addEventListener('keydown', e => { if (e.key === 'Enter') ask($('q').value); });
    $('keyInput').addEventListener('keydown', e => { if (e.key === 'Enter') saveKeyModal(); });
    document.querySelectorAll('.chip').forEach(c => c.onclick = () => ask(c.dataset.q));

    initThemeSwitcher(); initSpotlightCards(); startLiveClock(); updateKeyBadge(); initSectionNavigation(); goToSection(0);
    initMqtt(); refreshAll(); initRobot();
    try { initBackgroundProductStage(); } catch (e) { console.warn('3D product fallback:', e); }
    say('Hi! I\'m Bio Vault AI 🤖 Tap 🔑 to add your OpenRouter API key, or ask me about templates & the result sheet.', 'bot');
    setInterval(refreshAll, 12000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll(); });
});


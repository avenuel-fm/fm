/* hvacZone.js - 공조존: 공조기 번호 ↔ 공조실, 외벽에만 붙는 면 구역 (결정 426)
   구역은 floor_zones 에 { category:'hvac', ahu:'5F #23', color } 로, 공조실이 맡은 번호는 매장 대장 items[].ahus 에 저장 */

var HVAC_COLORS = ['#1F8AA5', '#E5352B', '#7A3FA8', '#E6B800', '#D94FD0', '#7A5560', '#2E8B57', '#2563EB'];
var hvacRoomShown = null;   // 공조실을 눌러 켠 번호 목록 (창을 닫으면 null)
var hvacEditAhus = [];      // 수정 창에서 고치는 중인 번호

function hvacName(ahu) { return ahu + ' 공조기'; }
function hvacZonesOf(code) { return getFloorZones(code).filter(z => z.category === 'hvac' && z.points && z.points.length >= 3); }
function hvacColorOf(ahu) {
    for (const f of FLOORS) { const z = hvacZonesOf(f.code).find(z => z.ahu === ahu); if (z) return z.color; }
    return null;
}
function hvacNextColor(code) {
    const used = new Set(hvacZonesOf(code).map(z => z.color));
    return HVAC_COLORS.find(c => !used.has(c)) || HVAC_COLORS[used.size % HVAC_COLORS.length];
}
function hvacKey(floor, no) {
    const n = String(no || '').replace(/[#\s]|공조기/g, '').slice(0, 6);
    return n ? `${floor} #${n}` : '';
}
// 공조실에 등록된 번호 → 방 이름 (모든 층)
function hvacRegistered() {
    const out = new Map();
    FLOORS.forEach(f => Object.values(getStoreBook(f.code).items).forEach(it => (it.ahus || []).forEach(a => out.set(a, StoreBook.show(it.name)))));
    return out;
}
function isAhuRoom(store) {
    if (!store || store.type !== 'utility') return false;
    const kind = utilKindOf(store);
    return kind === '공조실' || (!kind && /공조실/.test(store.name || ''));
}
function hvacRoomAhus(store) {
    const it = store && store.bookId && getStoreBook(FLOORS[currentFloorIdx].code).items[store.bookId];
    return (it && it.ahus) || [];
}

// ---------- 그리기 ----------
function hvacRender(code) {
    const svgEl = mapContainer.querySelector('svg');
    if (!svgEl) return;
    const layer = ensureSvgLayer(svgEl, 'hvac-zones-layer');
    layer.textContent = '';
    const mk = (parent, tag, attrs) => { const e = document.createElementNS(NS_SVG, tag); Object.keys(attrs).forEach(k => e.setAttribute(k, attrs[k])); parent.appendChild(e); return e; };
    hvacZonesOf(code).forEach(z => {
        const g = mk(layer, 'g', { class: 'hvac-zone', 'data-zone-id': z.id, 'data-ahu': z.ahu });
        mk(g, 'polygon', { points: z.points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '), fill: z.color, 'fill-opacity': '0.5', stroke: z.color, 'stroke-width': '2', 'stroke-linejoin': 'round' });
        const at = z.labelPos || { x: z.points.reduce((s, p) => s + p.x, 0) / z.points.length, y: z.points.reduce((s, p) => s + p.y, 0) / z.points.length };
        const lbl = mk(g, 'g', { class: 'hvac-label', transform: `translate(${at.x.toFixed(1)},${at.y.toFixed(1)})` });
        const text = hvacName(z.ahu), w = text.length * 10 + 16;
        mk(lbl, 'rect', { x: -w / 2, y: -11, width: w, height: 22, rx: 4, fill: '#fff', stroke: z.color, 'stroke-width': '2' });
        mk(lbl, 'text', { y: 4, 'text-anchor': 'middle', 'font-size': '11', 'font-weight': '700', fill: '#18202B' }).textContent = text;
        // 번호 고치기·삭제: 공조존을 그리는 중에 이름표를 누름 (면은 눌리지 않아 겹쳐 그리기 가능)
        lbl.onpointerdown = e => e.stopPropagation();
        lbl.onclick = e => {
            e.stopPropagation();
            if (!isZoneDrawingMode || currentZoneCategory !== 'hvac' || drawingZonePoints.length || mapStore.readOnly()) return;
            if (isLayerLocked('hvac')) return warnLayerLocked();
            openHvacDialog(z);
        };
    });
    bringZoneLayersToFront();
    hvacSync();
}
// 보이는 때: 레이어 체크 · 공조존 그리는 중 · 그 번호의 공조실을 누른 동안
function hvacSync() {
    const drawing = typeof isZoneDrawingMode !== 'undefined' && isZoneDrawingMode && currentZoneCategory === 'hvac';
    document.body.classList.toggle('zone-cat-hvac', drawing);
    mapContainer.querySelectorAll('#hvac-zones-layer .hvac-zone').forEach(g => {
        const on = drawing || zoneFilterState.hvac || (hvacRoomShown && hvacRoomShown.includes(g.getAttribute('data-ahu')));
        g.style.display = on ? 'inline' : 'none';
    });
}
function hvacShow(ahus) { hvacRoomShown = ahus && ahus.length ? ahus : null; hvacSync(); }

// 자석·따라가기는 외벽에만: 그린 외벽(닫힌 고리·열린 줄), 없으면 업체 건물 외곽선
function hvacWallOutlines() {
    const c = wallChains(wallFloorCode());
    const out = c.rings.map((pts, i) => ({ key: 'r:' + i, pts, closed: true })).concat(c.open.map((pts, i) => ({ key: 'o:' + i, pts, closed: false })));
    return out.length ? out : wallVendorOutlines().filter(o => o.key.classList.contains('building-exterior-wall'));
}

// ---------- 번호 정하기 창 ----------
function hvacFloorSelect(id, value) {
    return `<select id="${id}" aria-label="공조기 층">${FLOORS.map(f => `<option${f.code === value ? ' selected' : ''}>${f.code}</option>`).join('')}</select>`;
}
function closeHvacDialog() { document.querySelectorAll('#hvac-dialog, .hvac-pending').forEach(e => e.remove()); }
// zone = 고치기, points = 방금 그린 새 면 목록
function openHvacDialog(zone, rings) {
    closeHvacDialog();
    const code = FLOORS[currentFloorIdx].code;
    const [fl, no] = zone ? zone.ahu.split(' #') : [code, ''];
    let color = zone ? zone.color : hvacNextColor(code), picked = !!zone;
    const reg = [...hvacRegistered()];
    const wrap = document.createElement('div');
    wrap.id = 'hvac-dialog';
    wrap.innerHTML = `<div class="symbol-place-dialog" role="dialog" aria-label="공조존">
        <div class="spd-title">몇 번 공조기입니까?</div>
        <div class="hvac-row">${hvacFloorSelect('hvac-floor', fl)}<span>#</span><input id="hvac-no" type="text" inputmode="numeric" maxlength="6" autocomplete="off" aria-label="공조기 번호"><span>공조기</span></div>
        ${reg.length ? `<div class="spd-hint">공조실에 등록된 공조기</div><div class="hvac-row">${reg.map(([a, room]) => `<button type="button" class="hvac-chip" data-ahu="${escapeHtml(a)}">${escapeHtml(a)} (${escapeHtml(room)})</button>`).join('')}</div>` : ''}
        <div class="hvac-row" aria-label="색">${HVAC_COLORS.map(c => `<button type="button" class="hvac-color" data-color="${c}" style="background:${c}" aria-label="색 ${c}"></button>`).join('')}</div>
        <div class="spd-btns"><button type="button" class="spd-ok" id="hvac-ok">저장</button>${zone ? '<button type="button" class="spd-del" id="hvac-del">삭제</button>' : ''}<button type="button" id="hvac-cancel">취소</button></div>
    </div>`;
    document.body.appendChild(wrap);
    const layer = mapContainer.querySelector('#hvac-zones-layer');
    const pending = (rings || []).map(r => {   // 번호를 묻는 동안 방금 그린 면을 보여 줌
        const e = document.createElementNS(NS_SVG, 'polygon');
        e.setAttribute('class', 'hvac-pending'); e.setAttribute('points', r.map(p => `${p.x},${p.y}`).join(' ')); e.setAttribute('fill-opacity', '0.5');
        return layer.appendChild(e);
    });
    const floorEl = wrap.querySelector('#hvac-floor'), noEl = wrap.querySelector('#hvac-no');
    noEl.value = no || '';
    const paint = () => {
        wrap.querySelectorAll('.hvac-color').forEach(b => b.classList.toggle('on', b.dataset.color === color));
        pending.forEach(e => { e.setAttribute('fill', color); e.setAttribute('stroke', color); });
    };
    const follow = () => { const c = !picked && hvacColorOf(hvacKey(floorEl.value, noEl.value)); if (c) { color = c; paint(); } };   // 같은 번호는 같은 색
    noEl.oninput = floorEl.onchange = follow;
    wrap.querySelectorAll('.hvac-chip').forEach(b => b.onclick = () => { const [f, n] = b.dataset.ahu.split(' #'); floorEl.value = f; noEl.value = n; follow(); });
    wrap.querySelectorAll('.hvac-color').forEach(b => b.onclick = () => { color = b.dataset.color; picked = true; paint(); });
    paint();
    const done = (list, msg) => { saveFloorZones(code, list); closeHvacDialog(); renderFloorZones(code); showToast(msg, 1500); };
    const ok = () => {
        const ahu = hvacKey(floorEl.value, noEl.value);
        if (!ahu) { noEl.focus(); return showToast('공조기 번호를 적어 주세요.', 1500); }
        pushUndoState(zone ? '공조존 수정' : '공조존 추가');
        let list = getFloorZones(code);
        const patch = { ahu, color, name: hvacName(ahu) };
        if (zone) list = list.map(z => z.id === zone.id ? Object.assign({}, z, patch) : z);
        else rings.forEach((points, i) => list.push(Object.assign({ id: `zone_${Date.now()}_${i}`, category: 'hvac', geometry: 'polygon', points, createdAt: Date.now() }, patch)));
        done(list, `${hvacName(ahu)} 공조존을 저장했습니다.`);
    };
    wrap.querySelector('#hvac-ok').onclick = ok;
    wrap.querySelector('#hvac-cancel').onclick = closeHvacDialog;
    const del = wrap.querySelector('#hvac-del');
    if (del) del.onclick = () => { pushUndoState('공조존 삭제'); done(getFloorZones(code).filter(z => z.id !== zone.id), '공조존을 지웠습니다. (되돌리기 가능)'); };
    wrap.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && e.target === noEl) { e.preventDefault(); ok(); } else if (e.key === 'Escape') closeHvacDialog(); });
    noEl.focus();
}
// finishDrawingZone 에서: 외벽 안으로 자른 뒤 번호를 물음
function hvacFinish(points) {
    let rings = [points];
    try { rings = clipRingsToWall([points.map(p => [p.x, p.y])], 0).map(r => r.map(q => ({ x: Math.round(q[0] * 10) / 10, y: Math.round(q[1] * 10) / 10 }))); }
    catch (err) { console.warn('외벽 자르기 실패, 그린 그대로', err); }
    continueZoneDrawing();
    if (!rings.length) return showToast('그린 구역이 모두 외벽 밖입니다.', 2000);
    openHvacDialog(null, rings);
}

// ---------- 공조실 수정 창의 「공조기 번호」 ----------
function hvacFormOn() {
    return currentEditType === 'utility' && !!activeSelectedStore?.bookId
        && (document.querySelector('input[name="util-type-opt"]:checked')?.value === '공조실'
            || (!document.querySelector('input[name="util-type-opt"]:checked') && /공조실/.test(editNameInput?.value || '')));
}
function hvacFormSync() {
    const box = document.getElementById('hvac-ahu-group');
    if (box) box.hidden = !hvacFormOn();
}
function hvacFormChips() {
    const list = document.getElementById('hvac-ahu-list');
    list.innerHTML = hvacEditAhus.map((a, i) => `<span class="hvac-chip"><i style="background:${hvacColorOf(a) || '#cbd5e1'}"></i>${escapeHtml(hvacName(a))}<button type="button" data-i="${i}" aria-label="${escapeHtml(a)} 빼기">×</button></span>`).join('');
    list.querySelectorAll('button').forEach(b => b.onclick = () => { hvacEditAhus.splice(+b.dataset.i, 1); hvacFormChips(); });
}
function hvacFormOpen(store) {
    hvacEditAhus = [...hvacRoomAhus(store)];
    document.getElementById('hvac-ahu-floor').outerHTML = hvacFloorSelect('hvac-ahu-floor', FLOORS[currentFloorIdx].code);
    document.getElementById('hvac-ahu-no').value = '';
    hvacFormChips();
    hvacFormSync();
}
function hvacFormAdd() {
    const no = document.getElementById('hvac-ahu-no');
    const ahu = hvacKey(document.getElementById('hvac-ahu-floor').value, no.value);
    if (!ahu) return;
    if (!hvacEditAhus.includes(ahu)) hvacEditAhus.push(ahu);
    no.value = '';
    hvacFormChips();
}

// ---------- 공조실 현황 창 ----------
function hvacStatusSync(store, btn) {
    const room = isAhuRoom(store), ahus = room ? hvacRoomAhus(store) : [];
    let line = document.getElementById('status-hvac-line');
    if (!line) {
        line = document.createElement('div');
        line.id = 'status-hvac-line';
        document.getElementById('status-facility-table').before(line);
    }
    line.hidden = !room;
    if (room) {
        const here = new Set(hvacZonesOf(FLOORS[currentFloorIdx].code).map(z => z.ahu));
        const notes = ahus.filter(a => !here.has(a)).map(a => {
            const on = FLOORS.filter(f => hvacZonesOf(f.code).some(z => z.ahu === a)).map(f => f.code);
            return `${a} 공조존은 ${on.length ? on.join('·') + '에 있음' : '아직 안 그림'}`;
        });
        line.textContent = ahus.length ? `담당 공조기: ${ahus.join(' · ')}${notes.length ? ' (' + notes.join(', ') + ')' : ''}` : '「수정하기」에서 공조기 번호를 넣어 주세요.';
    }
    btn.textContent = room ? '공조존' : '매장 연결선';
    btn.setAttribute('aria-pressed', room && ahus.length ? 'true' : 'false');
    hvacShow(ahus);
}
function hvacToggle(store) {
    const ahus = hvacRoomAhus(store);
    if (!ahus.length) return showToast('「수정하기」에서 공조기 번호를 먼저 넣어 주세요.', 1800);
    hvacShow(hvacRoomShown ? null : ahus);
    document.getElementById('btn-status-connect-util')?.setAttribute('aria-pressed', hvacRoomShown ? 'true' : 'false');
}

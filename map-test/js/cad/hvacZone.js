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
function hvacPolyArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
    return Math.abs(a) / 2;
}
function hvacRender(code) {
    const svgEl = mapContainer.querySelector('svg');
    if (!svgEl) return;
    const layer = ensureSvgLayer(svgEl, 'hvac-zones-layer');
    layer.textContent = '';
    const mk = (parent, tag, attrs) => { const e = document.createElementNS(NS_SVG, tag); Object.keys(attrs).forEach(k => e.setAttribute(k, attrs[k])); parent.appendChild(e); return e; };
    const zones = hvacZonesOf(code);
    // 같은 공조기 번호(ahu)에 면이 여러 개이면, 일반 보기에서는 대표 1개(이름표 위치를 직접 옮긴 면 우선, 없으면 가장 넓은 면)만 이름표 표시
    const primaryByAhu = new Map();
    zones.forEach(z => {
        const prev = primaryByAhu.get(z.ahu);
        const area = hvacPolyArea(z.points);
        if (!prev || (z.labelPos && !prev.labelPos) || (!!z.labelPos === !!prev.labelPos && area > prev.area)) {
            primaryByAhu.set(z.ahu, { id: z.id, labelPos: !!z.labelPos, area });
        }
    });
    // 1단계: 모든 공조존 면(polygon)을 먼저 그림 (면이 다른 이름표를 덮지 않게)
    zones.forEach(z => {
        const g = mk(layer, 'g', { class: 'hvac-zone', 'data-zone-id': z.id, 'data-ahu': z.ahu });
        const ring = hvacClockwise(z.points);   // 점선이 시계방향으로 흐르게
        mk(g, 'polygon', { points: ring.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '), fill: z.color, 'fill-opacity': '0.5', stroke: z.color, 'stroke-width': '2', 'stroke-linejoin': 'round' });
    });
    // 2단계: 모든 이름표(label)를 면 위쪽 별도 그룹에 그림 + 서로 겹치지 않게 자동 밀어냄
    const lblLayer = mk(layer, 'g', { class: 'hvac-labels-layer' });
    const placed = [];
    const overlaps = (x, y, w, h) => placed.some(r => Math.abs(x - r.x) < (w + r.w) / 2 + 8 && Math.abs(y - r.y) < (h + r.h) / 2 + 8);
    zones.forEach(z => {
        const isPrimary = primaryByAhu.get(z.ahu)?.id === z.id;
        const text = hvacName(z.ahu), w = text.length * 30 + 48, h = 66;   // 이름표는 처음의 3배 (결정 432)
        let at = z.labelPos ? { x: z.labelPos.x, y: z.labelPos.y } : { x: z.points.reduce((s, p) => s + p.x, 0) / z.points.length, y: z.points.reduce((s, p) => s + p.y, 0) / z.points.length };
        if (!z.labelPos && overlaps(at.x, at.y, w, h)) {
            for (let k = 1; k <= 12; k++) {
                if (!overlaps(at.x, at.y + k * 74, w, h)) { at = { x: at.x, y: at.y + k * 74 }; break; }
                if (!overlaps(at.x, at.y - k * 74, w, h)) { at = { x: at.x, y: at.y - k * 74 }; break; }
            }
        }
        if (isPrimary) placed.push({ x: at.x, y: at.y, w, h });
        const lbl = mk(lblLayer, 'g', { class: 'hvac-label', 'data-zone-id': z.id, 'data-ahu': z.ahu, 'data-primary': isPrimary ? '1' : '0', transform: `translate(${at.x.toFixed(1)},${at.y.toFixed(1)})` });
        mk(lbl, 'rect', { x: -w / 2, y: -33, width: w, height: h, rx: 12, fill: '#fff', stroke: z.color, 'stroke-width': '5' });
        mk(lbl, 'text', { y: 12, 'text-anchor': 'middle', 'font-size': '33', 'font-weight': '700', fill: '#18202B' }).textContent = text;
        // 끌면 옮김 · 공조존을 그리는 중에 누르면 번호·모양 고치기 (면은 눌리지 않아 겹쳐 그리기 가능)
        lbl.onclick = e => e.stopPropagation();
        lbl.onpointerdown = e => {
            const drawing = isZoneDrawingMode && currentZoneCategory === 'hvac';
            let to = null;
            mapDrag(e, lbl, (d) => {
                if (mapStore.readOnly() || isLayerLocked('hvac') || (typeof isMobileMapView === 'function' && isMobileMapView())) return;
                to = { x: Math.round((at.x + d.x) * 10) / 10, y: Math.round((at.y + d.y) * 10) / 10 };
                lbl.setAttribute('transform', `translate(${to.x},${to.y})`);
            }, moved => {
                if (typeof isMobileMapView === 'function' && isMobileMapView()) return;
                if (moved) {
                    if (!to) return warnLayerLocked();
                    pushUndoState('공조존 이름표 이동');
                    saveFloorZones(code, getFloorZones(code).map(q => q.id === z.id ? Object.assign({}, q, { labelPos: to }) : q));
                    return hvacRender(code);
                }
                if (!drawing || drawingZonePoints.length || mapStore.readOnly()) return;
                if (isLayerLocked('hvac')) return warnLayerLocked();
                openHvacDialog(z);
            });
        };
    });
    bringZoneLayersToFront();
    hvacSync();
    hvacHandles();
}
// 화면 y 가 아래로 늘어나므로 신발끈 값이 +면 시계방향
function hvacClockwise(pts) {
    const a = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0);
    return a >= 0 ? pts : pts.slice().reverse();
}
// 지도 위의 것 끌기: 지도 밀기를 막고, 3px 넘게 움직이면 끌기
function mapDrag(e, el, onMove, onEnd) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();   // 뒤따르는 mousedown(지도 밀기)도 안 생김
    const m = mapContainer.querySelector('svg').getScreenCTM().inverse();
    const at = ev => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m);
    const s = at(e);
    let moved = false;
    const move = ev => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        moved = true;
        const p = at(ev);
        onMove({ x: p.x - s.x, y: p.y - s.y }, p, ev);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); onEnd(moved); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
}
// 보이는 때: 레이어 체크 · 공조존 그리는 중 · 그 번호의 공조실을 누른 동안
function hvacSync() {
    const inZoneEdit = typeof isZoneDrawingMode !== 'undefined' && isZoneDrawingMode;
    const inEdgeFix = typeof edgeFixState !== 'undefined' && !!edgeFixState;
    const drawing = inZoneEdit && currentZoneCategory === 'hvac';
    document.body.classList.toggle('zone-cat-hvac', drawing);
    const isOn = ahu => {
        if (inEdgeFix) return false;   // 도형·외벽 맞춤 정리 중에는 공조존 비활성화
        if (inZoneEdit) return drawing;   // 구역 추가/편집 중에는 공조존 선택 시에만 표시
        return zoneFilterState.hvac || (hvacRoomShown && hvacRoomShown.includes(ahu));
    };
    mapContainer.querySelectorAll('#hvac-zones-layer .hvac-zone').forEach(g => {
        g.style.display = isOn(g.getAttribute('data-ahu')) ? 'inline' : 'none';
    });
    mapContainer.querySelectorAll('#hvac-zones-layer .hvac-label').forEach(lbl => {
        const on = isOn(lbl.getAttribute('data-ahu')) && (drawing || lbl.getAttribute('data-primary') === '1');
        lbl.style.display = on ? 'inline' : 'none';
    });
    if (!drawing && hvacEditId) hvacEditStop();
    hvacLegend();
}
function hvacShow(ahus) { hvacRoomShown = ahus && ahus.length ? ahus : null; hvacSync(); }

// 자석·따라가기는 외벽에만: 그린 외벽(닫힌 고리·열린 줄), 없으면 업체 건물 외곽선
function hvacWallOutlines() {
    const c = wallChains(wallFloorCode());
    const out = c.rings.map((pts, i) => ({ key: 'r:' + i, pts, closed: true })).concat(c.open.map((pts, i) => ({ key: 'o:' + i, pts, closed: false })));
    return out.length ? out : wallVendorOutlines().filter(o => o.key.classList.contains('building-exterior-wall'));
}

// 그릴 때 자석: 외벽과 이미 그린 공조존 (except: 고치는 중인 존)
function hvacSnapOutlines(except) {
    return hvacWallOutlines().concat(hvacZonesOf(wallFloorCode()).filter(z => z.id !== except).map(z => ({ key: 'z:' + z.id, pts: z.points, closed: true })));
}
// 두 점이 같은 테두리 위면 그 테두리를 따라감 (서로 다른 테두리에 붙었어도 둘 다 지나는 것을 찾음)
function hvacTrace(a, b) {
    if (!a || !b) return [];
    if (a.key === b.key) return wallTraceBetween(a, b);
    for (const o of hvacSnapOutlines()) {
        const pa = wallPosOn(o, a, 0.5), pb = pa === null ? null : wallPosOn(o, b, 0.5);
        if (pb === null) continue;
        const on = pos => ({ key: o.key, pts: o.pts, closed: o.closed, pos });
        return wallTraceBetween(Object.assign({}, a, on(pa)), Object.assign({}, b, on(pb)));
    }
    return [];
}

// ---------- 모양 고치기: 꼭짓점 끌기 · 변을 끌면 새 꼭짓점 · 두 번 누르면 꼭짓점 삭제 ----------
var hvacEditId = null;
function hvacEditStart(id) {
    hvacEditId = id;
    hvacHandles();
    updateZoneGuideUI();
    showToast('점을 끌어 고치고, 선을 끌면 점이 생깁니다. 두 번 누르면 점 삭제 · ESC: 끝', 3000);
}
function hvacEditStop() {
    hvacEditId = null;
    mapContainer.querySelector('#hvac-edit-handles')?.remove();
    updateZoneGuideUI();
}
function hvacHandles() {
    const svgEl = mapContainer.querySelector('svg');
    svgEl?.querySelector('#hvac-edit-handles')?.remove();
    const code = wallFloorCode(), z = hvacEditId && hvacZonesOf(code).find(q => q.id === hvacEditId);
    if (!svgEl || !z) return;
    const k = 1 / (typeof scale !== 'undefined' && scale ? scale : 1);
    const g = svgEl.appendChild(document.createElementNS(NS_SVG, 'g'));
    g.id = 'hvac-edit-handles';
    const mk = (tag, at) => { const e = g.appendChild(document.createElementNS(NS_SVG, tag)); Object.keys(at).forEach(n => e.setAttribute(n, at[n])); e.onclick = ev => ev.stopPropagation(); return e; };
    const save = pts => {
        pushUndoState('공조존 모양 수정');
        saveFloorZones(code, getFloorZones(code).map(q => q.id === z.id ? Object.assign({}, q, { points: pts }) : q));
        hvacRender(code);
    };
    // 꼭짓점 i 를 끄는 동안: 양옆의 따라간 점(t)은 없애고 곧게 잇고, 외벽·다른 존에 자석
    const drag = (e, src, i) => {
        const pts = src.map(p => Object.assign({}, p));
        const n = pts.length, drop = new Set();
        [-1, 1].forEach(dir => { for (let j = (i + dir + n) % n; j !== i && pts[j].t; j = (j + dir + n) % n) drop.add(j); });
        const me = { x: pts[i].x, y: pts[i].y };
        const list = pts.filter((p, j) => !drop.has(j)), at = i - [...drop].filter(j => j < i).length;
        const poly = svgEl.querySelector(`#hvac-zones-layer .hvac-zone[data-zone-id="${z.id}"] polygon`);
        mapDrag(e, g, (d, p, ev) => {
            const snap = ev.shiftKey ? null : wallSnap(me.x + d.x, me.y + d.y, hvacSnapOutlines(z.id));
            list[at] = { x: Math.round((snap ? snap.x : me.x + d.x) * 10) / 10, y: Math.round((snap ? snap.y : me.y + d.y) * 10) / 10 };
            poly.setAttribute('points', list.map(q => `${q.x},${q.y}`).join(' '));
            const h = g.querySelector(`[data-vertex="${i}"]`);
            if (h) { h.setAttribute('cx', list[at].x); h.setAttribute('cy', list[at].y); }
        }, moved => { if (moved && list.length >= 3) save(list); else hvacRender(code); });
    };
    const P = z.points;
    P.forEach((a, i) => {
        const b = P[(i + 1) % P.length];
        const ln = mk('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: 'transparent', 'stroke-width': 10 * k, 'data-edge': i });
        ln.style.cursor = 'copy';
        ln.onpointerdown = e => {
            const c = new DOMPoint(e.clientX, e.clientY).matrixTransform(svgEl.getScreenCTM().inverse()), q = projectPointToSegment({ x: c.x, y: c.y }, a, b);
            const cur = P.slice();
            cur.splice(i + 1, 0, { x: q.x, y: q.y });
            drag(e, cur, i + 1);
        };
    });
    P.forEach((p, i) => {
        if (p.t) return;
        const h = mk('circle', { cx: p.x, cy: p.y, r: 7 * k, fill: '#fff', stroke: '#2563eb', 'stroke-width': 2.5 * k, 'data-vertex': i });
        h.style.cursor = 'move';
        let last = 0;
        h.onpointerdown = e => {
            const now = Date.now();
            if (now - (h._last || 0) < 350 && P.length > 3) { e.stopPropagation(); e.preventDefault(); return save(P.filter((q, j) => j !== i)); }
            h._last = now;
            drag(e, P, i);
        };
        h.ondblclick = e => e.stopPropagation();
    });
}

// ---------- 전체 보기 · 색 안내표 · 공조기 목록 엑셀 ----------
function hvacToggleAll(on) {
    zoneFilterState.hvac = on === undefined ? !zoneFilterState.hvac : on;
    const chk = document.getElementById('chk-zone-filter-hvac');
    if (chk) chk.checked = zoneFilterState.hvac;
    hvacSync();
}
// 모든 층의 번호: [층, 번호, 공조실, 공조존 그린 층]
function hvacRows() {
    const rooms = new Map();
    FLOORS.forEach(f => Object.values(getStoreBook(f.code).items).forEach(it => (it.ahus || []).forEach(a => rooms.set(a, (rooms.get(a) || []).concat(StoreBook.show(it.name))))));
    const drawn = new Map();
    FLOORS.forEach(f => new Set(hvacZonesOf(f.code).map(z => z.ahu)).forEach(a => drawn.set(a, (drawn.get(a) || []).concat(f.code))));
    return [...new Set([...rooms.keys(), ...drawn.keys()])].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })).map(a => {
        const [floor, no] = a.split(' #');
        return [floor, '#' + no, (rooms.get(a) || []).join(', '), (drawn.get(a) || []).join(', ')];
    });
}
function hvacLegend() {
    const btn = document.getElementById('btn-map-hvac');
    btn?.classList.toggle('active-panel-btn', !!zoneFilterState.hvac);
    btn?.setAttribute('aria-pressed', zoneFilterState.hvac ? 'true' : 'false');
    let box = document.getElementById('hvac-legend');
    if (!zoneFilterState.hvac || (typeof isZoneDrawingMode !== 'undefined' && isZoneDrawingMode) || (typeof edgeFixState !== 'undefined' && !!edgeFixState) || (typeof isDesktopMapView === 'function' && !isDesktopMapView())) return box?.remove();
    if (!box) {
        box = document.createElement('div');
        box.id = 'hvac-legend';
        document.getElementById('viewport').appendChild(box);
        ['mousedown', 'click', 'wheel', 'touchstart', 'dblclick'].forEach(t => box.addEventListener(t, e => e.stopPropagation()));
    }
    const rooms = new Map(hvacRows().map(r => [`${r[0]} ${r[1]}`, r[2]]));
    const here = new Map(hvacZonesOf(wallFloorCode()).map(z => [z.ahu, z.color]));
    const list = [...here].sort((a, b) => a[0].localeCompare(b[0], 'ko', { numeric: true }));
    box.innerHTML = `<div class="hvl-title">${escapeHtml(wallFloorCode())} 공조존</div>
        ${list.length ? `<table><tr><th>색</th><th>공조기</th><th>공조실</th></tr>${list.map(([a, c]) => `<tr><td><i style="background:${c}"></i></td><td>${escapeHtml(a)}</td><td>${escapeHtml(rooms.get(a) || '-')}</td></tr>`).join('')}</table>` : '<div class="hvl-none">이 층에 그린 공조존이 없습니다.</div>'}
        <button type="button" class="btn-sm" onclick="downloadHvacExcel()">공조기 목록 엑셀</button>`;
}
async function downloadHvacExcel() {
    try {
        const rows = hvacRows();
        if (!rows.length) return showToast('등록하거나 그린 공조기가 아직 없습니다.', 1800);
        await loadXlsx();
        const ws = XLSX.utils.aoa_to_sheet([['공조기 층', '번호', '공조실', '공조존 그린 층']].concat(rows.map(r => [r[0], r[1], r[2] || '(등록 안 됨)', r[3] || '(안 그림)'])));
        ws['!cols'] = [{ wch: 10 }, { wch: 8 }, { wch: 28 }, { wch: 16 }];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, '공조기');
        XLSX.writeFile(wb, `${currentBuilding.name} 공조기.xlsx`);
    } catch (e) {
        showToast(e && e.message ? e.message : '엑셀을 만들지 못했습니다.', 2600);
    }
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
        ${reg.length ? `<div class="spd-hint">공조실에 등록된 공조기</div><div class="hvac-row hvac-chip-list">${reg.map(([a, room]) => `<button type="button" class="hvac-chip" data-ahu="${escapeHtml(a)}">${escapeHtml(a)} (${escapeHtml(room)})</button>`).join('')}</div>` : ''}
        <div class="hvac-row" aria-label="색">${HVAC_COLORS.map(c => `<button type="button" class="hvac-color" data-color="${c}" style="background:${c}" aria-label="색 ${c}"></button>`).join('')}</div>
        <div class="spd-btns"><button type="button" class="spd-ok" id="hvac-ok">저장</button>${zone ? '<button type="button" class="spd-del" id="hvac-del">삭제</button><button type="button" id="hvac-shape">모양 고치기</button>' : ''}<button type="button" id="hvac-cancel">취소</button></div>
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
    const shape = wrap.querySelector('#hvac-shape');
    if (shape) shape.onclick = () => { closeHvacDialog(); hvacEditStart(zone.id); };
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
    const av = isAvRoom(store), zones = av ? alarmRoomZones(store) : [];
    let line = document.getElementById('status-hvac-line');
    if (!line) {
        line = document.createElement('div');
        line.id = 'status-hvac-line';
        document.getElementById('status-facility-table').before(line);
    }
    line.hidden = !room && !av;
    if (av) line.textContent = zones.length ? `담당 알람밸브 영역: ${zones.map(z => z.name).join(' · ')}` : '「수정하기」에서 알람밸브 영역을 골라 주세요.';
    if (room) {
        const here = new Set(hvacZonesOf(FLOORS[currentFloorIdx].code).map(z => z.ahu));
        const notes = ahus.filter(a => !here.has(a)).map(a => {
            const on = FLOORS.filter(f => hvacZonesOf(f.code).some(z => z.ahu === a)).map(f => f.code);
            return `${a} 공조존은 ${on.length ? on.join('·') + '에 있음' : '아직 안 그림'}`;
        });
        line.textContent = ahus.length ? `담당 공조기: ${ahus.join(' · ')}${notes.length ? ' (' + notes.join(', ') + ')' : ''}` : '「수정하기」에서 공조기 번호를 넣어 주세요.';
    }
    btn.textContent = room ? '공조존' : av ? '알람밸브 영역' : '매장 연결선';
    btn.setAttribute('aria-pressed', (room && ahus.length) || zones.length ? 'true' : 'false');
    hvacShow(ahus);
    alarmShow(zones.map(z => z.id));
}
function hvacToggle(store) {
    const ahus = hvacRoomAhus(store);
    if (!ahus.length) return showToast('「수정하기」에서 공조기 번호를 먼저 넣어 주세요.', 1800);
    hvacShow(hvacRoomShown ? null : ahus);
    document.getElementById('btn-status-connect-util')?.setAttribute('aria-pressed', hvacRoomShown ? 'true' : 'false');
}

// ---------- AV실 ↔ 알람밸브 영역 (결정 542): 공조실 ↔ 공조기와 같은 방식, 같은 층만 ----------
var alarmShown = null;      // AV실을 눌러 켠 영역 id (창을 닫으면 null)
var alarmAllOn = false;     // 메인 AV존 버튼으로 이 층 AV구역 전체 활성화 상태
var alarmEditIds = [];      // 수정 창에서 고치는 중인 영역 id
function isAvRoom(store) {
    if (!store || store.type !== 'utility') return false;
    const kind = utilKindOf(store);
    return kind === 'AV' || (!kind && /AV/i.test(store.name || ''));
}
function alarmZonesOf(code) { return getFloorZones(code).filter(z => z.category === 'fire'); }
function alarmRoomZones(store) {
    const code = FLOORS[currentFloorIdx].code, it = store && store.bookId && getStoreBook(code).items[store.bookId];
    const ids = (it && it.alarms) || [];
    return alarmZonesOf(code).filter(z => ids.includes(z.id));   // 지운 영역은 저절로 빠짐
}
function alarmSyncAll() {
    const inZoneEdit = typeof isZoneDrawingMode !== 'undefined' && isZoneDrawingMode;
    const on = inZoneEdit ? (currentZoneCategory === 'fire') : !!(alarmAllOn || zoneFilterState.fire);
    const btn = document.getElementById('btn-map-av');
    btn?.classList.toggle('active-panel-btn', !!alarmAllOn);
    btn?.setAttribute('aria-pressed', alarmAllOn ? 'true' : 'false');
    mapContainer.querySelectorAll('#safety-zones-layer .safety-zone-item[data-zone-category="fire"]').forEach(g => {
        const byAv = !inZoneEdit && !!(alarmShown && alarmShown.includes(g.getAttribute('data-zone-id')));
        g.style.display = on || byAv ? 'inline' : 'none';
        const pass = !inZoneEdit && (byAv || alarmAllOn);
        const shape = g.querySelector('polygon, polyline');
        // AV실 또는 AV존 버튼으로 켠 영역의 면은 구역 그리기 중이 아닐 때 클릭 통과 → 아래 매장·AV실 바로 클릭 가능 (이름표 끌기는 유지)
        if (shape) shape.style.pointerEvents = pass ? 'none' : '';
    });
}
function alarmToggleAll(on) {
    alarmAllOn = on === undefined ? !alarmAllOn : !!on;
    zoneFilterState.fire = alarmAllOn;
    const chk = document.getElementById('chk-zone-filter-fire');
    if (chk) chk.checked = alarmAllOn;
    alarmSyncAll();
}
function alarmShow(ids) {
    alarmShown = ids && ids.length ? ids : null;
    alarmSyncAll();
}
function alarmToggle(store) {
    const zones = alarmRoomZones(store);
    if (!zones.length) return showToast('「수정하기」에서 알람밸브 영역을 먼저 골라 주세요.', 1800);
    alarmShow(alarmShown ? null : zones.map(z => z.id));
    document.getElementById('btn-status-connect-util')?.setAttribute('aria-pressed', alarmShown ? 'true' : 'false');
}
function alarmFormOn() {
    return currentEditType === 'utility' && !!activeSelectedStore?.bookId
        && (document.querySelector('input[name="util-type-opt"]:checked')?.value === 'AV'
            || (!document.querySelector('input[name="util-type-opt"]:checked') && /AV/i.test(editNameInput?.value || '')));
}
function alarmFormSync() {
    const box = document.getElementById('alarm-group');
    if (box) box.hidden = !alarmFormOn();
    alarmShow(alarmFormOn() ? [...alarmEditIds] : null);   // 수정 창에서 고른 영역이 지도에도 보임 → 이름표를 옮길 수 있음 (결정 546)
}
function alarmFormChips() {
    const zones = alarmZonesOf(FLOORS[currentFloorIdx].code), list = document.getElementById('alarm-list');
    list.innerHTML = alarmEditIds.map((id, i) => `<span class="hvac-chip"><i style="background:#dc2626"></i>${escapeHtml((zones.find(z => z.id === id) || {}).name || '')}<button type="button" data-i="${i}" aria-label="빼기">×</button></span>`).join('');
    list.querySelectorAll('button').forEach(b => b.onclick = () => { alarmEditIds.splice(+b.dataset.i, 1); alarmFormChips(); });
    const rest = zones.filter(z => !alarmEditIds.includes(z.id));
    document.getElementById('alarm-pick').innerHTML = rest.length ? '<option value="">영역 고르기</option>' + rest.map(z => `<option value="${escapeHtml(z.id)}">${escapeHtml(z.name)}</option>`).join('') : '<option value="">그린 알람밸브 영역이 없습니다</option>';
    alarmFormSync();
}
function alarmFormOpen(store) {
    alarmEditIds = alarmRoomZones(store).map(z => z.id);
    alarmFormChips();
    alarmFormSync();
}
function alarmFormAdd() {
    const id = document.getElementById('alarm-pick').value;
    if (id && !alarmEditIds.includes(id)) alarmEditIds.push(id);
    alarmFormChips();
}

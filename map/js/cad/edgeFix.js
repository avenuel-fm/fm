/* ==========================================================================
   edgeFix.js - 이미 그린 도형의 맞닿는 면 맞추기 (결정 438)
   좁은 틈·겹침(고른 값 이하)만. 매장은 두고 기능실을 맞춤, 매장끼리면 직접 그린 쪽.
   공조존은 공조존끼리만: 먼저 그린 존은 두고 나중 존을 맞춤 (결정 440). 층마다 미리보기 → 「이 층 적용」
   후방복도는 깎기 전 모양(base)을 옆 매장에 맞춤. 외벽에 닿는 점은 안 옮기고, 모양 차이 EDGE_THIN_TOL 안에서 점만 줄임 (결정 448)
   shortcut: 곡선이 있는 도형과 <polygon> 은 안 움직임(맞춰지는 상대는 됨) — 남는 곳이 나오면 그때 다룸
   ========================================================================== */
var EDGE_FIX_TOL = 8;
var EDGE_WALL_NEAR = 4, EDGE_THIN_TOL = 1;   // 외벽에서 이 안이면 외벽에 닿은 점 · 줄여도 되는 모양 차이
var edgeFixState = null;   // { list: [{ name, pts, d, el | zone, next }], at, undo: [{ el, d } | { zone, next }] }

// 외벽에 닿은 점인지 (외벽을 안 그린 층은 늘 아님)
function edgeFixOnWall() {
    const segs = [];
    wallZonesOf(wallFloorCode()).forEach(z => {
        const P = z.points;
        for (let i = 1; i < P.length; i++) segs.push([P[i - 1], P[i]]);
        if (z.geometry === 'polygon' && P.length >= 3) segs.push([P[P.length - 1], P[0]]);
    });
    return p => segs.some(([a, b]) => { const q = projectPointToSegment(p, a, b); return Math.hypot(p.x - q.x, p.y - q.y) <= EDGE_WALL_NEAR; });
}
// 외벽에 이어 닿은 점 묶음만 줄임 (묶음의 양 끝 점은 남김) → 줄어든 점 목록 또는 null
function edgeFixThin(pts, onWall) {
    const wall = pts.map(onWall), from = Math.max(0, wall.indexOf(false));   // 외벽 아닌 점에서 시작해 묶음이 안 끊기게
    const ring = pts.slice(from).concat(pts.slice(0, from)), on = wall.slice(from).concat(wall.slice(0, from));
    const out = [];
    for (let i = 0; i < ring.length;) {
        let j = i;
        while (on[i] && j + 1 < ring.length && on[j + 1]) j++;
        out.push(...(j > i ? wallSimplify(ring.slice(i, j + 1), EDGE_THIN_TOL) : [ring[i]]));
        i = j + 1;
    }
    return out.length >= 3 && out.length < pts.length ? out : null;
}

// pts 를 fixed(점 목록들)에 맞춤: 꼭짓점은 가까운 모서리(먼저)·변으로, 내 변 가까이 있는 상대 모서리는 점으로 넣음 → 바뀐 점 목록 또는 null
function edgeFixPoints(pts, fixed, tol, keep) {   // keep(p) 인 점은 안 옮김
    const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    let out = pts.map(p => {
        if (keep && keep(p)) return { x: p.x, y: p.y };
        let best = null, bd = tol;
        fixed.forEach(f => f.forEach(q => { const d = near(p, q); if (d <= bd) { bd = d; best = q; } }));
        if (!best) { bd = tol; fixed.forEach(f => f.forEach((a, i) => { const q = projectPointToSegment(p, a, f[(i + 1) % f.length]), d = near(p, q); if (d <= bd) { bd = d; best = q; } })); }
        return best ? { x: best.x, y: best.y } : { x: p.x, y: p.y };
    });
    const withCorners = [];
    out.forEach((a, i) => {
        const b = out[(i + 1) % out.length], L = near(a, b), add = [];
        fixed.forEach(f => f.forEach(q => {
            const s = projectPointToSegment(q, a, b), d = near(q, s);
            if (d > 0.05 && d <= tol && near(s, a) > tol && near(s, b) > tol) add.push({ x: q.x, y: q.y, t: near(s, a) / L });
        }));
        withCorners.push(a, ...add.sort((m, n) => m.t - n.t));
    });
    out = withCorners.map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));
    out = out.filter((p, i) => near(p, out[(i + out.length - 1) % out.length]) > 0.15);
    if (out.length < 3) return null;
    const ring = l => l.map(p => [p.x, p.y]), a0 = ringArea(ring(pts)), a1 = ringArea(ring(out));
    if (!a0 || Math.abs(a1 - a0) / a0 > 0.25) return null;   // 모양이 크게 바뀌면 손대지 않음
    const moved = out.some(p => pts.every((q, i) => near(p, projectPointToSegment(p, q, pts[(i + 1) % pts.length])) > 0.15));
    return moved ? out : null;
}

// 이 층에서 맞출 도형 목록. 순서: 원래 매장 → 그린 매장 → 원래 기능실 → 그린 기능실 (뒤의 것이 앞의 것에 맞춤)
function edgeFixPlan(tol) {
    const rank = s => (s.type === 'utility' ? 2 : 0) + (s.isCustom ? 1 : 0);
    const stores = currentStores.filter(s => s.polygonElement && !isCorridorEl(s.polygonElement) && !isImmutableStore(s.name))
        .sort((a, b) => rank(a) - rank(b));
    const done = [], list = [], onWall = edgeFixOnWall();
    const nearBy = (pts) => {
        const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs) - tol, x1 = Math.max(...xs) + tol, y0 = Math.min(...ys) - tol, y1 = Math.max(...ys) + tol;
        return done.filter(f => f.some((p, i) => { const q = f[(i + 1) % f.length]; return Math.max(p.x, q.x) >= x0 && Math.min(p.x, q.x) <= x1 && Math.max(p.y, q.y) >= y0 && Math.min(p.y, q.y) <= y1; }));
    };
    stores.forEach(s => {
        const el = s.polygonElement;
        let pts = shapePts(el);
        if (pts.length < 3) return;
        const movable = el.tagName.toLowerCase() === 'path' && !/[CcSsQqTtAa]/.test(el.getAttribute('d'));
        if (movable) {
            const fixed = nearBy(pts), snapped = fixed.length && edgeFixPoints(pts, fixed, tol, onWall);
            const next = edgeFixThin(snapped || pts, onWall) || snapped;
            if (next) { list.push({ name: StoreBook.show(s.name), el, pts, d: pointsToPathD(next) }); pts = next; }
        }
        done.push(pts);
    });
    const locked = k => typeof isLayerLocked === 'function' && isLayerLocked(k);
    if (!locked('corridor')) getCustomStores(wallFloorCode()).filter(c => c.kind === CORRIDOR_KIND && c.base).forEach(c => {
        const pts = parseSvgPathPoints(c.base);
        if (pts.length < 3) return;
        const fixed = nearBy(pts), snapped = fixed.length && edgeFixPoints(pts, fixed, tol, onWall);
        const next = edgeFixThin(snapped || pts, onWall) || snapped;
        if (next) list.push({ name: c.name, cor: c.id, pts, base: c.base, d: pointsToPathD(next) });
    });
    if (locked('hvac')) return list;
    const zones = [];
    hvacZonesOf(wallFloorCode()).forEach(z => {
        let pts = z.points;
        const next = zones.length && edgeFixPoints(pts, zones, tol);
        if (next) { list.push({ name: z.name, zone: z.id, pts, next, d: pointsToPathD(next) }); pts = next; }
        zones.push(pts);
    });
    return list;
}

function openEdgeFix() {
    if (mapStore.readOnly()) return;
    if (isDrawingMode) exitAddStoreMode();
    closeAllPopovers();
    edgeFixState = { list: [], at: -1, undo: null };
    hvacSync();   // 정리 중에는 공조존도 보임
    edgeFixRefresh();
}
function closeEdgeFix() {
    edgeFixState = null;
    document.getElementById('edge-fix-bar')?.remove();
    mapContainer.querySelector('#edge-fix-layer')?.remove();
    hvacSync();
}
function edgeFixRefresh(tol) {
    if (!edgeFixState) return;
    if (tol) EDGE_FIX_TOL = tol;
    edgeFixState.list = edgeFixPlan(EDGE_FIX_TOL);
    edgeFixState.at = -1;
    edgeFixDraw();
}
function edgeFixDraw() {
    const svgEl = mapContainer.querySelector('svg'), st = edgeFixState;
    svgEl.querySelector('#edge-fix-layer')?.remove();
    const g = svgEl.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'g'));
    g.id = 'edge-fix-layer';
    g.style.pointerEvents = 'none';
    st.list.forEach(it => {
        const p = g.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
        p.setAttribute('d', it.d);
        Object.entries({ fill: 'rgba(220,38,38,.18)', stroke: '#dc2626', 'stroke-width': '2', 'vector-effect': 'non-scaling-stroke' }).forEach(([n, v]) => p.setAttribute(n, v));
    });
    let bar = document.getElementById('edge-fix-bar');
    if (!bar) { bar = document.createElement('div'); bar.id = 'edge-fix-bar'; bar.className = 'drawing-guide-banner'; document.getElementById('viewport').appendChild(bar); }
    const n = st.list.length;
    bar.style.display = 'flex';
    bar.innerHTML = `<div class="guide-content" style="flex-wrap:wrap; gap:8px;"><strong>도형 맞춤 정리</strong>
        <span id="edge-fix-count">${n ? `이 층에서 맞출 도형 ${n}개 (빨간 표시)${st.at >= 0 ? ` · ${st.at + 1}번째 「${escapeHtml(st.list[st.at].name)}」` : ''}` : '이 층에서 맞출 도형이 없습니다'}</span>
        <label>맞출 틈·겹침 <select id="edge-fix-tol">${[4, 8, 16, 30].map(v => `<option value="${v}" ${v === EDGE_FIX_TOL ? 'selected' : ''}>${v}</option>`).join('')}</select> 이하</label></div>
        <div style="display:flex; gap:6px;">
        <button type="button" class="btn-guide-close" id="edge-fix-prev" ${n ? '' : 'disabled'}>◀ 이전</button>
        <button type="button" class="btn-guide-close" id="edge-fix-next" ${n ? '' : 'disabled'}>다음 ▶</button>
        <button type="button" class="btn-guide-finish" id="edge-fix-apply" ${n ? '' : 'disabled'}>이 층 적용</button>
        ${st.undo ? '<button type="button" class="btn-guide-close" id="edge-fix-undo">방금 적용 되돌리기</button>' : ''}
        <button type="button" class="btn-guide-close" id="edge-fix-close">닫기 (ESC)</button></div>`;
    const on = (id, fn) => { const e = bar.querySelector(id); if (e) e.onclick = fn; };
    bar.querySelector('#edge-fix-tol').onchange = e => edgeFixRefresh(+e.target.value);
    on('#edge-fix-prev', () => edgeFixStep(-1));
    on('#edge-fix-next', () => edgeFixStep(1));
    on('#edge-fix-apply', edgeFixApply);
    on('#edge-fix-undo', edgeFixRevert);
    on('#edge-fix-close', closeEdgeFix);
}
function edgeFixStep(dir) {
    const st = edgeFixState, n = st.list.length;
    st.at = st.at < 0 ? (dir > 0 ? 0 : n - 1) : (st.at + dir + n) % n;
    edgeFixDraw();
    const pts = st.list[st.at].pts;
    focusStoreAt(pts.reduce((a, p) => a + p.x, 0) / pts.length, pts.reduce((a, p) => a + p.y, 0) / pts.length);
}
// items: { el, d } 매장·기능실 도형 · { cor, d } 후방복도 깎기 전 모양 · { zone, next } 공조존 점
function edgeFixSet(items) {
    items.filter(u => u.el).forEach(u => {
        u.el.setAttribute('d', u.d);
        persistCustomShape(u.el);   // 직접 그린 도형은 자료에도 (원래 도면 도형은 저장 도면에 남음)
    });
    const cors = new Map(items.filter(u => u.cor !== undefined).map(u => [u.cor, u.d]));
    if (cors.size) saveCustomStores(wallFloorCode(), getCustomStores(wallFloorCode()).map(c => cors.has(c.id) ? Object.assign({}, c, { base: cors.get(c.id) }) : c));
    corridorRefit(true);   // 매장을 옮겼으면 후방복도도 다시 깎음
    const zones = new Map(items.filter(u => u.zone).map(u => [u.zone, u.next])), code = wallFloorCode();
    if (zones.size) { saveFloorZones(code, getFloorZones(code).map(z => zones.has(z.id) ? Object.assign({}, z, { points: zones.get(z.id) }) : z)); hvacRender(code); }
    syncSvgCache();
}
function edgeFixApply() {
    const st = edgeFixState;
    if (!st || !st.list.length || !confirm(`이 층의 도형 ${st.list.length}개를 맞춥니다. 적용할까요?`)) return;
    st.undo = st.list.map(it => it.el ? { el: it.el, d: it.el.getAttribute('d') } : it.cor !== undefined ? { cor: it.cor, d: it.base } : { zone: it.zone, next: it.pts });
    edgeFixSet(st.list);
    edgeFixRefresh();
    showToast(`도형 ${st.undo.length}개를 맞췄습니다.`, 2000);
}
function edgeFixRevert() {
    const st = edgeFixState;
    edgeFixSet(st.undo);
    st.undo = null;
    edgeFixRefresh();
}
window.addEventListener('keydown', e => { if (edgeFixState && e.key === 'Escape') { e.stopImmediatePropagation(); closeEdgeFix(); } }, true);

/* ==========================================================================
   edgeFix.js - 이미 그린 도형 정리 (결정 438·448·450). 층마다 미리보기 → 「이 층 적용」
   「도형 맞춤 정리」: 곧은 변의 점을 직선으로(거의 수직·수평은 정확히) → 좁은 틈 붙임 → 남은 겹친 곳은 가운데에서 나눔.
     한쪽이 대부분(절반 넘게) 안에 든 겹침은 안 나눔. 공조존은 공조존끼리(먼저 그린 존 고정).
   「외벽 맞춤 정리」: 외벽 가까운 점을 외벽선에 붙이고, 모양 차이 EDGE_THIN_TOL 안에서 점을 줄임.
   후방복도는 깎기 전 모양(base)을 고침. 잠긴 레이어는 안 건드림.
   shortcut: <polygon> 도형은 안 움직임(맞춰지는 상대는 됨) — 남는 곳이 나오면 그때 다룸
   ========================================================================== */
var EDGE_FIX_TOL = 8;
var EDGE_WALL_NEAR = 6, EDGE_THIN_TOL = 1, EDGE_STRAIGHT_TOL = 3;   // 외벽에 닿은 점 거리 · 외벽 점 줄이기 차이 · 직선으로 볼 어긋남
var edgeFixState = null;   // { list: [{ name, pts, d, el | zone, next }], at, undo: [{ el, d } | { zone, next }] }

// 외벽에 닿은 점이면 외벽선 위 가장 가까운 자리, 아니면 null (외벽을 안 그린 층은 늘 null)
function edgeFixOnWall() {
    const segs = [];
    wallZonesOf(wallFloorCode()).forEach(z => {
        const P = z.points;
        for (let i = 1; i < P.length; i++) segs.push([P[i - 1], P[i]]);
        if (z.geometry === 'polygon' && P.length >= 3) segs.push([P[P.length - 1], P[0]]);
    });
    return p => {
        let best = null, bd = EDGE_WALL_NEAR;
        segs.forEach(([a, b]) => { const q = projectPointToSegment(p, a, b), d = Math.hypot(p.x - q.x, p.y - q.y); if (d <= bd) { bd = d; best = q; } });
        return best;
    };
}
const edgeNear = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const edgeRound = pts => pts.map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })).filter((p, i, l) => edgeNear(p, l[(i + l.length - 1) % l.length]) > 0.15);
const edgeChanged = (a, b) => a.length !== b.length || a.some((p, i) => edgeNear(p, b[i]) > 0.15);

// 곧은 변의 점 없애기(어긋남 tol 안) + 거의 수직·수평인 변은 정확히. fixed(p) 인 점(외벽)은 그대로
function edgeStraighten(pts, fixed, tol) {
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    let from = 0;
    pts.forEach((p, i) => { if (Math.hypot(p.x - cx, p.y - cy) > Math.hypot(pts[from].x - cx, pts[from].y - cy)) from = i; });   // 가장 먼 모서리에서 시작
    const ring = pts.slice(from).concat(pts.slice(0, from + 1)), out = [];
    let i = 0;
    for (let j = 1; j < ring.length; j++) {
        if (j < ring.length - 1 && !(fixed && fixed(ring[j]))) continue;
        out.push(...wallSimplify(ring.slice(i, j + 1), tol).slice(0, -1));
        i = j;
    }
    const q = out.map(p => ({ x: p.x, y: p.y, w: !!(fixed && fixed(p)) }));
    q.forEach((a, k) => {
        const b = q[(k + 1) % q.length], dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
        if (a.w || b.w) return;
        if (dx && dx <= tol && dy >= dx * 8) a.x = b.x = (a.x + b.x) / 2;
        else if (dy && dy <= tol && dx >= dy * 8) a.y = b.y = (a.y + b.y) / 2;
    });
    const res = edgeRound(q);
    return res.length >= 3 ? res : pts;
}

// 겹친 두 도형을 겹친 폭의 가운데에서 나눔 → { a, b } · 안 겹치면 null · 대부분 안에 들었거나 두 조각이 나면 'inside'
function edgeSplit(a, b) {
    if (typeof polygonClipping === 'undefined') return null;
    const R = l => [l.map(p => [p.x, p.y])], area = polys => polys.reduce((t, p) => t + ringArea(p[0]), 0);
    const box = l => [Math.min(...l.map(p => p.x)), Math.min(...l.map(p => p.y)), Math.max(...l.map(p => p.x)), Math.max(...l.map(p => p.y))];
    const A = box(a), B = box(b);
    if (A[0] >= B[2] || B[0] >= A[2] || A[1] >= B[3] || B[1] >= A[3]) return null;
    try {
        const inter = polygonClipping.intersection(R(a), R(b)).filter(p => ringArea(p[0]) > 5);
        if (!inter.length) return null;
        const aa = ringArea(R(a)[0]), ab = ringArea(R(b)[0]);
        if (area(inter) > 0.5 * Math.min(aa, ab)) return 'inside';
        const mid = l => ({ x: l.reduce((t, p) => t + p.x, 0) / l.length, y: l.reduce((t, p) => t + p.y, 0) / l.length });
        const ca = mid(a), cb = mid(b), dl = edgeNear(ca, cb) || 1, d = { x: (ca.x - cb.x) / dl, y: (ca.y - cb.y) / dl };
        const cutA = [], cutB = [];
        inter.forEach(poly => {
            const r = poly[0];
            let u = null, best = 0;   // 두 도형을 잇는 방향에 가로놓인 가장 긴 변 = 경계 방향
            for (let i = 1; i < r.length; i++) {
                const ex = r[i][0] - r[i - 1][0], ey = r[i][1] - r[i - 1][1], v = Math.abs(ex * d.y - ey * d.x), L = Math.hypot(ex, ey);
                if (L && v > best) { best = v; u = { x: ex / L, y: ey / L }; }
            }
            if (!u) return;
            let n = { x: -u.y, y: u.x };
            if (n.x * d.x + n.y * d.y < 0) n = { x: -n.x, y: -n.y };   // n 은 b → a 쪽
            const t = r.map(q => q[0] * n.x + q[1] * n.y), m = (Math.min(...t) + Math.max(...t)) / 2;
            const o = { x: r[0][0] + n.x * (m - t[0]), y: r[0][1] + n.y * (m - t[0]) }, H = 1e5;
            const half = s => [[[o.x - u.x * H, o.y - u.y * H], [o.x + u.x * H, o.y + u.y * H], [o.x + u.x * H + n.x * H * s, o.y + u.y * H + n.y * H * s], [o.x - u.x * H + n.x * H * s, o.y - u.y * H + n.y * H * s]]];
            cutA.push(...polygonClipping.intersection(poly, half(-1)));
            cutB.push(...polygonClipping.intersection(poly, half(1)));
        });
        if (!cutA.length && !cutB.length) return null;
        const take = (src, cut) => {
            if (!cut.length) return src;
            const rs = outerRings(polygonClipping.difference(R(src), ...cut)).sort((x, y) => ringArea(y) - ringArea(x));
            if (!rs.length || (rs[1] && ringArea(rs[1]) > 0.1 * ringArea(rs[0]))) return null;
            const ring = rs[0].map(q => ({ x: q[0], y: q[1] }));
            if (ring.length > 1 && edgeNear(ring[0], ring[ring.length - 1]) < 0.01) ring.pop();
            const res = edgeRound(ring);
            return res.length >= 3 ? res : null;
        };
        const na = take(a, cutA), nb = take(b, cutB);
        return na && nb ? { a: na, b: nb } : 'inside';
    } catch (err) { console.warn('겹침 나누기 실패', err); return null; }
}

// 외벽에 이어 닿은 점 묶음만 줄임 (묶음의 양 끝 점은 남김) → 줄어든 점 목록 또는 null
function edgeFixThin(pts, onWall) {
    const wall = pts.map(p => !!onWall(p)), from = Math.max(0, wall.indexOf(false));   // 외벽 아닌 점에서 시작해 묶음이 안 끊기게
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

// 움직일 수 있는 도형인지 (<path> · 지울 수 있는 매장 · 안 잠긴 레이어)
function edgeMovable(s) {
    const locked = typeof isLayerLocked === 'function' && isLayerLocked(s.type === 'utility' ? 'utility' : 'store');
    return !locked && s.polygonElement.tagName.toLowerCase() === 'path';
}
// 이 층에서 고칠 도형 목록. mode 'shape' | 'wall'. 순서: 원래 매장 → 그린 매장 → 원래 기능실 → 그린 기능실 (틈은 뒤의 것이 앞의 것에 맞춤)
// 돌려주는 목록의 inside = 한쪽이 안에 들어 못 나눈 겹침(점 목록들)
function edgeFixPlan(tol, mode) {
    const rank = s => (s.type === 'utility' ? 2 : 0) + (s.isCustom ? 1 : 0), locked = k => typeof isLayerLocked === 'function' && isLayerLocked(k);
    const onWall = edgeFixOnWall(), wallSnapAll = pts => edgeRound(pts.map(p => onWall(p) || p));
    const wallFix = pts => { const q = wallSnapAll(pts); return edgeFixThin(q, onWall) || q; };
    const shapes = currentStores.filter(s => s.polygonElement && !isCorridorEl(s.polygonElement) && !isImmutableStore(s.name))
        .sort((a, b) => rank(a) - rank(b)).map(s => {
            const el = s.polygonElement, dense = wallDensePts(el), orig = dense ? edgeRound(dense) : shapePts(el);
            return { name: StoreBook.show(s.name), el, orig, curve: !!dense, movable: edgeMovable(s), pts: orig, touched: false };
        }).filter(o => o.orig.length >= 3);
    // 도형 맞춤 정리(mode !== 'wall')에서는 후방복도 도형 제외
    if (mode === 'wall' && !locked('corridor')) getCustomStores(wallFloorCode()).filter(c => c.kind === CORRIDOR_KIND && c.base).forEach(c => {
        const orig = parseSvgPathPoints(c.base);
        if (orig.length >= 3) shapes.push({ name: c.name, cor: c.id, base: c.base, orig, movable: true, pts: orig, touched: false });
    });
    const inside = [];
    if (mode === 'wall') {
        shapes.forEach(o => {
            if (!o.movable || !o.orig.some(p => onWall(p))) return;
            const next = wallFix(o.curve ? wallSimplify(o.orig, 0.3) : o.orig);
            if (next.length >= 3 && edgeChanged(o.orig, next)) { o.pts = next; o.touched = true; }
        });
    } else {
        const set = (o, next) => { if (edgeChanged(o.pts, next)) { o.pts = next; o.touched = true; } };
        shapes.forEach(o => { if (o.movable && !o.curve) set(o, edgeStraighten(o.orig, onWall, EDGE_STRAIGHT_TOL)); });
        const done = [];
        shapes.forEach(o => {
            const xs = o.pts.map(p => p.x), ys = o.pts.map(p => p.y), x0 = Math.min(...xs) - tol, x1 = Math.max(...xs) + tol, y0 = Math.min(...ys) - tol, y1 = Math.max(...ys) + tol;
            const fixed = done.filter(f => f.some((p, i) => { const q = f[(i + 1) % f.length]; return Math.max(p.x, q.x) >= x0 && Math.min(p.x, q.x) <= x1 && Math.max(p.y, q.y) >= y0 && Math.min(p.y, q.y) <= y1; }));
            const next = o.movable && fixed.length && edgeFixPoints(o.pts, fixed, tol, onWall);
            if (next) set(o, next);
            done.push(o.pts);
        });
        const real = shapes.filter(o => o.cor === undefined);   // 붙이고 남은 겹침은 얇아도 모두 나눔 · 후방복도는 저절로 깎이므로 안 나눔
        real.forEach((o, i) => real.slice(i + 1).forEach(p => {
            if (!o.movable || !p.movable) return;
            const r = edgeSplit(o.pts, p.pts);
            if (r === 'inside') inside.push(ringArea(o.pts.map(q => [q.x, q.y])) < ringArea(p.pts.map(q => [q.x, q.y])) ? o.pts : p.pts);
            else if (r) { set(o, r.a); set(p, r.b); }
        }));
    }
    const list = shapes.filter(o => o.touched).map(o => {
        const pts = o.curve ? wallSimplify(o.pts, 0.3) : o.pts;
        return o.cor === undefined ? { name: o.name, el: o.el, pts: o.orig, d: pointsToPathD(pts) } : { name: o.name, cor: o.cor, base: o.base, pts: o.orig, d: pointsToPathD(pts) };
    });
    list.inside = inside;
    if (mode === 'wall') return list;
    const join = (arr, t) => {   // 구역끼리: 먼저 그린 것에 맞춤
        const done = [];
        arr.forEach(z => {
            let pts = z.points;
            const next = done.length && edgeFixPoints(pts, done, t);
            if (next) { list.push({ name: z.name, zone: z.id, pts, next, d: pointsToPathD(next) }); pts = next; }
            done.push(pts);
        });
    };
    if (!locked('hvac')) join(hvacZonesOf(wallFloorCode()), tol);
    if (!locked('fire')) join(getFloorZones(wallFloorCode()).filter(z => z.category === 'fire' && z.geometry === 'polygon' && z.points.length >= 3), Math.max(10, tol));   // 알람밸브 영역: 10 안쪽이면 한 줄로 (결정 548)
    return list;
}

function openEdgeFix(mode) {
    if (mapStore.readOnly()) return;
    mode = mode === 'wall' ? 'wall' : 'shape';
    if (mode === 'wall' && !wallZonesOf(wallFloorCode()).length) { showToast('이 층에는 그려 둔 외벽이 없습니다.', 2000); return; }
    if (edgeFixState) closeEdgeFix();
    if (isDrawingMode) exitAddStoreMode();
    closeAllPopovers();
    edgeFixState = { mode, list: [], at: -1, undo: null };
    hvacSync();   // 정리 중에는 공조존 비활성화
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
    edgeFixState.list = edgeFixPlan(EDGE_FIX_TOL, edgeFixState.mode);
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
    (st.list.inside || []).forEach(pts => {
        const p = g.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
        p.setAttribute('d', pointsToPathD(pts));
        Object.entries({ fill: 'none', stroke: '#dc2626', 'stroke-width': '2', 'stroke-dasharray': '5 4', 'vector-effect': 'non-scaling-stroke' }).forEach(([n, v]) => p.setAttribute(n, v));
    });
    let bar = document.getElementById('edge-fix-bar');
    if (!bar) { bar = document.createElement('div'); bar.id = 'edge-fix-bar'; bar.className = 'drawing-guide-banner'; document.getElementById('viewport').appendChild(bar); }
    const n = st.list.length;
    bar.style.display = 'flex';
    bar.innerHTML = `<div class="guide-content" style="flex-wrap:wrap; gap:8px;"><strong>${st.mode === 'wall' ? '외벽' : '도형'} 맞춤 정리</strong>
        <span id="edge-fix-count">${n ? `이 층에서 맞출 도형 ${n}개 (빨간 표시)${st.at >= 0 ? ` · ${st.at + 1}번째 「${escapeHtml(st.list[st.at].name)}」` : ''}` : '이 층에서 맞출 도형이 없습니다'}</span>
        ${(st.list.inside || []).length ? `<span>안에 든 겹침 ${st.list.inside.length}곳(점선)은 그대로</span>` : ''}
        <label ${st.mode === 'wall' ? 'hidden' : ''}>맞출 틈 <select id="edge-fix-tol">${[4, 8, 16, 30].map(v => `<option value="${v}" ${v === EDGE_FIX_TOL ? 'selected' : ''}>${v}</option>`).join('')}</select> 이하</label></div>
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
    if (zones.size) { saveFloorZones(code, getFloorZones(code).map(z => zones.has(z.id) ? Object.assign({}, z, { points: zones.get(z.id) }) : z)); renderFloorZones(code); hvacRender(code); }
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

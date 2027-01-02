/* ==========================================================================
   fm/map-test/js/cad/mapTestBridge.js
   복사된 실제 지도(fm/map-test) 위에 적용하는 신규 도형·복도 연결선 기능 모듈:
   1. 외벽 밖 자동 가림 (원본 좌표 자르기 X) — 그리기·수정·층 전환 직후 즉시 적용 + 이름표 안쪽 배치
   2. 공유 경계선 1줄 렌더링 (맞닿은 매장 선 두꺼워짐 방지)
   3. 편집 - 도형 전부 숨기기 토글 (층 이동 시 자동 다시 보이기)
   4. 도형 맞춤 정리 개편 (기존 도형 유지 + 겹침 자동 제거 + 공유 경계선 1줄 · 외벽 자르기 X)
   5. 기능실 「후방복도」 (평소 클릭 불가, 편집 모드에서만 클릭·수정 · 외벽 가림 · 연결선 통과)
   6. 우측 상단 빨간 층 표시(1층) 동기화 · 위/아래층 복사 · 미연결 매장 강조 · 6/6 배지
   ========================================================================== */
(function (global) {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    let mtMissingOn = false;
    let mtHideAllShapes = false;

    function formatKoreanFloor(code) {
        const s = String(code || '').trim().toUpperCase();
        const m = s.match(/^(\d+)F$/);
        if (m) return m[1] + '층';
        return s || '1층';
    }

    function mtUpdateFloorBigLabel() {
        const el = document.getElementById('mt-floor-big-label');
        if (!el || !FLOORS || !FLOORS[currentFloorIdx]) return;
        el.textContent = formatKoreanFloor(FLOORS[currentFloorIdx].code);
    }

    // 5번: 기능실 중 「후방복도」 도형 태깅 (평소 클릭 불가, 편집 모드에서만 클릭 가능)
    function mtTagUtilCorridors() {
        const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
        if (!svgEl) return;
        (currentStores || []).forEach(s => {
            if (!s || !s.polygonElement) return;
            const grp = s.polygonElement.closest('g.store-group') || s.polygonElement.parentElement;
            if (!grp) return;
            const kind = typeof utilKindOf === 'function' ? utilKindOf(s) : (grp.getAttribute('data-util-kind') || '');
            const isBackCorridor = kind === '후방복도' || ((s.type === 'utility' || s.isCustom) && /후방복도/.test(String(s.name || '')));
            grp.classList.toggle('mt-util-corridor', isBackCorridor);
        });
    }

    // 1. 외벽 밖 자동 가림 처리 (원본 좌표 자르기 X — #vendor-stores-layer, #custom-stores-top-layer, #mt-shared-borders-layer 즉시 클리핑)
    function mtApplyOuterWallMask() {
        const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
        if (!svgEl) return;
        const warnEl = document.getElementById('mt-wall-warn-banner');
        const area = typeof wallArea === 'function' ? wallArea(0) : null;
        const targets = [
            svgEl.querySelector('#corridor-layer'),
            svgEl.querySelector('#vendor-stores-layer'),
            svgEl.querySelector('#custom-stores-top-layer'),
            svgEl.querySelector('#mt-shared-borders-layer')
        ].filter(Boolean);

        if (!area || !area.length) {
            targets.forEach(g => g.removeAttribute('clip-path'));
            svgEl.querySelector('#mt-outer-wall-clip')?.remove();
            if (warnEl) warnEl.style.display = 'block';
            return;
        }
        if (warnEl) warnEl.style.display = 'none';

        let defs = svgEl.querySelector('defs');
        if (!defs) {
            defs = document.createElementNS(SVG_NS, 'defs');
            svgEl.insertBefore(defs, svgEl.firstChild);
        }
        let cp = defs.querySelector('#mt-outer-wall-clip');
        if (cp) cp.remove();
        cp = document.createElementNS(SVG_NS, 'clipPath');
        cp.setAttribute('id', 'mt-outer-wall-clip');
        cp.setAttribute('clipPathUnits', 'userSpaceOnUse');
        const pathEl = document.createElementNS(SVG_NS, 'path');
        pathEl.setAttribute('clip-rule', 'evenodd');
        pathEl.setAttribute('d', area.map(poly => poly.map(r => 'M' + r.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z').join('')).join(''));
        cp.appendChild(pathEl);
        defs.appendChild(cp);

        targets.forEach(g => g.setAttribute('clip-path', 'url(#mt-outer-wall-clip)'));

        // 외벽 밖까지 그려진 매장·기능실의 이름표를 보이는 안쪽 영역 중심으로 보정 (사용자가 직접 끌어 옮긴 매장명은 유지!)
        if (typeof polygonClipping !== 'undefined' && typeof rtPathPoints === 'function') {
            (currentStores || []).forEach(s => {
                if (!s || !s.polygonElement || !s.textElement) return;
                if ((+s.textElement.dataset.lblDx || 0) !== 0 || (+s.textElement.dataset.lblDy || 0) !== 0) return;
                const pts = rtPathPoints(s.polygonElement);
                if (!pts || pts.length < 3) return;
                const ring = pts.map(p => [p.x, p.y]);
                ring.push(ring[0]);
                try {
                    const inter = polygonClipping.intersection([[ring]], area);
                    if (!inter || !inter.length) return;
                    let best = null, bestA = 0;
                    inter.forEach(poly => {
                        if (!poly || !poly[0] || poly[0].length < 4) return;
                        const a = typeof ringArea === 'function' ? ringArea(poly[0]) : 0;
                        if (a > bestA) { bestA = a; best = poly[0]; }
                    });
                    if (!best || bestA <= 10) return;
                    const rawA = typeof ringArea === 'function' ? ringArea(ring) : bestA;
                    // 외벽에 의해 일부라도 가려진 도형만 이름표를 보이는 안쪽 중심으로 이동
                    if (rawA > bestA + 5) {
                        const vis = best.slice(0, -1);
                        const cx = vis.reduce((acc, q) => acc + q[0], 0) / vis.length;
                        const cy = vis.reduce((acc, q) => acc + q[1], 0) / vis.length;
                        s.textElement.setAttribute('x', cx.toFixed(1));
                        s.textElement.setAttribute('y', cy.toFixed(1));
                        s.textElement.querySelectorAll('tspan').forEach(ts => {
                            if (ts.hasAttribute('x')) ts.setAttribute('x', cx.toFixed(1));
                        });
                    }
                } catch (e) {}
            });
        }
    }

    // 2. 공유 경계선 1줄 렌더링 (매장이 맞닿을 때 선이 두 번 겹쳐 두꺼워지지 않도록 중복 선분 제거)
    function mtRenderSharedBorders() {
        const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
        if (!svgEl || typeof rtPathPoints !== 'function') return;
        svgEl.querySelector('#mt-shared-borders-layer')?.remove();

        const polys = Array.from(svgEl.querySelectorAll('#vendor-stores-layer .store-polygon, #custom-stores-top-layer .store-polygon'))
            .filter(p => !(typeof isCorridorEl === 'function' && isCorridorEl(p)))
            .filter(p => p.style.display !== 'none' && getComputedStyle(p).display !== 'none');
        if (!polys.length) return;

        // 공유 경계선 중복 제거 (같은 선분 + 일직선상 겹치는 부분 선분까지 1줄로 통합 + 상위 도형 내부에 가려진 기존 선 제외)
        const polyData = [];
        polys.forEach(p => {
            const pts = mtGetWorldPoints(p);
            if (!pts || pts.length < 3) return;
            p.setAttribute('stroke', 'none');
            const ring = pts.map(q => [q.x, q.y]);
            const isTop = !!p.closest('#custom-stores-top-layer');
            polyData.push({ p, pts, ring, isTop });
        });
        const rawSegs = [];
        polyData.forEach((pd, idx) => {
            const pts = pd.pts;
            for (let i = 0; i < pts.length; i++) {
                const a = pts[i], b = pts[(i + 1) % pts.length];
                if (Math.hypot(a.x - b.x, a.y - b.y) < 0.8) continue;
                const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                // 더 위에 그려진 다른 도형(예: 공조실) 내부에 완전히 들어간 기존 선분은 그리지 않음
                let coveredByUpper = false;
                for (let j = idx + 1; j < polyData.length; j++) {
                    const up = polyData[j];
                    if (mtPointInRing(mid.x, mid.y, up.ring)) {
                        // 경계선 위에 딱 붙어 있는 경우는 공유 경계이므로 유지, 내부로 2px 이상 들어간 선만 제외
                        let onEdge = false;
                        for (let k = 0; k < up.pts.length; k++) {
                            const ua = up.pts[k], ub = up.pts[(k + 1) % up.pts.length];
                            const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(mid, ua, ub) : ua;
                            if (Math.hypot(mid.x - q.x, mid.y - q.y) <= 2.2) { onEdge = true; break; }
                        }
                        if (!onEdge) { coveredByUpper = true; break; }
                    }
                }
                if (!coveredByUpper) rawSegs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
            }
        });
        const mergedSegs = mtMergeCollinearSegs(rawSegs);

        const layer = document.createElementNS(SVG_NS, 'g');
        layer.setAttribute('id', 'mt-shared-borders-layer');
        layer.setAttribute('style', 'pointer-events:none;');
        if (svgEl.querySelector('#mt-outer-wall-clip')) {
            layer.setAttribute('clip-path', 'url(#mt-outer-wall-clip)');
        }
        mergedSegs.forEach(seg => {
            const ln = document.createElementNS(SVG_NS, 'line');
            ln.setAttribute('x1', seg.x1.toFixed(1));
            ln.setAttribute('y1', seg.y1.toFixed(1));
            ln.setAttribute('x2', seg.x2.toFixed(1));
            ln.setAttribute('y2', seg.y2.toFixed(1));
            ln.setAttribute('stroke', '#334155');
            ln.setAttribute('stroke-width', '1.4');
            layer.appendChild(ln);
        });
        const customLayer = svgEl.querySelector('#custom-stores-top-layer');
        if (customLayer && customLayer.nextSibling) svgEl.insertBefore(layer, customLayer.nextSibling);
        else svgEl.appendChild(layer);
    }

    // 3. 편집 - 도형 전부 숨기기 (토글, 층 이동 시 자동 다시 보이기)
    function mtSetHideAllShapes(on) {
        mtHideAllShapes = !!on;
        document.body.classList.toggle('mt-hide-all-shapes', mtHideAllShapes);
        const btn = document.getElementById('menu-item-hide-shapes');
        const sp = btn ? btn.querySelector('span') : null;
        if (sp) sp.textContent = mtHideAllShapes ? '도형 다시 보이기' : '도형 전부 숨기기';
    }

    function mtToggleHideAllShapes() {
        if (typeof closeEditDropdown === 'function') closeEditDropdown();
        mtSetHideAllShapes(!mtHideAllShapes);
        if (typeof showToast === 'function') {
            showToast(mtHideAllShapes ? '외벽과 복도만 표시합니다. (도형 전부 숨김)' : '모든 매장·기능실 도형을 다시 표시합니다.', 1800);
        }
    }

    // 3번/5번(신규): 외벽 곡선을 따라 수많은 점으로 그려진 매장 도형을 외벽 바깥쪽 직선 사각형 모서리로 단순화 (바깥 부분은 외벽 클리핑으로 숨김)
    function mtSquareOuterWallRun(pts, wallSegs, tolPx) {
        if (!pts || pts.length < 5 || !wallSegs || !wallSegs.length) return null;
        const tol = tolPx || 16;
        const distToWall = p => {
            let best = Infinity;
            for (const [a, b] of wallSegs) {
                const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(p, a, b) : a;
                const d = Math.hypot(p.x - q.x, p.y - q.y);
                if (d < best) best = d;
            }
            return best;
        };
        const onWall = pts.map(p => distToWall(p) <= tol);
        const firstOff = onWall.indexOf(false);
        if (firstOff < 0) return null;

        // 비-외벽 점에서 시작하도록 회전해 곡선 구간이 끊기지 않게 함
        const n = pts.length;
        const rotPts = pts.slice(firstOff).concat(pts.slice(0, firstOff));
        const rotOn = onWall.slice(firstOff).concat(onWall.slice(0, firstOff));

        const interiorPts = rotPts.filter((_, i) => !rotOn[i]);
        const icx = interiorPts.reduce((s, p) => s + p.x, 0) / interiorPts.length;
        const icy = interiorPts.reduce((s, p) => s + p.y, 0) / interiorPts.length;

        let changed = false;
        const out = [];
        for (let i = 0; i < n;) {
            if (!rotOn[i]) { out.push(rotPts[i]); i++; continue; }
            let j = i;
            while (j + 1 < n && rotOn[j + 1]) j++;
            const runLen = j - i + 1;
            if (runLen >= 3) {
                // 외벽 곡선 구간(runLen >= 3) → 양 끝점 + 외벽 바깥쪽 직각 모서리 1~2개로 교체
                const pStart = rotPts[i], pEnd = rotPts[j];
                const runPts = rotPts.slice(i, j + 1);
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                runPts.forEach(q => {
                    if (q.x < minX) minX = q.x; if (q.x > maxX) maxX = q.x;
                    if (q.y < minY) minY = q.y; if (q.y > maxY) maxY = q.y;
                });
                const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
                const pad = 22;
                const outX = midX >= icx ? (maxX + pad) : (minX - pad);
                const outY = midY >= icy ? (maxY + pad) : (minY - pad);
                out.push(pStart, { x: Math.round(outX * 10) / 10, y: Math.round(outY * 10) / 10 }, pEnd);
                changed = true;
            } else {
                for (let k = i; k <= j; k++) out.push(rotPts[k]);
            }
            i = j + 1;
        }
        return changed && out.length >= 3 ? out : null;
    }

    function mtCollectWallSegs() {
        const area = typeof wallArea === 'function' ? wallArea(0) : null;
        if (!area || !area.length) return [];
        const segs = [];
        area.forEach(poly => poly.forEach(ring => {
            for (let i = 0; i < ring.length - 1; i++) {
                segs.push([{ x: ring[i][0], y: ring[i][1] }, { x: ring[i + 1][0], y: ring[i + 1][1] }]);
            }
        }));
        return segs;
    }

    // 5번(신규): 도형 그리기 시 첫 번째 찍은 점(drawingPoints[0]) 기준 수직 / 수평 / 45° 가이드라인 & 자석 스냅
    function mtClearFirstPtGuide() {
        const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
        svgEl?.querySelector('#mt-first-pt-guide')?.remove();
    }

    function mtSnapToFirstPoint(pt, drawGuide) {
        if (!pt || typeof drawingPoints === 'undefined' || !drawingPoints || drawingPoints.length < 1) {
            if (drawGuide) mtClearFirstPtGuide();
            return pt;
        }
        const p0 = drawingPoints[0];
        const sc = (typeof scale !== 'undefined' && scale > 0) ? scale : 1;
        const tol = 14 / sc;
        const dx = pt.x - p0.x, dy = pt.y - p0.y;
        let out = { x: pt.x, y: pt.y };
        let label = '';

        if (Math.hypot(dx, dy) > tol) {
            if (Math.abs(dx) <= tol) {
                out.x = p0.x;
                label = '수직';
            } else if (Math.abs(dy) <= tol) {
                out.y = p0.y;
                label = '수평';
            } else if (Math.abs(Math.abs(dx) - Math.abs(dy)) / Math.SQRT2 <= tol) {
                const avg = (Math.abs(dx) + Math.abs(dy)) / 2;
                out.x = p0.x + (dx >= 0 ? avg : -avg);
                out.y = p0.y + (dy >= 0 ? avg : -avg);
                label = '45°';
            }
        }

        if (drawGuide) {
            mtClearFirstPtGuide();
            if (label) {
                const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
                if (svgEl) {
                    const g = document.createElementNS(SVG_NS, 'g');
                    g.setAttribute('id', 'mt-first-pt-guide');
                    g.setAttribute('style', 'pointer-events:none;');
                    const ln = document.createElementNS(SVG_NS, 'line');
                    ln.setAttribute('x1', p0.x.toFixed(1));
                    ln.setAttribute('y1', p0.y.toFixed(1));
                    ln.setAttribute('x2', out.x.toFixed(1));
                    ln.setAttribute('y2', out.y.toFixed(1));
                    ln.setAttribute('stroke', '#1E3A5F');
                    ln.setAttribute('stroke-width', (1.8 / sc).toFixed(2));
                    ln.setAttribute('stroke-dasharray', `${(6 / sc).toFixed(1)},${(4 / sc).toFixed(1)}`);
                    g.appendChild(ln);
                    const dot = document.createElementNS(SVG_NS, 'circle');
                    dot.setAttribute('cx', out.x.toFixed(1));
                    dot.setAttribute('cy', out.y.toFixed(1));
                    dot.setAttribute('r', (5 / sc).toFixed(2));
                    dot.setAttribute('fill', '#1E3A5F');
                    g.appendChild(dot);
                    const tx = document.createElementNS(SVG_NS, 'text');
                    tx.setAttribute('x', ((p0.x + out.x) / 2).toFixed(1));
                    tx.setAttribute('y', ((p0.y + out.y) / 2 - 8 / sc).toFixed(1));
                    tx.setAttribute('text-anchor', 'middle');
                    tx.setAttribute('fill', '#1E3A5F');
                    tx.setAttribute('font-size', (12 / sc).toFixed(1));
                    tx.setAttribute('font-weight', '700');
                    tx.textContent = label;
                    g.appendChild(tx);
                    svgEl.appendChild(g);
                }
            }
        }
        return out;
    }

    // ── 4번(신규): Shift 키 누를 때 직전 점 기준 수평·수직·45° 자동 정렬 + 가이드라인 ──
    function mtClearShiftGuide() {
        const svgEl = document.querySelector('#map-container svg');
        svgEl?.querySelector('#mt-shift-guide')?.remove();
    }

    function mtSnapWithShift(pt, prevPt, drawGuide) {
        if (!pt || !prevPt) {
            if (drawGuide) mtClearShiftGuide();
            return pt;
        }
        const dx = pt.x - prevPt.x, dy = pt.y - prevPt.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-3) return pt;
        const ang = Math.atan2(dy, dx);
        const step = Math.PI / 4; // 45도 단위 (0, 45, 90, 135, 180, ...)
        const snappedAng = Math.round(ang / step) * step;
        const out = {
            x: Math.round((prevPt.x + Math.cos(snappedAng) * dist) * 10) / 10,
            y: Math.round((prevPt.y + Math.sin(snappedAng) * dist) * 10) / 10
        };
        if (drawGuide) {
            mtClearFirstPtGuide();
            mtClearShiftGuide();
            const svgEl = document.querySelector('#map-container svg');
            if (svgEl) {
                const sc = (typeof scale !== 'undefined' && scale > 0) ? scale : 1;
                const deg = ((Math.round(snappedAng * 180 / Math.PI) % 180) + 180) % 180;
                const label = deg === 0 ? '수평' : (deg === 90 ? '수직' : '45°');
                const g = document.createElementNS(SVG_NS, 'g');
                g.setAttribute('id', 'mt-shift-guide');
                g.setAttribute('style', 'pointer-events:none;');
                const ln = document.createElementNS(SVG_NS, 'line');
                ln.setAttribute('x1', prevPt.x.toFixed(1));
                ln.setAttribute('y1', prevPt.y.toFixed(1));
                ln.setAttribute('x2', out.x.toFixed(1));
                ln.setAttribute('y2', out.y.toFixed(1));
                ln.setAttribute('stroke', '#1E3A5F');
                ln.setAttribute('stroke-width', (2 / sc).toFixed(2));
                ln.setAttribute('stroke-dasharray', `${(6 / sc).toFixed(1)},${(4 / sc).toFixed(1)}`);
                g.appendChild(ln);
                const tx = document.createElementNS(SVG_NS, 'text');
                tx.setAttribute('x', ((prevPt.x + out.x) / 2).toFixed(1));
                tx.setAttribute('y', ((prevPt.y + out.y) / 2 - 8 / sc).toFixed(1));
                tx.setAttribute('fill', '#1E3A5F');
                tx.setAttribute('font-size', (12 / sc).toFixed(1));
                tx.setAttribute('font-weight', '700');
                tx.setAttribute('text-anchor', 'middle');
                tx.textContent = 'Shift ' + label;
                g.appendChild(tx);
                svgEl.appendChild(g);
            }
        }
        return out;
    }

    // ── 6번(신규): 화면(SVG 루트) 좌표 기준 다각형 추출·변환·미세 돌출(슬리버) 직선 정리 ──
    function mtElementToSvgMatrix(el) {
        const svgEl = document.querySelector('#map-container svg');
        if (!el || !svgEl || !el.getCTM || !svgEl.getCTM) return null;
        try {
            const ctm = el.getCTM(), root = svgEl.getCTM();
            if (!ctm || !root) return null;
            return root.inverse().multiply(ctm);
        } catch (e) { return null; }
    }

    function mtGetWorldPoints(el) {
        if (!el) return null;
        let pts = typeof rtPathPoints === 'function' ? rtPathPoints(el) : null;
        if ((!pts || pts.length < 3) && el.tagName && el.tagName.toLowerCase() === 'polygon') {
            const nums = (el.getAttribute('points') || '').match(/-?\d+(\.\d+)?/g);
            if (nums && nums.length >= 6) {
                pts = [];
                for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: +nums[i], y: +nums[i + 1] });
            }
        }
        if ((!pts || pts.length < 3) && typeof el.getTotalLength === 'function') {
            try {
                const len = el.getTotalLength();
                if (len > 4) {
                    const n = Math.min(64, Math.max(8, Math.round(len / 35)));
                    pts = [];
                    for (let i = 0; i < n; i++) {
                        const p = el.getPointAtLength((len * i) / n);
                        pts.push({ x: p.x, y: p.y });
                    }
                }
            } catch (e) {}
        }
        if (!pts || pts.length < 3) return null;
        const m = mtElementToSvgMatrix(el);
        if (!m || (Math.abs(m.a - 1) < 1e-4 && Math.abs(m.d - 1) < 1e-4 && Math.abs(m.b) < 1e-4 && Math.abs(m.c) < 1e-4 && Math.abs(m.e) < 1e-3 && Math.abs(m.f) < 1e-3)) {
            return pts.map(p => ({ x: p.x, y: p.y }));
        }
        return pts.map(p => ({
            x: m.a * p.x + m.c * p.y + m.e,
            y: m.b * p.x + m.d * p.y + m.f
        }));
    }

    function mtSetWorldPoints(el, worldPts) {
        if (!el || !worldPts || worldPts.length < 3) return;
        let localPts = worldPts;
        const m = mtElementToSvgMatrix(el);
        if (m && !(Math.abs(m.a - 1) < 1e-4 && Math.abs(m.d - 1) < 1e-4 && Math.abs(m.b) < 1e-4 && Math.abs(m.c) < 1e-4 && Math.abs(m.e) < 1e-3 && Math.abs(m.f) < 1e-3)) {
            try {
                const inv = m.inverse();
                localPts = worldPts.map(p => ({
                    x: inv.a * p.x + inv.c * p.y + inv.e,
                    y: inv.b * p.x + inv.d * p.y + inv.f
                }));
            } catch (e) {}
        }
        const d = 'M ' + localPts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ') + ' Z';
        el.setAttribute('d', d);
        return d;
    }

    // 맞닿은 경계에 생긴 작은 삼각형/미세 돌출(슬리버) 꼭짓점을 제거해 깔끔한 직선 경계로 정리
    function mtCleanSliverVertices(pts, tol) {
        if (!pts || pts.length <= 3) return pts;
        const eps = tol || 5.5;
        let cur = pts.slice();
        for (let pass = 0; pass < 4 && cur.length > 3; pass++) {
            let changed = false;
            const next = [];
            for (let i = 0; i < cur.length; i++) {
                const prev = cur[(i - 1 + cur.length) % cur.length];
                const p = cur[i];
                const nxt = cur[(i + 1) % cur.length];
                const dPrev = Math.hypot(p.x - prev.x, p.y - prev.y);
                const dNxt = Math.hypot(nxt.x - p.x, nxt.y - p.y);
                // 너무 짧은 변(3px 미만) 제거
                if (dPrev < 3) { changed = true; continue; }
                // 직선(prev → nxt)에 거의 붙어 있는 미세 돌출 점 제거
                const segLen = Math.hypot(nxt.x - prev.x, nxt.y - prev.y);
                if (segLen > 1e-3) {
                    const cross = Math.abs((p.x - prev.x) * (nxt.y - prev.y) - (p.y - prev.y) * (nxt.x - prev.x)) / segLen;
                    const t = ((p.x - prev.x) * (nxt.x - prev.x) + (p.y - prev.y) * (nxt.y - prev.y)) / (segLen * segLen);
                    if (cross <= eps && t >= -0.05 && t <= 1.05 && (dPrev < 28 || dNxt < 28 || cross <= 1.5)) {
                        changed = true;
                        continue;
                    }
                }
                next.push(p);
            }
            if (!changed || next.length < 3) break;
            cur = next;
        }
        return cur;
    }

    // 일직선상에서 겹치는 공유 경계선들을 1줄로 병합 (기능실·매장 인접 이중선 완전 제거)
    function mtMergeCollinearSegs(segs) {
        const out = [];
        const groups = [];
        const angTol = 0.045; // ~2.5도
        const distTol = 4.5;  // 4.5px 이내 평행 이중선 1줄 통합
        segs.forEach(s => {
            const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
            const len = Math.hypot(dx, dy);
            if (len < 0.8) return;
            let ux = dx / len, uy = dy / len;
            if (ux < -1e-4 || (Math.abs(ux) <= 1e-4 && uy < 0)) { ux = -ux; uy = -uy; }
            const nx = -uy, ny = ux;
            const rho = nx * s.x1 + ny * s.y1;
            const t1 = ux * s.x1 + uy * s.y1;
            const t2 = ux * s.x2 + uy * s.y2;
            const tMin = Math.min(t1, t2), tMax = Math.max(t1, t2);

            let g = groups.find(gr =>
                Math.abs(gr.ux * ux + gr.uy * uy) > Math.cos(angTol) &&
                Math.abs(gr.rho - rho) <= distTol
            );
            if (!g) {
                g = { ux, uy, nx, ny, rho, intervals: [] };
                groups.push(g);
            }
            g.intervals.push([tMin, tMax]);
        });
        groups.forEach(g => {
            g.intervals.sort((a, b) => a[0] - b[0]);
            const merged = [];
            g.intervals.forEach(([a, b]) => {
                if (!merged.length || a > merged[merged.length - 1][1] + 1.5) {
                    merged.push([a, b]);
                } else {
                    merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], b);
                }
            });
            merged.forEach(([a, b]) => {
                out.push({
                    x1: g.ux * a + g.nx * g.rho,
                    y1: g.uy * a + g.ny * g.rho,
                    x2: g.ux * b + g.nx * g.rho,
                    y2: g.uy * b + g.ny * g.rho
                });
            });
        });
        return out;
    }

    // 4. 도형 맞춤 정리 개편: 화면 좌표 기준 겹침 제거 + 미세 돌출 직선화 + 공유 경계선 1줄 정리 (외벽 자르기 X)
    function mtRunShapeNormalize() {
        if (typeof polygonClipping === 'undefined') {
            mtSyncAll();
            return;
        }
        const wallSegs = mtCollectWallSegs();
        // 기능실(0) 최우선 보존 → 직접 그린 매장(1) → 업체 원본 매장(2) 순으로 정렬해 공조실/EPS 안쪽에 겹친 매장 선이 깔끔히 잘리도록 함
        const rank = s => (s.type === 'utility' ? 0 : (s.isCustom ? 1 : 2));
        const list = (currentStores || [])
            .filter(s => s && s.polygonElement && !(typeof isCorridorEl === 'function' && isCorridorEl(s.polygonElement)) && !(typeof isImmutableStore === 'function' && isImmutableStore(s.name)))
            .sort((a, b) => rank(a) - rank(b));

        const toRing = pts => {
            const r = pts.map(p => [p.x, p.y]);
            if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([r[0][0], r[0][1]]);
            return [[r]];
        };

        const fixedPolys = [];
        const fixedRawPts = [];
        let changedCnt = 0;

        if (typeof pushUndoState === 'function') pushUndoState('도형 맞춤 정리');

        list.forEach(s => {
            let origPts = mtGetWorldPoints(s.polygonElement);
            if (!origPts || origPts.length < 3) return;
            let modified = false;

            // (1) 외벽 곡선을 따라 수많은 점이 찍힌 도형 → 외벽 바깥쪽 직선 모서리로 단순화
            const squared = mtSquareOuterWallRun(origPts, wallSegs, 18);
            if (squared) {
                origPts = squared;
                modified = true;
            }

            let cur = toRing(origPts);
            let subtracted = false;

            for (const prev of fixedPolys) {
                try {
                    const inter = polygonClipping.intersection(cur, prev);
                    const interArea = (inter || []).reduce((acc, poly) => acc + (poly && poly[0] ? ringArea(poly[0]) : 0), 0);
                    if (interArea > 0.5) {
                        const diff = polygonClipping.difference(cur, prev);
                        if (diff && diff.length) {
                            cur = diff;
                            subtracted = true;
                        }
                    }
                } catch (e) {}
            }

            let nextPts = origPts;
            if (subtracted) {
                let best = null, bestA = 0;
                cur.forEach(poly => {
                    if (!poly || !poly[0] || poly[0].length < 4) return;
                    const a = ringArea(poly[0]);
                    if (a > bestA) { bestA = a; best = poly[0]; }
                });
                if (best && bestA > 20) {
                    nextPts = best.slice(0, -1).map(q => ({ x: Math.round(q[0] * 10) / 10, y: Math.round(q[1] * 10) / 10 }));
                }
            }

            // (2) 인접한 기정리 매장 변에 10px 이내로 살짝 어긋나 돌출된 꼭짓점을 벽면에 딱 붙여 정렬
            let snappedEdge = false;
            if (fixedRawPts.length && typeof projectPointToSegment === 'function') {
                nextPts = nextPts.map(pt => {
                    let bestQ = null, bestD = 10;
                    for (const fPts of fixedRawPts) {
                        for (let i = 0; i < fPts.length; i++) {
                            const a = fPts[i], b = fPts[(i + 1) % fPts.length];
                            const q = projectPointToSegment(pt, a, b);
                            const d = Math.hypot(pt.x - q.x, pt.y - q.y);
                            if (d > 0.3 && d < bestD) { bestD = d; bestQ = q; }
                        }
                    }
                    if (bestQ) { snappedEdge = true; return { x: Math.round(bestQ.x * 10) / 10, y: Math.round(bestQ.y * 10) / 10 }; }
                    return pt;
                });
            }

            if (subtracted || modified || snappedEdge) {
                // 맞닿은 경계의 미세 돌출 삼각형/꺾임 제거 → 깔끔한 직선 경계
                nextPts = mtCleanSliverVertices(nextPts, 5.5);
                if (nextPts.length >= 3) {
                    const d = mtSetWorldPoints(s.polygonElement, nextPts);
                    if (d) s.pathData = d;
                    if (s.isCustom && typeof persistCustomShape === 'function') persistCustomShape(s.polygonElement);
                    if (typeof shapeRelabel === 'function') shapeRelabel(s, true);
                    fixedPolys.push(toRing(nextPts));
                    fixedRawPts.push(nextPts);
                    changedCnt++;
                    return;
                }
            }
            fixedPolys.push(toRing(origPts));
            fixedRawPts.push(origPts);
        });

        if (changedCnt > 0 && typeof syncSvgCache === 'function') syncSvgCache();
        mtSyncAll();
        if (typeof showToast === 'function') {
            showToast(changedCnt > 0
                ? `도형 맞춤 정리 완료: ${changedCnt}건 겹침·돌출 보정 및 공유 경계선 1줄 정리`
                : '공유 경계선을 1줄로 정리했습니다. (겹침 없음)', 2200);
        }
    }

    // 5. 미연결 매장 자동 강조 + 6/6 최대치 배지
    function mtRenderBadgesAndMissing() {
        const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
        if (!svgEl || !FLOORS || !FLOORS[currentFloorIdx]) return;
        svgEl.querySelector('#mt-badges-layer')?.remove();

        const floorCode = FLOORS[currentFloorIdx].code;
        const lines = (typeof getFloorUtilityLines === 'function' ? getFloorUtilityLines(floorCode) : []) || [];
        const activeTypes = typeof utilLineFilterState !== 'undefined'
            ? Object.keys(utilLineFilterState).filter(k => utilLineFilterState[k])
            : ['power', 'water', 'gas', 'drain'];

        const layer = document.createElementNS(SVG_NS, 'g');
        layer.setAttribute('id', 'mt-badges-layer');

        let missingCnt = 0;
        (currentStores || []).forEach(s => {
            if (!s || !s.polygonElement || (typeof isCorridorStore === 'function' && isCorridorStore(s))) return;
            if (/후방복도/.test(String(s.name || ''))) return;
            const myLines = lines.filter(l => (l.sourceStoreId && l.sourceStoreId === s.id) || (l.sourceName && l.sourceName === s.name));
            if (s.type !== 'utility') {
                const hasActive = myLines.some(l => activeTypes.includes(l.subType || 'power'));
                if (!hasActive) {
                    missingCnt++;
                    if (mtMissingOn) {
                        const clone = s.polygonElement.cloneNode(false);
                        clone.removeAttribute('id');
                        clone.setAttribute('class', 'mt-missing-outline');
                        clone.setAttribute('fill', 'none');
                        clone.setAttribute('stroke', '#B42318');
                        clone.setAttribute('stroke-width', '3');
                        clone.setAttribute('stroke-dasharray', '7,5');
                        clone.setAttribute('style', 'pointer-events:none;');
                        layer.appendChild(clone);
                    }
                }
                if (myLines.length >= 6) {
                    const bg = document.createElementNS(SVG_NS, 'rect');
                    bg.setAttribute('x', (s.x - 18).toFixed(1));
                    bg.setAttribute('y', (s.y + 14).toFixed(1));
                    bg.setAttribute('width', '36');
                    bg.setAttribute('height', '17');
                    bg.setAttribute('rx', '2');
                    bg.setAttribute('fill', '#1E3A5F');
                    layer.appendChild(bg);
                    const t = document.createElementNS(SVG_NS, 'text');
                    t.setAttribute('x', s.x.toFixed(1));
                    t.setAttribute('y', (s.y + 26).toFixed(1));
                    t.setAttribute('text-anchor', 'middle');
                    t.setAttribute('fill', '#FFFFFF');
                    t.setAttribute('font-size', '10');
                    t.setAttribute('font-weight', '700');
                    t.textContent = `${myLines.length}/6`;
                    layer.appendChild(t);
                }
            }
        });

        svgEl.appendChild(layer);
        const btn = document.getElementById('btn-mt-missing');
        if (btn) {
            btn.classList.toggle('on', mtMissingOn);
            btn.textContent = `미연결 매장 강조: ${mtMissingOn ? '켜짐' : '꺼짐'} (${missingCnt}곳)`;
        }
    }

    function mtToggleMissingStores() {
        mtMissingOn = !mtMissingOn;
        mtRenderBadgesAndMissing();
    }

    // 6. 위·아래층 외벽 + 기능실 일괄 복사 (덮어쓰기 확인창)
    function mtCopyWallAndUtils(dir) {
        if (!FLOORS || !FLOORS[currentFloorIdx]) return;
        const targetIdx = currentFloorIdx + dir;
        if (targetIdx < 0 || targetIdx >= FLOORS.length) {
            if (typeof showToast === 'function') showToast(dir < 0 ? '최상층입니다.' : '최하층입니다.', 1800);
            return;
        }
        const srcCode = FLOORS[currentFloorIdx].code;
        const dstCode = FLOORS[targetIdx].code;
        const srcWalls = (getFloorZones(srcCode) || []).filter(z => z.category === 'wall');
        const srcUtils = (getCustomStores(srcCode) || []).filter(c => c.type === 'utility' && c.kind !== (typeof CORRIDOR_KIND !== 'undefined' ? CORRIDOR_KIND : 'corridor'));
        if (!srcWalls.length && !srcUtils.length) {
            if (typeof showToast === 'function') showToast('복사할 외벽이나 기능실이 없습니다.', 2000);
            return;
        }
        const dstZones = getFloorZones(dstCode) || [];
        const dstCustoms = getCustomStores(dstCode) || [];
        const dstHas = dstZones.some(z => z.category === 'wall') || dstCustoms.some(c => c.type === 'utility');
        if (dstHas && !confirm(`${dstCode}에 이미 외벽 또는 기능실이 있습니다. 덮어쓰고 복사할까요?`)) return;

        const nextZones = dstZones.filter(z => z.category !== 'wall').concat(
            srcWalls.map(w => Object.assign({}, w, { id: 'wall_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), points: w.points.map(p => ({ x: p.x, y: p.y })) }))
        );
        saveFloorZones(dstCode, nextZones);

        const nextCustoms = dstCustoms.filter(c => c.type !== 'utility').concat(
            srcUtils.map(u => Object.assign({}, u, { id: 'util_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: (u.name || '').replace(srcCode, dstCode) }))
        );
        saveCustomStores(dstCode, nextCustoms);
        if (typeof showToast === 'function') showToast(`${srcCode}의 외벽(${srcWalls.length})·기능실(${srcUtils.length})을 ${dstCode}로 복사했습니다.`, 2400);
    }

    // ── 4번(신규): 기존 그려져 있는 바닥 삭제 (복도가 바닥 기능 대체) ──
    function mtPurgeFloorZones() {
        if (typeof FLOORS === 'undefined' || typeof currentFloorIdx === 'undefined') return;
        const fl = FLOORS[currentFloorIdx];
        if (!fl || typeof getFloorZones !== 'function') return;
        const zones = getFloorZones(fl.code) || [];
        if (zones.some(z => z && z.category === 'floor')) {
            const cleaned = zones.filter(z => !z || z.category !== 'floor');
            if (typeof saveFloorZones === 'function') saveFloorZones(fl.code, cleaned);
        }
        const svgEl = document.querySelector('#map-container svg');
        if (svgEl) {
            const fu = svgEl.querySelector('#floor-user'); if (fu) fu.textContent = '';
            const fv = svgEl.querySelector('#floor-vacant'); if (fv) fv.textContent = '';
            const fo = svgEl.querySelector('#floor-outline-layer'); if (fo) fo.textContent = '';
        }
    }

    // ── 3번(신규): 드로잉 완료(버튼·Enter) → 저장 후 뷰어 모드 복귀 ──
    function mtCompleteDrawingAndExit() {
        mtSetCorridorEraser(false);
        if (typeof drawingPoints !== 'undefined' && drawingPoints.length >= 3 && typeof finishDrawingPolygon === 'function') {
            finishDrawingPolygon();
            return;
        }
        mtSaveCorridorEraser();
        if (typeof syncSvgCache === 'function') syncSvgCache();
        if (typeof exitAddStoreMode === 'function') exitAddStoreMode();
        if (typeof showToast === 'function') showToast('저장하고 뷰어 모드로 돌아왔습니다.');
    }

    // ── 7번(개편) + 추가 개선안 1·2: 클릭 바닥 색상 지우개 + 되돌리기 + 도형 자동 숨기기 연동 + 일괄 흰색 정리 ──
    let mtCorridorEraserOn = false;
    let mtPrevHideBeforeEraser = false;
    let mtHoveredBgEl = null;
    let mtErasedBgIdsByFloor = {};
    let mtEraserUndoByFloor = {};
    let mtEraserEventsBound = false;

    // 지우개 보호 대상: 외벽·안전구역·인포·심벌·배관선·공조존·임시그리기선 (매장·기능실·후방복도 도형 및 비-흰색 바닥 조각은 지우개로 클릭 삭제 가능!)
    const MT_PROTECTED_SEL = '#safety-zones-layer, #info-layer, #map-symbols-layer, #utility-lines-layer, #hvac-zones-layer, #temp-drawing-layer, #temp-zone-drawing-layer, #mt-shared-borders-layer, #mt-badges-layer, #mt-exterior-cover-layer, #mt-first-pt-guide, #mt-shift-guide, #shape-edit-handles, #eraser-defs, defs';

    function mtEraserKey(code) {
        const bId = (typeof currentBuildingId !== 'undefined' && currentBuildingId && currentBuildingId !== 'avenuel') ? '_' + currentBuildingId : '';
        return `lotte_corridor_bg_erase_${code}${bId}`;
    }

    function mtCurrentFloorCode() {
        return (typeof FLOORS !== 'undefined' && typeof currentFloorIdx !== 'undefined' && FLOORS[currentFloorIdx]) ? FLOORS[currentFloorIdx].code : null;
    }

    function mtLoadErasedBgIds(code) {
        if (!code) return [];
        if (mtErasedBgIdsByFloor[code]) return mtErasedBgIdsByFloor[code];
        try {
            const raw = typeof mapStore !== 'undefined' ? mapStore.getItem(mtEraserKey(code)) : localStorage.getItem(mtEraserKey(code));
            const arr = raw ? JSON.parse(raw) : [];
            mtErasedBgIdsByFloor[code] = Array.isArray(arr) ? arr : [];
        } catch (e) { mtErasedBgIdsByFloor[code] = []; }
        return mtErasedBgIdsByFloor[code];
    }

    function mtSaveCorridorEraser(code) {
        const fc = code || mtCurrentFloorCode();
        if (!fc || !mtErasedBgIdsByFloor[fc]) return;
        try {
            const str = JSON.stringify(mtErasedBgIdsByFloor[fc]);
            if (typeof mapStore !== 'undefined') mapStore.setItem(mtEraserKey(fc), str);
            else localStorage.setItem(mtEraserKey(fc), str);
        } catch (e) {}
    }

    function mtIsProtectedBgEl(el) {
        if (!el || el.nodeType !== 1) return true;
        const tag = el.tagName.toLowerCase();
        if (!['path', 'polygon', 'rect', 'circle', 'ellipse', 'line', 'polyline'].includes(tag)) return true;
        if (el.closest(MT_PROTECTED_SEL)) return true;
        if (el.classList.contains('building-exterior-wall')) return true;
        return false;
    }

    function mtHasVisiblePaint(el) {
        if (!el || el.style.display === 'none') return false;
        const cs = getComputedStyle(el);
        const fill = el.getAttribute('fill') || cs.fill;
        const stroke = el.getAttribute('stroke') || cs.stroke;
        return mtIsNonWhiteColor(fill) || mtIsNonWhiteColor(stroke);
    }

    function mtIsNonWhiteColor(val) {
        if (!val) return false;
        const s = String(val).trim().toLowerCase();
        if (!s || s === 'none' || s === 'transparent') return false;
        if (s === '#fff' || s === '#ffffff' || s === 'white' || s === 'rgb(255, 255, 255)') return false;
        if (/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(\.0+)?\s*\)$/.test(s)) return false;
        return true;
    }

    function mtPointInRing(x, y, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
            const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function mtPointInWallArea(pt, area) {
        if (!area || !area.length) return true;
        for (const poly of area) {
            if (!poly || !poly[0] || !mtPointInRing(pt.x, pt.y, poly[0])) continue;
            let inHole = false;
            for (let h = 1; h < poly.length; h++) {
                if (mtPointInRing(pt.x, pt.y, poly[h])) { inHole = true; break; }
            }
            if (!inHole) return true;
        }
        return false;
    }

    function mtTagBgElements(svgEl) {
        if (!svgEl) return [];
        const list = [];
        let idx = 0;
        svgEl.querySelectorAll('path, polygon, rect, circle, ellipse, line, polyline').forEach(el => {
            if (mtIsProtectedBgEl(el)) return;
            idx++;
            if (!el.dataset.mtBgId) el.dataset.mtBgId = 'bg_' + idx;
            list.push(el);
        });
        return list;
    }

    function mtApplyErasedBgIds() {
        const svgEl = document.querySelector('#map-container svg');
        const fc = mtCurrentFloorCode();
        if (!svgEl || !fc) return;
        mtTagBgElements(svgEl);
        const ids = new Set(mtLoadErasedBgIds(fc));
        if (!ids.size) return;
        svgEl.querySelectorAll('[data-mt-bg-id]').forEach(el => {
            if (!ids.has(el.dataset.mtBgId)) return;
            if (el.dataset.mtOrigFill === undefined) el.dataset.mtOrigFill = el.getAttribute('fill') || '';
            if (el.dataset.mtOrigStroke === undefined) el.dataset.mtOrigStroke = el.getAttribute('stroke') || '';
            el.style.display = 'none';
            el.setAttribute('stroke', 'none');
        });
    }

    function mtUpdateEraserUndoBtn() {
        const fc = mtCurrentFloorCode();
        const stack = (fc && mtEraserUndoByFloor[fc]) || [];
        const btn = document.getElementById('btn-eraser-undo');
        if (btn) {
            btn.disabled = stack.length === 0;
            btn.textContent = stack.length > 0 ? `되돌리기 (${stack.length})` : '되돌리기';
        }
    }

    function mtEraseBgElement(el) {
        const fc = mtCurrentFloorCode();
        if (!el || !fc || mtIsProtectedBgEl(el)) return false;

        // 1) 등록된 매장·기능실·후방복도 도형(.store-polygon / currentStores)이면 도형 자체를 삭제 (되돌리기 지원)
        if (typeof currentStores !== 'undefined' && Array.isArray(currentStores)) {
            const grp = el.closest('g.store-group');
            const st = currentStores.find(s => s && (s.polygonElement === el || (grp && s.groupElement === grp)));
            if (st && !(typeof isImmutableStore === 'function' && isImmutableStore(st.name))) {
                if (typeof pushUndoState === 'function') pushUndoState('지우개 도형 삭제');
                if (typeof removeOneStore === 'function') {
                    removeOneStore(st);
                } else {
                    st.groupElement?.remove();
                    st.polygonElement?.remove();
                    st.textElement?.remove();
                    const idx = currentStores.indexOf(st);
                    if (idx >= 0) currentStores.splice(idx, 1);
                }
                if (typeof syncSvgCache === 'function') syncSvgCache();
                if (typeof renderStoreList === 'function') renderStoreList(currentStores);
                if (typeof updateUndoButtonState === 'function') updateUndoButtonState();
                mtSyncAll();
                mtShowDeleteUndoBar();
                return true;
            }
        }

        // 2) #corridor-layer / 미등록 잔여 도형 / 단독 선 / 비-흰색 바닥 조각 → 도형과 겹친 테두리 선까지 함께 완전 삭제 (층별 저장 + 되돌리기 지원)
        if (!mtHasVisiblePaint(el)) return false;
        const svgEl = document.querySelector('#map-container svg');
        if (!el.dataset.mtBgId) mtTagBgElements(svgEl);
        const targets = [el];
        // 도형과 같은 위치에 겹쳐 그려진 별도 테두리 선(fill:none + stroke)까지 같이 찾아서 함께 삭제
        try {
            const bb = el.getBBox();
            if (bb && (bb.width > 2 || bb.height > 2) && svgEl) {
                mtTagBgElements(svgEl).forEach(cand => {
                    if (cand === el || cand.style.display === 'none' || !mtHasVisiblePaint(cand)) return;
                    try {
                        const cb = cand.getBBox();
                        if (!cb) return;
                        const sameBox = Math.abs(cb.x - bb.x) <= 8 && Math.abs(cb.y - bb.y) <= 8 &&
                            Math.abs((cb.x + cb.width) - (bb.x + bb.width)) <= 8 &&
                            Math.abs((cb.y + cb.height) - (bb.y + bb.height)) <= 8;
                        if (sameBox) targets.push(cand);
                    } catch (e) {}
                });
            }
        } catch (e) {}

        const ids = mtLoadErasedBgIds(fc);
        const batch = [];
        targets.forEach(t => {
            const id = t.dataset.mtBgId;
            if (!id) return;
            batch.push({
                id,
                el: t,
                origFill: t.getAttribute('fill'),
                origStroke: t.getAttribute('stroke'),
                origDisplay: t.style.display
            });
            t.style.display = 'none';
            t.setAttribute('stroke', 'none');
            t.classList.remove('mt-bg-erase-hover');
            if (!ids.includes(id)) ids.push(id);
        });
        if (!batch.length) return false;
        if (!mtEraserUndoByFloor[fc]) mtEraserUndoByFloor[fc] = [];
        mtEraserUndoByFloor[fc].push(batch);
        mtSaveCorridorEraser(fc);
        mtUpdateEraserUndoBtn();
        mtSyncAll();
        return true;
    }

    function mtUndoCorridorEraser() {
        const fc = mtCurrentFloorCode();
        if (!fc || !mtEraserUndoByFloor[fc] || !mtEraserUndoByFloor[fc].length) return false;
        const batch = mtEraserUndoByFloor[fc].pop();
        const ids = mtLoadErasedBgIds(fc);
        batch.forEach(rec => {
            if (rec.el) {
                if (rec.origFill === null || rec.origFill === undefined) rec.el.removeAttribute('fill');
                else rec.el.setAttribute('fill', rec.origFill);
                if (rec.origStroke === null || rec.origStroke === undefined) rec.el.removeAttribute('stroke');
                else rec.el.setAttribute('stroke', rec.origStroke);
                if (rec.origDisplay !== undefined) rec.el.style.display = rec.origDisplay;
            }
            const idx = ids.indexOf(rec.id);
            if (idx >= 0) ids.splice(idx, 1);
        });
        mtSaveCorridorEraser(fc);
        mtUpdateEraserUndoBtn();
        if (typeof showToast === 'function') showToast(`바닥 지우개 ${batch.length}건을 되돌렸습니다.`, 1400);
        return true;
    }

    // 추가 개선안 2: 외벽 안쪽 비-흰색 잔여 바닥 일괄 흰색 정리 (되돌리기 가능)
    function mtBulkEraseCorridor() {
        const svgEl = document.querySelector('#map-container svg');
        const fc = mtCurrentFloorCode();
        if (!svgEl || !fc) return 0;
        const area = typeof wallArea === 'function' ? wallArea(0) : null;
        const candidates = mtTagBgElements(svgEl);
        const batch = [];
        const ids = mtLoadErasedBgIds(fc);
        candidates.forEach(el => {
            const fill = el.getAttribute('fill') || getComputedStyle(el).fill;
            if (!mtIsNonWhiteColor(fill)) return;
            try {
                const bb = el.getBBox();
                if (!bb || bb.width < 1 || bb.height < 1) return;
                // 전체 외벽보다 큰 배경 캔버스 사각형은 제외
                if (bb.width > 4000 && bb.height > 4000) return;
                const center = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
                if (area && area.length && !mtPointInWallArea(center, area)) return;
                const id = el.dataset.mtBgId;
                batch.push({ id, el, origFill: el.getAttribute('fill'), origStroke: el.getAttribute('stroke') });
                el.setAttribute('fill', '#ffffff');
                el.setAttribute('stroke', 'none');
                if (!ids.includes(id)) ids.push(id);
            } catch (e) {}
        });
        if (!batch.length) {
            if (typeof showToast === 'function') showToast('외벽 안쪽에 정리할 비-흰색 바닥 영역이 없습니다.', 1600);
            return 0;
        }
        if (!mtEraserUndoByFloor[fc]) mtEraserUndoByFloor[fc] = [];
        mtEraserUndoByFloor[fc].push(batch);
        mtSaveCorridorEraser(fc);
        mtUpdateEraserUndoBtn();
        if (typeof showToast === 'function') showToast(`외벽 안쪽 바닥 ${batch.length}곳을 흰색으로 정리했습니다. (되돌리기 가능)`, 2000);
        return batch.length;
    }

    function mtClientToSvgPt(e) {
        if (typeof getSvgPoint === 'function') return getSvgPoint(e);
        const mc = document.getElementById('map-container');
        const fl = (typeof FLOORS !== 'undefined' && typeof currentFloorIdx !== 'undefined') ? FLOORS[currentFloorIdx] : null;
        const sc = (typeof scale !== 'undefined' && scale > 0) ? scale : 1;
        if (!mc || !fl || !fl.crop) return null;
        const r = mc.getBoundingClientRect();
        return { x: fl.crop.minX + (e.clientX - r.left) / sc, y: fl.crop.minY + (e.clientY - r.top) / sc };
    }

    function mtFindErasableAt(e) {
        const svgEl = document.querySelector('#map-container svg');
        if (!svgEl) return null;
        const area = typeof wallArea === 'function' ? wallArea(0) : null;
        const pt = mtClientToSvgPt(e);
        if (pt && area && area.length && !mtPointInWallArea(pt, area)) return null;
        const el = e.target;
        if (el && svgEl.contains(el) && !mtIsProtectedBgEl(el) && mtHasVisiblePaint(el)) return el;
        // 얇은 테두리 선·단독 선(stroke-only path/line/polyline/polygon/rect)은 화면 14px 반경으로 정밀 탐색
        if (pt) {
            const sc = (typeof scale !== 'undefined' && scale > 0) ? scale : 1;
            const tol = 14 / sc;
            let best = null, bestD = tol;
            svgEl.querySelectorAll('line, polyline, path, polygon, rect').forEach(cand => {
                if (mtIsProtectedBgEl(cand) || !mtHasVisiblePaint(cand)) return;
                if (cand.style.display === 'none' || getComputedStyle(cand).display === 'none') return;
                try {
                    const bb = cand.getBBox();
                    if (!bb || pt.x < bb.x - tol || pt.x > bb.x + bb.width + tol || pt.y < bb.y - tol || pt.y > bb.y + bb.height + tol) return;
                    const tag = cand.tagName.toLowerCase();
                    if (tag === 'line') {
                        const a = { x: +cand.getAttribute('x1') || 0, y: +cand.getAttribute('y1') || 0 };
                        const b = { x: +cand.getAttribute('x2') || 0, y: +cand.getAttribute('y2') || 0 };
                        const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(pt, a, b) : a;
                        const d = Math.hypot(pt.x - q.x, pt.y - q.y);
                        if (d < bestD) { bestD = d; best = cand; }
                    } else if (tag === 'rect') {
                        const rx = +cand.getAttribute('x') || 0, ry = +cand.getAttribute('y') || 0;
                        const rw = +cand.getAttribute('width') || 0, rh = +cand.getAttribute('height') || 0;
                        const rPts = [{ x: rx, y: ry }, { x: rx + rw, y: ry }, { x: rx + rw, y: ry + rh }, { x: rx, y: ry + rh }];
                        for (let i = 0; i < 4; i++) {
                            const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(pt, rPts[i], rPts[(i + 1) % 4]) : rPts[i];
                            const d = Math.hypot(pt.x - q.x, pt.y - q.y);
                            if (d < bestD) { bestD = d; best = cand; }
                        }
                    } else {
                        const pts = mtGetWorldPoints(cand);
                        if (pts && pts.length >= 2) {
                            const isClosed = tag === 'polygon' || /[Zz]\s*$/.test(cand.getAttribute('d') || '');
                            const edgeCnt = isClosed ? pts.length : pts.length - 1;
                            for (let i = 0; i < edgeCnt; i++) {
                                const a = pts[i], b = pts[(i + 1) % pts.length];
                                const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(pt, a, b) : a;
                                const d = Math.hypot(pt.x - q.x, pt.y - q.y);
                                if (d < bestD) { bestD = d; best = cand; }
                            }
                        }
                    }
                } catch (err) {}
            });
            if (best) return best;
        }
        return null;
    }

    function mtClearEraserHover() {
        if (mtHoveredBgEl) {
            mtHoveredBgEl.classList.remove('mt-bg-erase-hover');
            mtHoveredBgEl = null;
        }
    }

    function mtBindCorridorEraserEvents() {
        if (mtEraserEventsBound) return;
        mtEraserEventsBound = true;
        const vp = document.getElementById('viewport') || document.getElementById('map-viewport') || document.getElementById('map-container');
        if (!vp) return;
        vp.addEventListener('mousemove', (e) => {
            if (!mtCorridorEraserOn) return;
            const hit = mtFindErasableAt(e);
            if (hit !== mtHoveredBgEl) {
                mtClearEraserHover();
                if (hit) {
                    hit.classList.add('mt-bg-erase-hover');
                    mtHoveredBgEl = hit;
                }
            }
        });
        vp.addEventListener('click', (e) => {
            if (!mtCorridorEraserOn) return;
            if (e.button !== 0 || (typeof isSpacePressed !== 'undefined' && isSpacePressed)) return;
            if (e.target.closest('.drawing-guide-banner, .map-top-right-dock, .panel-sidebar')) return;
            const hit = mtFindErasableAt(e);
            if (hit) {
                e.preventDefault();
                e.stopPropagation();
                mtEraseBgElement(hit);
            }
        }, true);
        document.addEventListener('keydown', (e) => {
            if (!mtCorridorEraserOn) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                if (mtUndoCorridorEraser()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }
        }, true);
    }

    function mtSetCorridorEraser(on) {
        const next = !!on;
        if (next === mtCorridorEraserOn) return;
        mtCorridorEraserOn = next;
        global.mtCorridorEraserOn = mtCorridorEraserOn;
        mtBindCorridorEraserEvents();
        const btn = document.getElementById('btn-corridor-eraser');
        if (btn) btn.classList.toggle('active', mtCorridorEraserOn);
        mtUpdateEraserUndoBtn();
        if (mtCorridorEraserOn) {
            mtClearFirstPtGuide();
            mtClearShiftGuide();
            mtTagBgElements(document.querySelector('#map-container svg'));
            if (typeof showToast === 'function') showToast('바닥 색상 지우개: 외벽 안쪽 흰색이 아닌 영역을 클릭하면 흰색으로 바뀝니다.', 2200);
        } else {
            mtClearEraserHover();
        }
    }

    function mtToggleCorridorEraser() {
        mtSetCorridorEraser(!mtCorridorEraserOn);
    }

    // ── 시안 B · 애플 인돈 미니멀 (Apple Maps Indoor · iF/Red Dot 레퍼런스) 전 층 일괄 적용 ──
    const MT_APPLE_THEME = {
        canvas: '#F5F5F7',
        corridor: '#FFFFFF',
        wall: '#1D1D1F',
        store: '#ECEEF2',
        storeStroke: '#B8BEC8',
        text: '#1D1D1F',
        hvac: '#F3E7D3',
        eps: '#DDEEE5',
        ps: '#DDE8F6',
        av: '#EAE2F5',
        back: '#E4E6EB',
        selected: '#1E3A5F'
    };

    function mtResolveAppleFill(s) {
        if (!s) return MT_APPLE_THEME.store;
        if (s.type !== 'utility') return MT_APPLE_THEME.store;
        const kind = (typeof utilKindOf === 'function' ? utilKindOf(s) : '') || '';
        const nm = String(s.name || '');
        if (/공조/.test(kind) || /공조/.test(nm)) return MT_APPLE_THEME.hvac;
        if (/EPS/i.test(kind) || /EPS/i.test(nm)) return MT_APPLE_THEME.eps;
        if (/^(PS|PD)$/i.test(kind) || /\b(PS|PD)\b/i.test(nm)) return MT_APPLE_THEME.ps;
        if (/AV/i.test(kind) || /\bAV\b/i.test(nm)) return MT_APPLE_THEME.av;
        if (/후방복도/.test(kind) || /후방복도/.test(nm)) return MT_APPLE_THEME.back;
        return MT_APPLE_THEME.back;
    }

    function mtApplyAppleTheme() {
        const svgEl = document.querySelector('#map-container svg');
        if (!svgEl) return;
        (currentStores || []).forEach(s => {
            if (!s || !s.polygonElement) return;
            if (typeof isImmutableStore === 'function' && isImmutableStore(s.name)) return;
            const col = mtResolveAppleFill(s);
            s.polygonElement.setAttribute('fill', col);
            s.fillColor = col;
            if (s.textElement) {
                s.textElement.setAttribute('fill', MT_APPLE_THEME.text);
                s.textElement.querySelectorAll('tspan').forEach(ts => ts.setAttribute('fill', MT_APPLE_THEME.text));
            }
        });
        svgEl.querySelectorAll('#mt-shared-borders-layer line').forEach(ln => {
            ln.setAttribute('stroke', MT_APPLE_THEME.storeStroke);
        });
        svgEl.querySelectorAll('.building-exterior-wall, #safety-zones-layer [data-zone-category="wall"] polygon, #safety-zones-layer [data-zone-category="wall"] polyline').forEach(el => {
            el.setAttribute('stroke', MT_APPLE_THEME.wall);
        });
    }

    // ── 3번(신규): 전 층 외벽 밖 「월드타워」 및 외벽 바깥 배경 영역 삭제 ──
    function mtHideWorldTower() {
        const svgEl = document.querySelector('#map-container svg');
        if (!svgEl) return;
        // 1) 월드타워·서울스카이 도형/텍스트 직접 숨김
        (currentStores || []).forEach(s => {
            if (!s) return;
            const nm = String(s.name || '').replace(/\s+/g, '');
            if (nm.includes('월드타워') || nm.includes('서울스카이')) {
                if (s.groupElement) s.groupElement.style.display = 'none';
                if (s.polygonElement) s.polygonElement.style.display = 'none';
                if (s.textElement) s.textElement.style.display = 'none';
            }
        });
        svgEl.querySelectorAll('text').forEach(t => {
            const txt = String(t.textContent || '').replace(/\s+/g, '');
            if (txt.includes('월드타워') || txt.includes('서울스카이')) {
                const g = t.closest('g.store-group');
                if (g) g.style.display = 'none';
                t.style.display = 'none';
            }
        });

        // 2) 확정 외벽(wallArea) 바깥에 남아 있는 모든 업체 도면 항목(오른쪽 건물 외곽선·월드타워 등) DOM에서 완전 삭제 (외벽 그리기 시 선택 차단)
        svgEl.querySelector('#mt-exterior-cover-layer')?.remove();
        const area = typeof wallArea === 'function' ? wallArea(0) : null;
        if (!area || !area.length) return;
        mtPurgeExteriorSvgElements(svgEl, area);

        const g = document.createElementNS(SVG_NS, 'g');
        g.setAttribute('id', 'mt-exterior-cover-layer');
        g.setAttribute('style', 'pointer-events:none;');
        const outerRect = 'M -100000,-100000 L 200000,-100000 L 200000,200000 L -100000,200000 Z ';
        const wallHole = area.map(poly => poly.map(r => 'M' + r.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z').join('')).join('');
        const cover = document.createElementNS(SVG_NS, 'path');
        cover.setAttribute('d', outerRect + wallHole);
        cover.setAttribute('fill', MT_APPLE_THEME.canvas);
        cover.setAttribute('fill-rule', 'evenodd');
        cover.setAttribute('stroke', 'none');
        g.appendChild(cover);

        // 외벽선(#safety-zones-layer) 및 그리기 임시선(#temp-drawing-layer) 바로 아래에 배치해 외벽선·그리기 점선은 선명히 유지
        const safetyLayer = svgEl.querySelector('#safety-zones-layer');
        if (safetyLayer && safetyLayer.parentNode === svgEl) svgEl.insertBefore(g, safetyLayer);
        else svgEl.appendChild(g);
    }

    // 7번(신규): 전 층 외벽선 바깥에 존재하는 업체 SVG 잔여 요소(건물 외곽선·쇼핑몰·월드타워 등) DOM에서 삭제
    function mtPurgeExteriorSvgElements(svgEl, area) {
        if (!svgEl || !area || !area.length) return 0;
        let wMinX = Infinity, wMinY = Infinity, wMaxX = -Infinity, wMaxY = -Infinity;
        area.forEach(poly => poly.forEach(ring => ring.forEach(q => {
            if (q[0] < wMinX) wMinX = q[0]; if (q[0] > wMaxX) wMaxX = q[0];
            if (q[1] < wMinY) wMinY = q[1]; if (q[1] > wMaxY) wMaxY = q[1];
        })));
        const pad = 35;
        let removed = 0;
        const protectedSel = '#safety-zones-layer, #vendor-stores-layer, #custom-stores-top-layer, #corridor-layer, #info-layer, #map-symbols-layer, #utility-lines-layer, #hvac-zones-layer, #temp-drawing-layer, #temp-zone-drawing-layer, #mt-shared-borders-layer, #mt-badges-layer, #mt-exterior-cover-layer, #mt-first-pt-guide, #mt-shift-guide, #shape-edit-handles, #eraser-defs, defs, clipPath, mask';
        svgEl.querySelectorAll('path, polygon, polyline, rect, circle, ellipse, text, image').forEach(el => {
            if (el.closest(protectedSel)) return;
            try {
                const bb = el.getBBox();
                if (!bb || (bb.width === 0 && bb.height === 0)) return;
                // 전체 외벽 영역을 완전히 감싸는 배경 캔버스는 제외
                if (bb.x <= wMinX && bb.y <= wMinY && bb.x + bb.width >= wMaxX && bb.y + bb.height >= wMaxY) return;
                // 외벽 바운딩 박스(+35px)와 아예 겹치지 않거나, 중심+4모서리가 모두 외벽 밖이면 삭제
                const outsideBox = (bb.x + bb.width < wMinX - pad) || (bb.x > wMaxX + pad) || (bb.y + bb.height < wMinY - pad) || (bb.y > wMaxY + pad);
                if (outsideBox) {
                    el.remove();
                    removed++;
                    return;
                }
                const pts5 = [
                    { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 },
                    { x: bb.x, y: bb.y },
                    { x: bb.x + bb.width, y: bb.y },
                    { x: bb.x, y: bb.y + bb.height },
                    { x: bb.x + bb.width, y: bb.y + bb.height }
                ];
                if (pts5.every(p => !mtPointInWallArea(p, area))) {
                    // 외벽 경계선 자체에 바짝 붙어 있는 요소는 제외
                    const wallSegs = mtCollectWallSegs();
                    const nearWall = pts5.some(p => wallSegs.some(([a, b]) => {
                        const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(p, a, b) : a;
                        return Math.hypot(p.x - q.x, p.y - q.y) <= pad;
                    }));
                    if (!nearWall) {
                        el.remove();
                        removed++;
                    }
                }
            } catch (e) {}
        });
        if (removed > 0 && typeof wallVendorCache !== 'undefined' && wallVendorCache && typeof wallVendorCache.delete === 'function') {
            wallVendorCache.delete(svgEl);
        }
        return removed;
    }

    // ── 신규: 매장·기능실 도형 모두 삭제 (확인 팝업 + 되돌리기 지원) ──
    function mtDeleteAllStoresAndUtils() {
        if (typeof currentStores === 'undefined' || !Array.isArray(currentStores)) return 0;
        const targets = currentStores.filter(s => s && !(typeof isImmutableStore === 'function' && isImmutableStore(s.name)));
        if (!targets.length) {
            if (typeof showToast === 'function') showToast('삭제할 매장·기능실 도형이 없습니다.', 1500);
            return 0;
        }
        if (!window.confirm(`현재 층의 매장·기능실 도형 ${targets.length}개를 정말 모두 삭제할까요?\n(되돌리기 버튼으로 복구할 수 있습니다.)`)) {
            return 0;
        }
        if (typeof pushUndoState === 'function') pushUndoState('매장·기능실 전체 삭제');
        if (typeof closeAllPopovers === 'function') closeAllPopovers();
        targets.slice().forEach(s => {
            if (typeof removeOneStore === 'function') {
                removeOneStore(s);
            } else {
                s.groupElement?.remove();
                s.polygonElement?.remove();
                s.textElement?.remove();
                const idx = currentStores.indexOf(s);
                if (idx >= 0) currentStores.splice(idx, 1);
            }
        });
        const fc = mtCurrentFloorCode();
        if (fc && typeof saveCustomStores === 'function') saveCustomStores(fc, []);
        if (typeof syncSvgCache === 'function') syncSvgCache();
        if (typeof renderStoreList === 'function') renderStoreList(currentStores);
        if (typeof updateUndoButtonState === 'function') updateUndoButtonState();
        mtSyncAll();
        mtShowDeleteUndoBar();
        if (typeof showToast === 'function') showToast(`매장·기능실 ${targets.length}개를 모두 삭제했습니다. (되돌리기 가능)`, 2200);
        return targets.length;
    }

    // ── 추가 개선안 3: 도형 삭제 직후 5초 원클릭 「되돌리기」 안내바 ──
    let mtDeleteUndoTimer = null;
    function mtShowDeleteUndoBar() {
        let bar = document.getElementById('mt-delete-undo-bar');
        if (bar) bar.remove();
        if (mtDeleteUndoTimer) clearTimeout(mtDeleteUndoTimer);
        bar = document.createElement('div');
        bar.id = 'mt-delete-undo-bar';
        bar.innerHTML = '<span>도형이 삭제되었습니다.</span><button type="button" id="btn-mt-delete-undo">되돌리기</button>';
        document.body.appendChild(bar);
        bar.querySelector('#btn-mt-delete-undo').onclick = () => {
            if (typeof handleUndo === 'function') handleUndo();
            setTimeout(mtSyncAll, 60);
            bar.remove();
        };
        mtDeleteUndoTimer = setTimeout(() => { bar.remove(); }, 5000);
    }

    // ── 2번 + 추가 개선안 1·2: 기능실 이동 후 기존 매장 파임(노치) 자동 채움 + 방향키 1px/10px 미세조정 + 연결선 자동 재계산 ──
    let mtUtilEditStore = null;
    let mtUtilOrigWorldPts = null;
    let mtUtilArrowBound = false;

    function mtBindUtilArrowKeys() {
        if (mtUtilArrowBound) return;
        mtUtilArrowBound = true;
        document.addEventListener('keydown', (e) => {
            if (typeof shapeEdit === 'undefined' || !shapeEdit || !shapeEdit.store || shapeEdit.store.type !== 'utility') return;
            const tag = document.activeElement && document.activeElement.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            const step = e.shiftKey ? 10 : 1;
            let dx = 0, dy = 0;
            if (e.key === 'ArrowLeft') dx = -step;
            else if (e.key === 'ArrowRight') dx = step;
            else if (e.key === 'ArrowUp') dy = -step;
            else if (e.key === 'ArrowDown') dy = step;
            else return;
            e.preventDefault();
            const p0 = shapeEdit.store.polygonElement;
            if (!p0 || typeof shapePts !== 'function' || typeof pointsToPathD !== 'function') return;
            const cur = shapePts(p0);
            if (!cur || cur.length < 3) return;
            const moved = cur.map(q => ({ x: Math.round((q.x + dx) * 10) / 10, y: Math.round((q.y + dy) * 10) / 10 }));
            p0.setAttribute('d', pointsToPathD(moved));
            if (typeof drawShapeHandles === 'function') drawShapeHandles();
            if (typeof shapeRelabel === 'function') shapeRelabel(shapeEdit.store, true);
        });
    }

    function mtBBoxOfPts(pts) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        pts.forEach(p => {
            if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        });
        return { minX, minY, maxX, maxY };
    }

    function mtHealStoresAfterUtilMove(utilStore, origPts, newPts) {
        if (!utilStore || !origPts || origPts.length < 3 || !newPts || newPts.length < 3) return 0;
        if (typeof polygonClipping === 'undefined') return 0;
        // 이동량 확인 (2px 미만이면 미이동으로 간주)
        const c0 = { x: origPts.reduce((s, p) => s + p.x, 0) / origPts.length, y: origPts.reduce((s, p) => s + p.y, 0) / origPts.length };
        const c1 = { x: newPts.reduce((s, p) => s + p.x, 0) / newPts.length, y: newPts.reduce((s, p) => s + p.y, 0) / newPts.length };
        if (Math.hypot(c1.x - c0.x, c1.y - c0.y) < 2) return 0;

        const toRing = pts => {
            const r = pts.map(p => [p.x, p.y]);
            if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([r[0][0], r[0][1]]);
            return [[r]];
        };
        const origPoly = toRing(origPts);
        const newPoly = toRing(newPts);
        let vacated = origPoly;
        try {
            const diff = polygonClipping.difference(origPoly, newPoly);
            if (diff && diff.length) vacated = diff;
        } catch (e) {}

        const origBB = mtBBoxOfPts(origPts);
        const newBB = mtBBoxOfPts(newPts);
        let healedCnt = 0;

        (currentStores || []).forEach(s => {
            if (!s || s === utilStore || s.type === 'utility' || !s.polygonElement) return;
            if (typeof isCorridorEl === 'function' && isCorridorEl(s.polygonElement)) return;
            if (typeof isImmutableStore === 'function' && isImmutableStore(s.name)) return;
            const sPts = mtGetWorldPoints(s.polygonElement);
            if (!sPts || sPts.length < 3) return;
            const sBB = mtBBoxOfPts(sPts);
            let sPoly = toRing(sPts);
            let changed = false;

            // (A) 원래 기능실 자리(origPts)와 맞닿아 파여 있거나 겹쳐 있던 매장 → vacated 영역을 합쳐 자동으로 메움
            const nearOrig = !(sBB.maxX < origBB.minX - 8 || sBB.minX > origBB.maxX + 8 || sBB.maxY < origBB.minY - 8 || sBB.minY > origBB.maxY + 8);
            if (nearOrig) {
                let touchCnt = 0;
                // 매장 꼭짓점이 기능실 변에 맞닿은 수 + 기능실 꼭짓점이 매장 변에 맞닿은 수 모두 검사
                const countTouch = (ptsA, ptsB) => {
                    let c = 0;
                    ptsA.forEach(p => {
                        for (let i = 0; i < ptsB.length; i++) {
                            const a = ptsB[i], b = ptsB[(i + 1) % ptsB.length];
                            const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(p, a, b) : a;
                            if (Math.hypot(p.x - q.x, p.y - q.y) <= 8) { c++; break; }
                        }
                    });
                    return c;
                };
                touchCnt = Math.max(countTouch(sPts, origPts), countTouch(origPts, sPts));
                let overlappedOrig = false;
                try {
                    const oi = polygonClipping.intersection(sPoly, origPoly);
                    overlappedOrig = (oi || []).reduce((acc, poly) => acc + (poly && poly[0] ? ringArea(poly[0]) : 0), 0) > 2;
                } catch (e) {}
                if (touchCnt >= 2 || overlappedOrig) {
                    try {
                        const u = polygonClipping.union(sPoly, vacated);
                        if (u && u.length === 1 && u[0] && u[0][0] && u[0][0].length >= 4) {
                            sPoly = u;
                            changed = true;
                        }
                    } catch (e) {}
                }
            }

            // (B) 새로 이동한 기능실 자리(newPoly)와 겹치는 매장이 있으면 깔끔히 차집합 보정
            const nearNew = !(sBB.maxX < newBB.minX - 2 || sBB.minX > newBB.maxX + 2 || sBB.maxY < newBB.minY - 2 || sBB.minY > newBB.maxY + 2);
            if (nearNew) {
                try {
                    const inter = polygonClipping.intersection(sPoly, newPoly);
                    const interArea = (inter || []).reduce((acc, poly) => acc + (poly && poly[0] ? ringArea(poly[0]) : 0), 0);
                    if (interArea > 2) {
                        const diff = polygonClipping.difference(sPoly, newPoly);
                        if (diff && diff.length) { sPoly = diff; changed = true; }
                    }
                } catch (e) {}
            }

            if (changed) {
                let best = null, bestA = 0;
                sPoly.forEach(poly => {
                    if (!poly || !poly[0] || poly[0].length < 4) return;
                    const a = ringArea(poly[0]);
                    if (a > bestA) { bestA = a; best = poly[0]; }
                });
                if (best && bestA > 20) {
                    let nextPts = best.slice(0, -1).map(q => ({ x: Math.round(q[0] * 10) / 10, y: Math.round(q[1] * 10) / 10 }));
                    nextPts = mtCleanSliverVertices(nextPts, 5.5);
                    if (nextPts.length >= 3) {
                        const d = mtSetWorldPoints(s.polygonElement, nextPts);
                        if (d) s.pathData = d;
                        if (s.isCustom && typeof persistCustomShape === 'function') persistCustomShape(s.polygonElement);
                        if (typeof shapeRelabel === 'function') shapeRelabel(s, true);
                        healedCnt++;
                    }
                }
            }
        });

        // 추가 개선안 2: 기능실 이동 시 연결된 설비 선 자동 재계산
        const fc = mtCurrentFloorCode();
        if (fc && typeof renderFloorUtilityLines === 'function') {
            try {
                if (typeof rerouteFloorUtilityLines === 'function') rerouteFloorUtilityLines(fc);
                renderFloorUtilityLines(fc);
            } catch (e) {}
        }
        if (healedCnt > 0) {
            if (typeof syncSvgCache === 'function') syncSvgCache();
            if (typeof showToast === 'function') showToast(`기능실 이동 완료: 기존 매장 ${healedCnt}곳의 빈 영역을 자동으로 채웠습니다.`, 2200);
        }
        return healedCnt;
    }

    function mtSyncAll() {
        mtUpdateFloorBigLabel();
        mtTagUtilCorridors();
        mtPurgeFloorZones();
        mtApplyOuterWallMask();
        mtRenderSharedBorders();
        mtApplyAppleTheme();
        mtHideWorldTower();
        mtApplyErasedBgIds();
        mtUpdateEraserUndoBtn();
        mtRenderBadgesAndMissing();
    }

    // 기존 지도 함수들에 비침습적 훅 연결 (새 도형 생성·저장·취소·삭제·되돌리기·층 이동·편집 모드 진입/종료 즉시 반영!)
    function installHooks() {
        mtBindUtilArrowKeys();
        const wrap = (fnName, afterFn, beforeFn) => {
            if (typeof global[fnName] !== 'function') return;
            const orig = global[fnName];
            global[fnName] = function () {
                if (beforeFn) beforeFn.apply(this, arguments);
                const r = orig.apply(this, arguments);
                if (r && typeof r.then === 'function') return r.then(val => { afterFn(); return val; });
                afterFn();
                return r;
            };
        };

        wrap('renderFloorZones', mtSyncAll);
        wrap('bringZoneLayersToFront', mtSyncAll);
        wrap('finishDrawingPolygon', () => { mtClearFirstPtGuide(); mtClearShiftGuide(); mtSyncAll(); });
        wrap('saveStoreEdit', () => {
            if (mtUtilEditStore && mtUtilOrigWorldPts && mtUtilEditStore.polygonElement) {
                const newPts = mtGetWorldPoints(mtUtilEditStore.polygonElement);
                mtHealStoresAfterUtilMove(mtUtilEditStore, mtUtilOrigWorldPts, newPts);
            }
            mtUtilEditStore = null;
            mtUtilOrigWorldPts = null;
            mtSyncAll();
        });
        wrap('cancelStoreEdit', () => {
            mtUtilEditStore = null;
            mtUtilOrigWorldPts = null;
            mtSyncAll();
        });
        // 1번(신규) + 추가 개선안 3: 실제 삭제 함수(deleteCurrentStore / removeOneStore / performUndo) 훅 연결
        wrap('deleteCurrentStore', () => { mtSyncAll(); mtShowDeleteUndoBar(); });
        wrap('removeOneStore', mtSyncAll);
        wrap('handleUndo', mtSyncAll);
        wrap('renderFloorUtilityLines', mtRenderBadgesAndMissing);

        // 매장 도형 편집 진입 시 매장명 드래그 이동 보장 + 기능실 이동 전 원본 좌표 기록
        wrap('startShapeEdit', () => {
            if (typeof shapeEdit !== 'undefined' && shapeEdit && shapeEdit.store) {
                if (shapeEdit.store.textElement) {
                    const te = shapeEdit.store.textElement;
                    te.classList.add('lbl-movable');
                    te.style.pointerEvents = 'auto';
                    te.style.cursor = 'move';
                }
                if (shapeEdit.store.type === 'utility' && shapeEdit.store.polygonElement) {
                    mtUtilEditStore = shapeEdit.store;
                    mtUtilOrigWorldPts = mtGetWorldPoints(shapeEdit.store.polygonElement);
                } else {
                    mtUtilEditStore = null;
                    mtUtilOrigWorldPts = null;
                    // 5번(신규): 기존 매장 편집 진입 시 외벽 곡선을 따라 그려진 꼭짓점을 외벽 바깥쪽 직선 사각형 모서리로 자동 변환
                    if (shapeEdit.store.polygonElement) {
                        const wallSegs = mtCollectWallSegs();
                        const curPts = mtGetWorldPoints(shapeEdit.store.polygonElement);
                        const sq = mtSquareOuterWallRun(curPts, wallSegs, 18);
                        if (sq && sq.length >= 3) {
                            mtSetWorldPoints(shapeEdit.store.polygonElement, sq);
                            if (typeof drawShapeHandles === 'function') drawShapeHandles();
                            if (typeof showToast === 'function') showToast('외벽 곡선 꼭짓점을 사각형 모서리로 자동 정리했습니다.', 1600);
                        }
                    }
                }
            }
        });

        // 층 이동 시 「도형 전부 숨기기」 자동 해제 + 지우개 해제 + 층 표시 갱신
        wrap('selectFloor', () => {
            if (mtCorridorEraserOn) mtSetCorridorEraser(false);
            if (mtHideAllShapes) mtSetHideAllShapes(false);
            mtClearFirstPtGuide();
            mtClearShiftGuide();
            mtUtilEditStore = null;
            mtUtilOrigWorldPts = null;
            mtSyncAll();
        });

        // 매장 추가/편집 모드 진입·종료 시 body.mt-shape-edit-mode 토글 (후방복도 편집 전용 클릭 허용)
        wrap('toggleAddStoreMode', () => {
            document.body.classList.toggle('mt-shape-edit-mode', typeof isDrawingMode !== 'undefined' && !!isDrawingMode);
            if (typeof isDrawingMode === 'undefined' || !isDrawingMode) {
                mtSetCorridorEraser(false);
                mtClearFirstPtGuide();
                mtClearShiftGuide();
            }
        });
        wrap('exitAddStoreMode', () => {
            document.body.classList.remove('mt-shape-edit-mode');
            mtSetCorridorEraser(false);
            mtClearFirstPtGuide();
            mtClearShiftGuide();
        });
    }

    Object.assign(global, {
        MT_APPLE_THEME,
        mtApplyAppleTheme,
        mtHideWorldTower,
        mtHealStoresAfterUtilMove,
        mtShowDeleteUndoBar,
        mtDeleteAllStoresAndUtils,
        mtApplyOuterWallMask,
        mtRenderSharedBorders,
        mtRenderBadgesAndMissing,
        mtToggleMissingStores,
        mtToggleHideAllShapes,
        mtSetHideAllShapes,
        mtRunShapeNormalize,
        mtSquareOuterWallRun,
        mtCleanSliverVertices,
        mtSnapToFirstPoint,
        mtClearFirstPtGuide,
        mtSnapWithShift,
        mtClearShiftGuide,
        mtCompleteDrawingAndExit,
        mtToggleCorridorEraser,
        mtSetCorridorEraser,
        mtUndoCorridorEraser,
        mtBulkEraseCorridor,
        mtEraseBgElement,
        mtFindErasableAt,
        mtPurgeFloorZones,
        mtCopyWallAndUtils,
        mtSyncAll
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installHooks);
    else installHooks();
})(window);

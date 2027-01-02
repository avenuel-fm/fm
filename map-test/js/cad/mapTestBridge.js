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
            .filter(p => !(typeof isCorridorEl === 'function' && isCorridorEl(p)));
        if (!polys.length) return;

        const seen = new Map();
        const keyOf = (a, b) => {
            const p1 = Math.round(a.x) + ',' + Math.round(a.y);
            const p2 = Math.round(b.x) + ',' + Math.round(b.y);
            return p1 < p2 ? p1 + '|' + p2 : p2 + '|' + p1;
        };

        polys.forEach(p => {
            const pts = rtPathPoints(p);
            if (!pts || pts.length < 3) return;
            p.setAttribute('stroke', 'none');
            for (let i = 0; i < pts.length; i++) {
                const a = pts[i], b = pts[(i + 1) % pts.length];
                if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) continue;
                const k = keyOf(a, b);
                if (!seen.has(k)) seen.set(k, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
            }
        });

        const layer = document.createElementNS(SVG_NS, 'g');
        layer.setAttribute('id', 'mt-shared-borders-layer');
        layer.setAttribute('style', 'pointer-events:none;');
        if (svgEl.querySelector('#mt-outer-wall-clip')) {
            layer.setAttribute('clip-path', 'url(#mt-outer-wall-clip)');
        }
        seen.forEach(seg => {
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

    // 3번(신규): 외벽 곡선을 따라 수많은 점으로 그려진 매장 도형을 외벽 바깥쪽 직선 사각형 모서리로 단순화 (바깥 부분은 외벽 클리핑으로 숨김)
    function mtSquareOuterWallRun(pts, wallSegs) {
        if (!pts || pts.length < 5 || !wallSegs || !wallSegs.length) return null;
        const distToWall = p => {
            let best = Infinity;
            for (const [a, b] of wallSegs) {
                const q = typeof projectPointToSegment === 'function' ? projectPointToSegment(p, a, b) : a;
                const d = Math.hypot(p.x - q.x, p.y - q.y);
                if (d < best) best = d;
            }
            return best;
        };
        const onWall = pts.map(p => distToWall(p) <= 10);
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

    // 4. 도형 맞춤 정리 개편: 외벽 곡선 도형 직선화 + 겹침 자동 제거 + 공유 경계선 1줄 정리 (외벽 자르기 X)
    function mtRunShapeNormalize() {
        if (typeof polygonClipping === 'undefined' || typeof rtPathPoints !== 'function') {
            mtSyncAll();
            return;
        }
        const wallSegs = mtCollectWallSegs();
        const rank = s => (s.type === 'utility' ? 2 : 0) + (s.isCustom ? 1 : 0);
        const list = (currentStores || [])
            .filter(s => s && s.polygonElement && !(typeof isCorridorEl === 'function' && isCorridorEl(s.polygonElement)) && !(typeof isImmutableStore === 'function' && isImmutableStore(s.name)))
            .sort((a, b) => rank(a) - rank(b));

        const toRing = pts => {
            const r = pts.map(p => [p.x, p.y]);
            if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([r[0][0], r[0][1]]);
            return [[r]];
        };

        const fixedPolys = [];
        let changedCnt = 0;

        if (typeof pushUndoState === 'function') pushUndoState('도형 맞춤 정리');

        list.forEach(s => {
            let origPts = rtPathPoints(s.polygonElement);
            if (!origPts || origPts.length < 3) return;
            let modified = false;

            // (1) 외벽 곡선을 따라 수많은 점이 찍힌 도형 → 외벽 바깥쪽 직선 모서리로 단순화
            const squared = mtSquareOuterWallRun(origPts, wallSegs);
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
                    if (interArea > 5) {
                        const diff = polygonClipping.difference(cur, prev);
                        if (diff && diff.length) {
                            cur = diff;
                            subtracted = true;
                        }
                    }
                } catch (e) {}
            }

            if (subtracted || modified) {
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
                if (nextPts.length >= 3) {
                    const d = 'M ' + nextPts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ') + ' Z';
                    s.polygonElement.setAttribute('d', d);
                    if (s.isCustom && typeof persistCustomShape === 'function') persistCustomShape(s.polygonElement);
                    if (typeof shapeRelabel === 'function') shapeRelabel(s, true);
                    fixedPolys.push(toRing(nextPts));
                    changedCnt++;
                    return;
                }
            }
            fixedPolys.push(toRing(origPts));
        });

        if (changedCnt > 0 && typeof syncSvgCache === 'function') syncSvgCache();
        mtSyncAll();
        if (typeof showToast === 'function') {
            showToast(changedCnt > 0
                ? `도형 맞춤 정리 완료: ${changedCnt}건 보정 및 공유 경계선 1줄 정리`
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

    // ── 3번(신규): 30px 네모 복도 지우개 (매장·기능실·외벽 보호, 외벽 안쪽 복도만 흰색 덮어쓰기) ──
    let mtCorridorEraserOn = false;
    let mtEraserDrawing = false;
    let mtEraserLastPt = null;
    let mtEraserStrokesByFloor = {};
    let mtEraserCursorEl = null;
    let mtEraserEventsBound = false;

    function mtEraserKey(code) {
        const bId = (typeof currentBuildingId !== 'undefined' && currentBuildingId && currentBuildingId !== 'avenuel') ? '_' + currentBuildingId : '';
        return `lotte_corridor_eraser_${code}${bId}`;
    }

    function mtLoadCorridorEraser(code) {
        if (!code) return [];
        if (mtEraserStrokesByFloor[code]) return mtEraserStrokesByFloor[code];
        try {
            const raw = typeof mapStore !== 'undefined' ? mapStore.getItem(mtEraserKey(code)) : localStorage.getItem(mtEraserKey(code));
            const arr = raw ? JSON.parse(raw) : [];
            mtEraserStrokesByFloor[code] = Array.isArray(arr) ? arr : [];
        } catch (e) { mtEraserStrokesByFloor[code] = []; }
        return mtEraserStrokesByFloor[code];
    }

    function mtSaveCorridorEraser(code) {
        if (typeof FLOORS === 'undefined' || typeof currentFloorIdx === 'undefined') return;
        const fl = FLOORS[currentFloorIdx];
        const fc = code || (fl && fl.code);
        if (!fc || !mtEraserStrokesByFloor[fc]) return;
        try {
            const str = JSON.stringify(mtEraserStrokesByFloor[fc]);
            if (typeof mapStore !== 'undefined') mapStore.setItem(mtEraserKey(fc), str);
            else localStorage.setItem(mtEraserKey(fc), str);
        } catch (e) { /* 저장 용량 무시 */ }
    }

    function mtEnsureCorridorEraserLayer(svgEl) {
        if (!svgEl) return null;
        let layer = svgEl.querySelector('#mt-corridor-eraser-layer');
        if (!layer) {
            layer = document.createElementNS(SVG_NS, 'g');
            layer.setAttribute('id', 'mt-corridor-eraser-layer');
            layer.style.pointerEvents = 'none';
            const anchor = svgEl.querySelector('#corridor-layer') || svgEl.querySelector('#vendor-stores-layer') || svgEl.querySelector('#custom-stores-top-layer') || svgEl.querySelector('#safety-zones-layer');
            if (anchor && anchor.parentNode === svgEl) svgEl.insertBefore(layer, anchor);
            else svgEl.appendChild(layer);
        }
        // 외벽 안쪽만 흰색으로 덮어쓰도록 외벽 클립 적용
        if (svgEl.querySelector('#mt-outer-wall-clip')) {
            layer.setAttribute('clip-path', 'url(#mt-outer-wall-clip)');
        } else {
            layer.removeAttribute('clip-path');
        }
        return layer;
    }

    function mtRenderCorridorEraser() {
        const svgEl = document.querySelector('#map-container svg');
        if (!svgEl || typeof FLOORS === 'undefined' || typeof currentFloorIdx === 'undefined') return;
        const fl = FLOORS[currentFloorIdx];
        if (!fl) return;
        const layer = mtEnsureCorridorEraserLayer(svgEl);
        if (!layer) return;
        const items = mtLoadCorridorEraser(fl.code);
        layer.textContent = '';
        items.forEach(it => {
            const r = document.createElementNS(SVG_NS, 'rect');
            r.setAttribute('x', (it.x - it.s / 2).toFixed(1));
            r.setAttribute('y', (it.y - it.s / 2).toFixed(1));
            r.setAttribute('width', it.s.toFixed(1));
            r.setAttribute('height', it.s.toFixed(1));
            r.setAttribute('fill', '#ffffff');
            r.setAttribute('stroke', 'none');
            layer.appendChild(r);
        });
    }

    function mtStampCorridorEraser(pt) {
        const svgEl = document.querySelector('#map-container svg');
        if (!svgEl || typeof FLOORS === 'undefined' || typeof currentFloorIdx === 'undefined') return;
        const fl = FLOORS[currentFloorIdx];
        if (!fl) return;
        const layer = mtEnsureCorridorEraserLayer(svgEl);
        if (!layer) return;
        const sc = (typeof scale !== 'undefined' && scale > 0) ? scale : 1;
        const sz = 30 / sc; // 화면 기준 30px 네모
        const items = mtLoadCorridorEraser(fl.code);
        const addOne = (x, y) => {
            items.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, s: Math.round(sz * 10) / 10 });
            const r = document.createElementNS(SVG_NS, 'rect');
            r.setAttribute('x', (x - sz / 2).toFixed(1));
            r.setAttribute('y', (y - sz / 2).toFixed(1));
            r.setAttribute('width', sz.toFixed(1));
            r.setAttribute('height', sz.toFixed(1));
            r.setAttribute('fill', '#ffffff');
            r.setAttribute('stroke', 'none');
            layer.appendChild(r);
        };
        if (mtEraserLastPt) {
            const dist = Math.hypot(pt.x - mtEraserLastPt.x, pt.y - mtEraserLastPt.y);
            const step = Math.max(2, sz * 0.35);
            if (dist > step) {
                const n = Math.min(40, Math.ceil(dist / step));
                for (let i = 1; i <= n; i++) {
                    addOne(
                        mtEraserLastPt.x + (pt.x - mtEraserLastPt.x) * (i / n),
                        mtEraserLastPt.y + (pt.y - mtEraserLastPt.y) * (i / n)
                    );
                }
            } else {
                addOne(pt.x, pt.y);
            }
        } else {
            addOne(pt.x, pt.y);
        }
        mtEraserLastPt = { x: pt.x, y: pt.y };
    }

    function mtBindCorridorEraserEvents() {
        if (mtEraserEventsBound) return;
        mtEraserEventsBound = true;
        const vp = document.getElementById('map-viewport');
        if (!vp) return;
        mtEraserCursorEl = document.getElementById('mt-eraser-cursor');
        if (!mtEraserCursorEl) {
            mtEraserCursorEl = document.createElement('div');
            mtEraserCursorEl.id = 'mt-eraser-cursor';
            document.body.appendChild(mtEraserCursorEl);
        }
        vp.addEventListener('mousedown', (e) => {
            if (!mtCorridorEraserOn) return;
            if (e.button !== 0 || (typeof isSpacePressed !== 'undefined' && isSpacePressed)) return;
            if (e.target.closest('.drawing-guide-banner, .map-top-right-dock, .panel-sidebar')) return;
            e.preventDefault();
            e.stopPropagation();
            mtEraserDrawing = true;
            mtEraserLastPt = null;
            if (typeof getSvgPoint === 'function') mtStampCorridorEraser(getSvgPoint(e));
        }, true);
        window.addEventListener('mousemove', (e) => {
            if (!mtCorridorEraserOn) return;
            if (mtEraserCursorEl) {
                mtEraserCursorEl.style.display = 'block';
                mtEraserCursorEl.style.left = e.clientX + 'px';
                mtEraserCursorEl.style.top = e.clientY + 'px';
            }
            if (!mtEraserDrawing) return;
            e.preventDefault();
            if (typeof getSvgPoint === 'function') mtStampCorridorEraser(getSvgPoint(e));
        });
        window.addEventListener('mouseup', () => {
            if (!mtEraserDrawing) return;
            mtEraserDrawing = false;
            mtEraserLastPt = null;
            mtSaveCorridorEraser();
        });
        vp.addEventListener('mouseleave', () => {
            if (mtEraserCursorEl) mtEraserCursorEl.style.display = 'none';
        });
    }

    function mtSetCorridorEraser(on) {
        mtCorridorEraserOn = !!on;
        global.mtCorridorEraserOn = mtCorridorEraserOn;
        mtBindCorridorEraserEvents();
        const btn = document.getElementById('btn-corridor-eraser');
        if (btn) btn.classList.toggle('active', mtCorridorEraserOn);
        const vp = document.getElementById('map-viewport');
        if (vp) vp.style.cursor = mtCorridorEraserOn ? 'none' : '';
        if (!mtCorridorEraserOn) {
            mtEraserDrawing = false;
            mtEraserLastPt = null;
            if (mtEraserCursorEl) mtEraserCursorEl.style.display = 'none';
        } else {
            mtClearFirstPtGuide();
            if (typeof showToast === 'function') showToast('복도 지우개(30px): 매장·기능실·외벽은 보호되고 복도만 흰색으로 덮습니다.');
        }
    }

    function mtToggleCorridorEraser() {
        mtSetCorridorEraser(!mtCorridorEraserOn);
    }

    function mtSyncAll() {
        mtUpdateFloorBigLabel();
        mtTagUtilCorridors();
        mtPurgeFloorZones();
        mtRenderSharedBorders();
        mtApplyOuterWallMask();
        mtRenderCorridorEraser();
        mtRenderBadgesAndMissing();
    }

    // 기존 지도 함수들에 비침습적 훅 연결 (새 도형 생성·저장·층 이동·편집 모드 진입/종료 즉시 반영!)
    function installHooks() {
        const wrap = (fnName, afterFn) => {
            if (typeof global[fnName] !== 'function') return;
            const orig = global[fnName];
            global[fnName] = function () {
                const r = orig.apply(this, arguments);
                if (r && typeof r.then === 'function') return r.then(val => { afterFn(); return val; });
                afterFn();
                return r;
            };
        };

        wrap('renderFloorZones', mtSyncAll);
        wrap('bringZoneLayersToFront', mtSyncAll);
        wrap('finishDrawingPolygon', () => { mtClearFirstPtGuide(); mtSyncAll(); });
        wrap('saveStoreEdit', mtSyncAll);
        wrap('renderFloorUtilityLines', mtRenderBadgesAndMissing);

        // 4번(신규): 매장 도형 편집 진입 시 매장명 드래그 이동 보장
        wrap('startShapeEdit', () => {
            if (typeof shapeEdit !== 'undefined' && shapeEdit && shapeEdit.store && shapeEdit.store.textElement) {
                const te = shapeEdit.store.textElement;
                te.classList.add('lbl-movable');
                te.style.pointerEvents = 'auto';
                te.style.cursor = 'move';
            }
        });

        // 층 이동 시 「도형 전부 숨기기」 자동 해제 + 지우개 해제 + 층 표시 갱신
        wrap('selectFloor', () => {
            if (mtHideAllShapes) mtSetHideAllShapes(false);
            if (mtCorridorEraserOn) mtSetCorridorEraser(false);
            mtClearFirstPtGuide();
            mtSyncAll();
        });

        // 매장 추가/편집 모드 진입·종료 시 body.mt-shape-edit-mode 토글 (후방복도 편집 전용 클릭 허용)
        wrap('toggleAddStoreMode', () => {
            document.body.classList.toggle('mt-shape-edit-mode', typeof isDrawingMode !== 'undefined' && !!isDrawingMode);
            if (typeof isDrawingMode === 'undefined' || !isDrawingMode) {
                mtSetCorridorEraser(false);
                mtClearFirstPtGuide();
            }
        });
        wrap('exitAddStoreMode', () => {
            document.body.classList.remove('mt-shape-edit-mode');
            mtSetCorridorEraser(false);
            mtClearFirstPtGuide();
        });
    }

    Object.assign(global, {
        mtApplyOuterWallMask,
        mtRenderSharedBorders,
        mtRenderBadgesAndMissing,
        mtToggleMissingStores,
        mtToggleHideAllShapes,
        mtSetHideAllShapes,
        mtRunShapeNormalize,
        mtSquareOuterWallRun,
        mtSnapToFirstPoint,
        mtClearFirstPtGuide,
        mtCompleteDrawingAndExit,
        mtToggleCorridorEraser,
        mtSetCorridorEraser,
        mtStampCorridorEraser,
        mtPurgeFloorZones,
        mtCopyWallAndUtils,
        mtSyncAll
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installHooks);
    else installHooks();
})(window);

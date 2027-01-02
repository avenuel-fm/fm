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

        // 외벽 밖까지 그려진 매장·기능실의 이름표를 보이는 안쪽 영역 중심으로 보정
        if (typeof polygonClipping !== 'undefined' && typeof rtPathPoints === 'function') {
            (currentStores || []).forEach(s => {
                if (!s || !s.polygonElement || !s.textElement) return;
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

    // 4. 도형 맞춤 정리 개편: 기존 도형 유지 + 겹쳐 들어간 도형 겹침 제거(벽면 밀착) + 공유 경계선 1줄 정리 (외벽 자르기 X)
    function mtRunShapeNormalize() {
        if (typeof polygonClipping === 'undefined' || typeof rtPathPoints !== 'function') {
            mtSyncAll();
            return;
        }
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
            const origPts = rtPathPoints(s.polygonElement);
            if (!origPts || origPts.length < 3) return;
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

            if (subtracted) {
                let best = null, bestA = 0;
                cur.forEach(poly => {
                    if (!poly || !poly[0] || poly[0].length < 4) return;
                    const a = ringArea(poly[0]);
                    if (a > bestA) { bestA = a; best = poly[0]; }
                });
                if (best && bestA > 20) {
                    const nextPts = best.slice(0, -1).map(q => ({ x: Math.round(q[0] * 10) / 10, y: Math.round(q[1] * 10) / 10 }));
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
            }
            fixedPolys.push(toRing(origPts));
        });

        if (changedCnt > 0 && typeof syncSvgCache === 'function') syncSvgCache();
        mtSyncAll();
        if (typeof showToast === 'function') {
            showToast(changedCnt > 0
                ? `도형 맞춤 정리 완료: 겹침 ${changedCnt}건 보정 및 공유 경계선 1줄 정리`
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

    function mtSyncAll() {
        mtUpdateFloorBigLabel();
        mtTagUtilCorridors();
        mtRenderSharedBorders();
        mtApplyOuterWallMask();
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
        wrap('finishDrawingPolygon', mtSyncAll);
        wrap('saveStoreEdit', mtSyncAll);
        wrap('renderFloorUtilityLines', mtRenderBadgesAndMissing);

        // 층 이동 시 「도형 전부 숨기기」 자동 해제 + 빨간 층 표시 갱신
        wrap('selectFloor', () => {
            if (mtHideAllShapes) mtSetHideAllShapes(false);
            mtSyncAll();
        });

        // 매장 추가/편집 모드 진입·종료 시 body.mt-shape-edit-mode 토글 (후방복도 편집 전용 클릭 허용)
        wrap('toggleAddStoreMode', () => {
            document.body.classList.toggle('mt-shape-edit-mode', typeof isDrawingMode !== 'undefined' && !!isDrawingMode);
        });
        wrap('exitAddStoreMode', () => {
            document.body.classList.remove('mt-shape-edit-mode');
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
        mtCopyWallAndUtils,
        mtSyncAll
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installHooks);
    else installHooks();
})(window);

/* ==========================================================================
   fm/map-test/js/cad/mapTestBridge.js
   복사된 실제 지도(fm/map-test) 위에 적용하는 신규 도형·복도 연결선 기능 모듈:
   1. 외벽 밖 자동 가림 (원본 좌표 자르기 X) + 외벽 미확정 안내
   2. 공유 경계선 1줄 렌더링 (맞닿은 매장 선 두꺼워짐 방지)
   3. 위·아래층 외벽 + 기능실 일괄 복사 (덮어쓰기 확인창)
   4. 미연결 매장 자동 강조 필터 (개선안 3번)
   5. 연결 경로 요약 카드 (접기/펼치기 · 설비별 미니 칩 · 숨김 레이어 클릭 켜기)
   6. 6/6 최대치 배지 · 층간 배지(▲ 2F / ▼ B1) · 도형 변경 시 연결선 자동 재계산
   ========================================================================== */
(function (global) {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    let mtMissingOn = false;
    let mtSummaryFolded = false;

    // 1. 외벽 밖 자동 가림 처리 (원본 좌표는 건드리지 않고 SVG clipPath로만 가림)
    function mtApplyOuterWallMask() {
        const svgEl = (typeof mapContainer !== 'undefined' && mapContainer) ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
        if (!svgEl) return;
        const warnEl = document.getElementById('mt-wall-warn-banner');
        const area = typeof wallArea === 'function' ? wallArea(0) : null;
        const targets = [svgEl.querySelector('#vendor-stores-layer'), svgEl.querySelector('#custom-stores-top-layer')].filter(Boolean);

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
            // 원래 도형 외곽선은 투명화하고 공유 경계선 레이어에서 정확히 1줄씩만 그림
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

    // 3. 미연결 매장 자동 강조 + 6/6 최대치 배지 + 층간 배지(▲ 2F / ▼ B1)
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

    // 4. 위·아래층 외벽 + 기능실 일괄 복사 (덮어쓰기 확인창)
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

        // 외벽 복사
        const nextZones = dstZones.filter(z => z.category !== 'wall').concat(
            srcWalls.map(w => Object.assign({}, w, { id: 'wall_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), points: w.points.map(p => ({ x: p.x, y: p.y })) }))
        );
        saveFloorZones(dstCode, nextZones);

        // 기능실 복사
        const nextCustoms = dstCustoms.filter(c => c.type !== 'utility').concat(
            srcUtils.map(u => Object.assign({}, u, { id: 'util_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: (u.name || '').replace(srcCode, dstCode) }))
        );
        saveCustomStores(dstCode, nextCustoms);
        if (typeof showToast === 'function') showToast(`${srcCode}의 외벽(${srcWalls.length})·기능실(${srcUtils.length})을 ${dstCode}로 복사했습니다.`, 2400);
    }

    // 5. 연결 경로 요약 카드 (접기/펼치기 · 설비별 미니 칩 · 숨김 레이어 클릭 시 자동 켜기)
    function mtRenderSummaryCard(store) {
        const card = document.getElementById('mt-summary-card');
        if (!card) return;
        if (!store) { card.style.display = 'none'; return; }
        card.style.display = 'flex';

        const floorCode = FLOORS[currentFloorIdx].code;
        const lines = (typeof getFloorUtilityLines === 'function' ? getFloorUtilityLines(floorCode) : []) || [];
        const rel = lines.filter(l =>
            (l.sourceStoreId && l.sourceStoreId === store.id) ||
            (l.targetStoreId && l.targetStoreId === store.id) ||
            (l.sourceName && l.sourceName === store.name) ||
            (l.targetName && l.targetName === store.name)
        );

        document.getElementById('mt-sum-title').textContent = `연결 요약 · ${store.name}`;
        document.getElementById('mt-sum-cnt').textContent = `${rel.length}/6개`;
        const body = document.getElementById('mt-sum-body');
        document.getElementById('mt-sum-fold-btn').textContent = mtSummaryFolded ? '펼치기' : '접기';
        body.style.display = mtSummaryFolded ? 'none' : 'block';
        if (mtSummaryFolded) return;

        const types = [
            { id: 'power', short: '전', color: '#dc2626' },
            { id: 'water', short: '수', color: '#0284c7' },
            { id: 'gas', short: '가', color: '#eab308' },
            { id: 'drain', short: '배', color: '#0f172a' }
        ];
        const chips = '<div class="mt-sum-chips">' + types.map(t => {
            const n = rel.filter(l => (l.subType || 'power') === t.id).length;
            return `<div class="mt-sum-chip ${n ? '' : 'zero'}" style="${n ? `border-color:${t.color};color:${t.color};` : ''}">${t.short} ${n}</div>`;
        }).join('') + '</div>';

        const rows = rel.length ? rel.map(l => {
            const st = l.subType || 'power';
            const hidden = typeof utilLineFilterState !== 'undefined' && !utilLineFilterState[st];
            const pathTxt = l.originFloor && l.originFloor !== floorCode
                ? `${l.originFloor} ${l.originName || ''} → ${floorCode} ${l.targetName || ''} → ${l.sourceName || ''}`
                : `${l.targetName || ''} → ${l.sourceName || ''}`;
            const onClick = hidden
                ? `mtEnableLayerFromSummary('${st}')`
                : (l.originFloor && l.originFloor !== floorCode ? `mtJumpToFloorCode('${l.originFloor}')` : '');
            return `<div class="mt-sum-row ${hidden ? 'is-hidden' : ''}" onclick="${onClick}">
                <span><strong>${l.subTypeLabel || st}${l.specText ? ' · ' + l.specText : ''}${hidden ? ' (숨김)' : ''}</strong><br><small>${pathTxt}</small></span>
                <span style="font-size:11px;font-weight:700;color:var(--primary);">${hidden ? '켜기' : (l.originFloor ? l.originFloor + ' ›' : '표시')}</span>
            </div>`;
        }).join('') : '<div style="color:var(--text-sub);font-size:12px;">연결된 설비 선이 없습니다.</div>';

        body.innerHTML = chips + rows;
    }

    function mtEnableLayerFromSummary(type) {
        const chk = document.getElementById('chk-util-' + type);
        if (chk) chk.checked = true;
        if (typeof onUtilLineCheckboxChange === 'function') onUtilLineCheckboxChange(type, true);
        if (typeof activeSelectedStore !== 'undefined' && activeSelectedStore) mtRenderSummaryCard(activeSelectedStore);
    }

    function mtJumpToFloorCode(code) {
        const idx = FLOORS.findIndex(f => f.code === code);
        if (idx >= 0 && typeof selectFloor === 'function') selectFloor(idx);
    }

    function mtToggleSummaryFold() {
        mtSummaryFolded = !mtSummaryFolded;
        if (typeof activeSelectedStore !== 'undefined' && activeSelectedStore) mtRenderSummaryCard(activeSelectedStore);
    }

    function mtSyncAll() {
        mtApplyOuterWallMask();
        mtRenderSharedBorders();
        mtRenderBadgesAndMissing();
    }

    // 기존 지도 렌더링 함수들에 비침습적 훅 연결
    function installHooks() {
        if (typeof global.renderFloorZones === 'function') {
            const orig = global.renderFloorZones;
            global.renderFloorZones = function () {
                const r = orig.apply(this, arguments);
                mtSyncAll();
                return r;
            };
        }
        if (typeof global.renderFloorUtilityLines === 'function') {
            const orig = global.renderFloorUtilityLines;
            global.renderFloorUtilityLines = function () {
                const r = orig.apply(this, arguments);
                mtRenderBadgesAndMissing();
                return r;
            };
        }
        if (typeof global.selectAndHighlightStore === 'function') {
            const orig = global.selectAndHighlightStore;
            global.selectAndHighlightStore = function (store) {
                const r = orig.apply(this, arguments);
                mtRenderSummaryCard(store);
                return r;
            };
        }
    }

    Object.assign(global, {
        mtApplyOuterWallMask,
        mtRenderSharedBorders,
        mtRenderBadgesAndMissing,
        mtToggleMissingStores,
        mtCopyWallAndUtils,
        mtRenderSummaryCard,
        mtEnableLayerFromSummary,
        mtJumpToFloorCode,
        mtToggleSummaryFold,
        mtSyncAll
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installHooks);
    else installHooks();
})(window);

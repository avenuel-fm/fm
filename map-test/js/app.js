/* ==========================================================================
   fm/map-test/js/app.js
   독립 테스트 지도 컨트롤러:
   - 마우스 휠 클릭(가운데 버튼) + 스페이스바 드래그 도면 이동
   - 작업 모드 분리 (보기/외벽/도형/연결선)
   - 외벽 밖 자동 가림(원본 좌표 유지) · 자석 · 겹침 자동 보정 · 공유 경계선 1줄 렌더링
   - 외벽 안 빈 공간=복도 직각 중앙 연결선 · 최대 6개 · 층간 연결 · 미연결 매장 강조
   ========================================================================== */
(function (global) {
    'use strict';

    const STORAGE_KEY = 'avenuel_map_test_v1';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const { UTILITY_TYPES, FLOORS, MAX_STORE_CONNECTIONS, WORLD_W, WORLD_H, LINE_PITCH, getUtilityType } = global.MT_CONFIG;

    // 앱 전역 상태
    const state = {
        floor: '1F',
        mode: 'view', // 'view' | 'wall' | 'shape' | 'connect'
        scale: 1,
        panX: 20,
        panY: 20,
        spaceDown: false,
        panning: false,
        panStart: { x: 0, y: 0 },
        drawingPts: [],
        hoverSnap: null,
        cursorPt: null,
        selectedShapeId: null,
        hoveredShapeId: null,
        selectedLineId: null,
        dragVertex: null, // { shapeId, idx }
        connPick: { fromId: null, fromFloor: null },
        layerOn: Object.fromEntries(UTILITY_TYPES.map(t => [t.id, true])),
        missingHighlight: false,
        summaryFolded: false,
        recalcBanner: null, // { okCnt, blockedCnt }
        data: null // { floors: { '1F': { outerWall, shapes, png }, ... }, connections: [...] }
    };

    const $ = id => document.getElementById(id);

    // ---- 초기 샘플 데이터 (테스트용, 실제 지도 데이터와 완전 분리) ----
    function createDemoData() {
        const floors = {};
        FLOORS.forEach(f => {
            floors[f.code] = { outerWall: { points: [], closed: false }, shapes: [], png: null };
        });

        // 1F 샘플: 확정 외벽 + 외벽 밖으로 넉넉히 그린 EPS-1 + 맞닿은 매장들 + 빈 공간 복도
        floors['1F'].outerWall = {
            closed: true,
            points: [
                { x: 100, y: 70 }, { x: 1080, y: 70 }, { x: 1080, y: 690 }, { x: 100, y: 690 }
            ]
        };
        floors['1F'].shapes = [
            // 외벽(x=100) 바깥(x=55)까지 넉넉히 그린 기능실 → 원본 좌표 유지, 화면에서는 외벽 밖 자동 가림!
            { id: 'u_1f_eps1', kind: 'utility', utilType: 'power', name: '1F EPS-1', points: [{ x: 55, y: 110 }, { x: 240, y: 110 }, { x: 240, y: 260 }, { x: 55, y: 260 }] },
            { id: 'u_1f_ps1', kind: 'utility', utilType: 'water', name: '1F PS-1', points: [{ x: 55, y: 470 }, { x: 240, y: 470 }, { x: 240, y: 630 }, { x: 55, y: 630 }] },
            // 서로 맞닿은 매장 2개 (x=540 공유 경계선 → 1줄로만 렌더링!)
            { id: 's_1f_chanel', kind: 'store', name: '샤넬', points: [{ x: 340, y: 110 }, { x: 540, y: 110 }, { x: 540, y: 270 }, { x: 340, y: 270 }] },
            { id: 's_1f_hermes', kind: 'store', name: '에르메스', points: [{ x: 540, y: 110 }, { x: 740, y: 110 }, { x: 740, y: 270 }, { x: 540, y: 270 }] },
            // 아래쪽 매장 2개 (디올은 미연결 매장 강조 테스트용)
            { id: 's_1f_dior', kind: 'store', name: '디올', points: [{ x: 340, y: 470 }, { x: 540, y: 470 }, { x: 540, y: 630 }, { x: 340, y: 630 }] },
            { id: 's_1f_lv', kind: 'store', name: '루이비통', points: [{ x: 740, y: 470 }, { x: 960, y: 470 }, { x: 960, y: 630 }, { x: 740, y: 630 }] }
        ];

        // 2F 샘플: 동일 위치에 EPS-1 복사해 둔 상태 → 1F ↔ 2F 층간 연결 바로 테스트 가능!
        floors['2F'].outerWall = {
            closed: true,
            points: [
                { x: 100, y: 70 }, { x: 1080, y: 70 }, { x: 1080, y: 690 }, { x: 100, y: 690 }
            ]
        };
        floors['2F'].shapes = [
            { id: 'u_2f_eps1', kind: 'utility', utilType: 'power', name: '2F EPS-1', points: [{ x: 55, y: 110 }, { x: 240, y: 110 }, { x: 240, y: 260 }, { x: 55, y: 260 }] },
            { id: 's_2f_cartier', kind: 'store', name: '까르띠에', points: [{ x: 420, y: 110 }, { x: 680, y: 110 }, { x: 680, y: 270 }, { x: 420, y: 270 }] }
        ];

        const connections = [
            {
                id: 'c_demo_1', utilType: 'power', specVal: '50', powerKind: '비상',
                fromFloor: '1F', fromId: 'u_1f_eps1',
                toFloor: '1F', toId: 's_1f_chanel',
                relayId: null, segments: {}, blocked: false
            },
            {
                id: 'c_demo_2', utilType: 'water', specVal: '25', powerKind: '',
                fromFloor: '1F', fromId: 'u_1f_ps1',
                toFloor: '1F', toId: 's_1f_chanel',
                relayId: null, segments: {}, blocked: false
            },
            {
                id: 'c_demo_3', utilType: 'power', specVal: '100', powerKind: '일반',
                fromFloor: '1F', fromId: 'u_1f_eps1',
                toFloor: '2F', toId: 's_2f_cartier',
                relayId: 'u_2f_eps1', segments: {}, blocked: false
            }
        ];

        return { floors, connections };
    }

    function loadData() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.floors && parsed.connections) return parsed;
            }
        } catch (e) {}
        return createDemoData();
    }

    function saveData() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data)); } catch (e) {}
    }

    function curFloorData() { return state.data.floors[state.floor]; }

    function findShape(floorCode, id) {
        const fd = state.data.floors[floorCode];
        return fd ? fd.shapes.find(s => s.id === id) : null;
    }

    function countStoreConnections(floorCode, shapeId) {
        return state.data.connections.filter(c =>
            (c.toFloor === floorCode && c.toId === shapeId) ||
            (c.fromFloor === floorCode && c.fromId === shapeId)
        ).length;
    }

    // ---- 토스트 알림 ----
    let toastTimer = null;
    function showToast(msg, isErr) {
        const el = $('mt-toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.toggle('is-err', !!isErr);
        el.style.display = 'block';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.style.display = 'none'; }, 2800);
    }

    // ---- 연결선 전체 경로 재계산 (도형·외벽 변경 시 자동 연동) ----
    function recalculateAllRoutes(showBanner) {
        let okCnt = 0, blockedCnt = 0;
        const validConns = [];
        for (const c of state.data.connections) {
            const fromS = findShape(c.fromFloor, c.fromId);
            const toS = findShape(c.toFloor, c.toId);
            if (!fromS || !toS) continue; // 삭제된 도형 연결선 자동 정리

            c.segments = {};
            c.blocked = false;
            c.blockReason = '';

            if (c.fromFloor === c.toFloor) {
                const res = global.MT_ROUTE.computeFloorRoute(state.data.floors[c.fromFloor], c.fromId, c.toId);
                if (res.ok) {
                    c.segments[c.fromFloor] = res.points;
                    okCnt++;
                } else {
                    c.blocked = true;
                    c.blockReason = res.reason;
                    blockedCnt++;
                }
            } else {
                // 층간 연결: [출발 기능실] → [목표 층 같은 종류 기능실] → [목표 층 복도] → [목표 매장]
                const relayS = findShape(c.toFloor, c.relayId);
                if (!relayS || relayS.kind !== 'utility' || relayS.utilType !== fromS.utilType) {
                    c.blocked = true;
                    c.blockReason = 'NO_RELAY';
                    blockedCnt++;
                } else {
                    const resTarget = global.MT_ROUTE.computeFloorRoute(state.data.floors[c.toFloor], c.relayId, c.toId);
                    if (resTarget.ok) {
                        c.segments[c.toFloor] = resTarget.points;
                        okCnt++;
                    } else {
                        c.blocked = true;
                        c.blockReason = resTarget.reason;
                        blockedCnt++;
                    }
                }
            }
            validConns.push(c);
        }
        state.data.connections = validConns;
        if (showBanner && (okCnt > 0 || blockedCnt > 0)) {
            state.recalcBanner = { okCnt, blockedCnt };
        }
        saveData();
    }

    // ---- 좌표 변환 (화면 → SVG 월드 좌표) ----
    function clientToWorld(clientX, clientY) {
        const rect = $('mt-svg').getBoundingClientRect();
        return {
            x: (clientX - rect.left) * (WORLD_W / rect.width),
            y: (clientY - rect.top) * (WORLD_H / rect.height)
        };
    }

    function updateTransform() {
        $('mt-canvas').style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.scale})`;
    }

    function mtFitView() {
        const vp = $('mt-viewport');
        const vw = vp.clientWidth - 28;
        const vh = vp.clientHeight - 28;
        state.scale = Math.max(0.35, Math.min(vw / WORLD_W, vh / WORLD_H));
        state.panX = Math.round((vp.clientWidth - WORLD_W * state.scale) / 2);
        state.panY = Math.round((vp.clientHeight - WORLD_H * state.scale) / 2);
        updateTransform();
    }

    function mtZoom(factor) {
        const vp = $('mt-viewport');
        const cx = vp.clientWidth / 2, cy = vp.clientHeight / 2;
        const next = Math.max(0.35, Math.min(3.5, state.scale * factor));
        state.panX = cx - (cx - state.panX) * (next / state.scale);
        state.panY = cy - (cy - state.panY) * (next / state.scale);
        state.scale = next;
        updateTransform();
    }

    // ---- UI 초기화 (층 탭 · 설비 선택 · 레이어 체크박스 자동 생성) ----
    function renderFloorTabs() {
        $('mt-floor-tabs').innerHTML = FLOORS.map(f =>
            `<button type="button" class="mt-fl-btn ${f.code === state.floor ? 'active' : ''}" onclick="mtSelectFloor('${f.code}')">${f.code}</button>`
        ).join('');
        const targetSel = $('sel-conn-target-fl');
        if (targetSel) {
            const prev = targetSel.value || state.floor;
            targetSel.innerHTML = FLOORS.map(f =>
                `<option value="${f.code}">${f.code === state.floor ? f.code + ' (같은 층)' : f.code + ' (층간)'}</option>`
            ).join('');
            targetSel.value = FLOORS.some(f => f.code === prev) ? prev : state.floor;
        }
    }

    function renderUtilitySelectors() {
        const uOpts = UTILITY_TYPES.map(t => `<option value="${t.id}">${t.roomLabel}</option>`).join('');
        $('sel-shape-util').innerHTML = uOpts;
        $('sel-conn-type').innerHTML = UTILITY_TYPES.map(t => `<option value="${t.id}">${t.label}</option>`).join('');
        mtSyncConnSpecUI();
    }

    function renderLayerCheckboxes() {
        $('mt-layer-list').innerHTML = UTILITY_TYPES.map(t => `
            <label class="mt-chk-row">
                <span class="mt-chk-l">
                    <input type="checkbox" data-layer="${t.id}" ${state.layerOn[t.id] ? 'checked' : ''} onchange="mtOnLayerToggle('${t.id}', this.checked)">
                    <span class="mt-swatch" style="background:${t.color};"></span>
                    <span>${t.label} (${t.roomType})</span>
                </span>
                <span style="font-size:11px; color:var(--text-sub);">${t.unit || '-'}</span>
            </label>
        `).join('');
    }

    function mtSelectFloor(fl) {
        if (!state.data.floors[fl]) return;
        state.floor = fl;
        state.drawingPts = [];
        state.hoverSnap = null;
        state.selectedShapeId = null;
        state.selectedLineId = null;
        mtCloseLinePop();
        renderFloorTabs();
        const selFl = $('sel-conn-target-fl');
        if (selFl) selFl.value = fl;
        renderAll();
    }

    // ---- 모드 전환 (작업 모드 완전 분리) ----
    function mtSetMode(mode) {
        state.mode = mode;
        state.drawingPts = [];
        state.hoverSnap = null;
        state.dragVertex = null;
        state.connPick = { fromId: null, fromFloor: null };
        mtCloseLinePop();

        ['view', 'wall', 'shape', 'connect'].forEach(m => {
            $('mode-' + m)?.classList.toggle('active', m === mode);
        });
        const vp = $('mt-viewport');
        vp.className = 'mt-viewport mode-' + mode;

        $('tb-shape-opts').style.display = mode === 'shape' ? 'flex' : 'none';
        $('tb-wall-opts').style.display = mode === 'wall' ? 'flex' : 'none';
        $('tb-conn-opts').style.display = mode === 'connect' ? 'flex' : 'none';

        if (mode === 'connect') {
            const fd = curFloorData();
            if (!fd.outerWall || !fd.outerWall.closed) {
                showToast('외벽 확정 대기 중입니다. 외벽을 먼저 닫아 주세요.', true);
            }
        }
        renderAll();
    }

    function mtSyncShapeKindUI() {
        const isUtil = $('sel-shape-kind').value === 'utility';
        $('sel-shape-util').style.display = isUtil ? '' : 'none';
    }

    function mtSyncConnSpecUI() {
        const t = getUtilityType($('sel-conn-type').value);
        $('sel-conn-kind').style.display = t.hasKind ? '' : 'none';
        const inp = $('inp-conn-val');
        inp.disabled = !!t.disabledInput;
        inp.value = t.defaultVal || '';
        inp.placeholder = t.disabledInput ? '입력없음' : ('규격(' + (t.unit || '') + ')');
    }

    function mtCancelDrawing() {
        state.drawingPts = [];
        state.hoverSnap = null;
        renderSvg();
    }

    function mtCancelConnPick() {
        state.connPick = { fromId: null, fromFloor: null };
        renderAll();
    }

    // ---- 외벽 확정 / 지우기 ----
    function mtFinishWall() {
        if (state.drawingPts.length < 3) return showToast('외벽은 최소 3개 이상의 점을 찍어 주세요.', true);
        const fd = curFloorData();
        fd.outerWall = { points: global.MT_SHAPE.cleanRing(state.drawingPts), closed: true };
        state.drawingPts = [];
        state.hoverSnap = null;
        recalculateAllRoutes(true);
        showToast(state.floor + ' 외벽이 확정되었습니다. 가림 처리와 복도 경로가 갱신되었습니다.');
        mtSetMode('view');
    }

    function mtClearWall() {
        const fd = curFloorData();
        fd.outerWall = { points: [], closed: false };
        state.drawingPts = [];
        recalculateAllRoutes(false);
        showToast(state.floor + ' 외벽을 지웠습니다. (외벽 확정 대기 중)', true);
        renderAll();
    }

    // ---- 매장·기능실 도형 완성 (4번: 겹침 자동 제거 + 원본 좌표 유지) ----
    function mtFinishPolygon() {
        if (state.drawingPts.length < 3) return showToast('도형은 최소 3개 이상의 점을 찍어 주세요.', true);
        const fd = curFloorData();
        const fixedPts = global.MT_SHAPE.subtractExistingShapes(state.drawingPts, fd.shapes, null);
        if (!fixedPts) {
            return showToast('기존 도형과 완전히 겹쳐 새 도형을 만들 수 없습니다.', true);
        }
        const kind = $('sel-shape-kind').value;
        const utilType = kind === 'utility' ? $('sel-shape-util').value : null;
        const rawName = ($('inp-shape-name').value || '').trim();
        const defName = kind === 'utility'
            ? `${state.floor} ${getUtilityType(utilType).roomType}-${fd.shapes.filter(s => s.kind === 'utility').length + 1}`
            : `새 매장 ${fd.shapes.filter(s => s.kind === 'store').length + 1}`;

        const shape = {
            id: (kind === 'utility' ? 'u_' : 's_') + Date.now(),
            kind,
            utilType,
            name: rawName || defName,
            points: fixedPts
        };
        fd.shapes.push(shape);
        $('inp-shape-name').value = '';
        state.drawingPts = [];
        state.hoverSnap = null;
        state.selectedShapeId = shape.id;

        recalculateAllRoutes(true);
        showToast(`"${shape.name}" 도형이 저장되었습니다. (겹침 보정 완료)`);
        renderAll();
    }

    // ---- 연결선 생성 (같은 층 + 층간 같은 종류 전용 + 최대 6개 제한) ----
    function handleConnectClick(shape) {
        const fd = curFloorData();
        if (!fd.outerWall || !fd.outerWall.closed) {
            return showToast('외벽 확정 대기 중입니다. 외벽을 먼저 확정해 주세요.', true);
        }
        const targetFl = $('sel-conn-target-fl').value || state.floor;

        // 1단계: 출발 기능실 선택
        if (!state.connPick.fromId) {
            if (shape.kind !== 'utility') {
                return showToast('먼저 출발할 기능실(EPS/PS 등)을 클릭해 주세요.', true);
            }
            state.connPick = { fromId: shape.id, fromFloor: state.floor };
            $('sel-conn-type').value = shape.utilType || 'power';
            mtSyncConnSpecUI();
            if (targetFl !== state.floor) {
                // 다른 층 목표 선택 시 목표 층으로 이동해 도착 매장을 고르게 안내
                const targetFd = state.data.floors[targetFl];
                const sameUtils = (targetFd && targetFd.shapes || []).filter(s => s.kind === 'utility' && s.utilType === shape.utilType);
                if (!sameUtils.length) {
                    state.connPick = { fromId: null, fromFloor: null };
                    return showToast('목표 층(' + targetFl + ')에 같은 종류의 기능실이 없습니다.', true);
                }
                // 같은 위치 우선 추천
                const fromC = global.MT_SHAPE.polyCentroid(shape.points);
                sameUtils.sort((a, b) => global.MT_SHAPE.dist(fromC, global.MT_SHAPE.polyCentroid(a.points)) - global.MT_SHAPE.dist(fromC, global.MT_SHAPE.polyCentroid(b.points)));
                state.connPick.relayId = sameUtils[0].id;
                state.connPick.relayName = sameUtils[0].name;
                state.floor = targetFl;
                renderFloorTabs();
                showToast(`층간 연결: 추천 기능실 "${sameUtils[0].name}" 경유 → ${targetFl} 도착 매장을 클릭하세요.`);
                renderAll();
                return;
            }
            showToast(`출발 기능실 "${shape.name}" 선택됨 → 도착할 매장을 클릭하세요.`);
            renderAll();
            return;
        }

        // 2단계: 도착 매장 선택
        if (shape.kind !== 'store') {
            return showToast('도착 대상은 매장 도형을 클릭해 주세요.', true);
        }
        const curCnt = countStoreConnections(state.floor, shape.id);
        if (curCnt >= MAX_STORE_CONNECTIONS) {
            return showToast(`매장 "${shape.name}"은 최대 연결 개수(${MAX_STORE_CONNECTIONS}/${MAX_STORE_CONNECTIONS})에 도달했습니다.`, true);
        }

        const fromS = findShape(state.connPick.fromFloor, state.connPick.fromId);
        const utilType = (fromS && fromS.utilType) || $('sel-conn-type').value;
        const specDef = getUtilityType(utilType);
        const newConn = {
            id: 'c_' + Date.now(),
            utilType,
            specVal: specDef.disabledInput ? '' : ($('inp-conn-val').value || '').trim(),
            powerKind: specDef.hasKind ? $('sel-conn-kind').value : '',
            fromFloor: state.connPick.fromFloor,
            fromId: state.connPick.fromId,
            toFloor: state.floor,
            toId: shape.id,
            relayId: state.connPick.fromFloor === state.floor ? null : state.connPick.relayId,
            segments: {},
            blocked: false
        };
        state.data.connections.push(newConn);
        state.layerOn[utilType] = true;
        renderLayerCheckboxes();
        recalculateAllRoutes(false);

        if (newConn.blocked) {
            showToast('복도 경로를 찾을 수 없습니다. (붉은 경고 점선으로 표시됨)', true);
        } else {
            showToast(`"${fromS.name}" → "${shape.name}" 연결선이 추가되었습니다.`);
        }
        state.connPick = { fromId: null, fromFloor: null };
        state.selectedShapeId = shape.id;
        renderAll();
    }

    // ---- 위·아래층 외벽 + 기능실 복사 (덮어쓰기 확인창 포함) ----
    let pendingCopyAction = null;
    function mtCopyFloor(dir) {
        const idx = FLOORS.findIndex(f => f.code === state.floor);
        const target = FLOORS[idx + dir];
        if (!target) return showToast(dir < 0 ? '최상층입니다.' : '최하층입니다.', true);
        const srcFd = curFloorData();
        const dstFd = state.data.floors[target.code];
        const srcUtils = srcFd.shapes.filter(s => s.kind === 'utility');
        if ((!srcFd.outerWall || !srcFd.outerWall.closed) && !srcUtils.length) {
            return showToast('현재 층에 복사할 외벽이나 기능실이 없습니다.', true);
        }

        const doCopy = () => {
            if (srcFd.outerWall && srcFd.outerWall.closed) {
                dstFd.outerWall = {
                    closed: true,
                    points: srcFd.outerWall.points.map(p => ({ x: p.x, y: p.y }))
                };
            }
            // 기존 기능실 교체 후 복사 (매장은 유지)
            dstFd.shapes = dstFd.shapes.filter(s => s.kind !== 'utility');
            srcUtils.forEach((u, i) => {
                dstFd.shapes.push({
                    id: 'u_' + target.code + '_' + Date.now() + '_' + i,
                    kind: 'utility',
                    utilType: u.utilType,
                    name: u.name.replace(state.floor, target.code),
                    points: u.points.map(p => ({ x: p.x, y: p.y }))
                });
            });
            recalculateAllRoutes(false);
            showToast(`${state.floor} 외벽·기능실을 ${target.code}로 복사했습니다.`);
            renderAll();
        };

        const dstHasData = (dstFd.outerWall && dstFd.outerWall.closed) || dstFd.shapes.some(s => s.kind === 'utility');
        if (dstHasData) {
            $('mt-cm-title').textContent = `${target.code}에 외벽·기능실 복사`;
            $('mt-cm-desc').textContent = `${target.code}에 이미 외벽 또는 기능실이 등록되어 있습니다. 덮어쓰고 복사할까요?`;
            pendingCopyAction = doCopy;
            $('mt-cm-ok').onclick = () => { const fn = pendingCopyAction; mtCloseConfirmModal(); if (fn) fn(); };
            $('mt-confirm-modal').classList.add('open');
        } else {
            doCopy();
        }
    }

    function mtCloseConfirmModal() {
        pendingCopyAction = null;
        $('mt-confirm-modal').classList.remove('open');
    }

    // ---- 선택 도형 이름 수정 / 삭제 ----
    function mtRenameSelected() {
        const s = findShape(state.floor, state.selectedShapeId);
        if (!s) return;
        const next = ($('mt-sel-name').value || '').trim();
        if (!next) return showToast('이름을 입력해 주세요.', true);
        s.name = next;
        saveData();
        showToast('도형 이름이 수정되었습니다.');
        renderAll();
    }

    function mtDeleteSelectedShape() {
        const fd = curFloorData();
        const idx = fd.shapes.findIndex(s => s.id === state.selectedShapeId);
        if (idx < 0) return;
        const removed = fd.shapes[idx];
        fd.shapes.splice(idx, 1);
        state.selectedShapeId = null;
        recalculateAllRoutes(false);
        showToast(`"${removed.name}" 도형과 연결된 선을 정리했습니다.`);
        renderAll();
    }

    // ---- 선 클릭 인라인 규격 편집 / 삭제 (추가 개선 B) ----
    function mtOpenLinePop(connId) {
        const c = state.data.connections.find(x => x.id === connId);
        if (!c) return;
        state.selectedLineId = connId;
        const t = getUtilityType(c.utilType);
        const fromS = findShape(c.fromFloor, c.fromId);
        const toS = findShape(c.toFloor, c.toId);
        $('mt-lp-title').textContent = `${t.label} · ${(fromS && fromS.name) || ''} → ${(toS && toS.name) || ''}`;
        $('mt-lp-kind-row').style.display = t.hasKind ? 'flex' : 'none';
        if (t.hasKind) $('mt-lp-kind').value = c.powerKind || '일반';
        $('mt-lp-val').disabled = !!t.disabledInput;
        $('mt-lp-val').value = c.specVal || '';
        $('mt-line-pop').classList.add('open');
    }

    function mtCloseLinePop() {
        state.selectedLineId = null;
        $('mt-line-pop').classList.remove('open');
    }

    function mtSaveLinePop() {
        const c = state.data.connections.find(x => x.id === state.selectedLineId);
        if (!c) return;
        const t = getUtilityType(c.utilType);
        if (t.hasKind) c.powerKind = $('mt-lp-kind').value;
        if (!t.disabledInput) c.specVal = ($('mt-lp-val').value || '').trim();
        saveData();
        mtCloseLinePop();
        showToast('연결선 규격이 저장되었습니다.');
        renderAll();
    }

    function mtDeleteSelectedLine() {
        state.data.connections = state.data.connections.filter(x => x.id !== state.selectedLineId);
        saveData();
        mtCloseLinePop();
        showToast('연결선을 삭제했습니다.');
        renderAll();
    }

    // ---- 레이어 & 미연결 매장 강조 ----
    function mtOnLayerToggle(id, checked) {
        state.layerOn[id] = !!checked;
        renderAll();
    }

    function mtToggleAllLayers() {
        const allOn = UTILITY_TYPES.every(t => state.layerOn[t.id]);
        UTILITY_TYPES.forEach(t => { state.layerOn[t.id] = !allOn; });
        renderLayerCheckboxes();
        renderAll();
    }

    function mtToggleMissingHighlight() {
        state.missingHighlight = !state.missingHighlight;
        renderAll();
    }

    function mtToggleSummaryFold() {
        state.summaryFolded = !state.summaryFolded;
        renderSummaryCard();
    }

    function mtLoadPng(input) {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            curFloorData().png = { dataUrl: reader.result, opacity: Number($('mt-png-op').value || 40) / 100 };
            saveData();
            renderSvg();
        };
        reader.readAsDataURL(file);
        input.value = '';
    }

    function mtSetPngOpacity(val) {
        const fd = curFloorData();
        if (fd.png) {
            fd.png.opacity = Number(val) / 100;
            saveData();
            renderSvg();
        }
    }

    function mtResetDemo() {
        localStorage.removeItem(STORAGE_KEY);
        state.data = createDemoData();
        state.floor = '1F';
        state.selectedShapeId = null;
        state.recalcBanner = null;
        recalculateAllRoutes(false);
        renderFloorTabs();
        renderAll();
        showToast('테스트 샘플 데이터로 초기화했습니다.');
    }

    // ---- 상단 배너 렌더링 ----
    function renderBanners() {
        const fd = curFloorData();
        const html = [];
        if (!fd.outerWall || !fd.outerWall.closed) {
            html.push(`<div class="mt-banner is-err"><span>외벽이 확정되지 않아 가림 처리가 꺼져 있고 연결선 추가가 차단되어 있습니다. (외벽 그리기에서 닫아 주세요)</span></div>`);
        }
        if (state.mode === 'connect' && state.connPick.fromId) {
            const fs = findShape(state.connPick.fromFloor, state.connPick.fromId);
            html.push(`<div class="mt-banner"><span>연결선 모드: 출발 <strong>${(fs && fs.name) || ''}</strong> 선택됨 → 도착 매장을 클릭하세요.</span><button type="button" class="btn" style="height:24px;padding:0 8px;" onclick="mtCancelConnPick()">취소</button></div>`);
        }
        if (state.recalcBanner) {
            const { okCnt, blockedCnt } = state.recalcBanner;
            html.push(`<div class="mt-banner ${blockedCnt ? 'is-err' : ''}"><span>도형·외벽 변경 자동 재계산: 정상 ${okCnt}건${blockedCnt ? ` · 길 막힘 ${blockedCnt}건 (!)` : ''}</span><button type="button" class="btn" style="height:24px;padding:0 8px;" onclick="mtDismissRecalcBanner()">닫기</button></div>`);
        }
        $('mt-banners').innerHTML = html.join('');
    }
    function mtDismissRecalcBanner() { state.recalcBanner = null; renderBanners(); }

    // ---- 우측 선택 도형 & 요약 카드 렌더링 ----
    function renderSummaryCard() {
        const shape = findShape(state.floor, state.selectedShapeId);
        const selSec = $('mt-selected-sec');
        if (shape) {
            selSec.style.display = 'block';
            $('mt-sel-title').textContent = shape.name;
            $('mt-sel-badge').textContent = shape.kind === 'utility' ? getUtilityType(shape.utilType).roomLabel : '매장';
            $('mt-sel-name').value = shape.name;
        } else {
            selSec.style.display = 'none';
        }

        $('btn-sum-fold').textContent = state.summaryFolded ? '펼치기' : '접기';
        const body = $('mt-sum-body');
        if (state.summaryFolded) { body.style.display = 'none'; return; }
        body.style.display = 'block';

        if (!shape) {
            $('mt-sum-title').textContent = '연결 경로 요약';
            $('mt-sum-cnt').textContent = `0/${MAX_STORE_CONNECTIONS}개`;
            body.innerHTML = '<p style="font-size:12px; color:var(--text-sub);">매장 또는 기능실을 클릭하면 연결 목록과 설비별 개수를 보여줍니다.</p>';
            return;
        }

        const rel = state.data.connections.filter(c =>
            (c.fromFloor === state.floor && c.fromId === shape.id) ||
            (c.toFloor === state.floor && c.toId === shape.id) ||
            (c.toFloor === state.floor && c.relayId === shape.id)
        );
        $('mt-sum-title').textContent = `연결 요약 · ${shape.name}`;
        $('mt-sum-cnt').textContent = `${rel.length}/${MAX_STORE_CONNECTIONS}개`;

        // 추가 개선 A: 설비별 연결 수 미니 칩
        const chips = '<div class="mt-mini-chips">' + UTILITY_TYPES.map(t => {
            const n = rel.filter(c => c.utilType === t.id).length;
            return `<div class="mt-mchip ${n ? '' : 'zero'}" style="${n ? `border-color:${t.color};color:${t.color};` : ''}">${t.short} ${n}</div>`;
        }).join('') + '</div>';

        const rows = rel.length ? rel.map(c => {
            const t = getUtilityType(c.utilType);
            const fromS = findShape(c.fromFloor, c.fromId);
            const toS = findShape(c.toFloor, c.toId);
            const relayS = c.relayId ? findShape(c.toFloor, c.relayId) : null;
            const isHidden = !state.layerOn[c.utilType];
            const specTxt = [c.powerKind, c.specVal ? c.specVal + (t.unit || '') : ''].filter(Boolean).join(' ');
            const pathTxt = c.fromFloor === c.toFloor
                ? `${c.fromFloor} ${fromS ? fromS.name : ''} → ${toS ? toS.name : ''}`
                : `${c.fromFloor} ${fromS ? fromS.name : ''} → ${c.toFloor} ${relayS ? relayS.name : ''} → ${c.toFloor} ${toS ? toS.name : ''}`;
            const otherFloor = c.fromFloor !== state.floor ? c.fromFloor : (c.toFloor !== state.floor ? c.toFloor : null);
            const onClick = isHidden
                ? `mtEnableHiddenLayer('${c.utilType}')`
                : (otherFloor ? `mtSelectFloor('${otherFloor}')` : `mtOpenLinePop('${c.id}')`);
            return `<div class="mt-sum-row ${isHidden ? 'is-hidden' : ''}" onclick="${onClick}" style="cursor:pointer;">
                <span><strong>${t.label}${specTxt ? ' · ' + specTxt : ''}${isHidden ? ' (숨김)' : ''}</strong><br><small>${pathTxt}</small></span>
                <span class="mt-tag ${c.blocked ? 'err' : ''}">${c.blocked ? '막힘!' : (isHidden ? '켜기' : (otherFloor ? otherFloor + ' ›' : '편집'))}</span>
            </div>`;
        }).join('') : '<p style="font-size:12px; color:var(--text-sub);">연결된 설비 선이 없습니다.</p>';

        body.innerHTML = chips + rows;
    }

    function mtEnableHiddenLayer(typeId) {
        state.layerOn[typeId] = true;
        renderLayerCheckboxes();
        renderAll();
    }

    // ---- SVG 전체 렌더링 ----
    function el(tag, attrs, parent) {
        const node = document.createElementNS(SVG_NS, tag);
        if (attrs) Object.keys(attrs).forEach(k => node.setAttribute(k, attrs[k]));
        if (parent) parent.appendChild(node);
        return node;
    }

    function renderSvg() {
        const svg = $('mt-svg');
        svg.textContent = '';
        const fd = curFloorData();
        const hasWall = !!(fd.outerWall && fd.outerWall.closed && fd.outerWall.points.length >= 3);
        const wallPts = hasWall ? fd.outerWall.points : null;

        // 0. Defs: 외벽 클리핑 마스크 (원본 좌표 자르기 X — 화면에서만 외벽 밖 가림!)
        const defs = el('defs', null, svg);
        if (hasWall) {
            const cp = el('clipPath', { id: 'mt-outer-wall-clip', clipPathUnits: 'userSpaceOnUse' }, defs);
            el('polygon', { points: wallPts.map(p => `${p.x},${p.y}`).join(' ') }, cp);
        }

        // 1. PNG 밑그림 (그리기 중에도 투명도 조절 유지)
        if (fd.png && fd.png.dataUrl) {
            el('image', {
                href: fd.png.dataUrl, x: 0, y: 0, width: WORLD_W, height: WORLD_H,
                opacity: fd.png.opacity != null ? fd.png.opacity : 0.4,
                preserveAspectRatio: 'xMidYMid meet', style: 'pointer-events:none;'
            }, svg);
        }

        // 2. 확정 외벽 안쪽 컨텐츠 (클리핑 적용)
        const clipped = el('g', hasWall ? { 'clip-path': 'url(#mt-outer-wall-clip)' } : null, svg);

        // 2-1. 바닥(복도) 배경
        if (hasWall) {
            el('polygon', { points: wallPts.map(p => `${p.x},${p.y}`).join(' '), fill: '#F8FAFC' }, clipped);
        }

        // 2-2. 매장·기능실 도형 채움 레이어 (선 없이 채움만 — 경계선은 아래 1줄 중복 제거 패스에서 그림!)
        const fillLayer = el('g', { id: 'mt-shapes-fill' }, clipped);
        const activeLayerIds = UTILITY_TYPES.filter(t => state.layerOn[t.id]).map(t => t.id);
        let missingStoreCnt = 0;

        fd.shapes.forEach(s => {
            const ptsStr = s.points.map(p => `${p.x},${p.y}`).join(' ');
            const isSel = s.id === state.selectedShapeId;
            let fill = '#E6F0FC';
            if (s.kind === 'utility') fill = getUtilityType(s.utilType).fill;
            else if (isSel) fill = '#DBEAFE';

            const poly = el('polygon', {
                class: 'mt-shape-fill', 'data-id': s.id, points: ptsStr, fill, stroke: 'none',
                style: 'cursor:pointer;'
            }, fillLayer);

            poly.addEventListener('click', e => {
                if (state.mode === 'wall' || state.mode === 'shape') return; // 모드 분리!
                e.stopPropagation();
                if (state.mode === 'connect') return handleConnectClick(s);
                state.selectedShapeId = s.id;
                renderAll();
            });
            poly.addEventListener('mouseenter', () => {
                if (state.mode !== 'view') return;
                state.hoveredShapeId = s.id;
                applyHoverDim();
            });
            poly.addEventListener('mouseleave', () => {
                if (state.hoveredShapeId === s.id) { state.hoveredShapeId = null; applyHoverDim(); }
            });
        });

        // 2-3. 공유 경계선 1줄 렌더링 패스 (매장이 겹쳐 맞닿아도 선이 두껍게 겹치지 않고 정확히 1줄로 표시!)
        const strokeLayer = el('g', { id: 'mt-shapes-stroke', style: 'pointer-events:none;' }, clipped);
        const borderShapes = fd.shapes.map(s => ({
            points: s.points,
            kind: s.kind,
            borderColor: s.kind === 'utility' ? getUtilityType(s.utilType).color : '#334155'
        }));
        const uniqueSegs = global.MT_SHAPE.collectUniqueBorderSegments(borderShapes);
        uniqueSegs.forEach(seg => {
            el('line', {
                class: 'mt-shared-border',
                x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2,
                stroke: seg.color, 'stroke-width': seg.isUtility ? '2' : '1.5',
                'stroke-linecap': 'square'
            }, strokeLayer);
        });

        // 미연결 매장 강조 (개선안 3)
        const missLayer = el('g', { id: 'mt-missing-layer', style: 'pointer-events:none;' }, clipped);
        fd.shapes.filter(s => s.kind === 'store').forEach(s => {
            const hasConn = state.data.connections.some(c =>
                c.toFloor === state.floor && c.toId === s.id && activeLayerIds.includes(c.utilType)
            );
            if (!hasConn) {
                missingStoreCnt++;
                if (state.missingHighlight) {
                    el('polygon', {
                        class: 'mt-missing-outline',
                        points: s.points.map(p => `${p.x},${p.y}`).join(' '),
                        fill: 'none', stroke: '#B42318', 'stroke-width': '2.5', 'stroke-dasharray': '6,4'
                    }, missLayer);
                }
            }
        });
        const missBtn = $('btn-miss-highlight');
        if (missBtn) {
            missBtn.classList.toggle('btn-pri', state.missingHighlight);
            missBtn.textContent = `미연결 매장 강조: ${state.missingHighlight ? '켜짐' : '꺼짐'} (${missingStoreCnt}곳)`;
        }

        // 2-4. 연결선 레이어 (켜진 레이어끼리 평행 배치 · 실선=같은 층 / 점선=층간 · 막힘=붉은 점선+!)
        const connLayer = el('g', { id: 'mt-conn-layer' }, clipped);
        const visibleConns = state.data.connections.filter(c => state.layerOn[c.utilType] && (c.segments[state.floor] || (c.blocked && (c.fromFloor === state.floor || c.toFloor === state.floor))));

        visibleConns.forEach((c, idx) => {
            const t = getUtilityType(c.utilType);
            const isInter = c.fromFloor !== c.toFloor;
            const pts = c.segments[state.floor];
            if (pts && pts.length >= 2) {
                const offsetIdx = idx - (visibleConns.length - 1) / 2;
                const offPts = global.MT_ROUTE.offsetPolyline(pts, offsetIdx * LINE_PITCH);
                const pl = el('polyline', {
                    class: 'mt-conn-path',
                    'data-conn-id': c.id,
                    'data-from': c.fromId,
                    'data-to': c.toId,
                    'data-relay': c.relayId || '',
                    points: offPts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
                    fill: 'none',
                    stroke: t.color,
                    'stroke-width': '3',
                    'stroke-linejoin': 'miter',
                    'stroke-dasharray': isInter ? '7,5' : ''
                }, connLayer);
                pl.addEventListener('click', e => {
                    if (state.mode !== 'view') return;
                    e.stopPropagation();
                    mtOpenLinePop(c.id);
                });
            } else if (c.blocked) {
                const aS = findShape(state.floor, c.fromFloor === state.floor ? c.fromId : c.relayId);
                const bS = findShape(state.floor, c.toFloor === state.floor ? c.toId : c.fromId);
                if (aS && bS) {
                    const ca = global.MT_SHAPE.computeVisibleLabelPoint(aS.points, wallPts);
                    const cb = global.MT_SHAPE.computeVisibleLabelPoint(bS.points, wallPts);
                    el('line', {
                        class: 'mt-blocked-line', x1: ca.x, y1: ca.y, x2: cb.x, y2: cb.y,
                        stroke: '#B42318', 'stroke-width': '2.5', 'stroke-dasharray': '5,4'
                    }, connLayer);
                    const mx = (ca.x + cb.x) / 2, my = (ca.y + cb.y) / 2;
                    el('circle', { cx: mx, cy: my, r: 10, fill: '#B42318' }, connLayer);
                    const ex = el('text', { x: mx, y: my + 4, 'text-anchor': 'middle', fill: '#FFFFFF', 'font-size': '12', 'font-weight': '700' }, connLayer);
                    ex.textContent = '!';
                }
            }
        });

        // 2-5. 이름표 + 최대치 배지(6/6) + 층간 배지(▲ 2F / ▼ B1) — 모두 외벽 안쪽 보이는 영역에 표시!
        const labelLayer = el('g', { id: 'mt-labels-layer' }, clipped);
        const curFlIdx = FLOORS.findIndex(f => f.code === state.floor);

        fd.shapes.forEach(s => {
            const pt = global.MT_SHAPE.computeVisibleLabelPoint(s.points, wallPts);
            const txt = el('text', {
                class: 'mt-shape-label', x: pt.x.toFixed(1), y: pt.y.toFixed(1),
                'text-anchor': 'middle', 'dominant-baseline': 'middle',
                'font-size': '13', 'font-weight': '700', fill: '#18202B',
                style: 'pointer-events:none;'
            }, labelLayer);
            txt.textContent = s.name;

            // 6/6 최대치 배지
            if (s.kind === 'store') {
                const cnt = countStoreConnections(state.floor, s.id);
                if (cnt >= MAX_STORE_CONNECTIONS) {
                    el('rect', { x: pt.x - 18, y: pt.y + 12, width: 36, height: 17, rx: 2, fill: '#1E3A5F' }, labelLayer);
                    const b = el('text', { x: pt.x, y: pt.y + 24, 'text-anchor': 'middle', fill: '#FFFFFF', 'font-size': '10', 'font-weight': '700' }, labelLayer);
                    b.textContent = `${cnt}/${MAX_STORE_CONNECTIONS}`;
                }
            }

            // 층간 이동 배지 (기능실 옆, 건물 안쪽)
            if (s.kind === 'utility') {
                const floorMap = new Map();
                state.data.connections.forEach(c => {
                    if (!state.layerOn[c.utilType] || c.fromFloor === c.toFloor) return;
                    if (c.fromFloor === state.floor && c.fromId === s.id) {
                        floorMap.set(c.toFloor, (floorMap.get(c.toFloor) || 0) + 1);
                    } else if (c.toFloor === state.floor && c.relayId === s.id) {
                        floorMap.set(c.fromFloor, (floorMap.get(c.fromFloor) || 0) + 1);
                    }
                });
                let row = 0;
                floorMap.forEach((cnt, targetFl) => {
                    const tIdx = FLOORS.findIndex(f => f.code === targetFl);
                    const arrow = tIdx < curFlIdx ? '▲' : '▼';
                    const label = cnt > 1 ? `${arrow} ${targetFl} (${cnt})` : `${arrow} ${targetFl}`;
                    const bg = el('g', { class: 'mt-inter-badge', style: 'cursor:pointer;' }, labelLayer);
                    bg.addEventListener('click', e => { e.stopPropagation(); mtSelectFloor(targetFl); });
                    el('rect', { x: pt.x - 32, y: pt.y + 14 + row * 22, width: 64, height: 19, rx: 2, fill: '#1E3A5F' }, bg);
                    const bt = el('text', { x: pt.x, y: pt.y + 27 + row * 22, 'text-anchor': 'middle', fill: '#FFFFFF', 'font-size': '10.5', 'font-weight': '700' }, bg);
                    bt.textContent = label;
                    row++;
                });
            }
        });

        // 3. 확정 외벽 테두리선
        if (hasWall) {
            el('polygon', {
                id: 'mt-outer-wall-stroke',
                points: wallPts.map(p => `${p.x},${p.y}`).join(' '),
                fill: 'none', stroke: '#1E3A5F', 'stroke-width': '3', style: 'pointer-events:none;'
            }, svg);
        }

        // 4. 꼭짓점 수정 핸들 (보기 모드에서 선택된 도형)
        if (state.mode === 'view' && state.selectedShapeId) {
            const sel = findShape(state.floor, state.selectedShapeId);
            if (sel) {
                const hg = el('g', { id: 'mt-vertex-handles' }, svg);
                sel.points.forEach((p, i) => {
                    const h = el('circle', {
                        class: 'mt-v-handle', cx: p.x, cy: p.y, r: 6,
                        fill: '#FFFFFF', stroke: '#1E3A5F', 'stroke-width': '2.5',
                        style: 'cursor:move;'
                    }, hg);
                    h.addEventListener('mousedown', e => {
                        if (e.button !== 0 || state.spaceDown) return;
                        e.stopPropagation();
                        state.dragVertex = { shapeId: sel.id, idx: i };
                    });
                });
            }
        }

        // 5. 그리기 미리보기 & 자석(스냅) 표시 (1순위 꼭짓점 ● / 2순위 벽선 강조)
        if (state.drawingPts.length) {
            const dg = el('g', { id: 'mt-draw-preview', style: 'pointer-events:none;' }, svg);
            const allPts = state.cursorPt ? state.drawingPts.concat([state.cursorPt]) : state.drawingPts;
            el('polyline', {
                points: allPts.map(p => `${p.x},${p.y}`).join(' '),
                fill: 'rgba(30,58,95,0.08)', stroke: '#1E3A5F', 'stroke-width': '2', 'stroke-dasharray': '5,3'
            }, dg);
            state.drawingPts.forEach(p => {
                el('circle', { cx: p.x, cy: p.y, r: 4.5, fill: '#1E3A5F' }, dg);
            });
        }
        if (state.hoverSnap) {
            const sg = el('g', { id: 'mt-snap-indicator', style: 'pointer-events:none;' }, svg);
            if (state.hoverSnap.kind === 'vertex') {
                el('circle', { cx: state.hoverSnap.pt.x, cy: state.hoverSnap.pt.y, r: 7, fill: '#FFFFFF', stroke: '#B42318', 'stroke-width': '3' }, sg);
            } else if (state.hoverSnap.kind === 'edge') {
                el('line', { x1: state.hoverSnap.a.x, y1: state.hoverSnap.a.y, x2: state.hoverSnap.b.x, y2: state.hoverSnap.b.y, stroke: '#1E3A5F', 'stroke-width': '4.5' }, sg);
                el('circle', { cx: state.hoverSnap.pt.x, cy: state.hoverSnap.pt.y, r: 5, fill: '#1E3A5F' }, sg);
            }
        }

        // 6. 인쇄 범례 동기화
        const onNames = UTILITY_TYPES.filter(t => state.layerOn[t.id]).map(t => `<span style="color:${t.color};font-weight:700;">■ ${t.label}</span>`).join(' ');
        $('mt-print-legend').innerHTML = `${onNames} <span>｜ ── 같은 층(실선) · --- 층간(점선)</span>`;

        applyHoverDim();
    }

    function applyHoverDim() {
        const hid = state.hoveredShapeId;
        document.querySelectorAll('.mt-conn-path').forEach(el => {
            if (!hid) { el.classList.remove('dim'); return; }
            const hit = el.getAttribute('data-from') === hid || el.getAttribute('data-to') === hid || el.getAttribute('data-relay') === hid;
            el.classList.toggle('dim', !hit);
        });
    }

    function renderAll() {
        renderBanners();
        renderSvg();
        renderSummaryCard();
    }

    // ---- 마우스 / 키보드 이벤트 (휠 클릭 드래그 + 스페이스바 드래그 + 그리기 + 꼭짓점 끌기) ----
    function bindEvents() {
        const vp = $('mt-viewport');

        window.addEventListener('keydown', e => {
            if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
                e.preventDefault();
                state.spaceDown = true;
                vp.classList.add('panning');
            } else if (e.key === 'Escape') {
                mtCancelDrawing();
                mtCancelConnPick();
                mtCloseLinePop();
            } else if (e.key === 'Backspace' && state.drawingPts.length && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
                e.preventDefault();
                state.drawingPts.pop();
                renderSvg();
            } else if (e.key === 'Enter' && state.drawingPts.length >= 3) {
                if (state.mode === 'wall') mtFinishWall();
                else if (state.mode === 'shape') mtFinishPolygon();
            }
        });

        window.addEventListener('keyup', e => {
            if (e.code === 'Space') {
                state.spaceDown = false;
                if (!state.panning) vp.classList.remove('panning');
            }
        });

        vp.addEventListener('mousedown', e => {
            // 마우스 휠 클릭(button===1) 또는 스페이스바+좌클릭 또는 보기모드 빈 공간 좌클릭 → 도면 이동
            if (e.button === 1 || (e.button === 0 && state.spaceDown)) {
                e.preventDefault();
                state.panning = true;
                state.panStart = { x: e.clientX - state.panX, y: e.clientY - state.panY };
                vp.classList.add('panning');
                return;
            }
            if (e.button === 0 && state.mode === 'view' && !e.target.closest('.mt-shape-fill, .mt-v-handle, .mt-conn-path, .mt-inter-badge, .mt-line-pop, .mt-banner, .mt-zoom-bar')) {
                state.panning = true;
                state.panStart = { x: e.clientX - state.panX, y: e.clientY - state.panY };
                vp.classList.add('panning');
            }
        });

        vp.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });

        window.addEventListener('mousemove', e => {
            if (state.panning) {
                state.panX = e.clientX - state.panStart.x;
                state.panY = e.clientY - state.panStart.y;
                updateTransform();
                return;
            }
            if (state.dragVertex) {
                const raw = clientToWorld(e.clientX, e.clientY);
                const snap = global.MT_SHAPE.findSnapTarget(raw, curFloorData(), state.dragVertex.shapeId, state.scale);
                state.hoverSnap = snap;
                const pt = snap ? snap.pt : raw;
                const s = findShape(state.floor, state.dragVertex.shapeId);
                if (s && s.points[state.dragVertex.idx]) {
                    s.points[state.dragVertex.idx] = { x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 };
                    renderSvg();
                }
                return;
            }
            if (state.mode === 'shape' || state.mode === 'wall') {
                const raw = clientToWorld(e.clientX, e.clientY);
                const snap = state.mode === 'shape' ? global.MT_SHAPE.findSnapTarget(raw, curFloorData(), null, state.scale) : null;
                state.hoverSnap = snap;
                state.cursorPt = snap ? snap.pt : raw;
                renderSvg();
            }
        });

        window.addEventListener('mouseup', () => {
            if (state.panning) {
                state.panning = false;
                if (!state.spaceDown) vp.classList.remove('panning');
            }
            if (state.dragVertex) {
                const s = findShape(state.floor, state.dragVertex.shapeId);
                state.dragVertex = null;
                state.hoverSnap = null;
                if (s) {
                    const fixed = global.MT_SHAPE.subtractExistingShapes(s.points, curFloorData().shapes, s.id);
                    if (fixed) s.points = fixed;
                    recalculateAllRoutes(true);
                    renderAll();
                }
            }
        });

        vp.addEventListener('click', e => {
            if (state.spaceDown || e.button !== 0) return;
            if (e.target.closest('.mt-banner, .mt-zoom-bar, .mt-line-pop')) return;
            if (state.mode === 'wall' || state.mode === 'shape') {
                const raw = clientToWorld(e.clientX, e.clientY);
                const snap = state.mode === 'shape' ? global.MT_SHAPE.findSnapTarget(raw, curFloorData(), null, state.scale) : null;
                const pt = snap ? snap.pt : { x: Math.round(raw.x * 10) / 10, y: Math.round(raw.y * 10) / 10 };
                // 첫 점 근처 클릭 시 자동 닫기
                if (state.drawingPts.length >= 3 && global.MT_SHAPE.dist(pt, state.drawingPts[0]) < 14 / state.scale) {
                    if (state.mode === 'wall') mtFinishWall();
                    else mtFinishPolygon();
                    return;
                }
                state.drawingPts.push(pt);
                renderSvg();
            }
        });

        vp.addEventListener('wheel', e => {
            e.preventDefault();
            mtZoom(e.deltaY < 0 ? 1.1 : 0.91);
        }, { passive: false });
    }

    // ---- 전역 공개 (HTML onclick & 테스트용) ----
    Object.assign(global, {
        mtState: state,
        mtSelectFloor,
        mtSetMode,
        mtSyncShapeKindUI,
        mtSyncConnSpecUI,
        mtCancelDrawing,
        mtCancelConnPick,
        mtFinishWall,
        mtClearWall,
        mtFinishPolygon,
        mtCopyFloor,
        mtCloseConfirmModal,
        mtRenameSelected,
        mtDeleteSelectedShape,
        mtOpenLinePop,
        mtCloseLinePop,
        mtSaveLinePop,
        mtDeleteSelectedLine,
        mtOnLayerToggle,
        mtToggleAllLayers,
        mtToggleMissingHighlight,
        mtToggleSummaryFold,
        mtLoadPng,
        mtSetPngOpacity,
        mtResetDemo,
        mtDismissRecalcBanner,
        mtFitView,
        mtZoom,
        mtEnableHiddenLayer,
        mtRecalcAll: recalculateAllRoutes
    });

    // 부트스트랩
    state.data = loadData();
    recalculateAllRoutes(false);
    renderFloorTabs();
    renderUtilitySelectors();
    renderLayerCheckboxes();
    bindEvents();
    mtFitView();
    renderAll();
})(window);

/* ==========================================================================
   pngLayer.js - 사용자 PNG 레이어 불러오기 · 사방(8방향) 크기 조절 · 투명도 · 로컬 저장 & 공유 업로드
   - 기본 저장: 이 기기 로컬 저장소(IndexedDB) — 모든 로그인 직원이 본인 기기에서 사용 가능
   - 공유 업로드: 소장·부소장·관리자 등급만 [업로드] 버튼 표시 → Supabase(map_kv: lotte_png_*)에 저장되어 전 직원 공유
   ========================================================================== */

var pngEditState = null;       // 현재 배치/수정 중인 PNG 상태 { id, scope, name, dataUrl, x, y, w, h, opacity, isNew }
var pngLocalCache = {};        // { "avenuel_1F": [ { id, name, dataUrl, x, y, w, h, opacity, createdAt } ] }
var pngVisState = {};          // { [id]: boolean } (기본 true)
var pngDbPromise = null;

try { pngVisState = JSON.parse(localStorage.getItem('map_png_vis') || '{}') || {}; } catch (e) { pngVisState = {}; }

function pngSaveVis() {
    try { localStorage.setItem('map_png_vis', JSON.stringify(pngVisState)); } catch (e) {}
}
function isPngVisible(id) {
    return pngVisState[id] !== false;
}
function pngBldSuffix() {
    if (typeof currentBuildingId === 'undefined' || currentBuildingId === 'avenuel') return '';
    return '_' + currentBuildingId;
}
function pngFloorCode() {
    return (typeof FLOORS !== 'undefined' && FLOORS[currentFloorIdx]) ? FLOORS[currentFloorIdx].code : '1F';
}
function pngLocalKey(code) {
    const b = typeof currentBuildingId !== 'undefined' ? currentBuildingId : 'avenuel';
    return `${b}_${code || pngFloorCode()}`;
}
function pngSharedListKey(code) {
    return `lotte_png_layers_${code || pngFloorCode()}${pngBldSuffix()}`;
}
function pngSharedImgKey(id) {
    return `lotte_png_img_${id}`;
}
function canUploadPngLayer() {
    return !!(typeof mapStore !== 'undefined' && mapStore && mapStore.canUploadLayer);
}

// ---------- 로컬 저장소 (IndexedDB, 미지원 시 메모리 유지) ----------
function openPngDb() {
    if (pngDbPromise) return pngDbPromise;
    pngDbPromise = new Promise(resolve => {
        if (typeof indexedDB === 'undefined') return resolve(null);
        try {
            const req = indexedDB.open('avenuel_map_png_v1', 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('layers')) db.createObjectStore('layers');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
    });
    return pngDbPromise;
}
async function loadLocalPngLayers(code) {
    const key = pngLocalKey(code);
    const db = await openPngDb();
    if (!db) return pngLocalCache[key] || [];
    return new Promise(resolve => {
        try {
            const tx = db.transaction('layers', 'readonly');
            const req = tx.objectStore('layers').get(key);
            req.onsuccess = () => {
                const arr = Array.isArray(req.result) ? req.result : [];
                pngLocalCache[key] = arr;
                resolve(arr);
            };
            req.onerror = () => resolve(pngLocalCache[key] || []);
        } catch (e) { resolve(pngLocalCache[key] || []); }
    });
}
async function saveLocalPngLayers(code, arr) {
    const key = pngLocalKey(code);
    pngLocalCache[key] = arr;
    const db = await openPngDb();
    if (!db) return;
    return new Promise(resolve => {
        try {
            const tx = db.transaction('layers', 'readwrite');
            tx.objectStore('layers').put(arr, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        } catch (e) { resolve(); }
    });
}

// ---------- 공유 저장소 (Supabase map_kv via mapStore) ----------
function getSharedPngLayers(code) {
    if (typeof mapStore === 'undefined' || !mapStore) return [];
    try {
        const raw = mapStore.getItem(pngSharedListKey(code));
        const list = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(list)) return [];
        return list.map(it => Object.assign({}, it, {
            scope: 'shared',
            dataUrl: mapStore.getItem(pngSharedImgKey(it.id)) || ''
        })).filter(it => it.dataUrl);
    } catch (e) { return []; }
}

async function getAllUserPngLayers(code) {
    const local = (await loadLocalPngLayers(code)).map(it => Object.assign({}, it, { scope: 'local' }));
    const shared = getSharedPngLayers(code);
    return local.concat(shared);
}

// ---------- 파일 불러오기 ----------
function openPngLayerPicker() {
    if (typeof closeEditDropdown === 'function') closeEditDropdown();
    if (typeof closeSymbolFilterDropdown === 'function') closeSymbolFilterDropdown();
    const inp = document.getElementById('png-layer-file');
    if (!inp) return;
    inp.value = '';
    inp.click();
}

function onPngFilePicked(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    if (!/\.png$/i.test(file.name) && file.type !== 'image/png') {
        return showToast('PNG 파일(.png)만 불러올 수 있습니다.', 2000);
    }
    const baseName = file.name.replace(/\.png$/i, '').trim() || '사용자 레이어';
    const reader = new FileReader();
    reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const img = new Image();
        img.onload = () => {
            const floor = FLOORS[currentFloorIdx];
            const crop = (floor && floor.crop) || { minX: 9280, minY: 3880, width: 1950, height: 2080 };
            // 도면 폭의 약 45% 크기로 가운데에 초기 배치 (원본 비율 유지)
            const maxW = crop.width * 0.45, maxH = crop.height * 0.45;
            const ratio = Math.min(maxW / (img.naturalWidth || 400), maxH / (img.naturalHeight || 300), 1);
            const w = Math.max(80, Math.round((img.naturalWidth || 400) * ratio));
            const h = Math.max(60, Math.round((img.naturalHeight || 300) * ratio));
            const x = Math.round(crop.minX + (crop.width - w) / 2);
            const y = Math.round(crop.minY + (crop.height - h) / 2);
            const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            startPngPlacement({ id, scope: 'local', name: baseName, dataUrl, x, y, w, h, opacity: 80, isNew: true });
        };
        img.onerror = () => showToast('PNG 이미지를 읽지 못했습니다.', 2000);
        img.src = dataUrl;
    };
    reader.readAsDataURL(file);
}

// ---------- 배치 · 사방(8방향) 크기 조절 모드 ----------
function startPngPlacement(draft) {
    if (typeof isDrawingMode !== 'undefined' && isDrawingMode && typeof exitAddStoreMode === 'function') exitAddStoreMode();
    if (typeof isZoneDrawingMode !== 'undefined' && isZoneDrawingMode && typeof exitAddZoneMode === 'function') exitAddZoneMode();
    if (typeof isSymbolMode !== 'undefined' && isSymbolMode && typeof exitSymbolEditMode === 'function') exitSymbolEditMode();
    if (typeof isFreehandMode !== 'undefined' && isFreehandMode && typeof exitFreehandDrawing === 'function') exitFreehandDrawing();
    if (typeof closeAllPopovers === 'function') closeAllPopovers();

    pngEditState = Object.assign({ opacity: 80 }, draft);
    const banner = document.getElementById('png-guide-banner');
    const nameIn = document.getElementById('png-name-input');
    const opIn = document.getElementById('png-opacity-input');
    const opVal = document.getElementById('png-opacity-val');
    if (nameIn) nameIn.value = pngEditState.name || '';
    if (opIn) opIn.value = String(pngEditState.opacity);
    if (opVal) opVal.textContent = pngEditState.opacity + '%';
    if (banner) banner.style.display = 'flex';
    renderPngEditHandles();
    showToast('PNG 위치와 사방 크기를 조절한 뒤 「확인」을 눌러 주세요.', 2400);
}

function onPngOpacityInput(val) {
    if (!pngEditState) return;
    pngEditState.opacity = Math.max(10, Math.min(100, Number(val) || 80));
    const opVal = document.getElementById('png-opacity-val');
    if (opVal) opVal.textContent = pngEditState.opacity + '%';
    const img = document.querySelector('#png-edit-handles image');
    if (img) img.setAttribute('opacity', String(pngEditState.opacity / 100));
}

function renderPngEditHandles() {
    const svgEl = mapContainer ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
    if (!svgEl) return;
    svgEl.querySelector('#png-edit-handles')?.remove();
    if (!pngEditState) return;

    const NS = 'http://www.w3.org/2000/svg';
    const g = document.createElementNS(NS, 'g');
    g.id = 'png-edit-handles';
    g.style.touchAction = 'none';
    ['mousedown', 'touchstart'].forEach(t => g.addEventListener(t, e => e.stopPropagation()));
    const st = pngEditState;
    const inv = Math.max(1, 1 / (typeof scale === 'number' && scale > 0 ? scale : 1));
    const hs = Math.max(10, Math.round(12 * inv));
    const sw = Math.max(2, Math.round(2 * inv));

    const img = document.createElementNS(NS, 'image');
    img.setAttribute('href', st.dataUrl);
    img.setAttribute('x', st.x);
    img.setAttribute('y', st.y);
    img.setAttribute('width', st.w);
    img.setAttribute('height', st.h);
    img.setAttribute('preserveAspectRatio', 'none');
    img.setAttribute('opacity', String((st.opacity || 80) / 100));
    img.style.cursor = 'move';
    g.appendChild(img);

    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', st.x);
    rect.setAttribute('y', st.y);
    rect.setAttribute('width', st.w);
    rect.setAttribute('height', st.h);
    rect.setAttribute('fill', 'transparent');
    rect.setAttribute('stroke', '#1E3A5F');
    rect.setAttribute('stroke-width', sw);
    rect.setAttribute('stroke-dasharray', `${sw * 4} ${sw * 2}`);
    rect.style.cursor = 'move';
    g.appendChild(rect);

    const bindDrag = (el, dir) => {
        el.addEventListener('pointerdown', e => {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            e.stopPropagation();
            e.preventDefault();
            const ctm = svgEl.getScreenCTM();
            if (!ctm) return;
            const invCtm = ctm.inverse();
            const toSvg = ev => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(invCtm);
            const p0 = toSvg(e);
            const orig = { x: st.x, y: st.y, w: st.w, h: st.h };
            const onMove = ev => {
                const p = toSvg(ev);
                const dx = p.x - p0.x, dy = p.y - p0.y;
                const minS = 40;
                let { x, y, w, h } = orig;
                if (dir === 'move') {
                    x += dx; y += dy;
                } else {
                    if (dir.includes('e')) w = Math.max(minS, orig.w + dx);
                    if (dir.includes('s')) h = Math.max(minS, orig.h + dy);
                    if (dir.includes('w')) { const nw = Math.max(minS, orig.w - dx); x = orig.x + (orig.w - nw); w = nw; }
                    if (dir.includes('n')) { const nh = Math.max(minS, orig.h - dy); y = orig.y + (orig.h - nh); h = nh; }
                }
                st.x = Math.round(x); st.y = Math.round(y);
                st.w = Math.round(w); st.h = Math.round(h);
                syncPngEditDom(g, st, hs);
            };
            const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
        });
    };

    bindDrag(img, 'move');
    bindDrag(rect, 'move');

    // 사방 8방향 손잡이 (모서리 4 + 상하좌우 변 4)
    const dirs = [
        ['nw', 'nwse-resize'], ['n', 'ns-resize'], ['ne', 'nesw-resize'], ['e', 'ew-resize'],
        ['se', 'nwse-resize'], ['s', 'ns-resize'], ['sw', 'nesw-resize'], ['w', 'ew-resize']
    ];
    dirs.forEach(([dir, cur]) => {
        const h = document.createElementNS(NS, 'rect');
        h.setAttribute('class', 'png-resize-handle');
        h.setAttribute('data-dir', dir);
        h.setAttribute('width', hs);
        h.setAttribute('height', hs);
        h.setAttribute('rx', Math.max(1, Math.round(2 * inv)));
        h.setAttribute('fill', '#FFFFFF');
        h.setAttribute('stroke', '#1E3A5F');
        h.setAttribute('stroke-width', sw);
        h.style.cursor = cur;
        bindDrag(h, dir);
        g.appendChild(h);
    });

    svgEl.appendChild(g);
    syncPngEditDom(g, st, hs);
}

function syncPngEditDom(g, st, hs) {
    const img = g.querySelector('image');
    const rect = g.querySelector('rect:not(.png-resize-handle)');
    if (img) {
        img.setAttribute('x', st.x); img.setAttribute('y', st.y);
        img.setAttribute('width', st.w); img.setAttribute('height', st.h);
    }
    if (rect) {
        rect.setAttribute('x', st.x); rect.setAttribute('y', st.y);
        rect.setAttribute('width', st.w); rect.setAttribute('height', st.h);
    }
    const pos = {
        nw: [st.x, st.y],
        n:  [st.x + st.w / 2, st.y],
        ne: [st.x + st.w, st.y],
        e:  [st.x + st.w, st.y + st.h / 2],
        se: [st.x + st.w, st.y + st.h],
        s:  [st.x + st.w / 2, st.y + st.h],
        sw: [st.x, st.y + st.h],
        w:  [st.x, st.y + st.h / 2]
    };
    g.querySelectorAll('.png-resize-handle').forEach(h => {
        const p = pos[h.getAttribute('data-dir')];
        if (!p) return;
        h.setAttribute('x', p[0] - hs / 2);
        h.setAttribute('y', p[1] - hs / 2);
    });
}

function cancelPngPlacement() {
    pngEditState = null;
    const banner = document.getElementById('png-guide-banner');
    if (banner) banner.style.display = 'none';
    document.querySelector('#png-edit-handles')?.remove();
    renderUserPngLayers();
}

async function confirmPngPlacement() {
    if (!pngEditState) return;
    const nameIn = document.getElementById('png-name-input');
    const name = (nameIn ? nameIn.value : pngEditState.name || '').trim() || '사용자 레이어';
    const code = pngFloorCode();
    const item = {
        id: pngEditState.id,
        name,
        x: pngEditState.x,
        y: pngEditState.y,
        w: pngEditState.w,
        h: pngEditState.h,
        opacity: pngEditState.opacity,
        createdAt: pngEditState.createdAt || Date.now()
    };
    const scope = pngEditState.scope || 'local';

    if (scope === 'shared') {
        if (!canUploadPngLayer()) {
            return showToast('공유 사용자 레이어는 소장·부소장·관리자만 수정할 수 있습니다.', 2000);
        }
        const list = getSharedPngLayers(code).map(({ dataUrl, scope: _s, ...meta }) => meta);
        const idx = list.findIndex(x => x.id === item.id);
        if (idx >= 0) list[idx] = item; else list.push(item);
        if (!mapStore.setPngItem(pngSharedListKey(code), JSON.stringify(list))) return;
        showToast(`공유 레이어 「${name}」을(를) 저장했습니다.`, 1800);
    } else {
        const list = await loadLocalPngLayers(code);
        const fullItem = Object.assign({}, item, { dataUrl: pngEditState.dataUrl });
        const idx = list.findIndex(x => x.id === item.id);
        if (idx >= 0) list[idx] = fullItem; else list.push(fullItem);
        await saveLocalPngLayers(code, list);
        showToast(`「${name}」을(를) 로컬 사용자 레이어에 저장했습니다.`, 1800);
    }

    pngVisState[item.id] = true;
    pngSaveVis();
    pngEditState = null;
    const banner = document.getElementById('png-guide-banner');
    if (banner) banner.style.display = 'none';
    document.querySelector('#png-edit-handles')?.remove();
    await renderUserPngLayers();
}

// ---------- 도면 렌더링 & 레이어 메뉴 ----------
async function renderUserPngLayers() {
    const code = pngFloorCode();
    const list = await getAllUserPngLayers(code);
    const svgEl = mapContainer ? mapContainer.querySelector('svg') : document.querySelector('#map-container svg');
    if (svgEl) {
        let layer = svgEl.querySelector('#user-png-layer');
        if (!layer) {
            layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            layer.id = 'user-png-layer';
            svgEl.appendChild(layer);
        }
        layer.style.pointerEvents = 'none';
        layer.textContent = '';
        list.forEach(item => {
            if (!isPngVisible(item.id)) return;
            if (pngEditState && pngEditState.id === item.id) return;   // 수정 중인 항목은 핸들 레이어에서 그림
            const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
            img.setAttribute('data-png-id', item.id);
            img.setAttribute('data-png-scope', item.scope);
            img.setAttribute('href', item.dataUrl);
            img.setAttribute('x', item.x);
            img.setAttribute('y', item.y);
            img.setAttribute('width', item.w);
            img.setAttribute('height', item.h);
            img.setAttribute('preserveAspectRatio', 'none');
            img.setAttribute('opacity', String((item.opacity == null ? 80 : item.opacity) / 100));
            layer.appendChild(img);
        });
        if (typeof bringZoneLayersToFront === 'function') bringZoneLayersToFront();
    }
    renderUserPngMenu(list);
}

function renderUserPngMenu(list) {
    const wrap = document.getElementById('user-png-layer-list');
    if (!wrap) return;
    if (!list || !list.length) {
        wrap.innerHTML = '<div class="png-empty-msg">추가된 PNG 레이어가 없습니다.</div>';
        return;
    }
    const canUp = canUploadPngLayer();
    wrap.innerHTML = list.map(item => {
        const isShared = item.scope === 'shared';
        const locked = typeof isLayerLocked === 'function' && isLayerLocked('png_' + item.id);
        const editable = (!isShared || canUp) && !locked;
        const vis = isPngVisible(item.id);
        return `<div class="png-layer-row" data-png-id="${escapeHtml(item.id)}" data-png-scope="${item.scope}">
            <div class="png-row-main">
                <input type="checkbox" ${vis ? 'checked' : ''} onchange="onUserPngVisChange('${escapeHtml(item.id)}', this.checked)" title="표시 켜기/끄기">
                <input type="checkbox" class="chk-lock" data-lock="png_${escapeHtml(item.id)}" ${locked ? 'checked' : ''} onchange="onUserPngLockChange('${escapeHtml(item.id)}', this.checked)" title="잠금 (수정·삭제 막기)">
                <span class="png-scope-badge ${isShared ? 'is-shared' : 'is-local'}">${isShared ? '공유' : '로컬'}</span>
                <span class="png-layer-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
            </div>
            <div class="png-row-actions">
                ${!isShared && canUp ? `<button type="button" class="png-act-btn is-pri" onclick="uploadLocalPngLayer('${escapeHtml(item.id)}')">업로드</button>` : ''}
                ${(!isShared || canUp) ? `<button type="button" class="png-act-btn" ${!editable ? 'disabled' : ''} onclick="editUserPngLayer('${escapeHtml(item.id)}', '${item.scope}')">수정</button>` : ''}
                ${(!isShared || canUp) ? `<button type="button" class="png-act-btn is-del" ${!editable ? 'disabled' : ''} onclick="deleteUserPngLayer('${escapeHtml(item.id)}', '${item.scope}')">삭제</button>` : ''}
            </div>
        </div>`;
    }).join('');
}

function onUserPngVisChange(id, checked) {
    pngVisState[id] = !!checked;
    pngSaveVis();
    renderUserPngLayers();
}

function onUserPngLockChange(id, checked) {
    if (typeof onLayerLockChange === 'function') onLayerLockChange('png_' + id, checked);
    renderUserPngLayers();
}

async function editUserPngLayer(id, scope) {
    if (typeof isLayerLocked === 'function' && isLayerLocked('png_' + id)) {
        return typeof warnLayerLocked === 'function' ? warnLayerLocked() : showToast('🔑 잠긴 레이어입니다.', 1500);
    }
    if (scope === 'shared' && !canUploadPngLayer()) {
        return showToast('공유 사용자 레이어는 소장·부소장·관리자만 수정할 수 있습니다.', 2000);
    }
    const code = pngFloorCode();
    const list = await getAllUserPngLayers(code);
    const found = list.find(x => x.id === id && x.scope === scope);
    if (!found) return;
    if (typeof closeSymbolFilterDropdown === 'function') closeSymbolFilterDropdown();
    startPngPlacement(Object.assign({}, found, { isNew: false }));
    renderUserPngLayers();
}

async function deleteUserPngLayer(id, scope) {
    if (typeof isLayerLocked === 'function' && isLayerLocked('png_' + id)) {
        return typeof warnLayerLocked === 'function' ? warnLayerLocked() : showToast('🔑 잠긴 레이어입니다.', 1500);
    }
    if (scope === 'shared' && !canUploadPngLayer()) {
        return showToast('공유 사용자 레이어는 소장·부소장·관리자만 삭제할 수 있습니다.', 2000);
    }
    const code = pngFloorCode();
    const list = await getAllUserPngLayers(code);
    const found = list.find(x => x.id === id && x.scope === scope);
    if (!found) return;
    if (!confirm(`사용자 레이어 「${found.name}」을(를) 삭제할까요?`)) return;

    if (scope === 'shared') {
        const next = getSharedPngLayers(code).filter(x => x.id !== id).map(({ dataUrl, scope: _s, ...meta }) => meta);
        mapStore.setPngItem(pngSharedListKey(code), JSON.stringify(next));
        mapStore.removePngItem(pngSharedImgKey(id));
    } else {
        const local = (await loadLocalPngLayers(code)).filter(x => x.id !== id);
        await saveLocalPngLayers(code, local);
    }
    if (pngEditState && pngEditState.id === id) cancelPngPlacement();
    else await renderUserPngLayers();
    showToast(`「${found.name}」 사용자 레이어를 삭제했습니다.`, 1600);
}

async function uploadLocalPngLayer(id) {
    if (!canUploadPngLayer()) {
        return showToast('사용자 레이어 업로드는 소장·부소장·관리자만 할 수 있습니다.', 2000);
    }
    const code = pngFloorCode();
    const local = await loadLocalPngLayers(code);
    const found = local.find(x => x.id === id);
    if (!found) return;
    if ((found.dataUrl || '').length > 4800000) {
        return showToast('PNG 용량이 너무 커서 업로드할 수 없습니다. (3.5MB 이하만 가능)', 2600);
    }
    if (!confirm(`「${found.name}」을(를) 서버에 업로드해 모든 직원이 볼 수 있게 공유할까요?`)) return;

    if (!mapStore.setPngItem(pngSharedImgKey(found.id), found.dataUrl)) return;
    const sharedMeta = getSharedPngLayers(code).map(({ dataUrl, scope: _s, ...meta }) => meta);
    const meta = { id: found.id, name: found.name, x: found.x, y: found.y, w: found.w, h: found.h, opacity: found.opacity, createdAt: found.createdAt || Date.now() };
    const idx = sharedMeta.findIndex(x => x.id === found.id);
    if (idx >= 0) sharedMeta[idx] = meta; else sharedMeta.push(meta);
    if (!mapStore.setPngItem(pngSharedListKey(code), JSON.stringify(sharedMeta))) return;

    // 로컬 중복 제거 (이제 공유 레이어로 통합)
    await saveLocalPngLayers(code, local.filter(x => x.id !== found.id));
    pngVisState[found.id] = true;
    pngSaveVis();
    await renderUserPngLayers();
    showToast(`「${found.name}」을(를) 공유 사용자 레이어로 업로드했습니다.`, 2000);
}

// ESC 키로 PNG 배치 취소
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && pngEditState) {
        e.stopPropagation();
        cancelPngPlacement();
    }
});

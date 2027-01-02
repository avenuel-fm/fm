/* ==========================================================================
   storeEditor.js - 매장/기능실 다각형 CAD 드로잉, 겹침 방지 보정, 시설사양 수정 모달
   ========================================================================== */

var isDrawingMode = false;
var drawingPoints = [];
var tempDrawingGroup = null;
var currentEditType = 'store'; // 'store' | 'utility'
var currentEditColor = '#e6f0fc';
var lastCreatedStoreId = null;

        function setEditType(type) {
            currentEditType = type;
            const utilRadioGroup = document.getElementById('utility-type-radio-group');
            if (type === 'utility') {
                tabTypeStore?.classList.remove('active');
                tabTypeUtility?.classList.add('active');
                if (utilRadioGroup) utilRadioGroup.style.display = 'block';
                if (editNameLabel) editNameLabel.textContent = '기능실명';
                if (editNameInput) editNameInput.placeholder = '기능실명을 입력하세요 (예: EPS, AV, 공조실, PS, PD)';
                if (editModalTitle) editModalTitle.textContent = '기능실 및 시설 수정';
                if (editBadge) editBadge.textContent = '기능실 편집';
                if (currentEditColor === '#e6f0fc') {
                    selectEditColor('#cbdbe9');
                }
            } else {
                tabTypeStore?.classList.add('active');
                tabTypeUtility?.classList.remove('active');
                if (utilRadioGroup) utilRadioGroup.style.display = 'none';
                if (editNameLabel) editNameLabel.textContent = '매장명';
                if (editNameInput) editNameInput.placeholder = '매장명을 입력하세요';
                if (editModalTitle) editModalTitle.textContent = '매장 및 시설 수정';
                if (editBadge) editBadge.textContent = '정보 편집';
                if (currentEditColor === '#cbdbe9') {
                    selectEditColor('#e6f0fc');
                }
            }
            const corGroup = document.getElementById('corridor-check-group');   // 후방복도는 매장 탭, 직접 그린 도형만 (결정 426)
            if (corGroup) corGroup.style.display = type !== 'utility' && activeSelectedStore?.isCustom ? 'inline-flex' : 'none';
            applyTypeShape(type);
            syncEpsPipeForm();
            hvacFormSync();
            alarmFormSync();
        }

        // 탭을 바꾸면 모양도 다시 (결정 380, 전: 316): 매장·기능실 모두 다른 도형 옆이면 1px 띄워 붙고, 겹친 곳은 그린 대로.
        // 수정 창이 열린 직접 그린 도형만, 저장 때 남음(닫으면 되돌림)
        function applyTypeShape(type) {
            const se = typeof shapeEdit !== 'undefined' ? shapeEdit : null;
            if (!se || se.store !== activeSelectedStore) return;
            const p = se.store.polygonElement;
            if (isCorridorEl(p)) return;   // 후방복도는 자기 규칙 (corridor.js)
            const raw = se.store.rawPts || parseSvgPathPoints(se.origD);
            let pts;
            try {
                if (type === 'utility' || se.store.rawPts) pts = utilityShapeFor(raw, p);
                else pts = parseSvgPathPoints(se.origD);
            } catch (err) { console.warn('모양 다시 계산 실패', err); return; }
            if (pts.length < 3) return;
            p.setAttribute('d', pointsToPathD(pts));
            shapeRelabel(se.store, true);
            drawShapeHandles();
        }

        // 기능실의 주요 기능실(EPS·PS…)은 도형에 따로 남김 — 지도 저장본에 같이 저장 (결정 362)
        // shortcut: 대장(StoreBook)이 아니라 도형 data-util-kind 에 둠, 다른 화면(대장 목록)에서도 쓰게 되면 대장 칸으로
        const UTIL_KINDS = ['EPS', 'AV', '공조실', 'PS', 'PD', '후방복도'];
        function utilKindOf(store) {
            const el = store && (store.groupElement || store.polygonElement);
            const nm = store ? stripFloorName(store.name) : '';
            return (el && el.getAttribute('data-util-kind')) || (UTIL_KINDS.includes(nm) ? nm : '');
        }

        // 층 이름: 1F → 1F, 01 → 1F, B1 → B1 (기능실 이름 앞에 붙임)
        function floorLabel(code) {
            const m = /^0*(\d+)F?$/i.exec(code || ''), b = /^B(\d+)F?$/i.exec(code || '');
            return m ? m[1] + 'F' : b ? 'B' + b[1] : (code || '');
        }
        var FLOOR_NAME_RE = /^\s*(지하\s*\d+\s*층|\d+\s*층|B\d+F?|\d+F)\s*/i;
        function stripFloorName(name) { return String(name || '').replace(FLOOR_NAME_RE, '').trim(); }
        function withFloorName(name, code) {
            const s = String(name || '').trim();
            if (!s) return s;
            const kb = /^\s*지하\s*(\d+)\s*층\s*/i.exec(s);
            if (kb) return 'B' + kb[1] + (s.slice(kb[0].length) ? ' ' + s.slice(kb[0].length) : '');
            const kf = /^\s*(\d+)\s*층\s*/i.exec(s);
            if (kf) return kf[1] + 'F' + (s.slice(kf[0].length) ? ' ' + s.slice(kf[0].length) : '');
            return FLOOR_NAME_RE.test(s) ? s : floorLabel(code) + ' ' + s;
        }

        function onSelectUtilityRadio(val) {
            const radio = document.querySelector(`input[name="util-type-opt"][value="${val}"]`);
            if (radio) radio.checked = true;
            // 이름이 비었거나 주요 기능실 이름 그대로(층 빼고)일 때만 「1F EPS」로 채움 (직접 쓴 이름은 그대로)
            const cur = editNameInput ? editNameInput.value.trim() : '';
            if (editNameInput && (!cur || UTIL_KINDS.includes(stripFloorName(cur)))) editNameInput.value = withFloorName(val, FLOORS[currentFloorIdx].code);
            if (val === '후방복도') {
                selectEditColor('#cbdbe9');
            }
            syncEpsPipeForm();
            hvacFormSync();
            alarmFormSync();
        }

        function onCorridorToggle(on) {
            if (!on) return;
            if (editNameInput && !editNameInput.value.trim()) editNameInput.value = withFloorName(CORRIDOR_KIND, FLOORS[currentFloorIdx].code);
            selectEditColor(CORRIDOR_COLOR);   // 후방복도 색 (결정 380)
        }

        function selectEditColor(hex) {
            if (!hex) return;
            currentEditColor = hex;
            document.querySelectorAll('.color-swatch').forEach(sw => {
                const swColor = sw.getAttribute('data-color');
                if (swColor && swColor.toLowerCase() === hex.toLowerCase()) {
                    sw.classList.add('active');
                } else {
                    sw.classList.remove('active');
                }
            });

            // 선택된 도형 실시간 프리뷰 반영
            if (activeSelectedStore && activeSelectedStore.polygonElement) {
                activeSelectedStore.polygonElement.setAttribute('fill', hex);
            }
        }

        function escapeHtml(str) {
            if (!str) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        }

        // 수정 창의 상세 항목 칸 (항목은 엑셀에 열을 더해 늘림, 결정 154)
        function renderStoreDetailForm(store) {
            const box = document.getElementById('store-detail-form');
            if (!box) return;
            if (!store.bookId) {
                box.innerHTML = '<p class="store-form-note">이 글자는 묶인 도형이 없어 상세내역을 넣을 수 없습니다.</p>';
                return;
            }
            const book = getStoreBook(FLOORS[currentFloorIdx].code);
            const it = book.items[store.bookId] || { details: {} };
            box.innerHTML = StoreBook.groups(StoreBook.itemsWith(getStoreItems(), book), it).map(g => `<div class="store-form-sec" data-group="${escapeHtml(g.title)}">
                <div class="store-form-title">${escapeHtml(g.title)}</div>
                <div class="store-form-grid${g.rows.length === 4 ? ' cols2' : ''}">${g.rows.map(r => `
                    <div class="form-group"><label>${escapeHtml(r.label)}</label><input type="text" data-detail-key="${escapeHtml(r.key)}" value="${escapeHtml(r.value)}"></div>`).join('')}
                </div></div>`).join('');
            syncEpsPipeForm();
        }

        // 기능실이 EPS 면 배관 칸을 숨김 (값은 지우지 않고 숨긴 칸에 그대로 남겨 저장, 결정 370)
        const isPipeRow = label => /급수|배수|가스|수도|배관/.test(label || '');
        function syncEpsPipeForm() {
            const r = document.querySelector('input[name="util-type-opt"]:checked');
            const eps = currentEditType === 'utility' && !!r && r.value === 'EPS';
            document.querySelectorAll('#store-detail-form .store-form-sec[data-group="배관"]').forEach(el => { el.hidden = eps; });
        }

        function gatherStoreDetails() {
            const out = {};
            document.querySelectorAll('#store-detail-form [data-detail-key]').forEach(el => {
                const v = StoreBook.clean(el.value);
                if (v) out[el.getAttribute('data-detail-key')] = v;
            });
            return out;
        }

        function setStoreIdChip(el, store) {
            if (!el) return;
            el.textContent = store.bookId || '';
            el.hidden = !store.bookId;
        }

        // 이름만 지움: 고유번호·상세내역은 도형에 그대로 남음
        function clearStoreName() {
            if (!activeSelectedStore || !activeSelectedStore.bookId) return;
            if (editNameInput) editNameInput.value = '';
            saveStoreEdit();
        }

        // 매장/기능실 선택 및 모달 열기
        function selectAndHighlightStore(storeItem) {
            if (shapeEdit && shapeEdit.store === storeItem) return;   // 고치는 중인 도형을 누르거나 끈 것은 선택이 아님
            // 이미 선택된 매장을 다시 클릭한 경우: 상세 팝업창 닫기 및 선택 취소 (토글)
            if (activeSelectedStore && activeSelectedStore.id === storeItem.id && statusModal && statusModal.style.display !== 'none') {
                closeAllPopovers();
                return;
            }

            closeAllPopovers();
            activeSelectedStore = storeItem;

            // 매장 클릭 시 우측 사이드메뉴가 열려있다면 닫기 (사이드메뉴 노출 방지)
            if (typeof storePanel !== 'undefined' && storePanel && !storePanel.classList.contains('hidden')) {
                storePanel.classList.add('hidden');
                if (typeof btnMapStore !== 'undefined' && btnMapStore) btnMapStore.classList.remove('active-panel-btn');
                if (typeof btnMapUtility !== 'undefined' && btnMapUtility) btnMapUtility.classList.remove('active-panel-btn');
            }

            const svgEl = mapContainer.querySelector('svg');
            if (svgEl) {
                svgEl.querySelectorAll('.store-polygon.selected, .store-group.selected').forEach(el => {
                    el.classList.remove('selected');
                });
            }

            if (storeItem.polygonElement) {
                storeItem.polygonElement.classList.add('selected');
                const parentG = storeItem.groupElement || storeItem.polygonElement.parentNode;
                if (parentG && parentG.parentNode) {
                    parentG.parentNode.appendChild(parentG);
                }
                raiseUtilsOver(storeItem);   // 겹친 기능실은 선택한 매장 위로 (결정 322)
            }
            if (storeItem.groupElement) {
                storeItem.groupElement.classList.add('selected');
            }

            document.querySelectorAll('.store-item-card').forEach(c => c.classList.remove('selected'));
            const cardEl = document.querySelector(`.store-item-card[data-store-id="${storeItem.id}"]`);
            if (cardEl) {
                cardEl.classList.add('selected');
            }

            const isUtil = storeItem.type === 'utility';
            const isCor = isCorridorStore(storeItem);   // 후방복도는 매장·기능실이 아님 (결정 548)
            if (statusBadge) statusBadge.textContent = isCor ? '후방복도' : isUtil ? '기능실 시설 현황' : '매장 시설 현황';

            statusStoreName.textContent = StoreBook.show(storeItem.name);
            const kindChip = document.getElementById('status-util-kind'), kind = isUtil ? utilKindOf(storeItem) : '';
            if (kindChip) { kindChip.textContent = kind; kindChip.hidden = !kind || kind === StoreBook.show(storeItem.name); }   // 이름과 같으면 두 번 안 씀
            setStoreIdChip(document.getElementById('status-store-id'), storeItem);
            if (isCor) document.getElementById('status-store-id').hidden = true;
            const fireWarn = document.getElementById('status-fire-warn'), fireSub = document.getElementById('status-fire-warn-sub');
            if (fireWarn) {
                const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
                const flCode = FLOORS[currentFloorIdx] && FLOORS[currentFloorIdx].code;
                const liList = (!isUtil && typeof currentBuildingId !== 'undefined' && currentBuildingId === 'avenuel' && typeof mapStore !== 'undefined' && Array.isArray(mapStore.ehLithium)) ? mapStore.ehLithium : [];
                const hit = liList.find(x => x.floor === flCode && norm(x.store) === norm(storeItem.name) && Number(x.count) > 0);
                fireWarn.hidden = !hit;
                if (fireSub) fireSub.textContent = hit ? `리튬배터리 사용 기기 ${hit.count}대` : '';
            }

            // 동적 시설 항목 테이블 렌더링
            const tableEl = document.getElementById('status-facility-table');
            if (tableEl) {
                tableEl.innerHTML = '';
                const book = getStoreBook(FLOORS[currentFloorIdx].code);
                const it = storeItem.bookId && book.items[storeItem.bookId];
                const all = it ? StoreBook.groups(StoreBook.itemsWith(getStoreItems(), book), it)
                    : [{ title: '', rows: (storeItem.fields || []) }];
                // 입력한 칸만 · 빈 묶음은 제목까지 숨김 · EPS 는 배관 빼기 · 다 비면 표도 숨김 (결정 370)
                const eps = isUtil && kind === 'EPS', filled = v => { const s = StoreBook.clean(v); return s && s !== '-'; };
                const sections = all.filter(g => !(eps && g.title === '배관'))
                    .map(g => ({ title: g.title, rows: g.rows.filter(f => filled(f.value) && !(eps && isPipeRow(f.label))) }))
                    .filter(g => g.rows.length);
                tableEl.innerHTML = sections.map(g => `
                    ${g.title ? `<div class="facility-group">${escapeHtml(g.title)}</div>` : ''}
                    ${g.rows.map(f => `<div class="facility-row"><div class="facility-label">${escapeHtml(f.label)}</div><div class="facility-value">${escapeHtml(f.value)}</div></div>`).join('')}`).join('');
                tableEl.hidden = !sections.length;
            }

            // 매장 시설 현황 팝업: 어두운 딤 오버레이 제거 & 우측 하단 플로팅 팝업 카드 표시
            modalOverlay.classList.add('as-toast-overlay');
            modalOverlay.style.display = 'flex';
            statusModal.style.display = 'flex';
            editModal.style.display = 'none';

            // 매장(모) 또는 기능실(자)에 연결된 설비 라인 하이라이트 & 점선 흐름 애니메이션 표시
            if (typeof highlightUtilityLinesForStore === 'function') {
                highlightUtilityLinesForStore(storeItem);
            }

            // 기능실(자)인 경우 모달 푸터에 [🔗 매장 연결선 그리기] 버튼 동적 표시
            let btnConnect = document.getElementById('btn-status-connect-util');
            if (!btnConnect && statusModal) {
                btnConnect = document.createElement('button');
                btnConnect.id = 'btn-status-connect-util';
                btnConnect.className = 'btn-sm btn-sm-primary';
                btnConnect.onclick = () => {
                    const targetStore = activeSelectedStore;
                    // 지도-테스트: 공조실 클릭 시 공조존 자동 활성화하지 않음 (우측 공조존 버튼으로만 켜기)
                    if (isAvRoom(targetStore)) return alarmToggle(targetStore);   // AV실은 「알람밸브 영역」 (결정 542)
                    closeAllPopovers();
                    if (typeof startUtilityLineDrawingMode === 'function') {
                        startUtilityLineDrawingMode(targetStore);
                    }
                };
                const footer = statusModal.querySelector('.modal-footer');
                if (footer) footer.insertBefore(btnConnect, footer.firstChild);
            }
            if (btnConnect) {
                btnConnect.style.display = isUtil ? 'inline-flex' : 'none';
                hvacStatusSync(storeItem, btnConnect);
            }
        }

        // 선택한 매장과 겹친 기능실을 그 매장 위로 올려 다 보이게 (결정 322)
        function raiseUtilsOver(store) {
            if (!store || !store.polygonElement || store.type === 'utility' || typeof polygonClipping === 'undefined') return;
            const polys = new Map(shapeSnapPolys().map(c => [c.el, c]));
            const me = polys.get(store.polygonElement);
            if (!me || me.pts.length < 3) return;
            const ring = [me.pts.map(p => [p.x, p.y])];
            currentStores.forEach(u => {
                const c = u !== store && u.type === 'utility' && u.polygonElement && polys.get(u.polygonElement);
                if (!c || c.pts.length < 3 || c.x1 < me.x0 || c.x0 > me.x1 || c.y1 < me.y0 || c.y0 > me.y1) return;
                if (!polygonClipping.intersection(ring, [c.pts.map(p => [p.x, p.y])]).some(q => ringArea(q[0]) > 1)) return;
                const g = u.groupElement || u.polygonElement.parentNode;
                if (g && g.parentNode) g.parentNode.appendChild(g);
            });
        }

        function openEditFromCurrentStatus() {
            if (!activeSelectedStore) return;
            openEditModalForStore(activeSelectedStore);
        }

        function openEditFromCard(storeId) {
            const store = currentStores.find(s => s.id === storeId);
            if (!store) return;
            focusStoreAt(store.x, store.y);
            openEditModalForStore(store);
        }

        function openEditModalForStore(store) {
            if (!store || isImmutableStore(store.name) || mapStore.readOnly() || (typeof isMobileMapView === 'function' && isMobileMapView())) return;
            closeAllPopovers();
            activeSelectedStore = store;

            if (store.polygonElement) {
                store.polygonElement.classList.add('selected');
                const parentG = store.groupElement || store.polygonElement.parentNode;
                if (parentG && parentG.parentNode) {
                    parentG.parentNode.appendChild(parentG);
                }
                raiseUtilsOver(store);
            }

            const type = store.type || 'store';
            const corBox = document.getElementById('edit-corridor');
            if (corBox) corBox.checked = !!isCorridorEl(store.polygonElement);
            setEditType(type);
            ['store', 'utility'].forEach(t => {   // 이름이 저장된 도형은 매장 ↔ 기능실을 못 바꿈 (결정 548)
                const b = document.getElementById('tab-type-' + t);
                if (b) b.disabled = !store.isNewlyDrawn && !!store.name && t !== (type === 'utility' ? 'utility' : 'store');
            });

            if (editNameInput) editNameInput.value = store.name || '';
            window.currentEditLblRot = typeof getStoreLabelRot === 'function' ? getStoreLabelRot(store.textElement) : 0;
            window.origEditLblRot = window.currentEditLblRot;
            const rotBtn = document.getElementById('edit-rotate');
            if (rotBtn) rotBtn.textContent = `↻ 회전 ${window.currentEditLblRot}°`;

            let currentColor = store.fillColor || store.polygonElement?.getAttribute('fill') || (type === 'utility' ? '#cbdbe9' : '#e6f0fc');
            if (type !== 'utility' && currentColor.toLowerCase() === '#cbdbe9') currentColor = '#e6f0fc';   // 매장명 탭 기본은 첫 번째 색 (결정 314)
            selectEditColor(currentColor);

            // 기능실 라디오 버튼 상태 동기화
            const utilRadios = document.querySelectorAll('input[name="util-type-opt"]');
            const kind = type === 'utility' ? utilKindOf(store) : '';
            utilRadios.forEach(r => {
                r.checked = !!kind && r.value === kind;
            });

            renderStoreDetailForm(store);
            hvacFormOpen(store);
            alarmFormOpen(store);
            setStoreIdChip(document.getElementById('edit-store-id'), store);
            document.getElementById('store-name-note').hidden = !store.bookId;
            document.getElementById('btn-clear-name').hidden = !store.bookId;

            btnPopoverDelete.style.display = 'inline-flex';

            modalOverlay.classList.remove('as-toast-overlay');
            modalOverlay.classList.add('as-side-overlay');   // 창은 오른쪽 아래, 지도는 그대로 만짐 (결정 308)
            modalOverlay.style.display = 'flex';
            statusModal.style.display = 'none';
            editModal.style.display = 'flex';
            startShapeEdit(store);
            // 기능실 수정 중에는 이어진 매장 연결선을 모두 보임 → 눌러 고르고 Del 로 삭제 (결정 374)
            if (type === 'utility' && typeof highlightUtilityLinesForStore === 'function') highlightUtilityLinesForStore(store);
            if (editNameInput) {
                editNameInput.focus();
                editNameInput.select();
            }
        }

        function onOverlayBackdropClick(e) {
            if (e.target === modalOverlay) {
                if (editModal && editModal.style.display !== 'none' && activeSelectedStore && activeSelectedStore.isNewlyDrawn) {
                    cancelStoreEdit();
                } else {
                    closeAllPopovers();
                }
            }
        }

        function closeAllPopovers() {
            endShapeEdit();   // 저장 안 하고 닫으면 모양·자리 되돌림
            modalOverlay.classList.remove('as-toast-overlay', 'as-side-overlay');
            modalOverlay.style.display = 'none';
            statusModal.style.display = 'none';
            editModal.style.display = 'none';
            if (zoneModal) zoneModal.style.display = 'none';

            activeSelectedStore = null;
            hvacShow(null);
            alarmShow(null);

            if (typeof clearUtilityLineHighlight === 'function') {
                clearUtilityLineHighlight();
            }

            if (typeof activeSelectedZone !== 'undefined') {
                activeSelectedZone = null;
            }

            const svgEl = mapContainer.querySelector('svg');
            if (svgEl) {
                svgEl.querySelectorAll('.store-polygon.selected, .store-group.selected, .safety-zone-item.selected-zone').forEach(el => {
                    el.classList.remove('selected');
                    el.classList.remove('selected-zone');
                });
            }
            document.querySelectorAll('.store-item-card').forEach(c => c.classList.remove('selected'));
        }


        // 매장/기능실 정보 수정 취소 (새로 그린 매장이면 롤백 삭제)
        // 매장명 90도 단위 회전 미리보기 (클릭마다 0° → 90° → 180° → 270° → 0°)
        function rotateEditStoreLabel() {
            window.currentEditLblRot = ((Number(window.currentEditLblRot) || 0) + 90) % 360;
            const rotBtn = document.getElementById('edit-rotate');
            if (rotBtn) rotBtn.textContent = `↻ 회전 ${window.currentEditLblRot}°`;
            if (!activeSelectedStore || !activeSelectedStore.textElement) return;
            const t = activeSelectedStore.textElement;
            delete t.dataset.lblOrig; delete t.dataset.lblName; delete t.dataset.lblV;
            if (window.currentEditLblRot) t.dataset.lblRot = String(window.currentEditLblRot); else delete t.dataset.lblRot;
            if (!activeSelectedStore.isCustom) t.dataset.lblFree = '1';
            const nm = (editNameInput && editNameInput.value.trim()) || activeSelectedStore.name || '';
            if (activeSelectedStore.groupElement) activeSelectedStore.groupElement.setAttribute('data-store-type', currentEditType);
            layoutStoreLabel(t, StoreBook.show(nm), activeSelectedStore.polygonElement, true);
        }

        function cancelStoreEdit() {
            if (activeSelectedStore && !activeSelectedStore.isNewlyDrawn && activeSelectedStore.textElement && window.currentEditLblRot !== window.origEditLblRot) {
                const t = activeSelectedStore.textElement;
                const orig = Number(window.origEditLblRot) || 0;
                if (orig) t.dataset.lblRot = String(orig); else delete t.dataset.lblRot;
                layoutStoreLabel(t, StoreBook.show(activeSelectedStore.name || ''), activeSelectedStore.polygonElement, true);
            }
            if (activeSelectedStore && activeSelectedStore.isNewlyDrawn) {
                const floor = FLOORS[currentFloorIdx];
                const sId = activeSelectedStore.id;
                const targetName = activeSelectedStore.name;
                // 커스텀 매장 목록에서 제거
                const customList = getCustomStores(floor.code).filter(cs => cs.id !== sId);
                saveCustomStores(floor.code, customList);
                if (activeSelectedStore.shapeKey) saveStoreBook(floor.code, StoreBook.removeShape(getStoreBook(floor.code), activeSelectedStore.shapeKey, false));
                // 현재 런타임 매장 목록에서 제거
                currentStores = currentStores.filter(s => s.id !== sId);
                // DOM 제거
                if (activeSelectedStore.groupElement) activeSelectedStore.groupElement.remove();
                if (activeSelectedStore.polygonElement) activeSelectedStore.polygonElement.remove();
                if (activeSelectedStore.textElement) activeSelectedStore.textElement.remove();

                const svgEl = mapContainer.querySelector('svg');
                if (svgEl) {
                    svgEl.querySelectorAll(`[data-store-id="${sId}"]`).forEach(el => el.remove());
                }

                // 언두 스택 롤백
                undoStack.pop();
                updateUndoButtonState();
                syncSvgCache();
                renderStoreList(currentStores);
                showToast('도형 작성이 취소되었습니다.', 1500);
                activeSelectedStore = null;
            }
            closeAllPopovers();
        }

        // 주요 기능실 미선택 경고 팝업 (공통 디자인: 흰 바탕 · 1px 선 · 모서리 2px · 오류 빨강)
        function showUtilKindWarnModal() {
            document.getElementById('util-kind-warn-modal')?.remove();
            const wrap = document.createElement('div');
            wrap.id = 'util-kind-warn-modal';
            wrap.className = 'util-warn-shade';
            wrap.innerHTML = `<div class="util-warn-box" role="alertdialog" aria-modal="true" aria-label="주요 기능실 미선택 경고">
                <div class="util-warn-title">저장할 수 없습니다</div>
                <p class="util-warn-msg"><strong>주요 기능실이 선택되지 않았습니다.</strong><br>주요 기능실(EPS · AV · 공조실 · PS · PD · 후방복도) 중 하나를 선택한 뒤 다시 저장해 주세요.</p>
                <div class="util-warn-foot"><button type="button" class="btn-sm btn-sm-primary" id="btn-util-warn-ok">확인</button></div>
            </div>`;
            const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey, true); };
            const onKey = e => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(); } };
            wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
            wrap.querySelector('#btn-util-warn-ok').onclick = close;
            document.addEventListener('keydown', onKey, true);
            document.body.appendChild(wrap);
            wrap.querySelector('#btn-util-warn-ok').focus();
        }

        // 매장/기능실 정보 저장
        function saveStoreEdit() {
            if (!activeSelectedStore) return;
            if (isImmutableStore(activeSelectedStore.name)) {
                return showToast('해당 항목은 수정할 수 없습니다.', 1500);
            }
            const isUtil = currentEditType === 'utility';
            const pickedKind = isUtil ? (document.querySelector('input[name="util-type-opt"]:checked')?.value || '') : '';
            if (isUtil && !pickedKind) {
                return showUtilKindWarnModal();
            }
            let newName = editNameInput.value.trim();
            if (isUtil && newName) newName = withFloorName(newName, FLOORS[currentFloorIdx].code);   // 기능실 이름에 층이 없으면 앞에 붙임 (결정 366)

            if (!newName && !activeSelectedStore.bookId) {
                return showToast(isUtil ? '기능실명을 입력해주세요.' : '매장명을 입력해주세요.', 1500);
            }

            if (activeSelectedStore) {
                delete activeSelectedStore.isNewlyDrawn;
            }

            const ahus = hvacFormOn() ? (hvacFormAdd(), [...hvacEditAhus]) : null;   // 적고 「추가」를 안 눌러도 넣음
            const alarms = alarmFormOn() ? (alarmFormAdd(), [...alarmEditIds]) : null;   // 고르고 「추가」를 안 눌러도 넣음
            pushUndoState('매장 정보 수정');
            const editedStore = activeSelectedStore;
            const shapeChanged = commitShapeEdit();

            const floor = FLOORS[currentFloorIdx];
            const oldName = activeSelectedStore.name;
            const bookId = activeSelectedStore.bookId;

            if (oldName !== newName && typeof getFloorUtilityLines === 'function') {   // 이름을 바꾸면 이 도형에 붙은 연결선의 이름도 같이 (연결선 이름표·지우개 글자)
                const ls = getFloorUtilityLines(floor.code);
                let ch = false;
                ls.forEach(l => {
                    const isT = utilLineEnd(l, 'target') === activeSelectedStore, isS = utilLineEnd(l, 'source') === activeSelectedStore;
                    if (isT) { l.targetName = newName; l.targetBook = bookId || ''; ch = true; }
                    if (isS) { l.sourceName = newName; l.sourceType = newName; l.sourceBook = bookId || ''; ch = true; }
                });
                if (ch) { saveFloorUtilityLines(floor.code, ls); if (typeof renderFloorUtilityLines === 'function') renderFloorUtilityLines(); }
            }
            activeSelectedStore.name = newName;
            activeSelectedStore.type = currentEditType;
            activeSelectedStore.fillColor = currentEditColor;
            const kindEl = activeSelectedStore.groupElement || activeSelectedStore.polygonElement;
            const kindVal = isUtil ? (document.querySelector('input[name="util-type-opt"]:checked')?.value || '')
                : activeSelectedStore.isCustom && document.getElementById('edit-corridor')?.checked ? CORRIDOR_KIND : '';
            if (kindEl) { if (kindVal) kindEl.setAttribute('data-util-kind', kindVal); else kindEl.removeAttribute('data-util-kind'); }

            // 대장에 저장: 번호는 그대로, 이름·상세내역만 바뀜 (결정 154)
            if (bookId) {
                const book = getStoreBook(floor.code);
                const it = book.items[bookId];
                if (it) {
                    it.name = newName;
                    it.type = currentEditType;
                    it.color = currentEditColor;
                    it.details = gatherStoreDetails();
                    if (ahus) it.ahus = ahus;
                    if (alarms) it.alarms = alarms;
                    if (kindVal) it.kind = kindVal; else delete it.kind;   // 기능실 종류는 다시 열어도 남게 (결정 432)
                    saveStoreBook(floor.code, book);
                    activeSelectedStore.details = it.details;
                    activeSelectedStore.fields = StoreBook.fields(StoreBook.itemsWith(getStoreItems(), book), it);
                }
            }

            // SVG DOM 업데이트
            if (activeSelectedStore.textElement) {
                const t = activeSelectedStore.textElement;
                const rot = ((Number(window.currentEditLblRot) || 0) % 360 + 360) % 360;
                const prevRot = typeof getStoreLabelRot === 'function' ? getStoreLabelRot(t) : 0;
                if (rot !== prevRot || t.dataset.lblV) {
                    delete t.dataset.lblOrig; delete t.dataset.lblName; delete t.dataset.lblV;
                    if (rot) t.dataset.lblRot = String(rot); else delete t.dataset.lblRot;
                    if (!activeSelectedStore.isCustom) t.dataset.lblFree = '1';
                }
                if (activeSelectedStore.groupElement) activeSelectedStore.groupElement.setAttribute('data-store-type', currentEditType);
                if (activeSelectedStore.isCustom || t.dataset.lblFree || (currentEditType !== 'utility' && typeof isOrigLabelTilted === 'function' && isOrigLabelTilted(t))) layoutStoreLabel(t, StoreBook.show(newName), activeSelectedStore.polygonElement);
                else fitOrigLabel(t, StoreBook.show(newName), activeSelectedStore.polygonElement);
            }
            if (activeSelectedStore.groupElement) {
                activeSelectedStore.groupElement.setAttribute('data-store-name', newName);
                activeSelectedStore.groupElement.setAttribute('data-store-type', currentEditType);
            }
            if (activeSelectedStore.polygonElement) {
                activeSelectedStore.polygonElement.setAttribute('fill', currentEditColor);
            }

            // 커스텀 생성 매장인 경우 customStores 업데이트
            if (activeSelectedStore.isCustom) {
                const customStores = getCustomStores(floor.code);
                const targetCs = customStores.find(cs => cs.id === activeSelectedStore.id);
                if (targetCs) {
                    targetCs.name = newName;
                    targetCs.lblRot = ((Number(window.currentEditLblRot) || 0) % 360 + 360) % 360;
                    delete targetCs.lblV;
                    targetCs.type = currentEditType;
                    targetCs.fillColor = currentEditColor;
                    if (kindVal === CORRIDOR_KIND) { targetCs.kind = CORRIDOR_KIND; if (!targetCs.base) targetCs.base = targetCs.pathData; }   // 후방복도로 바꿈 (결정 380)
                    else if (targetCs.kind === CORRIDOR_KIND) {   // 후방복도 → 다른 것: 깎기 전 모양으로
                        if (targetCs.base) { targetCs.pathData = targetCs.base; activeSelectedStore.polygonElement?.setAttribute('d', targetCs.base); }
                        delete targetCs.kind; delete targetCs.base;
                    }
                    saveCustomStores(floor.code, customStores);
                }
            } else if (!bookId && oldName && oldName !== newName) {
                // 원본 매장명 변경 매핑 저장 (새로고침 시 자동 복원)
                const renamedMap = getRenamedStores(floor.code);
                let origKey = oldName;
                for (const [orig, curr] of Object.entries(renamedMap)) {
                    if (curr === oldName) {
                        origKey = orig;
                        break;
                    }
                }
                renamedMap[origKey] = newName;
                saveRenamedStores(floor.code, renamedMap);
            }

            // 도형 없는 글자만 예전 칸에 종류·색을 남김
            if (!bookId) {
                const storedSpecs = getStoredSpecs(floor.code);
                if (oldName && oldName !== newName) {
                    delete storedSpecs[oldName];
                }
                storedSpecs[newName] = { type: currentEditType, fillColor: currentEditColor, fields: [] };
                saveStoredSpecs(floor.code, storedSpecs);
            }

            syncSvgCache();
            renderStoreList(currentStores);
            closeAllPopovers();
            showToast(`'${StoreBook.show(newName)}' ${isUtil ? '기능실' : '매장'} 정보가 저장되었습니다.`, 1500);
            if (shapeChanged && typeof rerouteLinesForStore === 'function' && rerouteLinesForStore(editedStore)) syncSvgCache();   // 붙은 연결선도 새 자리로
        }

        // ================= 직접 그린 도형 크기 조절·옮기기 (수정 창이 열린 동안, 결정 308) =================
        var shapeEdit = null;   // { store, origD }

        // 도형 모양이 바뀐 것을 저장 (직접 그린 도형만, 보기 전용은 화면만)
        function persistCustomShape(pathEl) {
            if (!pathEl || mapStore.readOnly()) return;
            const d = pathEl.getAttribute('d'), pts = shapePts(pathEl);
            if (pts.length < 3) return;
            const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
            const floor = FLOORS[currentFloorIdx], id = String(pathEl.getAttribute('data-store-id'));
            const list = getCustomStores(floor.code), cs = list.find(c => String(c.id) === id);
            if (cs) { cs.pathData = d; cs.x = cx; cs.y = cy; if (cs.kind === CORRIDOR_KIND) cs.base = d; saveCustomStores(floor.code, list); }   // 후방복도는 깎기 전 모양을 고침 (결정 380)
            const s = currentStores.find(x => x.polygonElement === pathEl);
            if (s) { s.pathData = d; s.x = cx; s.y = cy; }
        }

        function shapeRelabel(store, noGrow) {
            const t = store.textElement;
            if (!t || !store.polygonElement) return;
            if (!store.isCustom) { delete t.dataset.lblOrig; delete t.dataset.lblName; t.dataset.lblFree = '1'; }   // 옮긴 원래 매장 글자는 그린 도형처럼 (결정 360)
            layoutStoreLabel(t, StoreBook.show(store.name), store.polygonElement, noGrow);
        }

        // 도형 점 (원래 도면 매장은 상대 좌표 h·v·곡선이 있어 rtPathPoints 로 읽음, 결정 360)
        function shapePts(p) {
            return typeof rtPathPoints === 'function' ? rtPathPoints(p) : parseSvgPathPoints(p.getAttribute('d'));
        }

        function startShapeEdit(store) {
            endShapeEdit();
            const p = store && store.polygonElement;
            // 원래 도면 매장도 기능실처럼 고침 (결정 360). shortcut: <path> 만 — <polygon> 매장은 손잡이 없음, 나오면 points 도 다루게
            if (!store || !p || p.tagName.toLowerCase() !== 'path' || mapStore.readOnly()) return;
            const t = store.textElement;   // 원래 도면 글자는 취소 때 그대로 되돌리려고 남겨 둠
            shapeEdit = { store, hist: [], origD: p.getAttribute('d'), origText: t && { html: t.innerHTML, attrs: [...t.attributes].map(a => [a.name, a.value]) } };
            const cor = isCorridorEl(p) && corridorCsOf(store);   // 후방복도: 깎기 전 모양(한 덩어리)을 고침, 저장하면 다시 깎음 (결정 380)
            if (cor && cor.base) p.setAttribute('d', cor.base);
            p.classList.remove('selected');            // 원래 색 그대로 보이게
            p.classList.add('shape-editing');
            if (store.groupElement) store.groupElement.classList.remove('selected');
            if (t) { t.classList.add('lbl-movable'); t.onmousedown = e => labelDrag(e); }   // 매장명 끌어 옮기기 (결정 374)
            p.onmousedown = e => shapeDrag(e, (pts, dx, dy, ev) => {
                if (ev.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }   // Shift = 가로·세로로만 (결정 352)
                return pts.map(q => ({ x: q.x + dx, y: q.y + dy }));
            }, true);
            drawShapeHandles();
        }

        function endShapeEdit() {
            const se = shapeEdit;
            if (!se) return;
            shapeEdit = null;
            const p = se.store.polygonElement;
            if (p) {
                if (p.getAttribute('d') !== se.origD || se.lblMoved) {
                    p.setAttribute('d', se.origD);
                    const t = se.store.textElement, o = se.origText;
                    if (t && o) { [...t.attributes].forEach(a => t.removeAttribute(a.name)); o.attrs.forEach(([n, v]) => t.setAttribute(n, v)); t.innerHTML = o.html; }
                    else shapeRelabel(se.store, true);
                }
                p.classList.remove('shape-editing');
                p.onmousedown = null;
            }
            const te = se.store.textElement;
            if (te) { te.classList.remove('lbl-movable'); te.onmousedown = null; }
            mapContainer.querySelectorAll('#shape-edit-handles, #lbl-snap-guide').forEach(el => el.remove());
        }

        // 수정 중 Ctrl+Z: 방금 한 끌기 하나를 되돌림 → 되돌렸으면 true (app.js)
        function shapeUndo() {
            const se = shapeEdit;
            if (!se) return false;
            if (!se.hist.length) return true;   // 수정 중이면 되돌릴 게 없어도 지도 전체 되돌리기는 안 함
            se.guide = null;
            se.store.polygonElement.setAttribute('d', se.hist.pop());
            shapeRelabel(se.store, true);
            drawShapeHandles();
            return true;
        }

        // 후방복도끼리 겹치면 하나로 합침 (12-02): 고친 복도의 깎기 전 모양에 겹친 다른 복도들을 합쳐 넣고 그 복도들은 지움 → 합쳤으면 true
        function mergeCorridors(store) {
            if (typeof polygonClipping === 'undefined' || mapStore.readOnly()) return false;
            const code = FLOORS[currentFloorIdx].code, list = getCustomStores(code), me = list.find(c => String(c.id) === String(store.id));
            if (!me || me.kind !== CORRIDOR_KIND || !me.base) return false;
            let ring = parseSvgPathPoints(me.base).map(q => [q.x, q.y]);
            const gone = [];
            list.forEach(c => {
                if (c === me || c.kind !== CORRIDOR_KIND || !c.base) return;
                const r = parseSvgPathPoints(c.base).map(q => [q.x, q.y]);
                if (r.length < 3 || ring.length < 3) return;
                try {
                    if (!polygonClipping.intersection([ring], [r]).some(q => ringArea(q[0]) > 1)) return;
                    const u = outerRings(polygonClipping.union([ring], [r]));
                    if (u.length === 1) { ring = u[0]; gone.push(c.id); }
                } catch (err) { console.warn('후방복도 합치기 실패', err); }
            });
            if (!gone.length) return false;
            me.base = me.pathData = 'M' + ring.map(q => (Math.round(q[0] * 10) / 10) + ' ' + (Math.round(q[1] * 10) / 10)).join('L') + 'Z';
            saveCustomStores(code, list);
            store.polygonElement.setAttribute('d', me.base);
            gone.forEach(id => { const st = currentStores.find(s => String(s.id) === String(id)); if (st) removeStoreShape(st); });
            if (typeof corridorRefit === 'function') corridorRefit(true);
            showToast('겹친 후방복도를 하나로 합쳤습니다.', 1800);
            return true;
        }

        // 저장 때: 바뀐 모양을 남기고 끝냄 → 바뀌었으면 true
        function commitShapeEdit() {
            const se = shapeEdit;
            if (!se) return false;
            const d = se.store.polygonElement.getAttribute('d'), changed = d !== se.origD, lblMoved = se.lblMoved;
            se.origD = d; se.lblMoved = false;   // 저장: 옮긴 글자 자리도 그대로 둠
            endShapeEdit();
            if (changed) { persistCustomShape(se.store.polygonElement); if (isCorridorEl(se.store.polygonElement)) mergeCorridors(se.store); }
            const t = se.store.textElement;
            if (lblMoved && t && se.store.isCustom && !mapStore.readOnly()) {   // 직접 그린 매장은 자료에도 남김 (되돌리기·다시 열 때 글자를 새로 만듦)
                const code = FLOORS[currentFloorIdx].code, list = getCustomStores(code), cs = list.find(c => String(c.id) === String(se.store.id));
                if (cs) { cs.lblDx = +t.dataset.lblDx || 0; cs.lblDy = +t.dataset.lblDy || 0; saveCustomStores(code, list); }
            }
            return changed;
        }

        // 점선 테두리 + 모서리 네 개 손잡이 (화면에서 늘 같은 크기)
        function drawShapeHandles() {
            const svgEl = mapContainer.querySelector('svg');
            svgEl?.querySelector('#shape-edit-handles')?.remove();
            if (!svgEl || !shapeEdit) return;
            const pts = shapePts(shapeEdit.store.polygonElement);
            if (pts.length < 3) return;
            const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            const k = 1 / (typeof scale !== 'undefined' && scale ? scale : 1), ns = 'http://www.w3.org/2000/svg';
            const g = document.createElementNS(ns, 'g');
            g.setAttribute('id', 'shape-edit-handles');
            const mk = (tag, at) => { const e = document.createElementNS(ns, tag); Object.entries(at).forEach(([n, v]) => e.setAttribute(n, v)); g.appendChild(e); return e; };
            mk('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: 'none', stroke: '#2563eb', 'stroke-width': 1.5 * k, 'stroke-dasharray': `${6 * k} ${4 * k}`, 'pointer-events': 'none' });
            const H = 10 * k, p0 = shapeEdit.store.polygonElement;
            if (!/[CcSsQqTtAa]/.test(p0.getAttribute('d') || '')) {   // 꼭짓점마다 동그란 점: 하나씩 끌어 모양 바꿈 · 다른 꼭짓점(자기 것 포함)과 가로·세로로 나란하면 자석 (11-30)
                const gd = shapeEdit.guide;
                if (gd) {
                    const gl = (x1_, y1_, x2_, y2_) => mk('line', { x1: x1_, y1: y1_, x2: x2_, y2: y2_, stroke: '#2563eb', 'stroke-width': k, 'stroke-dasharray': `${5 * k} ${4 * k}`, 'pointer-events': 'none' });
                    if (gd.x !== null) gl(gd.x, y0 - 40 * k, gd.x, y1 + 40 * k);
                    if (gd.y !== null) gl(x0 - 40 * k, gd.y, x1 + 40 * k, gd.y);
                    if (gd.hit) mk('circle', { cx: gd.hit.x, cy: gd.hit.y, r: 9 * k, fill: 'none', stroke: '#f59e0b', 'stroke-width': 3 * k, 'pointer-events': 'none' });
                }
                const vertexApply = i => (pts0, dx, dy, ev) => {
                    if (ev.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }   // Shift = 가로·세로로만
                    let nx = pts0[i].x + dx, ny = pts0[i].y + dy, gx = null, gy = null, hit = null;
                    const thr = SHAPE_SNAP_PX * k, tg = [];
                    shapeSnapPolys().forEach(c => { if (c.el !== p0) c.pts.forEach(t => tg.push(t)); });
                    pts0.forEach((t, j) => { if (j !== i) tg.push(t); });   // 자기 도형의 다른 점과도 가로·세로 자석
                    let bx = thr, by = thr;
                    tg.forEach(t => { if (Math.abs(t.x - nx) < bx) { bx = Math.abs(t.x - nx); gx = t.x; } if (Math.abs(t.y - ny) < by) { by = Math.abs(t.y - ny); gy = t.y; } });
                    const ahuWall = hvacFormOn() ? wallSnap(pts0[i].x + dx, pts0[i].y + dy, hvacWallOutlines()) : null;   // 공조실은 외벽이 먼저 (결정 432)
                    if (ahuWall) { shapeEdit.guide = { x: null, y: null, hit: { x: ahuWall.x, y: ahuWall.y, wall: true } }; return pts0.map((q2, j) => j === i ? { x: ahuWall.x, y: ahuWall.y } : q2); }
                    if (gx !== null) nx = gx;
                    if (gy !== null) ny = gy;
                    if (gx !== null && gy !== null && tg.some(t => Math.abs(t.x - gx) < 0.01 && Math.abs(t.y - gy) < 0.01)) hit = { x: gx, y: gy };   // 두 줄이 한 꼭짓점에서 만나면 딱 붙음
                    if (gx === null && gy === null && !isCorridorEl(p0)) {   // 다른 꼭짓점에 안 붙었으면 외벽선에 자석 (12-02)
                        if (!shapeEdit.wallSegs) { const ar = typeof wallArea === 'function' ? wallArea(0) : null; shapeEdit.wallSegs = ar ? wallEdges(ar) : []; }
                        let bd = thr, bp = null;
                        shapeEdit.wallSegs.forEach(([a, b]) => { const q = projectPointToSegment({ x: nx, y: ny }, a, b), d = Math.hypot(q.x - nx, q.y - ny); if (d < bd) { bd = d; bp = q; } });
                        if (bp) { nx = bp.x; ny = bp.y; hit = { x: nx, y: ny, wall: true }; }
                    }
                    shapeEdit.guide = hit && hit.wall ? { x: null, y: null, hit } : { x: gx, y: gy, hit };
                    return pts0.map((q2, j) => j === i ? { x: nx, y: ny } : q2);
                };
                // 2번(신규) + 추가 개선안 1: 기능실 수정하기 상태에서 도형 몸통 전체 드래그 이동 + 인접 벽면 자석 붙기
                if (shapeEdit.store && shapeEdit.store.type === 'utility') {
                    const bodyPoly = mk('polygon', {
                        points: pts.map(q => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' '),
                        fill: 'rgba(30, 58, 95, 0.06)',
                        stroke: 'none',
                        class: 'mt-util-move-body'
                    });
                    bodyPoly.style.cursor = 'move';
                    bodyPoly.onmousedown = e => {
                        if (e.button !== 0 || !shapeEdit) return;
                        shapeDrag(e, (pts0, dx, dy, ev) => {
                            if (ev.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
                            let moved = pts0.map(q => ({ x: q.x + dx, y: q.y + dy }));
                            // 인접 매장·외벽 꼭짓점/벽면 자석 (10px 이내)
                            const thr = 10 * k;
                            const tg = [];
                            shapeSnapPolys().forEach(c => { if (c.el !== p0) c.pts.forEach(t => tg.push(t)); });
                            let bestDx = null, bestDy = null, minDx = thr, minDy = thr;
                            moved.forEach(mp => {
                                tg.forEach(t => {
                                    const ddx = t.x - mp.x, ddy = t.y - mp.y;
                                    if (Math.abs(ddx) < minDx) { minDx = Math.abs(ddx); bestDx = ddx; }
                                    if (Math.abs(ddy) < minDy) { minDy = Math.abs(ddy); bestDy = ddy; }
                                });
                            });
                            if (bestDx !== null) moved = moved.map(q => ({ x: q.x + bestDx, y: q.y }));
                            if (bestDy !== null) moved = moved.map(q => ({ x: q.x, y: q.y + bestDy }));
                            shapeEdit.guide = (bestDx !== null || bestDy !== null)
                                ? { x: bestDx !== null ? moved[0].x : null, y: bestDy !== null ? moved[0].y : null, hit: null }
                                : null;
                            return moved;
                        });
                    };
                }
                pts.forEach((q, i) => {   // 테두리 아무 곳이나 눌러 끌면 그 자리에 꼭짓점이 생기고 바로 끌려옴 (12-02)
                    const a = q, b = pts[(i + 1) % pts.length];
                    const ln = mk('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: 'transparent', 'stroke-width': 8 * k, 'data-edge': i });
                    ln.style.cursor = 'copy';
                    ln.onmousedown = e => {
                        if (e.button !== 0 || !shapeEdit) return;
                        const m = p0.getScreenCTM(); if (!m) return;
                        const c = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()), r = projectPointToSegment({ x: c.x, y: c.y }, a, b);
                        const cur = shapePts(p0);
                        shapeEdit.preD = p0.getAttribute('d');
                        cur.splice(i + 1, 0, { x: r.x, y: r.y });
                        p0.setAttribute('d', pointsToPathD(cur));
                        shapeDrag(e, vertexApply(i + 1));
                    };
                });
                pts.forEach((q, i) => {
                    const h = mk('circle', { cx: q.x, cy: q.y, r: 7 * k, class: 'shape-handle', 'stroke-width': 2.5 * k, 'data-vertex': i });
                    h.style.cursor = 'crosshair';
                    h.onmousedown = e => shapeDrag(e, vertexApply(i));
                });
                svgEl.appendChild(g);
                return;
            }
            [[x0, y0, 'nwse'], [x1, y0, 'nesw'], [x1, y1, 'nwse'], [x0, y1, 'nesw']].forEach(([cx, cy, cur], i) => {
                const h = mk('rect', { x: cx - H / 2, y: cy - H / 2, width: H, height: H, class: 'shape-handle', 'stroke-width': 1.5 * k, 'data-corner': i });
                h.style.cursor = cur + '-resize';
                const ox = i === 0 || i === 3 ? x1 : x0, oy = i < 2 ? y1 : y0;   // 맞은편 모서리가 기준
                h.onmousedown = e => shapeDrag(e, (pts0, dx, dy, ev) => {
                    const w = cx - ox, hh = cy - oy;
                    let fx = w ? (w + dx) / w : 1, fy = hh ? (hh + dy) / hh : 1;
                    if (!ev.shiftKey) fx = fy = Math.max(0.05, (fx * Math.abs(w) + fy * Math.abs(hh)) / (Math.abs(w) + Math.abs(hh)));   // 그린 모양 그대로 (Shift 는 가로·세로 따로)
                    fx = Math.max(0.05, fx); fy = Math.max(0.05, fy);
                    return pts0.map(q => ({ x: ox + (q.x - ox) * fx, y: oy + (q.y - oy) * fy }));
                });
            });
            svgEl.appendChild(g);
        }

        // 매장명 끌기: Shift = 가로·세로로만, 도형 가운데 줄 가까이 오면 붙고 점선 안내 (결정 374)
        function labelDrag(e) {
            if (e.button !== 0 || !shapeEdit) return;
            e.stopPropagation(); e.preventDefault();
            const se = shapeEdit, t = se.store.textElement, p = se.store.polygonElement;
            const ctm = p.getScreenCTM(), k = ctm && ctm.a ? ctm.a : 1;
            const dx0 = +t.dataset.lblDx || 0, dy0 = +t.dataset.lblDy || 0, sx = e.clientX, sy = e.clientY;
            const tb = t.getBBox(), pb = p.getBBox();
            const c0x = tb.x + tb.width / 2, c0y = tb.y + tb.height / 2;      // 글자 가운데 (시작)
            const scx = pb.x + pb.width / 2, scy = pb.y + pb.height / 2;      // 도형 가운데
            const snap = 6 / k, ns = 'http://www.w3.org/2000/svg';
            let moved = false;
            const guide = (vx, hy) => {
                mapContainer.querySelector('#lbl-snap-guide')?.remove();
                if (!vx && !hy) return;
                const g = document.createElementNS(ns, 'g');
                g.setAttribute('id', 'lbl-snap-guide');
                g.setAttribute('pointer-events', 'none');
                const ln = (x1, y1, x2, y2) => { const l = document.createElementNS(ns, 'line'); Object.entries({ x1, y1, x2, y2, stroke: '#2563eb', 'stroke-width': 1 / k, 'stroke-dasharray': `${4 / k} ${3 / k}` }).forEach(([n, v]) => l.setAttribute(n, v)); g.appendChild(l); };
                if (vx) ln(scx, pb.y, scx, pb.y + pb.height);
                if (hy) ln(pb.x, scy, pb.x + pb.width, scy);
                p.ownerSVGElement.appendChild(g);
            };
            const move = ev => {
                if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
                moved = true;
                let dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
                if (ev.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
                const vx = Math.abs(c0x + dx - scx) < snap, hy = Math.abs(c0y + dy - scy) < snap;
                if (vx) dx = scx - c0x;
                if (hy) dy = scy - c0y;
                guide(vx, hy);
                t.dataset.lblDx = (dx0 + dx).toFixed(2); t.dataset.lblDy = (dy0 + dy).toFixed(2);
                se.lblMoved = true;
                shapeRelabel(se.store, true);
            };
            const up = () => {
                window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
                guide(false, false);
                if (!moved) return;
                const blk = ev => ev.stopPropagation();   // 끌고 놓은 바로 그 클릭만 매장 고르기로 안 감
                window.addEventListener('click', blk, true);
                setTimeout(() => window.removeEventListener('click', blk, true), 0);
            };
            window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
        }

        // 끌기 공통: apply(시작 점들, 지도 dx, dy, 이벤트) → 새 점들
        // 기능실을 옮기면 옮긴 자리의 바닥색과 같은 색으로 칠함 (11-28): 가운데 → 둘레 네 곳 순서로 맨 위의 바닥 모양 색, 없으면 흰색 바닥
        function floorColorNear(store) {
            const svgEl = mapContainer.querySelector('svg'), poly = store.polygonElement;
            if (!svgEl || !poly) return null;
            const shapes = sel => Array.from(svgEl.querySelectorAll(sel)).filter(el => el !== poly && /^(path|polygon)$/i.test(el.tagName)).reverse();   // 위에 있는 것부터
            const others = currentStores.filter(o => o.polygonElement && o.polygonElement !== poly && o.type !== 'store' && o.type !== 'shop' && !isCorridorEl(o.polygonElement)).map(o => o.polygonElement);   // 다른 기능실·공용 모양
            const cand = [...others, ...shapes('#corridor-layer .store-polygon'), ...shapes('#floor-layer path, #floor-layer polygon'), ...shapes('.vacant-floor-polygon')];
            const bb = poly.getBBox(), off = 6 / (typeof scale !== 'undefined' && scale ? scale : 1);
            const at = [[bb.x + bb.width / 2, bb.y + bb.height / 2], [bb.x - off, bb.y + bb.height / 2], [bb.x + bb.width + off, bb.y + bb.height / 2], [bb.x + bb.width / 2, bb.y - off], [bb.x + bb.width / 2, bb.y + bb.height + off]];
            for (const [x, y] of at) {
                const pt = new DOMPoint(x, y), hit = cand.find(el => { try { return el.isPointInFill(pt); } catch (err) { return false; } });
                if (!hit) continue;
                const f = (hit.getAttribute('fill') || getComputedStyle(hit).fill || '').trim();
                if (f && f !== 'none' && f !== 'transparent' && !/^url/i.test(f)) return rgbToHex(f);
            }
            return '#ffffff';
        }
        function rgbToHex(c) {
            const m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(c);
            return m ? '#' + [m[1], m[2], m[3]].map(v => (+v).toString(16).padStart(2, '0')).join('') : c;
        }

        // 통째로 옮길 때: 외벽에 가장 가까운 꼭짓점을 붙이고, 모서리면 다른 쪽 외벽에도 (첫 벽을 따라 미끄러뜨림)
        function snapShapeToWall(pts) {
            const outs = hvacWallOutlines(), shift = (list, x, y) => list.map(q => ({ x: q.x + x, y: q.y + y }));
            const near = list => list.map(q => { const s = wallSnap(q.x, q.y, outs); return s && { s, dx: s.x - q.x, dy: s.y - q.y, d: Math.hypot(s.x - q.x, s.y - q.y) }; }).filter(Boolean);
            const a = near(pts).sort((m, n) => m.d - n.d)[0];
            if (!a) return pts;
            const out = shift(pts, a.dx, a.dy), n = a.s.pts.length, i = Math.floor(a.s.pos), p = a.s.pts[i % n], q = a.s.pts[(i + 1) % n];
            const L = Math.hypot(q.x - p.x, q.y - p.y) || 1, ux = (q.x - p.x) / L, uy = (q.y - p.y) / L;
            const b = near(out).filter(m => m.d > 0.5 && Math.abs(m.dx * ux + m.dy * uy) > 0.5 * m.d).sort((m, k) => m.d - k.d)[0];
            if (!b) return out;
            const t = b.d * b.d / (b.dx * ux + b.dy * uy);
            return shift(out, ux * t, uy * t);
        }

        function shapeDrag(e, apply, isMove) {
            if (e.button !== 0 || !shapeEdit) return;
            e.stopPropagation(); e.preventDefault();       // 지도 끌기 대신 도형 끌기
            if (document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) document.activeElement.blur();   // 글자 칸에 커서가 남으면 Ctrl+Z 가 글자 되돌리기로 감
            const se = shapeEdit, p = se.store.polygonElement;
            const pts0 = shapePts(p), sx = e.clientX, sy = e.clientY;
            const ctm = p.getScreenCTM(), k = ctm && ctm.a ? ctm.a : 1;
            const area = typeof wallArea === 'function' ? wallArea(0) : null;   // 외벽 밖으로는 안 늘어남·안 나감 (결정 380)
            const inWall = pts => {
                if (!area || pts.length < 3) return pts;
                try {
                    const ring = pts.map(q => [q.x, q.y]), rs = outerRings(polygonClipping.intersection([ring], area));
                    if (!rs.length || (rs.length === 1 && Math.abs(ringArea(rs[0]) - ringArea(ring)) < 0.5)) return pts;
                    return rs.reduce((a, r) => ringArea(r) > ringArea(a) ? r : a).map(q => ({ x: Math.round(q[0] * 100) / 100, y: Math.round(q[1] * 100) / 100 }));
                } catch (err) { return pts; }
            };
            let moved = false;
            const move = ev => {
                if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
                if (!moved) { se.hist.push(se.preD || p.getAttribute('d')); se.preD = null; }   // Ctrl+Z 로 한 번씩 되돌림
                moved = true;
                let next = apply(pts0, (ev.clientX - sx) / k, (ev.clientY - sy) / k, ev);
                if (isMove && !ev.shiftKey && hvacFormOn()) next = snapShapeToWall(next);
                p.setAttribute('d', pointsToPathD(inWall(next)));
                shapeRelabel(se.store, true);
                drawShapeHandles();
            };
            const up = () => {
                window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
                se.guide = null;
                if (!moved) { if (se.preD) { p.setAttribute('d', se.preD); se.preD = null; drawShapeHandles(); } return; }   // 눌렀다 뗀 것만이면 만든 점도 취소
                if (!isCorridorEl(p)) {   // 놓으면 옆 도형에 1px 띄워 붙음 (결정 380)
                    try { if (hvacFormOn()) throw 0; const m = utilityShapeFor(shapePts(p), p); if (m.length >= 3) p.setAttribute('d', pointsToPathD(m)); } catch (err) { console.warn('자석 실패', err); }
                }
                if (isMove && !isCorridorEl(p) && (se.store.type === 'utility' || currentEditType === 'utility')) {   // 기능실: 옮긴 자리 바닥색으로
                    const hex = floorColorNear(se.store);
                    if (hex) { selectEditColor(hex); p.setAttribute('fill', hex); se.store.fillColor = hex; }
                }
                shapeRelabel(se.store, true);
                drawShapeHandles();
            };
            window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
        }

        // 매장/기능실 도형 및 정보 즉시 삭제 (상단 토스트 1초간 표시, 삭제된 도형은 바닥 색상 흰색(#ffffff)으로 영구 보존)
        function deleteCurrentStore() {
            if (!activeSelectedStore) return;
            if (isImmutableStore(activeSelectedStore.name)) {
                return showToast('해당 항목은 삭제할 수 없습니다.', 1500);
            }
            if (activeSelectedStore.bookId && !confirm('도형을 삭제하면 매장명·고유번호·상세내역이 함께 삭제됩니다. 삭제할까요?')) return;
            pushUndoState('매장 삭제');
            const targetName = activeSelectedStore.name, isUtil = activeSelectedStore.type === 'utility';
            removeStoreShape(activeSelectedStore);
            closeAllPopovers();
            renderStoreList(currentStores);
            syncSvgCache();
            showToast(`${isUtil ? '기능실' : '매장'} '${StoreBook.show(targetName)}'이(가) 삭제되었습니다.`, 1500);
        }

        // 도형 하나 지우기 (되돌리기·확인·화면 정리는 부르는 쪽에서). 수정 창 삭제 · 지우개(결정 374)가 같이 씀
        function removeStoreShape(st) {
            const targetName = st.name;
            const floor = FLOORS[currentFloorIdx];
            const shapeKey = st.shapeKey;
            const shapeBase = shapeKey ? StoreBook.baseOf(shapeKey) : null;

            // 1. 사용자가 추가/편집으로 생성한 커스텀 도형인 경우:
            // 흰색(#ffffff) 바닥으로 덮지 않고 도형 자체를 즉시 제거하여 바탕의 원래 색상(#cbdbe9 공용부 등)이 그대로 유지되도록 처리!
            if (st.isCustom) {
                const customList = getCustomStores(floor.code).filter(cs => cs.id !== st.id);
                saveCustomStores(floor.code, customList);
                if (shapeKey) saveStoreBook(floor.code, StoreBook.removeShape(getStoreBook(floor.code), shapeKey, false));
                st.groupElement?.remove();
                st.polygonElement?.remove();
                st.textElement?.remove();
            } else {
                // 2. 기본 원본 매장 도형일 경우
                const pathD = st.pathData || st.polygonElement?.getAttribute('d');
                if (pathD) {
                    // 원본 색상이 공용시설/기능실 슬레이트(#cbdbe9, #c7c0b7)인 경우 흰색으로 덮지 않고 원형 유지
                    const origFill = (st.polygonElement?.getAttribute('data-orig-fill') || st.fillColor || '').toLowerCase();
                    const isFacilitySlate = origFill === '#cbdbe9' || origFill === '#c7c0b7';
                    if (!isFacilitySlate) {
                        const vacantList = getVacantPolygons(floor.code);
                        if (!vacantList.some(v => v.pathData === pathD)) {
                            vacantList.push({
                                id: 'vacant_' + Date.now(),
                                pathData: pathD,
                                fillColor: '#ffffff'
                            });
                            saveVacantPolygons(floor.code, vacantList);
                        }
                    }
                }

                if (st.textElement) {
                    st.textElement.remove();
                }
                if (st.polygonElement) {
                    const origFill = (st.polygonElement.getAttribute('data-orig-fill') || st.fillColor || '').toLowerCase();
                    const isFacilitySlate = origFill === '#cbdbe9' || origFill === '#c7c0b7';
                    if (!isFacilitySlate) {
                        st.polygonElement.setAttribute('fill', '#ffffff');
                        st.polygonElement.setAttribute('stroke', '#ffffff');
                        st.polygonElement.setAttribute('stroke-width', '0');
                        st.polygonElement.style.stroke = 'none';
                        st.polygonElement.style.strokeWidth = '0';
                        st.polygonElement.classList.remove('store-polygon', 'selected');
                        st.polygonElement.classList.add('vacant-floor-polygon');
                    } else {
                        st.polygonElement.setAttribute('fill', '#cbdbe9');
                        st.polygonElement.classList.remove('store-polygon', 'selected');
                    }
                    st.polygonElement.onclick = null;
                }

                if (shapeKey) {
                    // 도형에 묶어 지움: 같은 이름의 다른 도형은 남고, 이 도형을 같이 쓰던 글자는 함께 지움
                    saveStoreBook(floor.code, StoreBook.removeShape(getStoreBook(floor.code), shapeKey, true));
                    currentStores.filter(s => s.shapeKey && StoreBook.baseOf(s.shapeKey) === shapeBase).forEach(s => s.textElement?.remove());
                } else {
                    const deletedList = getDeletedStores(floor.code);
                    if (!deletedList.includes(targetName)) {
                        deletedList.push(targetName);
                        saveDeletedStores(floor.code, deletedList);
                    }
                }
            }

            currentStores = currentStores.filter(s => s.id !== st.id && !(shapeBase && s.shapeKey && StoreBook.baseOf(s.shapeKey) === shapeBase));
        }


        // ================= 다각형 클릭 연결 드로잉 CAD 엔진 =================
        function toggleAddStoreMode() {
            isDrawingMode = !isDrawingMode;
            if (isDrawingMode) {
                document.body.classList.add('drawing-locked');
                btnAddStore.classList.add('active-mode');
                btnAddStore.querySelector('span').textContent = '드로잉 종료 (ESC)';
                viewport.classList.add('crosshair');
                drawingGuideBanner.style.display = 'flex';
                drawingPoints = [];
                createTempDrawingGroup();
                showFloorGrid();
                showToast('도면을 클릭하여 다각형 꼭짓점을 연결하세요.');
            } else {
                exitAddStoreMode();
            }
        }

        function exitAddStoreMode() {
            isDrawingMode = false;
            document.body.classList.remove('drawing-locked');
            btnAddStore.classList.remove('active-mode');
            btnAddStore.querySelector('span').textContent = '매장 추가/편집';
            viewport.classList.remove('crosshair');
            drawingGuideBanner.style.display = 'none';
            cleanupTempDrawingGroup();
            drawingPoints = [];
            hideFloorGrid();
        }

        function createTempDrawingGroup() {
            cleanupTempDrawingGroup();
            const svgEl = mapContainer.querySelector('svg');
            if (!svgEl) return;
            tempDrawingGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            tempDrawingGroup.setAttribute('id', 'temp-drawing-layer');
            svgEl.appendChild(tempDrawingGroup);
        }

        function cleanupTempDrawingGroup() {
            if (tempDrawingGroup) {
                tempDrawingGroup.remove();
                tempDrawingGroup = null;
            }
            const existing = mapContainer.querySelector('#temp-drawing-layer');
            if (existing) existing.remove();
        }

        function updateDrawingPreview(currentMouseSvgX = null, currentMouseSvgY = null) {
            if (!tempDrawingGroup) return;
            tempDrawingGroup.innerHTML = '';
            if (drawingPoints.length === 0) return;

            // 1. 고정된 선들 (직선만 지원)
            const polylinePoints = drawingPoints.map(p => `${p.x},${p.y}`).join(' ');
            const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
            polyline.setAttribute('points', polylinePoints);
            polyline.setAttribute('stroke', '#1d4ed8');
            polyline.setAttribute('stroke-width', '2.5');
            polyline.setAttribute('stroke-dasharray', '6 3');
            polyline.setAttribute('fill', 'none');
            tempDrawingGroup.appendChild(polyline);

            // 2. 마우스 커서로 이어지는 실시간 러버밴드 직선 및 그리드 자석 스냅
            if (currentMouseSvgX !== null && currentMouseSvgY !== null && drawingPoints.length > 0) {
                let targetX = currentMouseSvgX;
                let targetY = currentMouseSvgY;
                let isSnapped = false;
                if (typeof snapToGrid === 'function') {
                    const gSnap = snapToGrid(currentMouseSvgX, currentMouseSvgY);
                    if (gSnap.isSnapped) {
                        targetX = gSnap.x;
                        targetY = gSnap.y;
                        isSnapped = true;
                    }
                }

                const lastPt = drawingPoints[drawingPoints.length - 1];
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                line.setAttribute('x1', lastPt.x);
                line.setAttribute('y1', lastPt.y);
                line.setAttribute('x2', targetX);
                line.setAttribute('y2', targetY);
                line.setAttribute('stroke', '#2563eb');
                line.setAttribute('stroke-width', '2');
                line.setAttribute('stroke-dasharray', '4 3');
                tempDrawingGroup.appendChild(line);

                if (isSnapped) {
                    const snapRing = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
                    snapRing.setAttribute('cx', targetX.toFixed(1));
                    snapRing.setAttribute('cy', targetY.toFixed(1));
                    snapRing.setAttribute('r', '7');
                    snapRing.setAttribute('fill', 'rgba(37, 99, 235, 0.2)');
                    snapRing.setAttribute('stroke', '#2563eb');
                    snapRing.setAttribute('stroke-width', '2');
                    tempDrawingGroup.appendChild(snapRing);
                }
            }

            // 3. 꼭짓점 원형 마커
            drawingPoints.forEach((p, i) => {
                const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
                circle.setAttribute('cx', p.x);
                circle.setAttribute('cy', p.y);
                circle.setAttribute('r', i === 0 ? '6' : '4');
                circle.setAttribute('fill', i === 0 ? '#2563eb' : '#ffffff');
                circle.setAttribute('stroke', '#1d4ed8');
                circle.setAttribute('stroke-width', '2');
                tempDrawingGroup.appendChild(circle);
            });
        }

        // 다각형 완성 및 매장 생성 (도형 + 매장명 그룹화)
        function finishDrawingPolygon() {
            if (drawingPoints.length < 3) {
                showToast('다각형을 만들려면 최소 3개 이상의 꼭짓점이 필요합니다.');
                return;
            }

            // 신규 도형 그리기 규칙:
            // 1) 외벽 밖 원본 좌표는 자르지 않고 보존 (화면에서만 외벽 클리핑으로 가림)
            // 2) 기존 매장·기능실 도형과 겹치는 영역은 새 도형에서 자동 빼내어 벽면에 정확히 밀착
            let rawPts = drawingPoints.slice();
            try {
                if (typeof polygonClipping !== 'undefined') {
                    const toRing = pts => {
                        const r = pts.map(p => [p.x, p.y]);
                        if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([r[0][0], r[0][1]]);
                        return [[r]];
                    };
                    let cur = toRing(drawingPoints);
                    const others = currentStores.filter(s => s.polygonElement && !(typeof isCorridorEl === 'function' && isCorridorEl(s.polygonElement)) && !isImmutableStore(s.name));
                    for (const o of others) {
                        const op = (typeof wallDensePts === 'function' && wallDensePts(o.polygonElement)) || shapePts(o.polygonElement);
                        if (!op || op.length < 3) continue;
                        cur = polygonClipping.difference(cur, toRing(op));
                        if (!cur || !cur.length) {
                            showToast('기존 도형과 완전히 겹쳐 새 도형을 만들 수 없습니다.', 2000);
                            return;
                        }
                    }
                    let best = null, bestA = 0;
                    cur.forEach(poly => {
                        if (!poly || !poly[0] || poly[0].length < 4) return;
                        const a = ringArea(poly[0]);
                        if (a > bestA) { bestA = a; best = poly[0]; }
                    });
                    if (best && bestA > 20) {
                        const next = best.slice(0, -1).map(q => ({ x: Math.round(q[0] * 10) / 10, y: Math.round(q[1] * 10) / 10 }));
                        if (next.length >= 3) drawingPoints = rawPts = next;
                    }
                }
            } catch (err) { console.warn('겹침 보정 실패, 그린 그대로', err); }

            pushUndoState('매장 추가');

            const svgEl = mapContainer.querySelector('svg');
            if (!svgEl) return;

            // 1. 다각형 Path 생성 (직선 연결 곡선 불가)
            const pathData = 'M ' + drawingPoints.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ') + ' Z';
            const newPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            newPath.setAttribute('d', pathData);
            newPath.setAttribute('fill', '#e6f0fc'); // 블루 톤
            newPath.setAttribute('stroke', '#c8ddf7');
            newPath.setAttribute('stroke-width', '1');
            newPath.classList.add('store-polygon');

            // 바운딩 박스 계산
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            let sumX = 0, sumY = 0;
            drawingPoints.forEach(p => {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.y > maxY) maxY = p.y;
                sumX += p.x;
                sumY += p.y;
            });
            const width = maxX - minX;
            const height = maxY - minY;
            const centroidX = sumX / drawingPoints.length;
            const centroidY = sumY / drawingPoints.length;

            newPath.setAttribute('ds-x', (minX + width/2).toFixed(2));
            newPath.setAttribute('ds-y', (minY + height/2).toFixed(2));
            newPath.setAttribute('ds-width', width.toFixed(2));
            newPath.setAttribute('ds-height', height.toFixed(2));

            // 2. 매장명 텍스트 요소 생성
            const newText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            newText.setAttribute('font-family', 'Pretendard, sans-serif');
            newText.setAttribute('font-size', String(STORE_LABEL_SIZE));
            newText.setAttribute('font-weight', '400');
            newText.setAttribute('fill', '#000000');
            newText.setAttribute('text-anchor', 'middle');
            newText.setAttribute('x', centroidX.toFixed(2));
            newText.setAttribute('y', (centroidY + 6).toFixed(2)); // 살짝 텍스트 베이스라인 보정
            newText.classList.add('editable-store-name');

            const newTspan = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
            newTspan.textContent = '새 매장';
            newText.appendChild(newTspan);

            // 3. 다각형과 텍스트를 하나의 <g class="store-group">으로 묶기
            const sId = currentStores.length > 0 ? Math.max(...currentStores.map(s => s.id)) + 1 : 0;
            const newGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            newGroup.setAttribute('class', 'store-group');
            newGroup.setAttribute('data-store-id', sId);
            newGroup.setAttribute('data-store-name', '새 매장');
            newGroup.setAttribute('data-store-type', 'store');
            newPath.setAttribute('data-store-id', sId);
            newText.setAttribute('data-store-id', sId);

            newGroup.appendChild(newPath);
            newGroup.appendChild(newText);
            let customTopLayer = svgEl.querySelector('#custom-stores-top-layer');
            if (!customTopLayer) {
                customTopLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                customTopLayer.setAttribute('id', 'custom-stores-top-layer');
                svgEl.appendChild(customTopLayer);
            }
            customTopLayer.appendChild(newGroup);

            // 4. 스토어 객체 등록 (상세내역은 빈 칸으로 시작)
            const shapeKey = 'c_' + Date.now().toString(36);
            const floor = FLOORS[currentFloorIdx];
            const storeItem = {
                id: sId,
                name: '새 매장',
                type: 'store',
                fillColor: '#e6f0fc',
                fields: [],
                x: centroidX,
                y: centroidY,
                pathData: pathData,
                isCustom: true,
                isNewlyDrawn: true,
                textElement: newText,
                polygonElement: newPath,
                groupElement: newGroup,
                shapeKey: shapeKey,
                shapeW: width,
                shapeH: height,
                rawPts: rawPts
            };

            // 커스텀 생성 매장 목록에 저장 (새로고침 시 복원)
            const customStores = getCustomStores(floor.code);
            customStores.push({
                id: sId,
                name: '새 매장',
                type: 'store',
                fillColor: '#e6f0fc',
                fields: [],
                pathData: pathData,
                x: centroidX,
                y: centroidY,
                isCustom: true,
                shape: shapeKey
            });
            saveCustomStores(floor.code, customStores);

            const clickHandler = (e) => {
                if (typeof isSymbolMode !== 'undefined' && isSymbolMode) return;
                if (isDrawingMode || isZoneDrawingMode) return;
                if (typeof isUtilLineDrawingMode !== 'undefined' && isUtilLineDrawingMode) {
                    e.stopPropagation();
                    const pt = typeof getSvgPoint === 'function' ? getSvgPoint(e) : { x: e.offsetX, y: e.offsetY };
                    handleUtilLineMapClick(pt, storeItem);
                    return;
                }
                e.stopPropagation();
                selectAndHighlightStore(storeItem);
            };
            newText.onclick = clickHandler;
            newPath.onclick = clickHandler;

            currentStores.push(storeItem);
            layoutStoreLabel(newText, '새 매장', newPath);
            bringZoneLayersToFront();   // 새 매장 층이 생겨도 인포 그림은 그 위로
            applyStoreBook(floor);   // 새 도형에 새 고유번호
            cleanupTempDrawingGroup();
            syncSvgCache();
            renderStoreList(currentStores);
            exitAddStoreMode();

            // 즉시 정보 입력 모달 오픈
            openEditModalForStore(storeItem);
            showToast('새 도형이 생성되었습니다. 정보를 입력해주세요.', 1500);
        }

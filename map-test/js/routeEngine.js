/* ==========================================================================
   fm/map-test/js/routeEngine.js
   확정 외벽 안 빈 공간(복도) 기반 직각 중앙 경로 계산 ·
   건물 안쪽 벽면 출발/도착 · 층간 같은 종류 연결 · 켜진 선 평행 배치
   ========================================================================== */
(function (global) {
    'use strict';

    const CELL = 8; // 1200x760 기준 150x95 격자 (초고속 ~2ms)

    function fillPolyGrid(pts, arr, W, H, val) {
        if (!pts || pts.length < 3) return;
        let minY = Infinity, maxY = -Infinity;
        for (const p of pts) {
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        const r0 = Math.max(0, Math.floor(minY / CELL));
        const r1 = Math.min(H - 1, Math.ceil(maxY / CELL));
        for (let r = r0; r <= r1; r++) {
            const y = (r + 0.5) * CELL;
            const xs = [];
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const a = pts[i], b = pts[j];
                if ((a.y > y) !== (b.y > y)) {
                    xs.push((b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x);
                }
            }
            xs.sort((u, w) => u - w);
            for (let k = 0; k + 1 < xs.length; k += 2) {
                const c0 = Math.max(0, Math.floor(xs[k] / CELL));
                const c1 = Math.min(W - 1, Math.floor(xs[k + 1] / CELL));
                for (let c = c0; c <= c1; c++) arr[r * W + c] = val;
            }
        }
    }

    // 확정 외벽 안쪽에서 매장·기능실 도형이 없는 빈 공간(복도) 격자 및 벽 거리(clearance) 계산
    function buildCorridorGrid(floorData) {
        if (!floorData || !floorData.outerWall || !floorData.outerWall.closed || floorData.outerWall.points.length < 3) {
            return null;
        }
        const W = Math.ceil((global.MT_CONFIG ? global.MT_CONFIG.WORLD_W : 1200) / CELL);
        const H = Math.ceil((global.MT_CONFIG ? global.MT_CONFIG.WORLD_H : 760) / CELL);
        const wallIn = new Uint8Array(W * H);
        const blocked = new Uint8Array(W * H);
        fillPolyGrid(floorData.outerWall.points, wallIn, W, H, 1);

        const shapeCells = new Map();
        (floorData.shapes || []).forEach(s => {
            if (!s.points || s.points.length < 3) return;
            const mask = new Uint8Array(W * H);
            fillPolyGrid(s.points, mask, W, H, 1);
            shapeCells.set(s.id, mask);
            for (let i = 0; i < W * H; i++) if (mask[i]) blocked[i] = 1;
        });

        const free = new Uint8Array(W * H);
        for (let i = 0; i < W * H; i++) {
            free[i] = (wallIn[i] && !blocked[i]) ? 1 : 0;
        }

        // 벽(외벽/매장/기능실)으로부터의 거리(clearance): 클수록 복도 정중앙
        const clear = new Uint8Array(W * H);
        const q = new Int32Array(W * H);
        let qh = 0, qt = 0;
        for (let i = 0; i < W * H; i++) {
            if (!free[i]) q[qt++] = i;
        }
        while (qh < qt) {
            const idx = q[qh++];
            const c = idx % W;
            const d = clear[idx] + 1;
            const nbs = [c > 0 ? idx - 1 : -1, c < W - 1 ? idx + 1 : -1, idx - W, idx + W];
            for (const nb of nbs) {
                if (nb >= 0 && nb < W * H && free[nb] && !clear[nb]) {
                    clear[nb] = Math.min(250, d);
                    q[qt++] = nb;
                }
            }
        }
        return { W, H, free, clear, wallIn, shapeCells };
    }

    // 건물 안쪽(바닥과 맞닿은 벽면)의 출구/입구 후보 셀 추출 (외벽 밖 마스킹 영역은 자동 제외!)
    function findInteriorBoundaryCells(grid, shapeId) {
        const mask = grid.shapeCells.get(shapeId);
        if (!mask) return [];
        const { W, H, free, wallIn } = grid;
        const exits = [];
        const dirs = [[1, 0, 0], [0, 1, 1], [-1, 0, 2], [0, -1, 3]];
        for (let r = 1; r < H - 1; r++) {
            for (let c = 1; c < W - 1; c++) {
                const idx = r * W + c;
                if (!mask[idx] || !wallIn[idx]) continue; // 외벽 바깥 마스킹 부분은 출발/도착 불가
                for (const [dc, dr, dIdx] of dirs) {
                    const nc = c + dc, nr = r + dr;
                    const nIdx = nr * W + nc;
                    if (free[nIdx]) {
                        exits.push({
                            cell: nIdx,
                            dir: dIdx,
                            wallPt: { x: (c + 0.5 + dc * 0.5) * CELL, y: (r + 0.5 + dr * 0.5) * CELL }
                        });
                    }
                }
            }
        }
        return exits;
    }

    // 같은 층 복도 중앙 직각 최단 경로 계산
    function computeFloorRoute(floorData, fromShapeId, toShapeId) {
        const grid = buildCorridorGrid(floorData);
        if (!grid) return { ok: false, reason: 'NO_WALL' };
        const starts = findInteriorBoundaryCells(grid, fromShapeId);
        const ends = findInteriorBoundaryCells(grid, toShapeId);
        if (!starts.length || !ends.length) return { ok: false, reason: 'BLOCKED' };

        const { W, H, free, clear } = grid;
        const N = W * H;
        const distArr = new Float64Array(N * 4).fill(Infinity);
        const prevArr = new Int32Array(N * 4).fill(-1);
        const endMap = new Map();
        ends.forEach(e => { if (!endMap.has(e.cell)) endMap.set(e.cell, e); });

        // 이진 힙 우선순위 큐
        const heap = [];
        const push = (d, v) => {
            heap.push([d, v]);
            let i = heap.length - 1;
            while (i > 0) {
                const p = (i - 1) >> 1;
                if (heap[p][0] <= heap[i][0]) break;
                [heap[p], heap[i]] = [heap[i], heap[p]];
                i = p;
            }
        };
        const pop = () => {
            const top = heap[0];
            const last = heap.pop();
            if (heap.length) {
                heap[0] = last;
                let i = 0;
                for (;;) {
                    const l = 2 * i + 1, r = l + 1;
                    let m = i;
                    if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
                    if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                    if (m === i) break;
                    [heap[m], heap[i]] = [heap[i], heap[m]];
                    i = m;
                }
            }
            return top;
        };

        starts.forEach((s, idx) => {
            const v = s.cell * 4 + s.dir;
            if (0 < distArr[v]) {
                distArr[v] = 0;
                prevArr[v] = -2 - idx;
                push(0, v);
            }
        });

        const DC = [1, 0, -1, 0], DR = [0, 1, 0, -1];
        const BEND_COST = 18; // 직각 꺾임 최소화
        let best = Infinity, bestV = -1, bestEnd = null;

        while (heap.length) {
            const [d, v] = pop();
            if (d >= best) break;
            if (d > distArr[v]) continue;
            const cell = v >> 2, dir = v & 3;
            const hitEnd = endMap.get(cell);
            if (hitEnd) {
                best = d;
                bestV = v;
                bestEnd = hitEnd;
                break;
            }
            const c = cell % W, r = (cell - c) / W;
            for (let nd = 0; nd < 4; nd++) {
                const nc = c + DC[nd], nr = r + DR[nd];
                if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
                const nCell = nr * W + nc;
                if (!free[nCell]) continue;
                // 복도 중앙 선호: 벽에 가까울수록(clear 작을수록) 페널티 부여
                const cl = clear[nCell];
                const centerPenalty = cl < 8 ? (8 - cl) * 2.2 : 0;
                const step = CELL + centerPenalty + (nd === dir ? 0 : BEND_COST);
                const ndist = d + step;
                const nv = nCell * 4 + nd;
                if (ndist < distArr[nv]) {
                    distArr[nv] = ndist;
                    prevArr[nv] = v;
                    push(ndist, nv);
                }
            }
        }

        if (bestV < 0) return { ok: false, reason: 'BLOCKED' };

        // 경로 역추적 및 직선 병합 (깔끔한 90도 폴리라인)
        const raw = [];
        let cur = bestV, startIdx = 0;
        while (cur >= 0) {
            const cell = cur >> 2;
            const c = cell % W, r = (cell - c) / W;
            raw.push({ x: (c + 0.5) * CELL, y: (r + 0.5) * CELL });
            const p = prevArr[cur];
            if (p <= -2) { startIdx = -2 - p; break; }
            cur = p;
        }
        raw.reverse();
        const pts = [starts[startIdx].wallPt, ...raw, bestEnd.wallPt];

        // 연속된 동일 축(수평/수직) 중간점 제거
        const simp = [];
        for (const p of pts) {
            if (simp.length >= 2) {
                const a = simp[simp.length - 2], b = simp[simp.length - 1];
                const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5;
                const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5;
                if (sameX || sameY) { simp[simp.length - 1] = p; continue; }
            }
            simp.push(p);
        }
        return { ok: true, points: simp };
    }

    // 켜진 선들끼리 평행 간격 오프셋 (복도 겹침 방지)
    function offsetPolyline(pts, offset) {
        if (!offset || !pts || pts.length < 2) return pts;
        const out = pts.map(p => ({ x: p.x, y: p.y }));
        for (let i = 1; i < out.length - 1; i++) {
            const a = pts[i - 1], b = pts[i], c = pts[i + 1];
            const h1 = Math.abs(a.y - b.y) < 0.5;
            const h2 = Math.abs(b.y - c.y) < 0.5;
            if (h1 && !h2) { out[i].y += offset; out[i].x += offset; }
            else if (!h1 && h2) { out[i].x += offset; out[i].y += offset; }
            else if (h1) out[i].y += offset;
            else out[i].x += offset;
        }
        // 시작/끝 세그먼트가 직각 유지되도록 인접점 축 맞춤
        if (out.length >= 3) {
            if (Math.abs(pts[0].x - pts[1].x) < 0.5) out[0].x = out[1].x;
            else out[0].y = out[1].y;
            const n = out.length - 1;
            if (Math.abs(pts[n].x - pts[n - 1].x) < 0.5) out[n].x = out[n - 1].x;
            else out[n].y = out[n - 1].y;
        }
        return out;
    }

    global.MT_ROUTE = {
        buildCorridorGrid,
        computeFloorRoute,
        offsetPolyline
    };
})(window);

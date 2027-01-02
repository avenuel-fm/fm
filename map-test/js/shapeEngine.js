/* ==========================================================================
   fm/map-test/js/shapeEngine.js
   도형 그리기 · 자석(꼭짓점 1순위 / 벽선 2순위) · 겹침 자동 보정 ·
   공유 경계선 1줄 중복 제거 · 외벽 안쪽 이름표 좌표 계산
   ========================================================================== */
(function (global) {
    'use strict';

    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    function projectToSegment(p, a, b) {
        const dx = b.x - a.x, dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        if (l2 < 1e-9) return { x: a.x, y: a.y, t: 0 };
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
        return { x: a.x + t * dx, y: a.y + t * dy, t };
    }

    function polyArea(pts) {
        if (!pts || pts.length < 3) return 0;
        let a = 0;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            a += (pts[j].x * pts[i].y - pts[i].x * pts[j].y);
        }
        return Math.abs(a) * 0.5;
    }

    function polyCentroid(pts) {
        if (!pts || !pts.length) return { x: 0, y: 0 };
        let a = 0, cx = 0, cy = 0;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const f = pts[j].x * pts[i].y - pts[i].x * pts[j].y;
            a += f;
            cx += (pts[j].x + pts[i].x) * f;
            cy += (pts[j].y + pts[i].y) * f;
        }
        if (Math.abs(a) < 1e-4) {
            return {
                x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
                y: pts.reduce((s, p) => s + p.y, 0) / pts.length
            };
        }
        return { x: cx / (3 * a), y: cy / (3 * a) };
    }

    function cleanRing(pts) {
        const out = [];
        for (const p of pts) {
            const q = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
            if (!out.length || dist(out[out.length - 1], q) > 0.5) out.push(q);
        }
        if (out.length > 1 && dist(out[0], out[out.length - 1]) <= 0.5) out.pop();
        return out;
    }

    function toClipPoly(pts) {
        const ring = pts.map(p => [p.x, p.y]);
        if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
            ring.push([ring[0][0], ring[0][1]]);
        }
        return [[ring]];
    }

    function largestRingFromClip(res) {
        if (!res || !res.length) return null;
        let best = null, bestArea = 0;
        for (const poly of res) {
            if (!poly || !poly[0] || poly[0].length < 4) continue;
            const pts = cleanRing(poly[0].map(q => ({ x: q[0], y: q[1] })));
            const area = polyArea(pts);
            if (pts.length >= 3 && area > bestArea) {
                bestArea = area;
                best = pts;
            }
        }
        return best;
    }

    // 4번 규칙: 기존 매장·기능실 도형과 겹치는 영역을 자동 빼내고 벽면에 정확히 밀착 보정
    function subtractExistingShapes(newPts, existingShapes, excludeId) {
        const cleaned = cleanRing(newPts);
        if (cleaned.length < 3) return null;
        if (typeof polygonClipping === 'undefined') return cleaned;
        const others = (existingShapes || []).filter(s => s.id !== excludeId && s.points && s.points.length >= 3);
        if (!others.length) return cleaned;
        try {
            let cur = toClipPoly(cleaned);
            for (const o of others) {
                cur = polygonClipping.difference(cur, toClipPoly(o.points));
                if (!cur || !cur.length) return null;
            }
            const best = largestRingFromClip(cur);
            return (best && polyArea(best) >= 25) ? best : null;
        } catch (err) {
            console.warn('겹침 보정 실패:', err);
            return cleaned;
        }
    }

    // 2번 규칙: 이름표가 외벽 밖으로 잘리지 않도록 보이는 안쪽 영역의 중심점 계산 (원본 좌표는 안 자름!)
    function computeVisibleLabelPoint(pts, outerWallPts) {
        if (!pts || pts.length < 3) return { x: 0, y: 0 };
        if (!outerWallPts || outerWallPts.length < 3 || typeof polygonClipping === 'undefined') {
            return polyCentroid(pts);
        }
        try {
            const inter = polygonClipping.intersection(toClipPoly(pts), toClipPoly(outerWallPts));
            const visRing = largestRingFromClip(inter);
            if (visRing && visRing.length >= 3) return polyCentroid(visRing);
        } catch (err) {}
        return polyCentroid(pts);
    }

    // 3번 규칙: 면·모서리 자석 (오직 기존 매장·기능실 도형 + 확정 외벽에만 반응. 잡선 제외)
    // 1순위: 꼭짓점(vertex), 2순위: 벽선(edge)
    function findSnapTarget(pt, floorData, excludeShapeId, scale) {
        const sc = Math.max(0.25, scale || 1);
        const vTol = (global.MT_CONFIG ? global.MT_CONFIG.SNAP_VERTEX_DIST : 14) / sc;
        const eTol = (global.MT_CONFIG ? global.MT_CONFIG.SNAP_EDGE_DIST : 10) / sc;

        const polys = [];
        if (floorData.outerWall && floorData.outerWall.closed && floorData.outerWall.points.length >= 3) {
            polys.push(floorData.outerWall.points);
        }
        (floorData.shapes || []).forEach(s => {
            if (s.id !== excludeShapeId && s.points && s.points.length >= 3) polys.push(s.points);
        });

        // 1순위: 꼭짓점 자석
        let bestV = null, bestVD = vTol;
        for (const pts of polys) {
            for (const q of pts) {
                const d = dist(pt, q);
                if (d <= bestVD) {
                    bestVD = d;
                    bestV = { kind: 'vertex', pt: { x: q.x, y: q.y } };
                }
            }
        }
        if (bestV) return bestV;

        // 2순위: 벽선(면) 자석
        let bestE = null, bestED = eTol;
        for (const pts of polys) {
            for (let i = 0; i < pts.length; i++) {
                const a = pts[i], b = pts[(i + 1) % pts.length];
                const proj = projectToSegment(pt, a, b);
                const d = dist(pt, proj);
                if (d <= bestED) {
                    bestED = d;
                    bestE = { kind: 'edge', pt: { x: proj.x, y: proj.y }, a, b };
                }
            }
        }
        return bestE;
    }

    // 신규 요청 1번: 맞닿은 매장·기능실 경계선이 겹쳐 두껍게 보이지 않도록 공유 선분 중복 제거 (한 줄로만 그림)
    function collectUniqueBorderSegments(shapes) {
        const allVerts = [];
        const rawEdges = [];
        (shapes || []).forEach(s => {
            const pts = s.points || [];
            if (pts.length < 3) return;
            pts.forEach(p => allVerts.push(p));
            for (let i = 0; i < pts.length; i++) {
                const a = pts[i], b = pts[(i + 1) % pts.length];
                if (dist(a, b) > 0.5) {
                    rawEdges.push({ a, b, isUtility: s.kind === 'utility', color: s.borderColor || '#334155' });
                }
            }
        });

        const seen = new Map();
        const keyOf = (p, q) => {
            const rx = v => Math.round(v * 2); // 0.5px 단위 정규화
            const p1 = rx(p.x) + ',' + rx(p.y);
            const p2 = rx(q.x) + ',' + rx(q.y);
            return p1 < p2 ? p1 + '|' + p2 : p2 + '|' + p1;
        };

        rawEdges.forEach(edge => {
            const { a, b } = edge;
            const splits = [{ x: a.x, y: a.y, t: 0 }, { x: b.x, y: b.y, t: 1 }];
            for (const v of allVerts) {
                const pr = projectToSegment(v, a, b);
                if (pr.t > 0.002 && pr.t < 0.998 && dist(v, pr) <= 0.8) {
                    splits.push({ x: pr.x, y: pr.y, t: pr.t });
                }
            }
            splits.sort((u, w) => u.t - w.t);
            for (let i = 0; i < splits.length - 1; i++) {
                const p = splits[i], q = splits[i + 1];
                if (dist(p, q) <= 0.5) continue;
                const k = keyOf(p, q);
                const prev = seen.get(k);
                // 기능실 색 테두리가 일반 매장 회색 테두리와 맞닿으면 기능실 색 1줄로 우선 표시 (두 번 겹쳐 그리지 않음)
                if (!prev || (edge.isUtility && !prev.isUtility)) {
                    seen.set(k, { x1: p.x, y1: p.y, x2: q.x, y2: q.y, color: edge.color, isUtility: edge.isUtility });
                }
            }
        });

        return Array.from(seen.values());
    }

    global.MT_SHAPE = {
        dist,
        projectToSegment,
        polyArea,
        polyCentroid,
        cleanRing,
        subtractExistingShapes,
        computeVisibleLabelPoint,
        findSnapTarget,
        collectUniqueBorderSegments
    };
})(window);

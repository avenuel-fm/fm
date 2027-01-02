/* ==========================================================================
   fm/map-test/js/config.js
   확장 가능한 설비 종류·색상·규격 설정 배열 및 층 정의
   ========================================================================== */
(function (global) {
    'use strict';

    const SPARE_PALETTE = [
        { color: '#8B5CF6', fill: 'rgba(139, 92, 246, 0.16)' },
        { color: '#10B981', fill: 'rgba(16, 185, 129, 0.16)' },
        { color: '#F97316', fill: 'rgba(249, 115, 22, 0.16)' },
        { color: '#EC4899', fill: 'rgba(236, 72, 153, 0.16)' },
        { color: '#14B8A6', fill: 'rgba(20, 184, 166, 0.16)' }
    ];

    // 기존 설비 4종 유지 (설정 배열 확장 구조 — 새 항목 추가 시 레이어·색상 자동 생성)
    const UTILITY_TYPES = [
        {
            id: 'power',
            roomType: 'EPS',
            label: '전기',
            roomLabel: '전기 (EPS)',
            color: '#dc2626',
            fill: 'rgba(220, 38, 38, 0.14)',
            unit: 'A',
            defaultVal: '50',
            hasKind: true,
            kinds: ['일반', '비상'],
            disabledInput: false,
            short: '전'
        },
        {
            id: 'water',
            roomType: 'PS',
            label: '수도',
            roomLabel: '수도 (PS/PD)',
            color: '#0284c7',
            fill: 'rgba(2, 132, 199, 0.14)',
            unit: 'mm',
            defaultVal: '25',
            hasKind: false,
            disabledInput: false,
            short: '수'
        },
        {
            id: 'gas',
            roomType: 'GAS',
            label: '가스',
            roomLabel: '가스 (PS)',
            color: '#eab308',
            fill: 'rgba(234, 179, 8, 0.16)',
            unit: '',
            defaultVal: '',
            hasKind: false,
            disabledInput: true,
            short: '가'
        },
        {
            id: 'drain',
            roomType: 'PD',
            label: '배수',
            roomLabel: '배수 (PS/PD)',
            color: '#0f172a',
            fill: 'rgba(15, 23, 42, 0.12)',
            unit: 'mm',
            defaultVal: '50',
            hasKind: false,
            disabledInput: false,
            short: '배'
        }
    ];

    function getUtilityType(id) {
        return UTILITY_TYPES.find(t => t.id === id) || UTILITY_TYPES[0];
    }

    function addUtilityType(def) {
        if (!def || !def.id || UTILITY_TYPES.some(t => t.id === def.id)) return null;
        const pal = SPARE_PALETTE[UTILITY_TYPES.length % SPARE_PALETTE.length];
        const entry = Object.assign({
            roomType: def.id.toUpperCase(),
            label: def.id,
            roomLabel: def.label || def.id,
            color: pal.color,
            fill: pal.fill,
            unit: '',
            defaultVal: '',
            hasKind: false,
            disabledInput: false,
            short: (def.label || def.id).slice(0, 1)
        }, def);
        UTILITY_TYPES.push(entry);
        return entry;
    }

    const FLOORS = [
        { code: '6F', name: '6F', category: '프리미엄 F&B' },
        { code: '5F', name: '5F', category: '여성 컨템포러리' },
        { code: '4F', name: '4F', category: '럭셔리 맨즈' },
        { code: '3F', name: '3F', category: '럭셔리 디자이너' },
        { code: '2F', name: '2F', category: '워치 & 주얼리' },
        { code: '1F', name: '1F', category: '럭셔리 부티크' },
        { code: 'B1', name: 'B1', category: '에비뉴엘 & 쇼핑몰' }
    ];

    global.MT_CONFIG = {
        UTILITY_TYPES,
        SPARE_PALETTE,
        FLOORS,
        MAX_STORE_CONNECTIONS: 6,
        WORLD_W: 1200,
        WORLD_H: 760,
        SNAP_VERTEX_DIST: 14,
        SNAP_EDGE_DIST: 10,
        LINE_PITCH: 6,
        getUtilityType,
        addUtilityType
    };
})(window);

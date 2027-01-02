/* ==========================================================================
   zoneRepository.js - 방화구역 / 제연구획 로컬 저장소
   ========================================================================== */

        // 구역(방화구역/제연구획 선 및 면) 저장소
        function getZonesStorageKey(floorCode) {
            const bId = (typeof currentBuildingId !== 'undefined' && currentBuildingId !== 'avenuel') ? `_${currentBuildingId}` : '';
            return `lotte_floor_zones_${floorCode}${bId}`;
        }
        function getFloorZones(floorCode) {
            try {
                const raw = mapStore.getItem(getZonesStorageKey(floorCode));
                // 옛 이름 「방화구역 N」은 「알람밸브 영역 N」으로 보임 (결정 542)
                return raw ? JSON.parse(raw).map(z => z.category === 'fire' && z.name ? Object.assign(z, { name: z.name.replace(/^방화구역/, '알람밸브 영역') }) : z) : [];
            } catch (e) {
                return [];
            }
        }
        function saveFloorZones(floorCode, list) {
            try {
                mapStore.setItem(getZonesStorageKey(floorCode), JSON.stringify(list));
            } catch (e) {
                console.error('Failed to save floor zones', e);
            }
        }
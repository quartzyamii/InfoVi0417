/**
 * pokepia_data.json → zone_layout.json
 * 유기적 존 중심 + 서식지→존 매핑 + 이름 해시 기반 지터(재현 가능).
 * 실행: node scripts/generate_zone_layout.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

/** 서식지 표기 이름 → 5대 존 id (Poképia 도감 기준 수동 매핑) */
const HABITAT_TO_ZONE = {
  신선한채소밭: 'nature_green',
  초록풀숲: 'nature_green',
  초록벤치: 'nature_green',
  예쁜꽃밭: 'nature_green',
  촉촉한노란풀숲: 'nature_green',
  바다낚시: 'water',
  부두: 'water',
  쓰레기집하장: 'urban_waste',
  묘전공양: 'shrine',
  으스스한묘전공양: 'shrine',
  따뜻한바람을타고: 'leisure',
  인형과함께잘자: 'leisure',
  봉제인형천국: 'leisure',
  피크닉식탁: 'leisure',
};

function normalizeHabitatName(name) {
  if (!name) return '';
  return String(name).replace(/\s+/g, '');
}

function habitatNameToZoneId(name) {
  const key = normalizeHabitatName(name);
  return HABITAT_TO_ZONE[key] || null;
}

/** 유기적 배치: 격자 아님, 약간 겹치도록 중심 간 거리 조절 */
const ZONES = [
  { id: 'nature_green', name: 'Nature & green', center: { x: 410, y: 460 } },
  { id: 'water', name: 'Water & waterfront', center: { x: 720, y: 440 } },
  { id: 'urban_waste', name: 'Urban & waste', center: { x: 540, y: 640 } },
  { id: 'shrine', name: 'Shrine & ritual', center: { x: 240, y: 560 } },
  { id: 'leisure', name: 'Leisure, sky & cozy indoor', center: { x: 590, y: 270 } },
];

const ZONE_BY_ID = Object.fromEntries(ZONES.map((z) => [z.id, z]));

const JITTER_MAX = 42;

function strHash(s) {
  let h = 2166136261;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 0..1 유사값 두 개 (항상 비음수; sqrt 안전) */
function hashToUnitPair(seed) {
  let a = seed >>> 0;
  a = Math.imul(a ^ (a >>> 16), 2246822507) >>> 0;
  a = Math.imul(a ^ (a >>> 13), 3266489909) >>> 0;
  const u1 = (a >>> 0) / 4294967296;
  let b = (seed + 0x9e3779b9) >>> 0;
  b = Math.imul(b ^ (b >>> 16), 2246822507) >>> 0;
  b = Math.imul(b ^ (b >>> 13), 3266489909) >>> 0;
  const u2 = (b >>> 0) / 4294967296;
  return { u1, u2 };
}

/** 균일 디스크 내부 오프셋 (반지름 JITTER_MAX) */
function jitterOffset(seed) {
  const { u1, u2 } = hashToUnitPair(seed);
  const theta = u1 * Math.PI * 2;
  const r = Math.sqrt(u2) * JITTER_MAX;
  return { x: Math.cos(theta) * r, y: Math.sin(theta) * r };
}

function averageCenter(zoneIds) {
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < zoneIds.length; i++) {
    const z = ZONE_BY_ID[zoneIds[i]];
    if (!z) continue;
    sx += z.center.x;
    sy += z.center.y;
  }
  const n = zoneIds.length;
  return { x: sx / n, y: sy / n };
}

function allZonesCentroid() {
  const ids = ZONES.map((z) => z.id);
  return averageCenter(ids);
}

function pokemonZoneIds(habitat) {
  if (!habitat || !Array.isArray(habitat)) return [];
  const seen = {};
  const out = [];
  for (let i = 0; i < habitat.length; i++) {
    const h = habitat[i];
    const name = h && h.name;
    const zid = habitatNameToZoneId(name);
    if (zid && !seen[zid]) {
      seen[zid] = true;
      out.push(zid);
    }
  }
  return out;
}

function main() {
  const raw = fs.readFileSync(path.join(root, 'pokepia_data.json'), 'utf8');
  const data = JSON.parse(raw);
  const pokemonOut = [];

  for (let i = 0; i < data.pokemon.length; i++) {
    const p = data.pokemon[i];
    const zoneIds = pokemonZoneIds(p.habitat);
    let anchor;
    if (zoneIds.length === 0) {
      anchor = allZonesCentroid();
    } else {
      anchor = averageCenter(zoneIds);
    }
    const seed = strHash(p.no + '\0' + p.name);
    const j = jitterOffset(seed);
    const pos = {
      x: Math.round(anchor.x + j.x),
      y: Math.round(anchor.y + j.y),
    };
    const entry = {
      no: p.no,
      name: p.name,
      zone_ids: zoneIds,
      position: { x: pos.x, y: pos.y },
    };
    if (zoneIds.length === 0) entry.note = 'No habitat in data; neutral layout centroid';
    if (zoneIds.length > 1) entry.note = 'Anchor = mean of zone centers, then jitter';
    pokemonOut.push(entry);
  }

  const output = {
    coordinate_space: {
      width: 1000,
      height: 1000,
      unit: 'layout_px',
      note: 'Shared layout space; scale to canvas when drawing.',
    },
    jitter: {
      max_radius: JITTER_MAX,
      method: 'uniform_disk_from_hash(name+no)',
    },
    zones: ZONES.map((z) => ({
      id: z.id,
      name: z.name,
      center: z.center,
    })),
    pokemon: pokemonOut,
  };

  fs.writeFileSync(path.join(root, 'zone_layout.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log('Wrote zone_layout.json (' + pokemonOut.length + ' Pokémon)');
}

main();

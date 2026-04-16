/**
 * 포켓몬 슬립 시각화 — Chart.js·빌드 없이 Canvas 2D만 사용.
 * t-SNE: 저장소 내 tsne.js (karpathy/tsnejs)
 * 데이터: pokepia_data.json, zone_layout.json (외부 API 없음)
 */
(function () {
  'use strict';

  var TSNE_STEPS = 900;
  /** t-SNE 마커: 스프라이트 한 변(논리 px). 반지름 = 이 값 */
  var TSNE_ICON_HALF = 20;
  var ZONE_ICON_HALF = 29; // 24 * 1.2 ~= 28.8
  /**
   * 도감 패널 위치(이름별). 지정된 포켓몬만 고정, 나머지는 자동(관계 클러스터 기준).
   * mode: right 스프라이트 오른쪽 | above 위 | below 아래 | belowLeft 왼쪽·아래
   * extraUp/extraDown: mode별 기준 위치에서 위/아래로 미세 조정(px).
   */
  var POKEDEX_PANEL_ANCHOR_BY_NAME = {
    또가스: { mode: 'right' },
    불켜미: { mode: 'above', extraUp: 46},
    불커미: { mode: 'above', extraUp: 46},
    이상해씨: { mode: 'belowLeft', extraDown: 20 },
    뚜벅초: { mode: 'right' },
    나몰빼미: { mode: 'right' },
    파이리: { mode: 'right' },
    마릴: { mode: 'belowLeft', extraUp: 46 },
    마릴리: { mode: 'belowLeft', extraUp: 46 },
    잉어킹: { mode: 'below', extraDown: 10 },
    피츄: { mode: 'belowLeft', extraDown: 32 },
    메타몽: { mode: 'belowLeft', extraUp: 32},
    세꿀버리: { mode: 'right', extraDown: 102 },
  };
  var tsneSolutionCache = { key: '', solution: null };
  var tsneSpriteCache = {};

  function dexNoToSpriteFilename(noStr) {
    if (!noStr) return null;
    var m = /No\.(\d+)/i.exec(String(noStr));
    if (!m) return null;
    var n = parseInt(m[1], 10);
    if (isNaN(n)) return null;
    return 'No.' + String(n).padStart(3, '0') + '.png';
  }

  function queueTsneSpriteLoad(filename, canvas) {
    if (!filename) return;
    var entry = tsneSpriteCache[filename];
    if (entry === 'pending' || entry === 'error' || (entry && entry.complete)) return;
    tsneSpriteCache[filename] = 'pending';
    var img = new Image();
    var url = new URL(filename, document.baseURI).href;
    img.onload = function () {
      tsneSpriteCache[filename] = img;
      var ld = canvas && canvas._tsneLastDraw;
      if (ld) {
        if (canvas.id === 'chartZones' && cachedZoneLayout) {
          drawZoneLayout(canvas, cachedZoneLayout);
        } else {
          drawTsneScatter(canvas, ld.pokemon, ld.Y, ld.hoverIndex);
        }
      }
    };
    img.onerror = function () {
      tsneSpriteCache[filename] = 'error';
      var ld = canvas && canvas._tsneLastDraw;
      if (ld) {
        if (canvas.id === 'chartZones' && cachedZoneLayout) {
          drawZoneLayout(canvas, cachedZoneLayout);
        } else {
          drawTsneScatter(canvas, ld.pokemon, ld.Y, ld.hoverIndex);
        }
      }
    };
    img.src = url;
  }

  function getTsneSpriteImage(filename) {
    if (!filename) return null;
    var entry = tsneSpriteCache[filename];
    if (entry && entry !== 'pending' && entry !== 'error' && entry.complete && entry.naturalWidth) {
      return entry;
    }
    return null;
  }

  var TYPE_COLORS = {
    노말: '#9BA0A6',
    불꽃: '#F58B45',
    물: '#5EA0EA',
    풀: '#73B95B',
    전기: '#F1D757',
    얼음: '#78C8EE',
    격투: '#D99A4B',
    독: '#7354A6',
    땅: '#9D7B46',
    비행: '#A8D1F5',
    에스퍼: '#E58B9D',
    벌레: '#9AA041',
    바위: '#B7AF8E',
    고스트: '#6E5A8F',
    드래곤: '#5D73C9',
    악: '#555861',
    강철: '#7CB8DA',
    페어리: '#D8B4DF',
  };
  var TYPE_ZONE_ANCHORS = {
    풀: { x: 260, y: 260 },
    불꽃: { x: 520, y: 250 },
    물: { x: 760, y: 280 },
    전기: { x: 700, y: 520 },
    독: { x: 330, y: 540 },
    노말: { x: 520, y: 520 },
    비행: { x: 840, y: 180 },
    고스트: { x: 120, y: 620 },
    벌레: { x: 170, y: 380 },
    페어리: { x: 870, y: 640 },
  };

  function countMap(items) {
    var m = {};
    for (var i = 0; i < items.length; i++) {
      var x = items[i];
      if (x == null || x === '') continue;
      m[x] = (m[x] || 0) + 1;
    }
    return m;
  }

  function mapToSortedArrays(obj) {
    var entries = [];
    for (var k in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) {
        entries.push([k, obj[k]]);
      }
    }
    entries.sort(function (a, b) {
      return b[1] - a[1];
    });
    return {
      labels: entries.map(function (e) {
        return e[0];
      }),
      values: entries.map(function (e) {
        return e[1];
      }),
    };
  }

  function setupCanvas(canvas, opts) {
    opts = opts || {};
    var forceResize = opts.forceResize === true;
    var parent = canvas.parentElement;
    var isZones = canvas && canvas.id === 'chartZones';
    var w = isZones && typeof window !== 'undefined' ? window.innerWidth : parent ? parent.clientWidth : canvas.clientWidth;
    if (w < 10) {
      w = Math.max(300, (typeof window !== 'undefined' ? window.innerWidth : 800));
    }

    /*
     * canvas.height에 비트맵 높이(h×dpr)를 넣으면, 다음에 canvas.height를 읽을 때
     * 논리 높이가 아니라 비트맵 픽셀 값이 되어 매번 늘어나는 버그가 난다.
     * 화면에 쓸 CSS 픽셀 높이는 _layoutCssHeight 또는 최초 data-* / attribute로만 고정한다.
     */
    var parentHeight = parent ? parent.clientHeight : 0;
    if (parentHeight > 10) {
      canvas._layoutCssHeight = parentHeight;
    } else if (typeof canvas._layoutCssHeight !== 'number' || isNaN(canvas._layoutCssHeight)) {
      if (canvas.id === 'chartZones' && typeof window !== 'undefined') {
        canvas._layoutCssHeight = Math.max(260, window.innerHeight - 8);
      } else {
        var ha = canvas.getAttribute('height');
        canvas._layoutCssHeight = ha ? parseInt(ha, 10) : 220;
      }
    }
    var h = canvas._layoutCssHeight;

    var dpr = window.devicePixelRatio || 1;
    var prev = canvas._canvasLayout;
    var needResize =
      forceResize ||
      !prev ||
      prev.w !== w ||
      prev.h !== h ||
      prev.dpr !== dpr;

    if (needResize) {
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas._canvasLayout = { w: w, h: h, dpr: dpr };
    }

    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  var CHART_TEXT = '#8fa3b8';
  var CHART_GRID = 'rgba(255,255,255,0.06)';

  /** zone_layout.json 좌표계에서 존 반경(겹침용) */
  var ZONE_LAYOUT_RADIUS = 158;
  var ZONE_NODE_ALPHA_MAX = 0.92;
  var ZONE_FADE_DURATION_MS = 180;
  // 1보다 작을수록 실제 점들이 화면에서 더 멀어져 보임
  var ZONE_SPREAD_FACTOR = 0.58;
  var cursorPulseState = false;
  var lastCursorPulseAt = 0;
  var zoneDotPattern = null;
  var ZONE_GLOW_RGB = {
    nature_green: [96, 190, 130],
    water: [82, 148, 230],
    urban_waste: [150, 130, 115],
    shrine: [150, 110, 195],
    leisure: [228, 185, 115],
  };

  /**
   * 존: 방사형 그라데이션으로 부드러운 원형 영역.
   * 포켓몬: hover된 존에 속한 것만 부드럽게 fade in/out.
   */
  function getZoneLayoutMetrics(canvas, layout) {
    var o = setupCanvas(canvas);
    var w = o.w;
    var h = o.h;
    var cs = layout.coordinate_space || {};
    var lw = typeof cs.width === 'number' ? cs.width : 1000;
    var lh = typeof cs.height === 'number' ? cs.height : 1000;
    var pad = 40;
    var edgeSafe = 96; // keep nodes comfortably away from edges
    var innerW = w - 2 * pad;
    var innerH = h - 2 * pad;
    var minLayoutX = 0;
    var maxLayoutX = lw;
    var minLayoutY = 0;
    var maxLayoutY = lh;
    var hasPoints = false;
    var i;
    if (layout && layout.zones) {
      for (i = 0; i < layout.zones.length; i++) {
        var zone = layout.zones[i];
        var c = zone && zone.center;
        if (!c) continue;
        if (!hasPoints) {
          minLayoutX = maxLayoutX = c.x;
          minLayoutY = maxLayoutY = c.y;
          hasPoints = true;
        } else {
          minLayoutX = Math.min(minLayoutX, c.x);
          maxLayoutX = Math.max(maxLayoutX, c.x);
          minLayoutY = Math.min(minLayoutY, c.y);
          maxLayoutY = Math.max(maxLayoutY, c.y);
        }
      }
    }
    if (layout && layout.pokemon) {
      for (i = 0; i < layout.pokemon.length; i++) {
        var pos = layout.pokemon[i] && layout.pokemon[i].position;
        if (!pos || pos.x == null || pos.y == null) continue;
        if (!hasPoints) {
          minLayoutX = maxLayoutX = pos.x;
          minLayoutY = maxLayoutY = pos.y;
          hasPoints = true;
        } else {
          minLayoutX = Math.min(minLayoutX, pos.x);
          maxLayoutX = Math.max(maxLayoutX, pos.x);
          minLayoutY = Math.min(minLayoutY, pos.y);
          maxLayoutY = Math.max(maxLayoutY, pos.y);
        }
      }
    }
    var centerX = (minLayoutX + maxLayoutX) / 2;
    var centerY = (minLayoutY + maxLayoutY) / 2;
    var halfW = ((maxLayoutX - minLayoutX) / 2) * ZONE_SPREAD_FACTOR;
    var halfH = ((maxLayoutY - minLayoutY) / 2) * ZONE_SPREAD_FACTOR;
    var contentPadX = Math.max(24, halfW * 0.04);
    var contentPadY = Math.max(24, halfH * 0.04);
    minLayoutX = centerX - halfW - contentPadX;
    maxLayoutX = centerX + halfW + contentPadX;
    minLayoutY = centerY - halfH - contentPadY;
    maxLayoutY = centerY + halfH + contentPadY;
    var usedW = Math.max(1, maxLayoutX - minLayoutX);
    var usedH = Math.max(1, maxLayoutY - minLayoutY);
    var scaleX = innerW / usedW;
    var scaleY = innerH / usedH;
    var scale = Math.min(scaleX, scaleY);
    return {
      ctx: o.ctx,
      w: w,
      h: h,
      zrScreen: ZONE_LAYOUT_RADIUS * scale,
      toScreen: function (lx, ly) {
        var x = pad + ((lx - minLayoutX) / usedW) * innerW;
        var y = pad + ((ly - minLayoutY) / usedH) * innerH;
        // Keep all rendered points/zones inside visible canvas bounds.
        var minX = pad + edgeSafe;
        var maxX = w - pad - edgeSafe;
        var minY = pad + edgeSafe;
        var maxY = h - pad - edgeSafe;
        if (x < minX) x = minX;
        if (x > maxX) x = maxX;
        if (y < minY) y = minY;
        if (y > maxY) y = maxY;
        return {
          x: x,
          y: y,
        };
      },
    };
  }

  function ensureZoneInteractionState(canvas, layout) {
    var st = canvas._zoneInteraction;
    if (!st) {
      st = {
        hoverZoneId: null,
        hoverPokemonIndex: -1,
        cursorX: -1,
        cursorY: -1,
        opacities: [],
        relationAlpha: [],
        relationPull: [],
        relationTargetAlpha: [],
        relationTargetPull: [],
        relationRafId: 0,
        relationLastTs: 0,
        relationAnchorIndex: -1,
        relationAnchorPoint: null,
        rafId: 0,
        lastTs: 0,
        screenPoints: [],
        soloDialogueByName: {},
        soloDialogueHoverName: '',
      };
      canvas._zoneInteraction = st;
    }
    var count = layout && layout.pokemon ? layout.pokemon.length : 0;
    if (!st.opacities || st.opacities.length !== count) {
      st.opacities = new Array(count);
      for (var i = 0; i < count; i++) st.opacities[i] = 0;
    }
    if (!st.relationAlpha || st.relationAlpha.length !== count) {
      st.relationAlpha = new Array(count);
      st.relationPull = new Array(count);
      st.relationTargetAlpha = new Array(count);
      st.relationTargetPull = new Array(count);
      for (var j = 0; j < count; j++) {
        st.relationAlpha[j] = 0;
        st.relationPull[j] = 0;
        st.relationTargetAlpha[j] = 0;
        st.relationTargetPull[j] = 0;
      }
    }
    return st;
  }

  function normalizeIntimacyValue(v) {
    var n = parseFloat(v);
    if (isNaN(n)) return 0.62;
    if (n <= 1.2) n = n * 100;
    if (n < 0) n = 0;
    if (n > 100) n = 100;
    return n / 100;
  }

  function setRelationshipHoverTargets(canvas, layout, hoverIndex) {
    var st = ensureZoneInteractionState(canvas, layout);
    var count = layout && layout.pokemon ? layout.pokemon.length : 0;
    for (var i = 0; i < count; i++) {
      st.relationTargetAlpha[i] = 0;
      st.relationTargetPull[i] = 0;
    }
    if (hoverIndex >= 0 && hoverIndex < count) {
      st.relationTargetAlpha[hoverIndex] = 1;
      st.relationTargetPull[hoverIndex] = 0;
      st.relationAnchorIndex = hoverIndex;
      var relMap = buildRelationshipIndexMap(layout.pokemon, cachedRelationships);
      var rels = dedupeRelationsByIndex(relMap[hoverIndex] || []);
      for (i = 0; i < rels.length; i++) {
        var ri = rels[i].index;
        if (ri < 0 || ri >= count) continue;
        var t = normalizeIntimacyValue(rels[i].intimacy);
        st.relationTargetAlpha[ri] = Math.max(st.relationTargetAlpha[ri], 0.38 + t * 0.62);
        st.relationTargetPull[ri] = Math.max(st.relationTargetPull[ri], 0.12 + t * 0.36);
      }
    }
    animateRelationshipHover(canvas, layout);
  }

  function animateRelationshipHover(canvas, layout) {
    var st = ensureZoneInteractionState(canvas, layout);
    if (st.relationRafId) return;
    st.relationLastTs = 0;
    st.relationRafId = window.requestAnimationFrame(function step(ts) {
      if (!canvas.isConnected) {
        st.relationRafId = 0;
        return;
      }
      var dt = st.relationLastTs ? Math.min(64, ts - st.relationLastTs) : 16;
      st.relationLastTs = ts;
      var t = Math.min(1, dt / 240);
      var changed = false;
      var active = false;
      var count = st.relationAlpha.length;
      for (var i = 0; i < count; i++) {
        var a = st.relationAlpha[i];
        var ta = st.relationTargetAlpha[i] || 0;
        var na = a + (ta - a) * t;
        if (Math.abs(ta - na) < 0.01) na = ta;
        if (Math.abs(na - a) > 0.001) changed = true;
        st.relationAlpha[i] = na;

        var p = st.relationPull[i];
        var tp = st.relationTargetPull[i] || 0;
        var np = p + (tp - p) * t;
        if (Math.abs(tp - np) < 0.01) np = tp;
        if (Math.abs(np - p) > 0.001) changed = true;
        st.relationPull[i] = np;
        if (na > 0.001 || np > 0.001 || ta > 0.001 || tp > 0.001) active = true;
      }
      if (!active) {
        st.relationAnchorIndex = -1;
        st.relationAnchorPoint = null;
      }
      drawZoneLayout(canvas, layout);
      if (changed || active) {
        st.relationRafId = window.requestAnimationFrame(step);
      } else {
        st.relationRafId = 0;
      }
    });
  }

  function getHoveredPokemonIndex(canvas, layout, clientX, clientY) {
    if (!layout || !layout.pokemon) return -1;
    var rect = canvas.getBoundingClientRect();
    var mx = clientX - rect.left;
    var my = clientY - rect.top;
    var hitR = ZONE_ICON_HALF + 10;
    var st = canvas._zoneInteraction;
    if (st && st.screenPoints && st.screenPoints.length) {
      for (var si = st.screenPoints.length - 1; si >= 0; si--) {
        var sp = st.screenPoints[si];
        if (!sp) continue;
        var sdx = mx - sp.x;
        var sdy = my - sp.y;
        if (sdx * sdx + sdy * sdy <= hitR * hitR) return si;
      }
    }
    var m = getZoneLayoutMetrics(canvas, layout);
    for (var i = layout.pokemon.length - 1; i >= 0; i--) {
      var pos = layout.pokemon[i] && layout.pokemon[i].position;
      if (!pos || pos.x == null || pos.y == null) continue;
      var p = m.toScreen(pos.x, pos.y);
      var dx = mx - p.x;
      var dy = my - p.y;
      if (dx * dx + dy * dy <= hitR * hitR) return i;
    }
    return -1;
  }

  function resolveScreenPointOverlaps(points, minDist, bounds) {
    var out = points.slice();
    var iter = 18;
    var i;
    var j;
    for (var t = 0; t < iter; t++) {
      var moved = false;
      for (i = 0; i < out.length; i++) {
        var a = out[i];
        if (!a) continue;
        for (j = i + 1; j < out.length; j++) {
          var b = out[j];
          if (!b) continue;
          var dx = b.x - a.x;
          var dy = b.y - a.y;
          var d = Math.sqrt(dx * dx + dy * dy) || 0.0001;
          var nx;
          var ny;
          if (d < 0.001) {
            // deterministic split direction for exact overlaps
            var ang = (((i + 1) * 73856093 + (j + 1) * 19349663) % 6283) / 1000;
            nx = Math.cos(ang);
            ny = Math.sin(ang);
          } else {
            nx = dx / d;
            ny = dy / d;
          }
          if (d >= minDist) continue;
          var push = (minDist - d) * 0.5;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
          moved = true;
        }
      }
      for (i = 0; i < out.length; i++) {
        var p = out[i];
        if (!p) continue;
        if (p.x < bounds.minX) p.x = bounds.minX;
        if (p.x > bounds.maxX) p.x = bounds.maxX;
        if (p.y < bounds.minY) p.y = bounds.minY;
        if (p.y > bounds.maxY) p.y = bounds.maxY;
      }
      if (!moved) break;
    }
    return out;
  }

  function rectIntersects(a, b) {
    return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
  }

  function placeLabelRect(baseRect, occupied, maxW, maxH) {
    var rect = { x: baseRect.x, y: baseRect.y, w: baseRect.w, h: baseRect.h };
    var tries = 0;
    while (tries < 40) {
      var hit = false;
      for (var i = 0; i < occupied.length; i++) {
        if (rectIntersects(rect, occupied[i])) {
          hit = true;
          break;
        }
      }
      if (!hit) break;
      rect.y += 14;
      if (rect.y + rect.h > maxH - 6) rect.y = Math.max(6, rect.y - 28);
      tries++;
    }
    if (rect.x < 6) rect.x = 6;
    if (rect.y < 6) rect.y = 6;
    if (rect.x + rect.w > maxW - 6) rect.x = maxW - 6 - rect.w;
    if (rect.y + rect.h > maxH - 6) rect.y = maxH - 6 - rect.h;
    occupied.push(rect);
    return rect;
  }

  function hexToRgba(hex, alpha) {
    if (!hex || hex.charAt(0) !== '#' || (hex.length !== 7 && hex.length !== 4)) {
      return 'rgba(190,24,93,' + alpha + ')';
    }
    var r;
    var g;
    var b;
    if (hex.length === 7) {
      r = parseInt(hex.slice(1, 3), 16);
      g = parseInt(hex.slice(3, 5), 16);
      b = parseInt(hex.slice(5, 7), 16);
    } else {
      r = parseInt(hex.charAt(1) + hex.charAt(1), 16);
      g = parseInt(hex.charAt(2) + hex.charAt(2), 16);
      b = parseInt(hex.charAt(3) + hex.charAt(3), 16);
    }
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function hexToRgb(hex) {
    if (!hex || hex.charAt(0) !== '#' || (hex.length !== 7 && hex.length !== 4)) return null;
    if (hex.length === 7) {
      return {
        r: parseInt(hex.slice(1, 3), 16),
        g: parseInt(hex.slice(3, 5), 16),
        b: parseInt(hex.slice(5, 7), 16),
      };
    }
    return {
      r: parseInt(hex.charAt(1) + hex.charAt(1), 16),
      g: parseInt(hex.charAt(2) + hex.charAt(2), 16),
      b: parseInt(hex.charAt(3) + hex.charAt(3), 16),
    };
  }

  function saturateRgb(rgb, amount) {
    if (!rgb) return { r: 120, g: 120, b: 120 };
    var gray = rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114;
    var f = amount || 1;
    var r = Math.max(0, Math.min(255, Math.round(gray + (rgb.r - gray) * f)));
    var g = Math.max(0, Math.min(255, Math.round(gray + (rgb.g - gray) * f)));
    var b = Math.max(0, Math.min(255, Math.round(gray + (rgb.b - gray) * f)));
    return { r: r, g: g, b: b };
  }

  function getClosestPokemonRelations(pokemon, hoverIndex, topN) {
    if (!pokemon || hoverIndex < 0 || hoverIndex >= pokemon.length) return [];
    var base = pokemon[hoverIndex];
    var bp = base && base.position;
    if (!bp || bp.x == null || bp.y == null) return [];
    var pairs = [];
    for (var i = 0; i < pokemon.length; i++) {
      if (i === hoverIndex) continue;
      var p = pokemon[i] && pokemon[i].position;
      if (!p || p.x == null || p.y == null) continue;
      var dx = bp.x - p.x;
      var dy = bp.y - p.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      pairs.push({ index: i, dist: d });
    }
    pairs.sort(function (a, b) {
      return a.dist - b.dist;
    });
    return pairs.slice(0, topN || 4);
  }

  function buildTypeZoneLayoutPositions(pokemon) {
    var groups = {};
    var i;
    for (i = 0; i < pokemon.length; i++) {
      var t = (pokemon[i].types || [])[0] || '노말';
      if (!groups[t]) groups[t] = [];
      groups[t].push(i);
    }
    var out = {};
    for (var type in groups) {
      if (!Object.prototype.hasOwnProperty.call(groups, type)) continue;
      var idxs = groups[type];
      var a = TYPE_ZONE_ANCHORS[type] || { x: 500, y: 500 };
      for (i = 0; i < idxs.length; i++) {
        var ix = idxs[i];
        var ringCap = 3;
        var ring = Math.floor(i / ringCap);
        var posInRing = i % ringCap;
        var cnt = Math.min(ringCap, idxs.length - ring * ringCap);
        var ang = (Math.PI * 2 * posInRing) / cnt + ring * 0.35;
        var rr = 72 + ring * 82;
        out[pokemon[ix].no] = {
          x: a.x + Math.cos(ang) * rr,
          y: a.y + Math.sin(ang) * rr,
        };
      }
    }
    return out;
  }

  function applyManualPositionTweaks(pokemon, coordinateSpace) {
    if (!pokemon || !pokemon.length) return;
    var cs = coordinateSpace || {};
    var cw = typeof cs.width === 'number' ? cs.width : 1000;
    var ch = typeof cs.height === 'number' ? cs.height : 1000;
    var byName = {};
    for (var i = 0; i < pokemon.length; i++) {
      var p = pokemon[i];
      if (!p || !p.name || !p.position) continue;
      byName[p.name] = p;
    }

    function spreadPair(a, b, extra) {
      if (!a || !b || !a.position || !b.position) return;
      var dx = b.position.x - a.position.x;
      var dy = b.position.y - a.position.y;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = dx / d;
      var ny = dy / d;
      a.position.x -= nx * extra * 0.5;
      a.position.y -= ny * extra * 0.5;
      b.position.x += nx * extra * 0.5;
      b.position.y += ny * extra * 0.5;
    }

    // 1) 파이리: y는 유지하고 x만 왼쪽으로 이동.
    var charmander = byName['파이리'];
    if (charmander && charmander.position) {
      charmander.position.x = Math.max(40, charmander.position.x - 140);
    }

    // 2) 마릴/잉어킹: 서로 간격 확대.
    var marill = byName['마릴'];
    var magikarp = byName['잉어킹'];
    spreadPair(marill, magikarp, 110);

    // 2-1) 뚜벅초/이상해씨: 서로 간격 확대.
    var oddish = byName['뚜벅초'];
    var bulbasaur = byName['이상해씨'];
    spreadPair(oddish, bulbasaur, 96);

    // 2-2) 흔들풍손/불커미(불켜미 표기 포함): 서로 간격 확대.
    var drifloon = byName['흔들풍손'];
    var flammia = byName['불커미'] || byName['불켜미'];
    spreadPair(drifloon, flammia, 104);

    // 3) 메타몽: 타입 영역과 무관하게 화면 중앙 대응 좌표에 배치.
    var ditto = byName['메타몽'];
    if (ditto && ditto.position) {
      ditto.position.x = cw * 0.5;
      ditto.position.y = ch * 0.5;
    }
  }

  function buildRelationshipIndexMap(pokemon, relData) {
    var map = {};
    for (var i = 0; i < pokemon.length; i++) map[i] = [];
    if (!relData || !relData.relationships) return map;
    var indexByNo = {};
    for (i = 0; i < pokemon.length; i++) indexByNo[pokemon[i].no] = i;
    for (var r = 0; r < relData.relationships.length; r++) {
      var rel = relData.relationships[r];
      var pairNo = rel && rel.pair_no ? rel.pair_no : [];
      if (!pairNo || pairNo.length < 2) continue;
      var a = indexByNo[pairNo[0]];
      var b = indexByNo[pairNo[1]];
      if (a == null || b == null || a === b) continue;
      var reasons = rel.reasons || {};
      var reasonCount = 0;
      for (var k in reasons) {
        if (Object.prototype.hasOwnProperty.call(reasons, k) && reasons[k] && reasons[k].length) {
          reasonCount += reasons[k].length;
        }
      }
      var intimacy = Math.max(10, Math.min(100, 25 + reasonCount * 12));
      map[a].push({ index: b, intimacy: intimacy });
      map[b].push({ index: a, intimacy: intimacy });
    }
    return map;
  }

  function buildDialogueIndex(dialogueData) {
    var out = {};
    if (!dialogueData || !dialogueData.scenes) return out;
    for (var i = 0; i < dialogueData.scenes.length; i++) {
      var sc = dialogueData.scenes[i];
      if (!sc || !sc.main || !sc.subs) continue;
      var mainMap = {};
      for (var j = 0; j < sc.subs.length; j++) {
        var sub = sc.subs[j];
        if (!sub || !sub.name || !sub.line) continue;
        mainMap[sub.name] = sub.line;
      }
      out[sc.main] = mainMap;
    }
    return out;
  }

  function buildSoloDialogueIndex(dialogueData) {
    var out = {};
    if (!dialogueData || !dialogueData.solo) return out;
    for (var i = 0; i < dialogueData.solo.length; i++) {
      var row = dialogueData.solo[i];
      if (!row || !row.name || !row.lines || !row.lines.length) continue;
      out[row.name] = row.lines.slice();
    }
    return out;
  }
  

  function drawDialogueBubble(ctx, x, y, text, occupiedRects) {
    if (!text) return;
    text = String(text).replace(/\\n/g, '\n');
    ctx.save();
    ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
    var maxTextW = 240;
    var lines = [];
    var manualBlocks = text.split('\n');
    var i;
    for (var bi = 0; bi < manualBlocks.length; bi++) {
      var block = manualBlocks[bi];
      if (!block) {
        lines.push('');
        continue;
      }
      var cur = '';
      for (i = 0; i < block.length; i++) {
        var next = cur + block.charAt(i);
        if (ctx.measureText(next).width > maxTextW && cur) {
          lines.push(cur);
          cur = block.charAt(i);
        } else {
          cur = next;
        }
      }
      if (cur) lines.push(cur);
    }
    var maxLines = 4;
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      var last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + '...').width > maxTextW) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = last + '...';
    }
    var widest = 0;
    for (i = 0; i < lines.length; i++) {
      widest = Math.max(widest, ctx.measureText(lines[i]).width);
    }
    var bw = widest + 16;
    var lineH = 14;
    var bh = lines.length * lineH + 10;
    var rect = placeLabelRect(
      { x: x - bw / 2, y: y - bh - 34, w: bw, h: bh },
      occupiedRects || [],
      ctx.canvas.width,
      ctx.canvas.height,
    );
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = 'rgba(40,52,68,0.30)';
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = 'rgba(36,50,66,0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], rect.x + rect.w / 2, rect.y + 5 + i * lineH);
    }
    // tail
    var tx = Math.max(rect.x + 8, Math.min(x - 4, rect.x + rect.w - 12));
    var ty = rect.y + rect.h;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx + 8, ty);
    ctx.lineTo(tx + 2, ty + 8);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(40,52,68,0.30)';
    ctx.stroke();
    ctx.restore();
  }

  function dedupeRelationsByIndex(relations) {
    var best = {};
    var i = 0;
    for (i = 0; i < (relations || []).length; i++) {
      var r = relations[i];
      if (!r || r.index == null) continue;
      if (!best[r.index] || (r.intimacy || 0) > (best[r.index].intimacy || 0)) {
        best[r.index] = { index: r.index, intimacy: r.intimacy };
      }
    }
    var out = [];
    for (var k in best) {
      if (Object.prototype.hasOwnProperty.call(best, k)) out.push(best[k]);
    }
    out.sort(function (a, b) {
      return (b.intimacy || 0) - (a.intimacy || 0);
    });
    return out;
  }

  function drawTypePixelRegions(ctx, w, h, toScreen, pokemon) {
    var typeCenters = {};
    var typeCounts = {};
    for (var i = 0; i < pokemon.length; i++) {
      var p = pokemon[i];
      var pos = p && p.position;
      if (!pos || pos.x == null || pos.y == null) continue;
      var t = (p.types || [])[0] || '노말';
      var sp = toScreen(pos.x, pos.y);
      if (!typeCenters[t]) {
        typeCenters[t] = { x: 0, y: 0 };
        typeCounts[t] = 0;
      }
      typeCenters[t].x += sp.x;
      typeCenters[t].y += sp.y;
      typeCounts[t] += 1;
    }
    var types = [];
    for (var k in typeCenters) {
      if (!Object.prototype.hasOwnProperty.call(typeCenters, k)) continue;
      if (!typeCounts[k]) continue;
      typeCenters[k].x /= typeCounts[k];
      typeCenters[k].y /= typeCounts[k];
      types.push(k);
    }
    if (!types.length) return;

    // Smooth non-pixel regional blobs by type centers.
    var radius = Math.max(w, h) * 0.24;
    for (var ti = 0; ti < types.length; ti++) {
      var tt = types[ti];
      var tc = typeCenters[tt];
      var col = TYPE_COLORS[tt] || '#94a3b8';
      var g = ctx.createRadialGradient(tc.x, tc.y, 0, tc.x, tc.y, radius);
      g.addColorStop(0, hexToRgba(col, 0.36));
      g.addColorStop(0.55, hexToRgba(col, 0.22));
      g.addColorStop(1, hexToRgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tc.x, tc.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawRelationshipOverlay(ctx, screenPoints, hoverIndex, relations, accentColor, occupiedRects, pokemonList) {
    if (hoverIndex < 0 || !relations || !relations.length) return;
    var hp = screenPoints[hoverIndex];
    if (!hp) return;
    var mainType = pokemonList && pokemonList[hoverIndex] ? (pokemonList[hoverIndex].types || [])[0] : null;
    var mainColor = TYPE_COLORS[mainType] || accentColor;
    var poly = [hp];
    for (var i = 0; i < relations.length; i++) {
      var rp = screenPoints[relations[i].index];
      if (rp) poly.push(rp);
    }
    if (poly.length >= 3) {
      var cx = 0;
      var cy = 0;
      for (i = 0; i < poly.length; i++) {
        cx += poly[i].x;
        cy += poly[i].y;
      }
      cx /= poly.length;
      cy /= poly.length;
      poly.sort(function (a, b) {
        return Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx);
      });
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      var sumR = 0;
      var sumG = 0;
      var sumB = 0;
      var colorCount = 0;
      for (i = 0; i < relations.length; i++) {
        var rpType = pokemonList && pokemonList[relations[i].index] ? (pokemonList[relations[i].index].types || [])[0] : null;
        var rpColor = TYPE_COLORS[rpType] || null;
        var rgb = hexToRgb(rpColor);
        if (!rgb) continue;
        sumR += rgb.r;
        sumG += rgb.g;
        sumB += rgb.b;
        colorCount++;
      }
      var fillGrad = ctx.createLinearGradient(hp.x, hp.y, cx, cy);
      fillGrad.addColorStop(0, hexToRgba(mainColor, 0.52));
      if (colorCount > 0) {
        var avg = {
          r: Math.round(sumR / colorCount),
          g: Math.round(sumG / colorCount),
          b: Math.round(sumB / colorCount),
        };
        // keep main type color dominant until 60% of gradient span
        fillGrad.addColorStop(0.6, hexToRgba(mainColor, 0.34));
        fillGrad.addColorStop(1, 'rgba(' + avg.r + ',' + avg.g + ',' + avg.b + ',0.42)');
      } else {
        fillGrad.addColorStop(1, hexToRgba(mainColor, 0.24));
      }
      ctx.fillStyle = fillGrad;
      ctx.fill();
      // Keep polygon border minimal to avoid double-colored edge artifacts.
      ctx.strokeStyle = 'rgba(0,0,0,0)';
      ctx.lineWidth = 0;
      ctx.restore();
    }
    for (i = 0; i < relations.length; i++) {
      var rel = relations[i];
      var p2 = screenPoints[rel.index];
      if (!p2) continue;
      var relType = pokemonList && pokemonList[rel.index] ? (pokemonList[rel.index].types || [])[0] : null;
      var relColor = TYPE_COLORS[relType] || mainColor;
      var isCrossType = !!(mainType && relType && mainType !== relType);
      ctx.save();
      if (isCrossType) {
        // Match gradient direction exactly to the main -> sub vector.
        var edgeGrad = ctx.createLinearGradient(hp.x, hp.y, p2.x, p2.y);
        var mainRgb = hexToRgb(mainColor) || { r: 120, g: 120, b: 120 };
        var relRgb = hexToRgb(relColor) || mainRgb;
        // Stroke uses same directional palette as fill, but with boosted saturation.
        var edgeStart = saturateRgb(mainRgb, 1.3);
        var edgeMid = saturateRgb(
          {
            r: Math.round(mainRgb.r * 0.8 + relRgb.r * 0.2),
            g: Math.round(mainRgb.g * 0.8 + relRgb.g * 0.2),
            b: Math.round(mainRgb.b * 0.8 + relRgb.b * 0.2),
          },
          1.22,
        );
        // End at related type color so cross-type destination color is clear.
        var edgeEnd = saturateRgb(relRgb, 1.34);
        edgeGrad.addColorStop(0, 'rgba(' + edgeStart.r + ',' + edgeStart.g + ',' + edgeStart.b + ',0.98)');
        edgeGrad.addColorStop(0.6, 'rgba(' + edgeMid.r + ',' + edgeMid.g + ',' + edgeMid.b + ',0.96)');
        edgeGrad.addColorStop(1, 'rgba(' + edgeEnd.r + ',' + edgeEnd.g + ',' + edgeEnd.b + ',0.98)');
        ctx.strokeStyle = edgeGrad;
      } else {
        ctx.strokeStyle = hexToRgba(mainColor, 0.92);
      }
      ctx.setLineDash([8, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hp.x, hp.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.setLineDash([]);
      var mx = (hp.x + p2.x) / 2;
      var my = (hp.y + p2.y) / 2;
      var sdx = hp.x - p2.x;
      var sdy = hp.y - p2.y;
      var sdist = Math.sqrt(sdx * sdx + sdy * sdy);
      var intimacy = rel.intimacy != null ? Math.round(rel.intimacy) : Math.max(10, 100 - Math.round(sdist * 0.22));
      var line1 = '친밀도';
      var line2 = intimacy + '%';
      ctx.font = '11px Pretendard, "Apple SD Gothic Neo", sans-serif';
      var tw1 = ctx.measureText(line1).width;
      var tw2 = ctx.measureText(line2).width;
      var heartSize = 5 + (intimacy / 100) * 5;
      var rightPad = 12 + heartSize * 2;
      var contentW = Math.max(tw1, tw2) + 20;
      var labelW = contentW + rightPad;
      var labelH = 30;
      var left = mx - labelW / 2;
      var top = my - labelH / 2;
      left = Math.max(4, Math.min(left, ctx.canvas.width - labelW - 4));
      top = Math.max(4, Math.min(top, ctx.canvas.height - labelH - 4));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fillRect(left, top, labelW, labelH);
      // Intimacy label style is unified to hovered(main) pokemon type color.
      ctx.strokeStyle = hexToRgba(mainColor, 0.65);
      ctx.lineWidth = 1;
      ctx.strokeRect(left, top, labelW, labelH);
      // Keep intimacy text fixed to main type color.
      ctx.fillStyle = hexToRgba(mainColor, 0.98);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      var tx = left + contentW / 2;
      ctx.fillText(line1, tx, top + 5);
      ctx.fillText(line2, tx, top + 16);
      drawHeartIcon(ctx, left + labelW - 8 - heartSize, top + 10, heartSize, mainColor);
      if (occupiedRects) occupiedRects.push({ x: left, y: top, w: labelW, h: labelH });
      ctx.restore();
    }
  }

  function drawHeartIcon(ctx, cx, cy, size, accentColor) {
    var s = Math.max(5, size);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy + s * 0.55);
    ctx.bezierCurveTo(cx - s * 1.1, cy - s * 0.15, cx - s * 0.95, cy - s * 1.05, cx, cy - s * 0.45);
    ctx.bezierCurveTo(cx + s * 0.95, cy - s * 1.05, cx + s * 1.1, cy - s * 0.15, cx, cy + s * 0.55);
    ctx.closePath();
    ctx.fillStyle = hexToRgba(accentColor, 0.96);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(accentColor, 0.92);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function ensureZoneDotPattern(ctx) {
    if (zoneDotPattern) return zoneDotPattern;
    var p = document.createElement('canvas');
    p.width = 12;
    p.height = 12;
    var pctx = p.getContext('2d');
    pctx.clearRect(0, 0, 12, 12);
    pctx.fillStyle = 'rgba(70, 80, 95, 0.10)';
    pctx.beginPath();
    pctx.arc(2, 2, 0.9, 0, Math.PI * 2);
    pctx.fill();
    pctx.beginPath();
    pctx.arc(8, 5, 0.8, 0, Math.PI * 2);
    pctx.fill();
    pctx.beginPath();
    pctx.arc(4, 10, 0.9, 0, Math.PI * 2);
    pctx.fill();
    zoneDotPattern = ctx.createPattern(p, 'repeat');
    return zoneDotPattern;
  }

  function updateCanvasCursorByDistance(canvas, st, mx, my) {
    var nearest = Infinity;
    if (st && st.screenPoints) {
      for (var i = 0; i < st.screenPoints.length; i++) {
        var sp = st.screenPoints[i];
        if (!sp) continue;
        var dx = mx - sp.x;
        var dy = my - sp.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < nearest) nearest = d;
      }
    }
    if (!isFinite(nearest)) {
      canvas.style.cursor = 'pointer';
      return;
    }
    var now = Date.now();
    if (nearest <= 145) {
      if (now - lastCursorPulseAt > 180) {
        cursorPulseState = !cursorPulseState;
        lastCursorPulseAt = now;
      }
      canvas.style.cursor = cursorPulseState ? 'grabbing' : 'grab';
    } else if (nearest <= 320) {
      canvas.style.cursor = 'pointer';
    } else {
      canvas.style.cursor = 'pointer';
    }
  }

  function getZonePokemonTargetOpacity(pokemonItem, hoverZoneId) {
    if (!hoverZoneId) return 0;
    var zoneIds = pokemonItem && pokemonItem.zone_ids ? pokemonItem.zone_ids : [];
    for (var i = 0; i < zoneIds.length; i++) {
      if (zoneIds[i] === hoverZoneId) return ZONE_NODE_ALPHA_MAX;
    }
    return 0;
  }

  function animateZoneInteraction(canvas, layout) {
    var st = ensureZoneInteractionState(canvas, layout);
    if (st.rafId) return;
    st.lastTs = 0;
    st.rafId = window.requestAnimationFrame(function step(ts) {
      if (!canvas.isConnected) {
        st.rafId = 0;
        return;
      }
      var dt = st.lastTs ? Math.min(64, ts - st.lastTs) : 16;
      st.lastTs = ts;
      var t = Math.min(1, dt / ZONE_FADE_DURATION_MS);
      var changed = false;
      for (var i = 0; i < layout.pokemon.length; i++) {
        var current = st.opacities[i];
        var target = getZonePokemonTargetOpacity(layout.pokemon[i], st.hoverZoneId);
        var next = current + (target - current) * t;
        if (Math.abs(target - next) < 0.01) next = target;
        if (Math.abs(next - current) > 0.001) changed = true;
        st.opacities[i] = next;
      }
      drawZoneLayout(canvas, layout);
      syncPokedexFloatingHover(canvas, st.hoverPokemonIndex);
      if (changed) {
        st.rafId = window.requestAnimationFrame(step);
      } else {
        st.rafId = 0;
      }
    });
  }

  function getHoveredZoneId(canvas, layout, clientX, clientY) {
    if (!layout || !layout.zones) return null;
    var rect = canvas.getBoundingClientRect();
    var x = clientX - rect.left;
    var y = clientY - rect.top;
    var m = getZoneLayoutMetrics(canvas, layout);
    var bestId = null;
    var bestDist = Infinity;
    for (var i = 0; i < layout.zones.length; i++) {
      var zone = layout.zones[i];
      var c = zone.center;
      if (!c) continue;
      var p = m.toScreen(c.x, c.y);
      var dx = x - p.x;
      var dy = y - p.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= m.zrScreen && dist < bestDist) {
        bestDist = dist;
        bestId = zone.id;
      }
    }
    return bestId;
  }

  function bindZoneInteractions(canvas, layout) {
    if (canvas._zoneInteractionBound) return;
    canvas._zoneInteractionBound = true;
    ensureZoneInteractionState(canvas, layout);
    canvas.addEventListener('mousemove', function (e) {
      var st = ensureZoneInteractionState(canvas, layout);
      var hoverPokemonIndex = getHoveredPokemonIndex(canvas, layout, e.clientX, e.clientY);
      var rect = canvas.getBoundingClientRect();
      st.cursorX = e.clientX - rect.left;
      st.cursorY = e.clientY - rect.top;
      canvas.style.cursor = hoverPokemonIndex >= 0 ? 'pointer' : 'default';
      var pokemonChanged = hoverPokemonIndex !== st.hoverPokemonIndex;
      st.hoverPokemonIndex = hoverPokemonIndex;
      if (hoverPokemonIndex < 0) st.soloDialogueHoverName = '';
      if (pokemonChanged) setRelationshipHoverTargets(canvas, layout, hoverPokemonIndex);
      if (!pokemonChanged && st.cursorX >= 0) {
        drawZoneLayout(canvas, layout);
        syncPokedexFloatingHover(canvas, hoverPokemonIndex);
        return;
      }
      drawZoneLayout(canvas, layout);
      syncPokedexFloatingHover(canvas, hoverPokemonIndex);
    });
    canvas.addEventListener('mouseleave', function () {
      var st = ensureZoneInteractionState(canvas, layout);
      canvas.style.cursor = 'default';
      var hadPokemon = st.hoverPokemonIndex >= 0;
      var hadCursor = st.cursorX >= 0;
      if (!hadPokemon && !hadCursor) return;
      st.hoverPokemonIndex = -1;
      st.cursorX = -1;
      st.cursorY = -1;
      st.soloDialogueHoverName = '';
      setRelationshipHoverTargets(canvas, layout, -1);
      drawZoneLayout(canvas, layout);
      syncPokedexFloatingHover(canvas, -1);
    });
  }

  function drawZoneLayout(canvas, layout) {
    var m = getZoneLayoutMetrics(canvas, layout || {});
    var ctx = m.ctx;
    var w = m.w;
    var h = m.h;
    ctx.clearRect(0, 0, w, h);
    if (w < 8 || h < 8) {
      ctx.fillStyle = CHART_TEXT;
      ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.fillText('캔버스 너비가 0입니다. 창 크기를 조절해 보세요.', 16, 24);
      return;
    }
    if (!layout || !layout.zones || !layout.pokemon) {
      ctx.fillStyle = CHART_TEXT;
      ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.fillText('zone_layout.json을 불러오지 못했습니다.', 16, 24);
      return;
    }
    var pokemonDataMap = getPokemonDataMap(cachedData);
    var mergedPokemon = mergeLayoutPokemon(layout.pokemon, pokemonDataMap);
    var typeLayout = buildTypeZoneLayoutPositions(mergedPokemon);
    for (var mi = 0; mi < mergedPokemon.length; mi++) {
      var tp = typeLayout[mergedPokemon[mi].no];
      if (tp) mergedPokemon[mi].position = { x: tp.x, y: tp.y };
    }
    applyManualPositionTweaks(mergedPokemon, layout.coordinate_space);
    var mergedLayout = {
      coordinate_space: layout.coordinate_space,
      zones: layout.zones,
      pokemon: mergedPokemon,
    };
    // Keep canvas background transparent so no centered "box" appears.
    var st = ensureZoneInteractionState(canvas, mergedLayout);
    var dotPattern = ensureZoneDotPattern(ctx);
    if (dotPattern) {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = dotPattern;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    var hoverPokemonIndex = st.hoverPokemonIndex >= 0 ? st.hoverPokemonIndex : -1;
    var relMap = buildRelationshipIndexMap(mergedPokemon, cachedRelationships);
    var relations = hoverPokemonIndex >= 0 ? dedupeRelationsByIndex(relMap[hoverPokemonIndex] || []) : [];
    var relatedMap = {};
    var ri = 0;
    for (ri = 0; ri < relations.length; ri++) relatedMap[relations[ri].index] = true;
    var toScreen = m.toScreen;
    var zrScreen = m.zrScreen;
    var cs = layout.coordinate_space || {};
    var minx = 0;
    var miny = 0;
    var maxx = typeof cs.width === 'number' ? cs.width : 1000;
    var maxy = typeof cs.height === 'number' ? cs.height : 1000;

    drawTypePixelRegions(ctx, w, h, toScreen, mergedPokemon);

    var spr = ZONE_ICON_HALF;
    var sprSize = spr * 2;
    var rawPoints = new Array(mergedPokemon.length);
    var safePad = spr + 14;
    var pi = 0;
    for (pi = 0; pi < mergedPokemon.length; pi++) {
      var pok = mergedPokemon[pi];
      var pos = pok.position;
      if (!pos || pos.x == null || pos.y == null) continue;
      var alpha = st.opacities[pi] || 0;
      var q = toScreen(pos.x, pos.y);
      rawPoints[pi] = { x: q.x, y: q.y };
    }
    var screenPoints = resolveScreenPointOverlaps(rawPoints, spr * 2 + 42, {
      minX: safePad,
      maxX: w - safePad,
      minY: safePad,
      maxY: h - safePad,
    });
    if (hoverPokemonIndex >= 0 && screenPoints[hoverPokemonIndex]) {
      st.relationAnchorPoint = { x: screenPoints[hoverPokemonIndex].x, y: screenPoints[hoverPokemonIndex].y };
      st.relationAnchorIndex = hoverPokemonIndex;
    }
    var animatedPoints = screenPoints.slice();
    var anchor = null;
    if (hoverPokemonIndex >= 0 && screenPoints[hoverPokemonIndex]) {
      anchor = screenPoints[hoverPokemonIndex];
    } else if (st.relationAnchorIndex >= 0 && screenPoints[st.relationAnchorIndex]) {
      anchor = screenPoints[st.relationAnchorIndex];
    } else if (st.relationAnchorPoint) {
      anchor = st.relationAnchorPoint;
    }
    if (anchor) {
      for (pi = 0; pi < animatedPoints.length; pi++) {
        var bp = screenPoints[pi];
        if (!bp) continue;
        if (hoverPokemonIndex >= 0 && pi === hoverPokemonIndex) continue;
        var pull = st.relationPull[pi] || 0;
        if (pull <= 0.001) continue;
        animatedPoints[pi] = {
          x: bp.x + (anchor.x - bp.x) * pull,
          y: bp.y + (anchor.y - bp.y) * pull,
        };
      }
    }
    var accentColor = '#be185d';
    if (hoverPokemonIndex >= 0 && hoverPokemonIndex < mergedPokemon.length) {
      var ht = (mergedPokemon[hoverPokemonIndex].types || [])[0];
      accentColor = TYPE_COLORS[ht] || accentColor;
    }
    var occupiedRects = [];
    var nameLabels = [];
    // Draw relationship colors first so pokemon sprites stay clearly visible on top.
    var relOverlayIndex = hoverPokemonIndex >= 0 ? hoverPokemonIndex : st.relationAnchorIndex;
    drawRelationshipOverlay(ctx, animatedPoints, relOverlayIndex, relations, accentColor, occupiedRects, mergedPokemon);
    for (pi = 0; pi < mergedPokemon.length; pi++) {
      var pok = mergedPokemon[pi];
      var pos = pok.position;
      if (!pos || pos.x == null || pos.y == null) continue;
      var alpha = st.opacities[pi] || 0;
      var q = animatedPoints[pi] || toScreen(pos.x, pos.y);
      var isRelated = hoverPokemonIndex >= 0 && (pi === hoverPokemonIndex || relatedMap[pi]);
      var renderAlpha = 0;
      if (hoverPokemonIndex >= 0) {
        if (pi === hoverPokemonIndex) {
          renderAlpha = 1;
        } else {
          renderAlpha = st.relationAlpha[pi] || 0;
        }
      } else if (st.cursorX >= 0 && st.cursorY >= 0) {
        var pdx = q.x - st.cursorX;
        var pdy = q.y - st.cursorY;
        var pd = Math.sqrt(pdx * pdx + pdy * pdy);
        var near = 1 - pd / 260;
        if (near < 0) near = 0;
        renderAlpha = near * near;
      } else {
        renderAlpha = st.relationAlpha[pi] || 0;
      }
      var types = pok.types || [];
      var fill = TYPE_COLORS[types[0]] || '#94a3b8';
      var fn = dexNoToSpriteFilename(pok.no);
      var spriteImg = fn ? getTsneSpriteImage(fn) : null;
      ctx.globalAlpha = renderAlpha;
      ctx.save();
      ctx.beginPath();
      ctx.arc(q.x, q.y, spr, 0, Math.PI * 2);
      ctx.clip();
      if (spriteImg) {
        try {
          ctx.drawImage(spriteImg, q.x - spr, q.y - spr, sprSize, sprSize);
        } catch (e1) {
          ctx.fillStyle = fill;
          ctx.fillRect(q.x - spr, q.y - spr, sprSize, sprSize);
        }
      } else {
        ctx.fillStyle = fill;
        ctx.fillRect(q.x - spr, q.y - spr, sprSize, sprSize);
        if (fn) queueTsneSpriteLoad(fn, canvas);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      if (isRelated) {
        ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
        var nW = ctx.measureText(pok.name).width;
        var nr = placeLabelRect(
          { x: q.x - nW / 2 - 2, y: q.y + spr + 6, w: nW + 4, h: 14 },
          occupiedRects,
          w,
          h,
        );
        nameLabels.push({ text: pok.name, x: nr.x + 2, y: nr.y + 1 });
      }
    }
    if (hoverPokemonIndex >= 0 && cachedDialogue) {
      var sceneMap = buildDialogueIndex(cachedDialogue);
      var soloMap = buildSoloDialogueIndex(cachedDialogue);
      var mainName = mergedPokemon[hoverPokemonIndex] ? mergedPokemon[hoverPokemonIndex].name : '';
      var subLineMap = sceneMap[mainName] || null;
      var drewSceneDialogue = false;
      if (subLineMap) {
        var seenLines = {};
        for (ri = 0; ri < relations.length; ri++) {
          var rel = relations[ri];
          var subPok = mergedPokemon[rel.index];
          if (!subPok) continue;
          var line = subLineMap[subPok.name];
          if (!line) continue;
          if (seenLines[line]) continue;
          seenLines[line] = true;
      var rp = animatedPoints[rel.index];
          if (!rp) continue;
          drawDialogueBubble(ctx, rp.x, rp.y, line, occupiedRects);
          drewSceneDialogue = true;
        }
      }
      if (!drewSceneDialogue && soloMap[mainName] && soloMap[mainName].length) {
        var hpSolo = animatedPoints[hoverPokemonIndex];
        if (hpSolo) {
          if (st.soloDialogueHoverName !== mainName) {
            st.soloDialogueHoverName = mainName;
            st.soloDialogueByName[mainName] = Math.floor(Math.random() * soloMap[mainName].length);
          }
          var pick = st.soloDialogueByName[mainName];
          if (pick == null || pick < 0 || pick >= soloMap[mainName].length) pick = 0;
          drawDialogueBubble(ctx, hpSolo.x, hpSolo.y, soloMap[mainName][pick], occupiedRects);
        }
      }
    }
    for (pi = 0; pi < nameLabels.length; pi++) {
      ctx.fillStyle = '#e8eef7';
      ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(nameLabels[pi].text, nameLabels[pi].x, nameLabels[pi].y);
    }
    st.screenPoints = animatedPoints;
    canvas._tsneLastDraw = {
      pokemon: mergedPokemon,
      Y: mergedPokemon.map(function (p) {
        var pos = p.position || { x: 500, y: 500 };
        return [pos.x, pos.y];
      }),
      hoverIndex: -1,
    };
    canvas._tsne = {
      pokemon: mergedPokemon,
      Y: canvas._tsneLastDraw.Y,
      screenPoints: animatedPoints,
      t: {
        minx: minx,
        maxx: maxx,
        miny: miny,
        maxy: maxy,
        pad: 28,
        innerW: w - 56,
        innerH: h - 56,
      },
    };
    var fpEl = document.getElementById('pokedexFloating');
    if (fpEl && !fpEl.hidden && fpEl.dataset.anchorCanvas === canvas.id) {
      var aix = parseInt(fpEl.dataset.anchorIndex, 10);
      if (!isNaN(aix)) positionPokedexFloatingPanel(canvas, aix);
    }
    bindZoneInteractions(canvas, mergedLayout);
    bindTsneInteractions(canvas);
  }

  function drawVerticalBars(canvas, labels, values, barColors) {
    var o = setupCanvas(canvas);
    var ctx = o.ctx;
    var w = o.w;
    var h = o.h;
    var pad = { l: 36, r: 12, t: 12, b: 56 };
    var innerW = w - pad.l - pad.r;
    var innerH = h - pad.t - pad.b;
    var maxV = Math.max.apply(null, values.concat([1]));
    var n = labels.length;
    var gap = 8;
    var barW = (innerW - gap * (n - 1)) / n;

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = CHART_GRID;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + innerH);
    ctx.lineTo(pad.l + innerW, pad.t + innerH);
    ctx.stroke();

    for (var i = 0; i < n; i++) {
      var v = values[i];
      var bh = (v / maxV) * innerH;
      var x = pad.l + i * (barW + gap);
      var y = pad.t + innerH - bh;
      ctx.fillStyle = barColors[i] || '#94a3b8';
      ctx.fillRect(x, y, barW, bh);
      ctx.fillStyle = CHART_TEXT;
      ctx.font = '11px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(v), x + barW / 2, y - 4);
      ctx.save();
      ctx.translate(x + barW / 2, pad.t + innerH + 14);
      ctx.rotate(-Math.PI / 6);
      ctx.fillText(labels[i], 0, 0);
      ctx.restore();
    }
  }

  function drawHorizontalBars(canvas, labels, values, barColor) {
    var o = setupCanvas(canvas);
    var ctx = o.ctx;
    var w = o.w;
    var h = o.h;
    var n = labels.length;
    var rowH = Math.min(28, (h - 24) / n);
    var padL = 100;
    var padR = 40;
    var maxV = Math.max.apply(null, values.concat([1]));

    ctx.clearRect(0, 0, w, h);
    for (var i = 0; i < n; i++) {
      var y = 12 + i * rowH;
      ctx.fillStyle = CHART_TEXT;
      ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      var label = labels[i];
      if (label.length > 12) label = label.slice(0, 11) + '…';
      ctx.fillText(label, padL - 8, y + rowH / 2);

      var barLen = ((w - padL - padR) * values[i]) / maxV;
      ctx.fillStyle = 'rgba(110, 231, 183, 0.35)';
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1;
      ctx.fillRect(padL, y + 4, barLen, rowH - 10);
      ctx.strokeRect(padL, y + 4, barLen, rowH - 10);

      ctx.fillStyle = CHART_TEXT;
      ctx.textAlign = 'left';
      ctx.fillText(String(values[i]), padL + barLen + 6, y + rowH / 2);
    }
  }

  function drawDoughnut(canvas, labels, values, segColors) {
    var o = setupCanvas(canvas);
    var ctx = o.ctx;
    var w = o.w;
    var h = o.h;
    var cx = w / 2;
    var cy = h * 0.38;
    var r = Math.min(w, h) * 0.28;
    var innerR = r * 0.55;
    var total = values.reduce(function (a, b) {
      return a + b;
    }, 0);
    if (total <= 0) total = 1;

    ctx.clearRect(0, 0, w, h);
    var start = -Math.PI / 2;
    for (var i = 0; i < values.length; i++) {
      var angle = (values[i] / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, start + angle);
      ctx.arc(cx, cy, innerR, start + angle, start, true);
      ctx.closePath();
      ctx.fillStyle = segColors[i % segColors.length];
      ctx.fill();
      ctx.strokeStyle = '#1a2332';
      ctx.lineWidth = 2;
      ctx.stroke();
      start += angle;
    }

    ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
    ctx.textAlign = 'left';
    var ly = cy + r + 28;
    var lx = 16;
    for (var j = 0; j < labels.length; j++) {
      ctx.fillStyle = segColors[j % segColors.length];
      ctx.fillRect(lx, ly - 8, 10, 10);
      ctx.fillStyle = '#e8eef7';
      ctx.fillText(labels[j] + ' (' + values[j] + ')', lx + 16, ly);
      ly += 22;
    }
  }

  function drawActiveBars(canvas, labels, values, fill, stroke) {
    var o = setupCanvas(canvas);
    var ctx = o.ctx;
    var w = o.w;
    var h = o.h;
    var pad = { l: 36, r: 12, t: 12, b: 40 };
    var innerW = w - pad.l - pad.r;
    var innerH = h - pad.t - pad.b;
    var maxV = Math.max.apply(null, values.concat([1]));
    var n = labels.length;
    var gap = 12;
    var barW = (innerW - gap * (n - 1)) / n;

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = CHART_GRID;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + innerH);
    ctx.lineTo(pad.l + innerW, pad.t + innerH);
    ctx.stroke();

    for (var i = 0; i < n; i++) {
      var v = values[i];
      var bh = (v / maxV) * innerH;
      var x = pad.l + i * (barW + gap);
      var y = pad.t + innerH - bh;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.fillRect(x, y, barW, bh);
      ctx.strokeRect(x, y, barW, bh);
      ctx.fillStyle = CHART_TEXT;
      ctx.font = '11px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(v), x + barW / 2, y - 4);
      ctx.fillText(labels[i], x + barW / 2, pad.t + innerH + 18);
    }
  }

  function flatTypes(pokemon) {
    var out = [];
    for (var i = 0; i < pokemon.length; i++) {
      var t = pokemon[i].types;
      if (!t) continue;
      for (var j = 0; j < t.length; j++) out.push(t[j]);
    }
    return out;
  }

  function flatSpecialty(pokemon) {
    var out = [];
    for (var i = 0; i < pokemon.length; i++) {
      var s = pokemon[i].specialty;
      if (!s) continue;
      for (var j = 0; j < s.length; j++) out.push(s[j]);
    }
    return out;
  }

  function sortedKeys(obj) {
    var k = [];
    for (var x in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, x)) {
        k.push(x);
      }
    }
    k.sort();
    return k;
  }

  function buildVocab(pokemon) {
    var buckets = {
      type: {},
      specialty: {},
      acquisition: {},
      active: {},
      weather: {},
      env: {},
      like: {},
      habitatName: {},
      habitatType: {},
    };
    for (var i = 0; i < pokemon.length; i++) {
      var p = pokemon[i];
      var t = 0;
      var types = p.types || [];
      for (t = 0; t < types.length; t++) {
        buckets.type[types[t]] = true;
      }
      var specs = p.specialty || [];
      for (t = 0; t < specs.length; t++) {
        buckets.specialty[specs[t]] = true;
      }
      if (p.acquisition) buckets.acquisition[p.acquisition] = true;
      var act = p.active_time || [];
      for (t = 0; t < act.length; t++) {
        buckets.active[act[t]] = true;
      }
      var wx = p.weather || [];
      for (t = 0; t < wx.length; t++) {
        buckets.weather[wx[t]] = true;
      }
      var pe = p.preferred_environment || [];
      for (t = 0; t < pe.length; t++) {
        buckets.env[pe[t]] = true;
      }
      var lk = p.likes || [];
      for (t = 0; t < lk.length; t++) {
        buckets.like[lk[t]] = true;
      }
      var hab = p.habitat || [];
      for (t = 0; t < hab.length; t++) {
        if (hab[t].name) buckets.habitatName[hab[t].name] = true;
        if (hab[t].type) buckets.habitatType[hab[t].type] = true;
      }
    }
    return {
      typeKeys: sortedKeys(buckets.type),
      specialtyKeys: sortedKeys(buckets.specialty),
      acquisitionKeys: sortedKeys(buckets.acquisition),
      activeKeys: sortedKeys(buckets.active),
      weatherKeys: sortedKeys(buckets.weather),
      envKeys: sortedKeys(buckets.env),
      likeKeys: sortedKeys(buckets.like),
      habitatNameKeys: sortedKeys(buckets.habitatName),
      habitatTypeKeys: sortedKeys(buckets.habitatType),
    };
  }

  function multiHot(keys, values) {
    var row = [];
    var vi = 0;
    for (vi = 0; vi < keys.length; vi++) {
      var hit = 0;
      if (values) {
        for (var j = 0; j < values.length; j++) {
          if (values[j] === keys[vi]) {
            hit = 1;
            break;
          }
        }
      }
      row.push(hit);
    }
    return row;
  }

  function oneHot(keys, value) {
    var row = [];
    var vi = 0;
    for (vi = 0; vi < keys.length; vi++) {
      row.push(value && value === keys[vi] ? 1 : 0);
    }
    return row;
  }

  function habitatVectors(p, vocab) {
    var hn = multiHot(
      vocab.habitatNameKeys,
      (p.habitat || []).map(function (h) {
        return h.name;
      }),
    );
    var ht = multiHot(
      vocab.habitatTypeKeys,
      (p.habitat || []).map(function (h) {
        return h.type;
      }),
    );
    return hn.concat(ht);
  }

  function pokemonFeatureRow(p, vocab) {
    var row = [];
    row = row.concat(multiHot(vocab.typeKeys, p.types || []));
    row = row.concat(multiHot(vocab.specialtyKeys, p.specialty || []));
    row = row.concat(oneHot(vocab.acquisitionKeys, p.acquisition || null));
    row = row.concat(multiHot(vocab.activeKeys, p.active_time || []));
    row = row.concat(multiHot(vocab.weatherKeys, p.weather || []));
    row = row.concat(multiHot(vocab.envKeys, p.preferred_environment || []));
    row = row.concat(multiHot(vocab.likeKeys, p.likes || []));
    row = row.concat(habitatVectors(p, vocab));
    return row;
  }

  function buildFeatureMatrix(pokemon) {
    var vocab = buildVocab(pokemon);
    var X = [];
    for (var i = 0; i < pokemon.length; i++) {
      X.push(pokemonFeatureRow(pokemon[i], vocab));
    }
    return { X: X, vocab: vocab };
  }

  function runTsneEmbedding(X, n) {
    if (typeof tsnejs === 'undefined' || !tsnejs.tSNE) {
      return null;
    }
    var perplexity = Math.max(2, Math.min(8, Math.floor(Math.max(1, n - 1) / 2)));
    var tsne = new tsnejs.tSNE({
      dim: 2,
      perplexity: perplexity,
      epsilon: n <= 20 ? 120 : 10,
    });
    tsne.initDataRaw(X);
    var s = 0;
    for (s = 0; s < TSNE_STEPS; s++) {
      tsne.step();
    }
    return tsne.getSolution();
  }

  function tsneCacheKey(pokemon) {
    return pokemon
      .map(function (p) {
        return p.no + ':' + p.name;
      })
      .join('|');
  }

  function getLayoutPokemonMap(zoneLayout) {
    var map = {};
    if (!zoneLayout || !zoneLayout.pokemon) return map;
    for (var i = 0; i < zoneLayout.pokemon.length; i++) {
      var p = zoneLayout.pokemon[i];
      if (p && p.no) map[p.no] = p;
    }
    return map;
  }

  function getZoneCenterMap(zoneLayout) {
    var map = {};
    if (!zoneLayout || !zoneLayout.zones) return map;
    for (var i = 0; i < zoneLayout.zones.length; i++) {
      var z = zoneLayout.zones[i];
      if (z && z.id && z.center) map[z.id] = z.center;
    }
    return map;
  }

  function getPokemonDataMap(data) {
    var map = {};
    if (!data || !data.pokemon) return map;
    for (var i = 0; i < data.pokemon.length; i++) {
      var p = data.pokemon[i];
      if (p && p.no) map[p.no] = p;
    }
    return map;
  }

  function mergeLayoutPokemon(layoutPokemon, pokemonDataMap) {
    var merged = [];
    if (!layoutPokemon) return merged;
    for (var i = 0; i < layoutPokemon.length; i++) {
      var lp = layoutPokemon[i] || {};
      var base = (lp.no && pokemonDataMap[lp.no]) || {};
      var item = {};
      var k;
      for (k in base) {
        if (Object.prototype.hasOwnProperty.call(base, k)) item[k] = base[k];
      }
      for (k in lp) {
        if (Object.prototype.hasOwnProperty.call(lp, k)) item[k] = lp[k];
      }
      merged.push(item);
    }
    return merged;
  }

  function relationshipCacheKey(pokemon, relData) {
    var pKey = pokemon
      .map(function (p) {
        return p.no;
      })
      .join('|');
    var rLen = relData && relData.relationships ? relData.relationships.length : 0;
    return pKey + '::' + rLen;
  }

  function buildRelationshipEdges(pokemon, relData) {
    var edges = [];
    if (!relData || !relData.relationships) return edges;
    var indexByNo = {};
    for (var i = 0; i < pokemon.length; i++) {
      indexByNo[pokemon[i].no] = i;
    }
    for (var r = 0; r < relData.relationships.length; r++) {
      var rel = relData.relationships[r];
      var pairNo = rel && rel.pair_no ? rel.pair_no : [];
      if (!pairNo || pairNo.length < 2) continue;
      var a = indexByNo[pairNo[0]];
      var b = indexByNo[pairNo[1]];
      if (a == null || b == null || a === b) continue;
      var reasons = rel.reasons || {};
      var score = 0;
      var k;
      for (k in reasons) {
        if (!Object.prototype.hasOwnProperty.call(reasons, k)) continue;
        var arr = reasons[k];
        if (arr && arr.length) score += arr.length;
      }
      edges.push({
        a: a,
        b: b,
        weight: Math.max(1, score + 1),
      });
    }
    return edges;
  }

  function buildRelationshipLayoutMap(pokemon, relData) {
    if (!pokemon || !pokemon.length || !relData || !relData.relationships) return null;
    var key = relationshipCacheKey(pokemon, relData);
    if (relationshipLayoutCache.key === key && relationshipLayoutCache.map) {
      return relationshipLayoutCache.map;
    }
    var n = pokemon.length;
    var pos = new Array(n);
    var vel = new Array(n);
    for (var i = 0; i < n; i++) {
      var p0 = pokemon[i].position || { x: 500, y: 500 };
      pos[i] = { x: p0.x, y: p0.y };
      vel[i] = { x: 0, y: 0 };
    }
    var edges = buildRelationshipEdges(pokemon, relData);
    if (!edges.length) return null;
    var iter = 220;
    var centerX = 500;
    var centerY = 500;
    var kRep = 18000;
    var kSpring = 0.004;
    var damping = 0.86;
    for (var t = 0; t < iter; t++) {
      for (i = 0; i < n; i++) {
        for (var j = i + 1; j < n; j++) {
          var dx = pos[j].x - pos[i].x;
          var dy = pos[j].y - pos[i].y;
          var d2 = dx * dx + dy * dy + 0.001;
          var d = Math.sqrt(d2);
          var f = kRep / d2;
          var fx = (dx / d) * f;
          var fy = (dy / d) * f;
          vel[i].x -= fx;
          vel[i].y -= fy;
          vel[j].x += fx;
          vel[j].y += fy;
        }
      }
      for (var e = 0; e < edges.length; e++) {
        var ed = edges[e];
        var a = ed.a;
        var b = ed.b;
        dx = pos[b].x - pos[a].x;
        dy = pos[b].y - pos[a].y;
        d = Math.sqrt(dx * dx + dy * dy) || 1;
        var target = Math.max(70, 190 - ed.weight * 8);
        var sf = (d - target) * kSpring;
        fx = (dx / d) * sf;
        fy = (dy / d) * sf;
        vel[a].x += fx;
        vel[a].y += fy;
        vel[b].x -= fx;
        vel[b].y -= fy;
      }
      for (i = 0; i < n; i++) {
        vel[i].x += (centerX - pos[i].x) * 0.0011;
        vel[i].y += (centerY - pos[i].y) * 0.0011;
        vel[i].x *= damping;
        vel[i].y *= damping;
        pos[i].x += vel[i].x;
        pos[i].y += vel[i].y;
      }
    }
    var minx = Infinity;
    var maxx = -Infinity;
    var miny = Infinity;
    var maxy = -Infinity;
    for (i = 0; i < n; i++) {
      minx = Math.min(minx, pos[i].x);
      maxx = Math.max(maxx, pos[i].x);
      miny = Math.min(miny, pos[i].y);
      maxy = Math.max(maxy, pos[i].y);
    }
    var rw = maxx - minx || 1;
    var rh = maxy - miny || 1;
    var out = {};
    for (i = 0; i < n; i++) {
      out[pokemon[i].no] = {
        x: 110 + ((pos[i].x - minx) / rw) * 780,
        y: 110 + ((pos[i].y - miny) / rh) * 780,
      };
    }
    relationshipLayoutCache = { key: key, map: out };
    return out;
  }

  function getFixedZoneSolution(pokemon, zoneLayout) {
    if (!zoneLayout) return null;
    var layoutPokemonMap = getLayoutPokemonMap(zoneLayout);
    var zoneCenterMap = getZoneCenterMap(zoneLayout);
    var Y = [];
    for (var i = 0; i < pokemon.length; i++) {
      var p = pokemon[i];
      var lp = layoutPokemonMap[p.no];
      if (lp && lp.position && lp.position.x != null && lp.position.y != null) {
        Y.push([lp.position.x, lp.position.y]);
        continue;
      }
      var zoneIds = lp && lp.zone_ids ? lp.zone_ids : [];
      var sx = 0;
      var sy = 0;
      var count = 0;
      for (var j = 0; j < zoneIds.length; j++) {
        var c = zoneCenterMap[zoneIds[j]];
        if (!c) continue;
        sx += c.x;
        sy += c.y;
        count += 1;
      }
      if (count > 0) {
        Y.push([sx / count, sy / count]);
      } else {
        Y.push([500, 500]);
      }
    }
    return Y;
  }

  function getTsneSolution(pokemon) {
    var key = tsneCacheKey(pokemon);
    if (tsneSolutionCache.key === key && tsneSolutionCache.solution) {
      return tsneSolutionCache.solution;
    }
    var fixedY = getFixedZoneSolution(pokemon, cachedZoneLayout);
    if (fixedY) {
      tsneSolutionCache = { key: key, solution: fixedY };
      return fixedY;
    }
    var built = buildFeatureMatrix(pokemon);
    var Y = runTsneEmbedding(built.X, pokemon.length);
    if (Y) {
      tsneSolutionCache = { key: key, solution: Y };
    }
    return Y;
  }

  function escapeHtml(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function joinListOrDash(arr) {
    if (!arr || !arr.length) return '—';
    return arr.join(', ');
  }

  function formatRelatedPokemonList(rp) {
    if (!rp || !rp.length) return '—';
    var first = rp[0];
    if (typeof first === 'string') return rp.join(', ');
    var parts = [];
    for (var i = 0; i < rp.length; i++) {
      var x = rp[i];
      var line = x.name || '';
      if (x.no) line += ' ' + x.no;
      parts.push(line);
    }
    return parts.join(', ');
  }

  function formatHabitatDetail(hab) {
    if (!hab || !hab.length) return '—';
    var parts = [];
    for (var h = 0; h < hab.length; h++) {
      var x = hab[h];
      var s = x.name || '';
      if (x.type) s += ' (' + x.type + ')';
      if (x.limited) s += ' — ' + x.limited;
      parts.push(s);
    }
    return parts.join(' · ');
  }

  function formatTsneDetailHtml(p) {
    var html =
      '<div class="tsne-detail-head"><span class="tsne-detail-name">' +
      escapeHtml(p.name) +
      '</span><span class="tsne-detail-no">' +
      escapeHtml(p.no) +
      '</span></div><dl>';
    var rows = [];
    if (p.description) {
      rows.push(['도감 설명', p.description]);
    }
    rows.push(
      ['타입', joinListOrDash(p.types)],
      ['전문', joinListOrDash(p.specialty)],
      ['습득', p.acquisition || '—'],
      ['활동', joinListOrDash(p.active_time) || '정보 없음'],
      ['날씨', joinListOrDash(p.weather) || '—'],
      ['선호 환경', joinListOrDash(p.preferred_environment)],
      ['좋아하는 것', joinListOrDash(p.likes) || '—'],
      ['서식지', formatHabitatDetail(p.habitat)],
      ['관련 포켓몬', formatRelatedPokemonList(p.related_pokemon)],
    );
    if (p.note) {
      rows.push(['비고', p.note]);
    }
    for (var r = 0; r < rows.length; r++) {
      html +=
        '<dt>' +
        escapeHtml(rows[r][0]) +
        '</dt><dd>' +
        escapeHtml(rows[r][1]) +
        '</dd>';
    }
    html += '</dl>';
    return '<div class="tsne-detail">' + html + '</div>';
  }

  function formatPokedexFloatingHtml(p) {
    function cell(label, value) {
      return (
        '<div class="pokedex-floating-cell">' +
        '<div class="pokedex-floating-label">' +
        escapeHtml(label) +
        '</div>' +
        '<div class="pokedex-floating-line"></div>' +
        '<div class="pokedex-floating-value">' +
        escapeHtml(value || '—') +
        '</div>' +
        '</div>'
      );
    }
    var typeStr = joinListOrDash(p.types) || '—';
    var actStr = joinListOrDash(p.active_time) || '—';
    var envStr = joinListOrDash(p.preferred_environment) || '—';
    var likesStr = joinListOrDash(p.likes) || '—';
    return (
      '<div class="pokedex-floating-head">' +
      '<span class="pokedex-floating-name">' +
      escapeHtml(p.name || '') +
      '</span> ' +
      '<span class="pokedex-floating-no">' +
      escapeHtml(p.no || '') +
      '</span>' +
      '</div>' +
      '<div class="pokedex-floating-body">' +
      '<div class="pokedex-floating-grid">' +
      cell('타입', typeStr) +
      cell('활동', actStr) +
      cell('선호 환경', envStr) +
      '</div>' +
      '<div class="pokedex-floating-likes">' +
      '<div class="pokedex-floating-label">좋아하는 것</div>' +
      '<div class="pokedex-floating-line pokedex-floating-line--full"></div>' +
      '<div class="pokedex-floating-value">' +
      escapeHtml(likesStr) +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  function hideTsneModalDialogOnly() {
    var modal = document.getElementById('tsneModal');
    if (modal) {
      modal.classList.remove('is-open');
      modal.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('modal-open');
  }

  function hidePokedexFloating() {
    var panel = document.getElementById('pokedexFloating');
    if (!panel) return;
    var ac = panel.dataset.anchorCanvas;
    if (ac) {
      var cv = document.getElementById(ac);
      if (cv) cv._pokedexHoverIx = -1;
    }
    panel.hidden = true;
    panel.setAttribute('aria-hidden', 'true');
    delete panel.dataset.anchorCanvas;
    delete panel.dataset.anchorIndex;
  }

  /** 관계선·연결 포켓몬을 포함한 화면 좌표 AABB (캔버스 내부 px 기준). */
  function getRelationshipClusterBoundsScreen(canvas, ix) {
    var st = canvas._tsne;
    if (!st || !st.screenPoints || !st.pokemon) return null;
    var sp = st.screenPoints;
    var pokemon = st.pokemon;
    if (ix < 0 || ix >= pokemon.length || !sp[ix]) return null;
    var pad = ZONE_ICON_HALF + 28;
    var relMap = buildRelationshipIndexMap(pokemon, cachedRelationships);
    var rels = dedupeRelationsByIndex(relMap[ix] || []);
    var minX = sp[ix].x;
    var maxX = sp[ix].x;
    var minY = sp[ix].y;
    var maxY = sp[ix].y;
    var i;
    for (i = 0; i < rels.length; i++) {
      var j = rels[i].index;
      if (j < 0 || j >= sp.length || !sp[j]) continue;
      minX = Math.min(minX, sp[j].x);
      maxX = Math.max(maxX, sp[j].x);
      minY = Math.min(minY, sp[j].y);
      maxY = Math.max(maxY, sp[j].y);
    }
    return {
      minX: minX - pad,
      maxX: maxX + pad,
      minY: minY - pad,
      maxY: maxY + pad,
    };
  }

  /** POKEDEX_PANEL_ANCHOR_BY_NAME 에 해당할 때만 뷰포트 좌표 반환, 아니면 null. */
  function getManualPokedexPanelPosition(canvas, ix, pw, ph) {
    var st = canvas._tsne;
    if (!st || !st.pokemon || !st.screenPoints) return null;
    var p = st.pokemon[ix];
    var sp = st.screenPoints[ix];
    if (!p || !sp) return null;
    var spec = POKEDEX_PANEL_ANCHOR_BY_NAME[p.name];
    if (!spec) return null;
    var canvasRect = canvas.getBoundingClientRect();
    var spr = ZONE_ICON_HALF;
    var gap = 14;
    var cx = canvasRect.left + sp.x;
    var cy = canvasRect.top + sp.y;
    var m = 8;
    var W = window.innerWidth;
    var H = window.innerHeight;
    var extraDown = spec.extraDown || 0;
    var extraUp = spec.extraUp || 0;
    var left = 0;
    var top = 0;
    var mode = spec.mode;
    if (mode === 'right') {
      left = cx + spr + gap;
      top = cy - ph / 2 + extraDown - extraUp;
    } else if (mode === 'above') {
      left = cx - pw / 2;
      top = cy - spr - gap - ph - extraUp;
    } else if (mode === 'below') {
      left = cx - pw / 2;
      top = cy + spr + gap + extraDown;
    } else if (mode === 'belowLeft') {
      left = cx - pw - spr - gap;
      top = cy + spr + gap + extraDown - extraUp;
    } else {
      return null;
    }
    left = Math.max(m, Math.min(left, W - pw - m));
    top = Math.max(m, Math.min(top, H - ph - m));
    return { left: left, top: top };
  }

  /** 클러스터 밖 네 방향 후보 중, 뷰포트에 잘 들어가고 겹침이 적은 위치 선택. */
  function pickBestPokedexPanelViewport(canvas, ix, pw, ph) {
    var canvasRect = canvas.getBoundingClientRect();
    var bbox = getRelationshipClusterBoundsScreen(canvas, ix);
    var st = canvas._tsne;
    var sp = st && st.screenPoints;
    var gap = 14;
    var m = 8;
    var W = window.innerWidth;
    var H = window.innerHeight;
    var vxMin;
    var vxMax;
    var vyMin;
    var vyMax;
    if (bbox) {
      vxMin = canvasRect.left + bbox.minX;
      vxMax = canvasRect.left + bbox.maxX;
      vyMin = canvasRect.top + bbox.minY;
      vyMax = canvasRect.top + bbox.maxY;
    } else if (sp && sp[ix]) {
      var pad = ZONE_ICON_HALF + 10;
      vxMin = canvasRect.left + sp[ix].x - pad;
      vxMax = canvasRect.left + sp[ix].x + pad;
      vyMin = canvasRect.top + sp[ix].y - pad;
      vyMax = canvasRect.top + sp[ix].y + pad;
    } else {
      return { left: m, top: m };
    }
    var midX = (vxMin + vxMax) / 2;
    var midY = (vyMin + vyMax) / 2;
    var spaceLeft = Math.max(0, vxMin - m);
    var spaceRight = Math.max(0, W - m - vxMax);
    var spaceAbove = Math.max(0, vyMin - m);
    var spaceBelow = Math.max(0, H - m - vyMax);
    var cands = [
      { left: vxMax + gap, top: midY - ph / 2, room: spaceRight, id: 'right' },
      { left: vxMin - gap - pw, top: midY - ph / 2, room: spaceLeft, id: 'left' },
      { left: midX - pw / 2, top: vyMax + gap, room: spaceBelow, id: 'below' },
      { left: midX - pw / 2, top: vyMin - gap - ph, room: spaceAbove, id: 'above' },
    ];

    function overlapCluster(l, t) {
      var L = Math.max(l, vxMin);
      var T = Math.max(t, vyMin);
      var R = Math.min(l + pw, vxMax);
      var B = Math.min(t + ph, vyMax);
      return Math.max(0, R - L) * Math.max(0, B - T);
    }

    function visibleArea(l, t) {
      var L = Math.max(l, m);
      var T = Math.max(t, m);
      var R = Math.min(l + pw, W - m);
      var B = Math.min(t + ph, H - m);
      return Math.max(0, R - L) * Math.max(0, B - T);
    }

    function fullyInside(l, t) {
      return l >= m && t >= m && l + pw <= W - m && t + ph <= H - m;
    }

    var best = null;
    var bestKey = -Infinity;
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      var ov = overlapCluster(c.left, c.top);
      var vis = visibleArea(c.left, c.top);
      var inside = fullyInside(c.left, c.top);
      var key =
        (ov === 0 ? 1e12 : -ov) +
        (inside ? 5e11 : 0) +
        vis +
        c.room * 0.01;
      if (key > bestKey) {
        bestKey = key;
        best = c;
      }
    }
    if (!best) best = cands[0];
    var left = Math.max(m, Math.min(best.left, W - pw - m));
    var top = Math.max(m, Math.min(best.top, H - ph - m));
    return { left: left, top: top };
  }

  function resolvePokedexPanelPosition(canvas, ix, pw, ph) {
    var manual = getManualPokedexPanelPosition(canvas, ix, pw, ph);
    if (manual) return manual;
    return pickBestPokedexPanelViewport(canvas, ix, pw, ph);
  }

  function positionPokedexFloatingPanel(canvas, ix) {
    var panel = document.getElementById('pokedexFloating');
    if (!panel || panel.hidden) return;
    var place = function () {
      var pr = panel.getBoundingClientRect();
      var pw = pr.width || 300;
      var ph = pr.height || 180;
      var pos = resolvePokedexPanelPosition(canvas, ix, pw, ph);
      panel.style.left = Math.round(pos.left) + 'px';
      panel.style.top = Math.round(pos.top) + 'px';
    };
    place();
    requestAnimationFrame(place);
  }

  /** chartZones: 호버와 도감 패널만 동기화 (관계도 draw 경로는 그대로). */
  function syncPokedexFloatingHover(canvas, hoverIx) {
    if (canvas.id !== 'chartZones') return;
    var prev = canvas._pokedexHoverIx;
    if (hoverIx === prev) return;
    canvas._pokedexHoverIx = hoverIx;
    if (hoverIx < 0) {
      hidePokedexFloating();
      return;
    }
    var st = canvas._tsne;
    if (!st || !st.pokemon) return;
    showPokedexFloating(canvas, st.pokemon, hoverIx);
  }

  function showPokedexFloating(canvas, pokemon, ix) {
    if (ix < 0 || !pokemon || ix >= pokemon.length) return;
    var inner = document.getElementById('pokedexFloatingInner');
    var panel = document.getElementById('pokedexFloating');
    if (!inner || !panel) return;
    hideTsneModalDialogOnly();
    var p = pokemon[ix];
    var mainType = (p.types || [])[0];
    var accent = TYPE_COLORS[mainType] || '#7354a6';
    inner.innerHTML = formatPokedexFloatingHtml(p);
    panel.style.setProperty('--poke-accent', accent);
    panel.hidden = false;
    panel.setAttribute('aria-hidden', 'false');
    panel.dataset.anchorCanvas = canvas.id;
    panel.dataset.anchorIndex = String(ix);
    positionPokedexFloatingPanel(canvas, ix);
  }

  function initPokedexFloating() {
    var panel = document.getElementById('pokedexFloating');
    if (!panel || panel._pokedexFloatingBound) return;
    panel._pokedexFloatingBound = true;
    var closers = panel.querySelectorAll('[data-pokedex-close]');
    var i;
    for (i = 0; i < closers.length; i++) {
      closers[i].addEventListener('click', function (e) {
        e.preventDefault();
        hidePokedexFloating();
      });
    }
    if (!window._pokedexFloatingResizeBound) {
      window._pokedexFloatingResizeBound = true;
      window.addEventListener('resize', function () {
        var fp = document.getElementById('pokedexFloating');
        if (!fp || fp.hidden) return;
        var cid = fp.dataset.anchorCanvas;
        var six = parseInt(fp.dataset.anchorIndex, 10);
        if (!cid || isNaN(six)) return;
        var cv = document.getElementById(cid);
        if (cv) positionPokedexFloatingPanel(cv, six);
      });
    }
  }

  function hideTsneModalUi() {
    hidePokedexFloating();
    hideTsneModalDialogOnly();
  }

  function closeTsneModal() {
    hideTsneModalUi();
    var canvas = document.getElementById('chartZones') || document.getElementById('chartTsne');
    if (canvas && canvas._tsne) {
      if (canvas.id === 'chartZones' && cachedZoneLayout) {
        drawZoneLayout(canvas, cachedZoneLayout);
      } else {
        var st = canvas._tsne;
        drawTsneScatter(canvas, st.pokemon, st.Y, -1);
      }
    }
  }

  function openTsneModal(canvas, pokemon, ix) {
    if (ix < 0 || !pokemon || ix >= pokemon.length) return;
    hidePokedexFloating();
    var inner = document.getElementById('tsneDetailInner');
    var modal = document.getElementById('tsneModal');
    if (!inner || !modal) return;
    inner.innerHTML = formatTsneDetailHtml(pokemon[ix]);
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    var st = canvas._tsne;
    if (st) {
      drawTsneScatter(canvas, st.pokemon, st.Y, ix);
    }
  }

  function initTsneModal() {
    var modal = document.getElementById('tsneModal');
    if (!modal || modal._tsneModalBound) return;
    modal._tsneModalBound = true;
    initPokedexFloating();
    var closers = modal.querySelectorAll('[data-tsne-close]');
    for (var i = 0; i < closers.length; i++) {
      closers[i].addEventListener('click', function (e) {
        e.preventDefault();
        closeTsneModal();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var fp = document.getElementById('pokedexFloating');
      if (fp && !fp.hidden) {
        hidePokedexFloating();
        return;
      }
      if (modal.classList.contains('is-open')) {
        closeTsneModal();
      }
    });
  }

  function tsneProject(tx, ty, t) {
    var rx = t.maxx - t.minx || 1;
    var ry = t.maxy - t.miny || 1;
    return {
      x: t.pad + ((tx - t.minx) / rx) * t.innerW,
      y: t.pad + ((ty - t.miny) / ry) * t.innerH,
    };
  }

  function findTsneHit(mx, my, state) {
    if (!state) return -1;
    if (state.screenPoints && state.screenPoints.length) {
      var rr = ZONE_ICON_HALF + 10;
      for (var si = state.screenPoints.length - 1; si >= 0; si--) {
        var sp = state.screenPoints[si];
        if (!sp) continue;
        var sdx = mx - sp.x;
        var sdy = my - sp.y;
        if (sdx * sdx + sdy * sdy <= rr * rr) return si;
      }
    }
    if (!state.Y || !state.t) return -1;
    var Y = state.Y;
    var t = state.t;
    var SPR = TSNE_ICON_HALF;
    var rHit = SPR + 10;
    for (var i = Y.length - 1; i >= 0; i--) {
      var pt = tsneProject(Y[i][0], Y[i][1], t);
      var dx = mx - pt.x;
      var dy = my - pt.y;
      if (dx * dx + dy * dy <= rHit * rHit) return i;
      var ly = pt.y + SPR + 6 + (i % 3) * 2;
      if (Math.abs(mx - pt.x) < 52 && my >= pt.y - SPR - 2 && my <= ly + 14) return i;
    }
    return -1;
  }

  function bindTsneInteractions(canvas) {
    if (canvas._tsneInteractionBound) return;
    canvas._tsneInteractionBound = true;
    initTsneModal();

    function coordsFromEvent(ev) {
      if (ev.offsetX != null && ev.offsetY != null) {
        return { x: ev.offsetX, y: ev.offsetY };
      }
      var rect = canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    }

    canvas.addEventListener('mousemove', function (e) {
      var st = canvas._tsne;
      if (!st) return;
      var c = coordsFromEvent(e);
      var ix = findTsneHit(c.x, c.y, st);
      if (canvas.id !== 'chartZones') {
        canvas.style.cursor = ix >= 0 ? 'pointer' : 'default';
      }
    });

    canvas.addEventListener('mouseleave', function () {
      canvas.style.cursor = 'default';
    });

    canvas.addEventListener('click', function (e) {
      var st = canvas._tsne;
      if (!st) return;
      var c = coordsFromEvent(e);
      var ix = findTsneHit(c.x, c.y, st);
      if (canvas.id === 'chartZones' && ix < 0) {
        hidePokedexFloating();
        return;
      }
      if (ix >= 0 && canvas.id !== 'chartZones') {
        openTsneModal(canvas, st.pokemon, ix);
      }
    });

    canvas.addEventListener(
      'touchend',
      function (e) {
        var st = canvas._tsne;
        if (!st) return;
        var touch = e.changedTouches[0];
        var rect = canvas.getBoundingClientRect();
        var mx = touch.clientX - rect.left;
        var my = touch.clientY - rect.top;
        var ix = findTsneHit(mx, my, st);
        if (ix >= 0) {
          e.preventDefault();
          if (canvas.id === 'chartZones') {
            showPokedexFloating(canvas, st.pokemon, ix);
          } else {
            openTsneModal(canvas, st.pokemon, ix);
          }
        }
      },
      { passive: false },
    );
  }

  function drawTsneScatter(canvas, pokemon, Y, hoverIndex) {
    if (typeof hoverIndex !== 'number' || hoverIndex < -1) hoverIndex = -1;

    if (!Y || !Y.length) {
      var o0 = setupCanvas(canvas);
      o0.ctx.fillStyle = CHART_TEXT;
      o0.ctx.font = '13px sans-serif';
      o0.ctx.fillText('고정 구역 배치를 불러올 수 없습니다.', 16, 28);
      return;
    }
    var o = setupCanvas(canvas);
    var ctx = o.ctx;
    var w = o.w;
    var h = o.h;
    ctx.clearRect(0, 0, w, h);

    var minx = Infinity;
    var maxx = -Infinity;
    var miny = Infinity;
    var maxy = -Infinity;
    var i = 0;
    for (i = 0; i < Y.length; i++) {
      minx = Math.min(minx, Y[i][0]);
      maxx = Math.max(maxx, Y[i][0]);
      miny = Math.min(miny, Y[i][1]);
      maxy = Math.max(maxy, Y[i][1]);
    }
    var rx = maxx - minx || 1;
    var ry = maxy - miny || 1;
    var pad = 52;
    var innerW = w - 2 * pad;
    var innerH = h - 2 * pad;

    function sx(x) {
      return pad + ((x - minx) / rx) * innerW;
    }
    function sy(y) {
      return pad + ((y - miny) / ry) * innerH;
    }

    ctx.strokeStyle = CHART_GRID;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(pad, pad, innerW, innerH);
    ctx.setLineDash([]);

    ctx.fillStyle = '#64748b';
    ctx.font = '11px Pretendard, "Apple SD Gothic Neo", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('고정 구역 축 X', pad + innerW / 2, h - 14);
    ctx.save();
    ctx.translate(14, pad + innerH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('고정 구역 축 Y', 0, 0);
    ctx.restore();

    var spr = TSNE_ICON_HALF;
    var sprSize = spr * 2;

    for (i = 0; i < pokemon.length; i++) {
      var px = sx(Y[i][0]);
      var py = sy(Y[i][1]);
      var types = pokemon[i].types || [];
      var fill = TYPE_COLORS[types[0]] || '#94a3b8';
      var fn = dexNoToSpriteFilename(pokemon[i].no);
      var spriteImg = fn ? getTsneSpriteImage(fn) : null;

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, spr, 0, Math.PI * 2);
      ctx.clip();
      if (spriteImg) {
        try {
          ctx.drawImage(spriteImg, px - spr, py - spr, sprSize, sprSize);
        } catch (e1) {
          ctx.fillStyle = fill;
          ctx.fillRect(px - spr, py - spr, sprSize, sprSize);
        }
      } else {
        ctx.fillStyle = fill;
        ctx.fillRect(px - spr, py - spr, sprSize, sprSize);
        if (fn) {
          queueTsneSpriteLoad(fn, canvas);
        }
      }
      ctx.restore();

      ctx.strokeStyle = '#0f1419';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, spr, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#e8eef7';
      ctx.font = '12px Pretendard, "Apple SD Gothic Neo", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      var label = pokemon[i].name;
      var ly = py + spr + 6 + (i % 3) * 2;
      ctx.fillText(label, px, ly);
    }

    if (hoverIndex >= 0 && hoverIndex < pokemon.length) {
      var hx = sx(Y[hoverIndex][0]);
      var hy = sy(Y[hoverIndex][1]);
      ctx.beginPath();
      ctx.arc(hx, hy, spr + 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    canvas._tsneLastDraw = {
      pokemon: pokemon,
      Y: Y,
      hoverIndex: hoverIndex,
    };

    canvas._tsne = {
      pokemon: pokemon,
      Y: Y,
      t: {
        minx: minx,
        maxx: maxx,
        miny: miny,
        maxy: maxy,
        pad: pad,
        innerW: innerW,
        innerH: innerH,
      },
    };
    bindTsneInteractions(canvas);
  }

  function renderAll() {
    if (!cachedData || !cachedData.pokemon) return;
    var data = cachedData;
    var pokemon = data.pokemon;
    var errEl = document.getElementById('loadError');
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }

    hideTsneModalUi();

    var zoneCanvas = document.getElementById('chartZones');
    if (zoneCanvas) {
      drawZoneLayout(zoneCanvas, cachedZoneLayout);
    }
  }

  var cachedData = null;
  var cachedZoneLayout = null;
  var cachedRelationships = null;
  var cachedDialogue = null;
  var relationshipLayoutCache = { key: '', map: null };

  function loadData() {
    var base = document.baseURI;
    var urlData = new URL('pokepia_data.json', base).href;
    var urlZone = new URL('zone_layout.json', base).href;
    var pData = fetch(urlData).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
    var pZone = fetch(urlZone)
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .catch(function () {
        return null;
      });
    var urlRel = new URL('pokepia_relationships.json', base).href;
    var pRel = fetch(urlRel)
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .catch(function () {
        return null;
      });
    var urlDialogue = new URL('pokepia_dialogue_v2.json', base).href;
    var pDialogue = fetch(urlDialogue)
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .catch(function () {
        return null;
      });
    Promise.all([pData, pZone, pRel, pDialogue])
      .then(function (arr) {
        cachedData = arr[0];
        cachedZoneLayout = arr[1];
        cachedRelationships = arr[2];
        cachedDialogue = arr[3];
        relationshipLayoutCache = { key: '', map: null };
        initTsneModal();
        renderAll();
      })
      .catch(function () {
        var errEl = document.getElementById('loadError');
        if (errEl) {
          errEl.hidden = false;
          errEl.textContent =
            '데이터를 불러오지 못했습니다. 로컬에서는 python3 -m http.server 로 같은 폴더를 서빙해 주세요.';
        }
      });
  }

  var redrawTimer;
  function scheduleRedraw() {
    if (!cachedData) return;
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(function () {
      renderAll();
    }, 280);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadData);
  } else {
    loadData();
  }
  window.addEventListener('resize', scheduleRedraw);
})();

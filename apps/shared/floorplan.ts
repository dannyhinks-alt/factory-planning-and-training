/**
 * SVG floorplan: the whole-factory bay (45×30 → 52×35 → 60×40 m), the fixed
 * goods-in and heat-treat monument, draggable Cells 1–4, buffers B1–B4,
 * spaghetti routes and clash highlighting; plus the mirrored cell drill-down.
 */
import {
  BUFFER_LINKS,
  CELL_IDS,
  FOOTPRINTS,
  HEAT_TREAT_EXCLUSION_RECT,
  HEAT_TREAT_MONUMENT_RECT,
  PRODUCT_FAMILIES,
  PRODUCT_FAMILY_IDS,
  ZONE_A_OUT_DOCK,
  ZONE_A_RECT,
  analyseLayout,
  cellToPlant,
  scenarioDemand,
  zoneDocks,
  type CellId,
  type CellLayout,
  type PlantLevers,
  type Point,
  type StationId,
  type ZoneId,
} from '../../src/core/index';
import { s } from './dom';

export const FAMILY_COLOURS: Record<string, string> = { F1: '#1e3a8a', F2: '#0f766e', F3: '#7c3aed', F4: '#b45309' };
const STATION_ZONE: Record<StationId, ZoneId> = { Cell1: 'B', ZoneC: 'C', Cell2: 'D', Cell3: 'E', Cell4: 'F' };

export interface FloorplanOptions {
  levers: PlantLevers;
  showSpaghetti: boolean;
  selectedCell?: CellId;
  onSelect?: (cell: CellId) => void;
  onCellMove?: (cell: CellId, x: number, y: number) => void;
}

function grid(w: number, d: number): SVGElement {
  const g = s('g', { stroke: '#e2e8f0', 'stroke-width': 0.05 });
  for (let x = 0; x <= w; x += 5) g.append(s('line', { x1: x, y1: 0, x2: x, y2: d }));
  for (let y = 0; y <= d; y += 5) g.append(s('line', { x1: 0, y1: y, x2: w, y2: y }));
  return g;
}

function label(x: number, y: number, text: string, size = 0.9, fill = '#111827'): SVGElement {
  return s('text', { x, y, 'font-size': size, fill, 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, text);
}

/** Fixed goods-in and the heat-treat monument with its high-temperature exclusion zone. */
function fixedAreas(): SVGElement {
  const ex = HEAT_TREAT_EXCLUSION_RECT;
  const mo = HEAT_TREAT_MONUMENT_RECT;
  return s(
    'g',
    {},
    s('rect', { ...ZONE_A_RECT, fill: '#f1f5f9', stroke: '#64748b', 'stroke-width': 0.1 }),
    label(ZONE_A_RECT.x + 4, ZONE_A_RECT.y + 4, 'Zone A Goods-In', 0.8),
    s('rect', { ...ex, fill: '#fee2e2', stroke: '#b91c1c', 'stroke-width': 0.1, 'stroke-dasharray': '0.5 0.3' }),
    s('rect', { ...mo, fill: '#cbd5e1', stroke: '#334155', 'stroke-width': 0.12 }),
    label(mo.x + mo.w / 2, mo.y + mo.h / 2 - 0.6, 'Zone C Heat Treat', 0.8),
    label(mo.x + mo.w / 2, mo.y + mo.h / 2 + 0.6, '/ NDT monument', 0.8),
  );
}

/** Rectilinear (aisle) path between two plant points. */
function aislePath(a: Point, b: Point): string {
  return `M${a.x},${a.y} L${b.x},${a.y} L${b.x},${b.y}`;
}

/** Spaghetti: each family's inter-zone legs, line width by weekly volume. */
function spaghetti(levers: PlantLevers): SVGElement {
  const g = s('g', { fill: 'none', opacity: 0.75 });
  const demand = scenarioDemand(levers.scenario);
  PRODUCT_FAMILY_IDS.forEach((f, i) => {
    const route = PRODUCT_FAMILIES[f].route;
    const off = (i - 1.5) * 0.25;
    for (let k = 1; k < route.length; k++) {
      const a = zoneDocks(levers.layout, route[k - 1] as ZoneId).out;
      const b = zoneDocks(levers.layout, route[k] as ZoneId).in;
      g.append(s('path', { d: aislePath({ x: a.x + off, y: a.y + off }, { x: b.x + off, y: b.y + off }), stroke: FAMILY_COLOURS[f], 'stroke-width': 0.08 + demand[f] / 160 }));
    }
  });
  return g;
}

/** Buffer racks at the midpoint of the leg they protect. */
function buffers(levers: PlantLevers): SVGElement {
  const g = s('g', {});
  const place = (id: string, p: Point, units: number): void => {
    g.append(s('rect', { x: p.x - 1, y: p.y - 0.6, width: 2, height: 1.2, rx: 0.2, fill: '#fef3c7', stroke: '#b45309', 'stroke-width': 0.08 }));
    g.append(label(p.x, p.y, `${id}:${units}`, 0.6, '#92400e'));
  };
  place('B1', { x: ZONE_A_OUT_DOCK.x + 1.2, y: ZONE_A_OUT_DOCK.y + 1.6 }, levers.buffers.B1);
  for (const id of ['B2', 'B3', 'B4'] as const) {
    const a = zoneDocks(levers.layout, STATION_ZONE[BUFFER_LINKS[id].from]).out;
    const b = zoneDocks(levers.layout, STATION_ZONE[BUFFER_LINKS[id].to]).in;
    place(id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, levers.buffers[id]);
  }
  return g;
}

/** One cell in plant coordinates: boundary, stations, docks. */
function cellGroup(id: CellId, c: CellLayout, clash: boolean, selected: boolean): SVGElement {
  const g = s('g', { 'data-cell': id, style: 'cursor:move' });
  g.append(s('rect', { x: c.x, y: c.y, width: c.w, height: c.h, rx: 0.3, fill: selected ? '#e0e7ff' : '#ffffff', stroke: clash ? '#b91c1c' : '#1e3a8a', 'stroke-width': clash || selected ? 0.25 : 0.12 }));
  g.append(label(c.x + c.w / 2, c.y + 0.9, id.replace('Cell', 'Cell '), 0.85, '#1e3a8a'));
  for (const st of c.stations) {
    const p = cellToPlant(c, st);
    g.append(s('circle', { cx: p.x, cy: p.y, r: 0.45, fill: '#1e3a8a' }));
  }
  const inD = cellToPlant(c, c.inDock);
  const outD = cellToPlant(c, c.outDock);
  g.append(s('rect', { x: inD.x - 0.35, y: inD.y - 0.35, width: 0.7, height: 0.7, fill: '#15803d' }));
  g.append(s('rect', { x: outD.x - 0.35, y: outD.y - 0.35, width: 0.7, height: 0.7, fill: '#b91c1c' }));
  return g;
}

/** Pointer drag for a cell group; snaps to 0.5 m on release. */
function enableDrag(svg: SVGSVGElement, g: SVGElement, id: CellId, c: CellLayout, opts: FloorplanOptions): void {
  let start: Point | null = null;
  const toSvg = (e: PointerEvent): Point => {
    const m = svg.getScreenCTM();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m ? m.inverse() : undefined);
    return { x: p.x, y: p.y };
  };
  g.addEventListener('pointerdown', (e) => {
    opts.onSelect?.(id);
    if (!opts.onCellMove) return;
    start = toSvg(e);
    g.setPointerCapture(e.pointerId);
  });
  g.addEventListener('pointermove', (e) => {
    if (!start) return;
    const p = toSvg(e);
    g.setAttribute('transform', `translate(${p.x - start.x},${p.y - start.y})`);
  });
  g.addEventListener('pointerup', (e) => {
    if (!start) return;
    const p = toSvg(e);
    const snap = (v: number): number => Math.round(v * 2) / 2;
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    start = null;
    if (Math.abs(dx) + Math.abs(dy) > 0.25) opts.onCellMove?.(id, snap(c.x + dx), snap(c.y + dy));
    else g.removeAttribute('transform');
  });
}

/** Whole-factory floorplan SVG. */
export function floorplanSvg(opts: FloorplanOptions): SVGSVGElement {
  const fp = FOOTPRINTS[opts.levers.footprint];
  const big = FOOTPRINTS.ExpandedBay;
  const svg = s('svg', { viewBox: `-1 -1 ${big.widthM + 2} ${big.depthM + 2}`, class: 'svgbox', role: 'img', 'aria-label': `Factory floorplan ${fp.label}` }) as SVGSVGElement;
  svg.append(s('rect', { x: 0, y: 0, width: big.widthM, height: big.depthM, fill: '#f8fafc', stroke: '#cbd5e1', 'stroke-width': 0.08, 'stroke-dasharray': '0.6 0.4' }));
  svg.append(s('rect', { x: 0, y: 0, width: fp.widthM, height: fp.depthM, fill: '#ffffff', stroke: '#111827', 'stroke-width': 0.15 }));
  svg.append(grid(fp.widthM, fp.depthM), fixedAreas());
  svg.append(label(fp.widthM - 6, fp.depthM - 0.8, fp.label, 0.8, '#4b5563'));
  const clashes = analyseLayout(opts.levers.layout, opts.levers.footprint).clashes.join(' ');
  for (const id of CELL_IDS) {
    const c = opts.levers.layout.cells[id];
    const g = cellGroup(id, c, clashes.includes(id), opts.selectedCell === id);
    enableDrag(svg, g, id, c, opts);
    svg.append(g);
  }
  svg.append(buffers(opts.levers));
  if (opts.showSpaghetti) svg.append(spaghetti(opts.levers));
  return svg;
}

/** Mirrored cell drill-down in cell coordinates (1 unit = 1 m). */
export function cellDetailSvg(id: CellId, c: CellLayout): SVGSVGElement {
  const svg = s('svg', { viewBox: `-1 -1 ${c.w + 2} ${c.h + 2}`, class: 'svgbox', role: 'img', 'aria-label': `${id} drill-down` }) as SVGSVGElement;
  svg.append(s('rect', { x: 0, y: 0, width: c.w, height: c.h, fill: '#ffffff', stroke: '#1e3a8a', 'stroke-width': 0.1 }));
  svg.append(grid(c.w, c.h));
  const pts = [c.inDock, ...c.stations, c.outDock];
  svg.append(s('polyline', { points: pts.map((p) => `${p.x},${p.y}`).join(' '), fill: 'none', stroke: '#b45309', 'stroke-width': 0.1, 'stroke-dasharray': '0.3 0.2' }));
  c.stations.forEach((p, i) => {
    svg.append(s('circle', { cx: p.x, cy: p.y, r: 0.55, fill: '#1e3a8a' }));
    svg.append(label(p.x, p.y, String(i + 1), 0.6, '#ffffff'));
  });
  svg.append(s('rect', { x: c.inDock.x - 0.3, y: c.inDock.y - 0.3, width: 0.6, height: 0.6, fill: '#15803d' }));
  svg.append(s('rect', { x: c.outDock.x - 0.3, y: c.outDock.y - 0.3, width: 0.6, height: 0.6, fill: '#b91c1c' }));
  return svg;
}

/**
 * Small SVG charts: milestone Gantt, horizontal bars and the Yamazumi.
 */
import type { GanttResult } from '../../src/core/index';
import { s } from './dom';

const NAVY = '#1e3a8a';

function text(x: number, y: number, t: string, attrs: Record<string, unknown> = {}): SVGElement {
  return s('text', { x, y, 'font-size': 11, fill: '#111827', 'dominant-baseline': 'middle', ...attrs }, t);
}

/** Milestone Gantt, Wk 0 to the later of SOP and the deadline (min 28). */
export function ganttSvg(g: GanttResult): SVGSVGElement {
  const weeks = Math.max(28, Math.ceil(g.sopWeek), g.deadlineWeek) + 2;
  const labelW = 230;
  const W = 760;
  const rowH = 20;
  const x = (wk: number): number => labelW + (wk / weeks) * (W - labelW - 10);
  const H = 30 + g.tasks.length * rowH;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'svgbox', role: 'img', 'aria-label': 'Milestone Gantt' }) as SVGSVGElement;
  for (let wk = 0; wk <= weeks; wk += 2) {
    svg.append(s('line', { x1: x(wk), y1: 18, x2: x(wk), y2: H, stroke: '#e2e8f0' }), text(x(wk), 9, `Wk ${wk}`, { 'font-size': 9, 'text-anchor': 'middle', fill: '#4b5563' }));
  }
  g.tasks.forEach((t, i) => {
    const y = 24 + i * rowH;
    svg.append(text(4, y + 7, t.name, { 'font-size': 10.5 }));
    const w = Math.max(3, x(t.endWk) - x(t.startWk));
    svg.append(s('rect', { x: x(t.startWk), y, width: w, height: 13, rx: 2, fill: t.id === 'FLOAT' ? '#fef3c7' : t.critical ? NAVY : '#94a3b8' }));
  });
  svg.append(s('line', { x1: x(g.deadlineWeek), y1: 18, x2: x(g.deadlineWeek), y2: H, stroke: '#b91c1c', 'stroke-width': 2, 'stroke-dasharray': '4 3' }));
  svg.append(text(x(g.deadlineWeek) + 3, H - 8, `Deadline Wk ${g.deadlineWeek}`, { fill: '#b91c1c', 'font-size': 10 }));
  return svg;
}

export interface Bar {
  label: string;
  value: number;
  colour?: string;
  note?: string;
}

/** Horizontal bar chart with an optional target line. */
export function barsSvg(bars: Bar[], max: number, opts: { unit?: string; target?: number; targetLabel?: string } = {}): SVGSVGElement {
  const W = 520;
  const labelW = 150;
  const rowH = 22;
  const H = 12 + bars.length * rowH;
  const x = (v: number): number => labelW + (Math.min(v, max) / max) * (W - labelW - 70);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'svgbox', role: 'img' }) as SVGSVGElement;
  bars.forEach((b, i) => {
    const y = 6 + i * rowH;
    svg.append(text(4, y + 8, b.label));
    svg.append(s('rect', { x: labelW, y, width: Math.max(1, x(b.value) - labelW), height: 15, rx: 2, fill: b.colour ?? NAVY }));
    svg.append(text(x(b.value) + 4, y + 8, `${b.value.toFixed(1)}${opts.unit ?? ''}${b.note ? ` ${b.note}` : ''}`, { 'font-size': 10 }));
  });
  if (opts.target !== undefined) {
    svg.append(s('line', { x1: x(opts.target), y1: 0, x2: x(opts.target), y2: H, stroke: '#b91c1c', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }));
    if (opts.targetLabel) svg.append(text(x(opts.target) + 3, H - 6, opts.targetLabel, { fill: '#b91c1c', 'font-size': 10 }));
  }
  return svg;
}

/** Yamazumi: stacked element minutes per operator against the takt line. */
export function yamazumiSvg(stacks: { operator: string; elements: { name: string; minutes: number }[] }[], taktMin: number): SVGSVGElement {
  const W = 520;
  const H = 240;
  const top = Math.max(taktMin * 1.25, ...stacks.map((st) => st.elements.reduce((a, e) => a + e.minutes, 0))) * 1.05;
  const y = (v: number): number => H - 24 - (v / top) * (H - 40);
  const colW = (W - 60) / Math.max(1, stacks.length);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'svgbox', role: 'img', 'aria-label': 'Yamazumi chart' }) as SVGSVGElement;
  const shades = ['#1e3a8a', '#3b5bbd', '#5b7bd5', '#93a8e6', '#0f766e', '#14b8a6', '#7c3aed', '#a78bfa'];
  stacks.forEach((st, i) => {
    let acc = 0;
    const x0 = 50 + i * colW + colW * 0.15;
    st.elements.forEach((e, k) => {
      svg.append(s('rect', { x: x0, y: y(acc + e.minutes), width: colW * 0.7, height: y(acc) - y(acc + e.minutes), fill: shades[k % shades.length], stroke: '#fff', 'stroke-width': 0.5 }, s('title', {}, `${e.name}: ${e.minutes.toFixed(1)} min`)));
      acc += e.minutes;
    });
    svg.append(text(x0 + colW * 0.35, H - 10, st.operator, { 'text-anchor': 'middle' }), text(x0 + colW * 0.35, y(acc) - 8, acc.toFixed(1), { 'text-anchor': 'middle', 'font-size': 10 }));
  });
  svg.append(s('line', { x1: 40, y1: y(taktMin), x2: W - 5, y2: y(taktMin), stroke: '#b91c1c', 'stroke-width': 2, 'stroke-dasharray': '5 3' }));
  svg.append(text(44, y(taktMin) - 8, `Takt ${taktMin.toFixed(1)} min`, { fill: '#b91c1c' }));
  return svg;
}

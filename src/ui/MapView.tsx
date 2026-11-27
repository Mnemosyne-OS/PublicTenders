/**
 * The tenders map (doc 254 §4): the world, a continent or a country, each
 * zone lit by its number of open notices.
 *
 * A canvas and outlines shipped with the cartridge, no tiles and no map
 * library: the zone looked at goes to no map server. The map is painted when
 * something changes (level, counts, choice, pointer, size, theme) and never
 * otherwise: nothing loops, nothing animates (skill style-cartouche §7).
 * Colours are read from the `--map-*` variables of styles.css, which read the
 * host's theme.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { fitView, project, unproject, type View } from '../model/geo';
import { COVERED_COUNTRIES, countryAt, frameOf, shade, subdivisionAt, type Level, type Subdivisions, type WorldCountry } from '../model/world';

interface Props {
  level: Level;
  world: readonly WorldCountry[];
  /** The subdivisions of the country shown, when it has some (France: départements). */
  subs?: Subdivisions;
  /** Open notices per covered country (ISO3). Absent = no source. */
  countryCounts: ReadonlyMap<string, number>;
  /** Open notices per subdivision of the country shown. */
  subCounts: ReadonlyMap<string, number>;
  chosenSub: string | null;
  onCountry(country: WorldCountry): void;
  onSub(code: string | null): void;
  /** The name shown under the pointer, already in the person's words. */
  nameOf(target: { country?: WorldCountry; sub?: string }): string;
  countLabel(n: number | undefined, covered: boolean): string;
  label: string;
}

const COLOR_VARS = ['land', 'line', 'lit', 'chosen', 'absent'] as const;
type Colors = Record<(typeof COLOR_VARS)[number], string>;

function readColors(el: Element): Colors {
  const css = getComputedStyle(el);
  const out = {} as Colors;
  // Were a variable missing, the theme's text colour stands in.
  for (const name of COLOR_VARS) out[name] = css.getPropertyValue(`--map-${name}`).trim() || css.color;
  return out;
}

function trace(ctx: CanvasRenderingContext2D, rings: readonly number[][], view: View): void {
  ctx.beginPath();
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const { x, y } = project(view, ring[i] / 1000, ring[i + 1] / 1000);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}

interface Hover {
  x: number;
  y: number;
  country?: WorldCountry;
  sub?: string;
}

export function MapView({ level, world, subs, countryCounts, subCounts, chosenSub, onCountry, onSub, nameOf, countLabel, label }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState<Hover | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  const showSubs = level.kind === 'country' && !!subs;
  const view = useMemo<View | null>(
    () => (size.width && size.height ? fitView(frameOf(level, world, showSubs ? subs : undefined), size.width, size.height) : null),
    [level, world, subs, showSubs, size],
  );

  // The canvas follows its box.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setSize({ width: Math.round(el.clientWidth), height: Math.round(el.clientHeight) });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The host changes the theme by rewriting variables on <html>: read the colours again.
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => setThemeTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'class'] });
    return () => mo.disconnect();
  }, []);

  // One paint per change. The pointer's position moves only the tip (a DOM transform); the map repaints when the zone under it changes.
  const hoverCountry = hover?.country;
  const hoverSub = hover?.sub;
  useEffect(() => {
    const el = canvas.current;
    if (!el || !view) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(view.width * dpr);
    el.height = Math.round(view.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    const col = readColors(el);
    ctx.lineJoin = 'round';

    const fillZone = (rings: readonly number[][], count: number | undefined, max: number, covered: boolean, chosen: boolean, hovered: boolean) => {
      trace(ctx, rings, view);
      ctx.globalAlpha = 1;
      ctx.fillStyle = covered ? col.land : col.absent;
      ctx.fill('evenodd');
      if (covered) {
        ctx.globalAlpha = 0.12 + 0.78 * shade(count, max);
        ctx.fillStyle = chosen ? col.chosen : col.lit;
        ctx.fill('evenodd');
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = chosen || hovered ? col.chosen : col.line;
      ctx.lineWidth = chosen || hovered ? 1.8 : 0.6;
      ctx.stroke();
    };

    if (showSubs && subs) {
      // The neighbours stay drawn, quiet, so the country keeps its place.
      for (const c of world) if (c.iso !== (level.kind === 'country' ? level.iso : '')) fillZone(c.r, undefined, 0, false, false, false);
      const max = Math.max(0, ...subCounts.values());
      for (const [code, rings] of Object.entries(subs)) fillZone(rings, subCounts.get(code), max, true, code === chosenSub, hoverSub === code);
    } else {
      const max = Math.max(0, ...countryCounts.values());
      for (const c of world) {
        // Antarctica sits below the world frame's bottom edge; drawn, it fills the free height with an empty white band.
        if (c.c === 'antarctica') continue;
        const covered = !!c.iso && COVERED_COUNTRIES.has(c.iso);
        fillZone(c.r, c.iso ? countryCounts.get(c.iso) : undefined, max, covered, false, hoverCountry === c);
      }
    }
  }, [view, world, subs, showSubs, level, countryCounts, subCounts, chosenSub, hoverCountry, hoverSub, themeTick]);

  const hit = (clientX: number, clientY: number): Hover | null => {
    const el = canvas.current;
    if (!el || !view) return null;
    const box = el.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    const { lon, lat } = unproject(view, x, y);
    if (showSubs && subs) {
      const sub = subdivisionAt(subs, lon, lat);
      return sub ? { x, y, sub } : null;
    }
    const country = countryAt(world, lon, lat);
    return country ? { x, y, country } : null;
  };

  const hoverCount = hover?.sub !== undefined ? subCounts.get(hover.sub) : hover?.country?.iso ? countryCounts.get(hover.country.iso) : undefined;
  const hoverCovered = hover?.sub !== undefined || (!!hover?.country?.iso && COVERED_COUNTRIES.has(hover.country.iso));

  return (
    <div className="map" ref={wrap}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        style={{ width: view?.width ?? '100%', height: view?.height ?? '100%' }}
        onPointerMove={(e) => {
          const h = hit(e.clientX, e.clientY);
          setHover((prev) => (prev?.country === h?.country && prev?.sub === h?.sub ? (h ? { ...prev, x: h.x, y: h.y } : null) : h));
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          const h = hit(e.clientX, e.clientY);
          if (showSubs) onSub(h?.sub ?? null);
          else if (h?.country) onCountry(h.country);
        }}
      />
      {hover && (
        <div className="map-tip" style={{ transform: `translate(${Math.round(hover.x + 14)}px, ${Math.round(hover.y + 14)}px)` }}>
          <strong>{nameOf(hover)}</strong>
          <span>{countLabel(hoverCount, hoverCovered)}</span>
        </div>
      )}
    </div>
  );
}

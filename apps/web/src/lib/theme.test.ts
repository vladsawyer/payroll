/**
 * Theme-token + branding assertions (payroll-d9w). jsdom doesn't run Tailwind, so
 * the CSS is parsed from source (raw text), not computed styles. Branding reads
 * index.html / favicon from disk and renders <Logo/> via RTL.
 *
 * Canonical violet (standard shadcn "violet" recipe), defined once to avoid drift.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..'); // apps/web
const cssPath = path.join(ROOT, 'src/index.css');
const htmlPath = path.join(ROOT, 'index.html');

const css = readFileSync(cssPath, 'utf8');
const html = readFileSync(htmlPath, 'utf8');

const VIOLET_PRIMARY = 'oklch(0.541 0.281 293.009)';
const VIOLET_PRIMARY_FG = 'oklch(0.969 0.016 293.756)';
const VIOLET_BAND: [number, number] = [290, 296];
const RED_BAND: [number, number] = [20, 30];

/** Slice a `selector { … }` block out of the raw CSS. */
function block(selector: string): string {
  const re = new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([\\s\\S]*?)\\}`);
  const m = re.exec(css);
  if (!m) throw new Error(`block ${selector} not found`);
  return m[1];
}

/** Pull `--name: <value>;` from a block, whitespace-normalized. */
function getVar(blk: string, name: string): string {
  const m = new RegExp(`--${name}\\s*:\\s*([^;]+);`).exec(blk);
  if (!m) throw new Error(`var --${name} not found`);
  return m[1].trim().replace(/\s+/g, ' ');
}

/** Hue (3rd oklch component) of an `oklch(L C H)` value. */
function hue(value: string): number {
  const m = /oklch\(\s*[\d.]+\s+[\d.]+\s+([\d.]+)/.exec(value);
  if (!m) throw new Error(`not an oklch value: ${value}`);
  return Number(m[1]);
}

/** Chroma (2nd oklch component). */
function chroma(value: string): number {
  const m = /oklch\(\s*[\d.]+\s+([\d.]+)/.exec(value);
  if (!m) throw new Error(`not an oklch value: ${value}`);
  return Number(m[1]);
}

const root = block(':root');
const dark = block('.dark');

describe('theme tokens — index.css', () => {
  it(':root --primary is the violet, not neutral grey', () => {
    expect(getVar(root, 'primary')).toBe(VIOLET_PRIMARY);
  });

  it('.dark --primary is the violet too', () => {
    expect(getVar(dark, 'primary')).toBe(VIOLET_PRIMARY);
  });

  it('--primary-foreground set in both modes', () => {
    expect(getVar(root, 'primary-foreground')).toBe(VIOLET_PRIMARY_FG);
    expect(getVar(dark, 'primary-foreground')).toBe(VIOLET_PRIMARY_FG);
  });

  it('--ring matches primary (violet focus ring), both modes', () => {
    expect(getVar(root, 'ring')).toBe(VIOLET_PRIMARY);
    expect(getVar(dark, 'ring')).toBe(VIOLET_PRIMARY);
  });

  it('--sidebar-primary is violet both modes — kills the blue residue', () => {
    expect(getVar(root, 'sidebar-primary')).toBe(VIOLET_PRIMARY);
    expect(getVar(dark, 'sidebar-primary')).toBe(VIOLET_PRIMARY);
    // Old dark blue hue 264 must be gone.
    expect(hue(getVar(dark, 'sidebar-primary'))).toBeGreaterThanOrEqual(VIOLET_BAND[0]);
    expect(getVar(root, 'sidebar-primary-foreground')).toBe(VIOLET_PRIMARY_FG);
    expect(getVar(dark, 'sidebar-primary-foreground')).toBe(VIOLET_PRIMARY_FG);
    expect(getVar(root, 'sidebar-ring')).toBe(VIOLET_PRIMARY);
    expect(getVar(dark, 'sidebar-ring')).toBe(VIOLET_PRIMARY);
  });

  it('chart ramp present and on violet hue, both modes', () => {
    for (const blk of [root, dark]) {
      for (let i = 1; i <= 5; i++) {
        const v = getVar(blk, `chart-${i}`);
        expect(v.length).toBeGreaterThan(0);
        const h = hue(v);
        expect(h).toBeGreaterThanOrEqual(VIOLET_BAND[0]);
        expect(h).toBeLessThanOrEqual(VIOLET_BAND[1]);
      }
    }
  });

  it('neutral canvas untouched (accent, not a wash)', () => {
    expect(getVar(root, 'background')).toBe('oklch(1 0 0)');
    expect(chroma(getVar(root, 'card'))).toBe(0);
    expect(chroma(getVar(root, 'popover'))).toBe(0);
    expect(chroma(getVar(dark, 'background'))).toBe(0);
    expect(chroma(getVar(dark, 'card'))).toBe(0);
    expect(chroma(getVar(dark, 'popover'))).toBe(0);
  });

  it('destructive stays red, never violet', () => {
    for (const blk of [root, dark]) {
      const h = hue(getVar(blk, 'destructive'));
      expect(h).toBeGreaterThanOrEqual(RED_BAND[0]);
      expect(h).toBeLessThanOrEqual(RED_BAND[1]);
    }
  });

  it('token names + @theme inline map unchanged (wiring intact)', () => {
    expect(css).toContain('@import "tailwindcss"');
    expect(css).toContain('@theme inline {');
    expect(css).toContain('--color-primary: var(--primary)');
    expect(css).toContain('--color-ring: var(--ring)');
    expect(css).toContain('--color-sidebar-primary: var(--sidebar-primary)');
    expect(css).toContain('--color-chart-1: var(--chart-1)');
  });
});

describe('branding — index.html + favicon', () => {
  it('<title> is the product name', () => {
    expect(html).toMatch(/<title>\s*Payroll Inc\s*<\/title>/);
    expect(html).not.toContain('Vite + React + TS');
  });

  it('favicon is no longer the vite boilerplate and exists on disk', () => {
    const m = /<link rel="icon"[^>]*href="([^"]+)"/.exec(html);
    expect(m).not.toBeNull();
    const href = (m as RegExpExecArray)[1];
    expect(href).not.toBe('/vite.svg');
    const file = path.join(ROOT, 'public', href.replace(/^\//, ''));
    expect(existsSync(file)).toBe(true);
  });
});

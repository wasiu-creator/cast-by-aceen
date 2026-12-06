import type { Background } from './types';

/** Exact colours sampled from the Cast by ACEEN artwork. */
export const BRAND = {
  teal: '#004C52',      // icon field (theme-color #004B49 in the asset README)
  ink: '#01544B',       // wordmark
  gold: '#FDB902',      // camera body
  red: '#F80001',       // record dot
  paper: '#F8F8F8',     // logo background
  deep: '#002E32',
  white: '#FFFFFF',
} as const;

export const ANNOTATION_COLORS = [BRAND.red, BRAND.gold, BRAND.teal, '#16A34A', '#2563EB', '#7C3AED', '#111827', '#FFFFFF'];

export interface BgPreset { name: string; bg: Background }
export const BG_PRESETS: BgPreset[] = [
  { name: 'Cast Teal', bg: { kind: 'gradient', colors: ['#00595F', '#004C52', '#002E32'], angle: 135, glow: true } },
  { name: 'Gold Hour', bg: { kind: 'gradient', colors: ['#FFD54F', '#FDB902', '#E08E00'], angle: 135, glow: true } },
  { name: 'Teal → Gold', bg: { kind: 'gradient', colors: ['#004C52', '#2E7D6B', '#FDB902'], angle: 120, glow: false } },
  { name: 'On Air', bg: { kind: 'gradient', colors: ['#002E32', '#004C52', '#5A1A1A'], angle: 160, glow: true } },
  { name: 'Paper', bg: { kind: 'gradient', colors: ['#FFFFFF', '#F8F8F8', '#E6EFEE'], angle: 180, glow: false } },
  { name: 'Mint', bg: { kind: 'gradient', colors: ['#DCEBEA', '#B9D6D4', '#7FB8B3'], angle: 135, glow: false } },
  { name: 'Dusk', bg: { kind: 'gradient', colors: ['#1E1B4B', '#4C1D95', '#DB2777'], angle: 135, glow: true } },
  { name: 'Ocean', bg: { kind: 'gradient', colors: ['#0EA5E9', '#2563EB', '#1E3A8A'], angle: 135, glow: false } },
  { name: 'Brand Teal', bg: { kind: 'solid', colors: ['#004C52'], angle: 0, glow: false } },
  { name: 'Brand Gold', bg: { kind: 'solid', colors: ['#FDB902'], angle: 0, glow: false } },
  { name: 'Graphite', bg: { kind: 'solid', colors: ['#1F2933'], angle: 0, glow: false } },
  { name: 'White', bg: { kind: 'solid', colors: ['#FFFFFF'], angle: 0, glow: false } },
];

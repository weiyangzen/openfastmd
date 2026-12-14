export type Polarity = 'light' | 'dark';

export interface MonochromePalette {
  polarity: Polarity;
  background: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  mutedText: string;
  edge: string;
  accent: string;
  border: string;
  subtleBorder: string;
  badgeBg: string;
  badgeText: string;
}

export const LIGHT_PALETTE: Readonly<MonochromePalette> = Object.freeze({
  polarity: 'light',
  background: '#ffffff',
  surface: '#f5f5f5',
  surfaceAlt: '#e4e4e4',
  text: '#111111',
  mutedText: '#555555',
  edge: '#404040',
  accent: '#000000',
  border: '#222222',
  subtleBorder: '#888888',
  badgeBg: '#111111',
  badgeText: '#ffffff',
});

export const DARK_PALETTE: Readonly<MonochromePalette> = Object.freeze({
  polarity: 'dark',
  background: '#111111',
  surface: '#1e1e1e',
  surfaceAlt: '#2e2e2e',
  text: '#f5f5f5',
  mutedText: '#aaaaaa',
  edge: '#b5b5b5',
  accent: '#ffffff',
  border: '#dddddd',
  subtleBorder: '#777777',
  badgeBg: '#f5f5f5',
  badgeText: '#111111',
});

export function getPalette(polarity: Polarity = 'light'): MonochromePalette {
  return polarity === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

export function escXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

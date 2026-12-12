import type {
  MonochromeMarkers,
  OpenStyleSlotContract,
  StyleColorSlots,
  StylePolarity,
  StyleSlotContract,
} from './types.ts';

export const STYLE_SLOT_KEYS: readonly (keyof StyleColorSlots)[] = Object.freeze([
  'background',
  'surface',
  'text',
  'edge',
  'accent',
]);

export const OPEN_MONOCHROME_MARKERS: Readonly<Required<MonochromeMarkers>> = Object.freeze({
  cycleBadge: '[CYCLE]',
  principalVariationBadge: '[PV]',
  humanGateBadge: '[HUMAN]',
  doubleBorder: true,
  dashedStroke: '4 3',
  hatchPattern: true,
});

export const OPEN_LIGHT_STYLE_SLOTS: Readonly<OpenStyleSlotContract> = Object.freeze({
  edition: 'open',
  colorMode: 'monochrome-bw',
  polarity: 'light',
  preset: 'slot:neutral-wireframe',
  background: 'slot:neutral-paper',
  chromaMax: 0,
  slots: Object.freeze({
    background: '#ffffff',
    surface: '#f5f5f5',
    text: '#111111',
    edge: '#404040',
    accent: '#000000',
  }),
  monochromeMarkers: OPEN_MONOCHROME_MARKERS,
});

export const OPEN_DARK_STYLE_SLOTS: Readonly<OpenStyleSlotContract> = Object.freeze({
  edition: 'open',
  colorMode: 'monochrome-bw',
  polarity: 'dark',
  preset: 'slot:neutral-wireframe',
  background: 'slot:neutral-paper',
  chromaMax: 0,
  slots: Object.freeze({
    background: '#111111',
    surface: '#1e1e1e',
    text: '#f5f5f5',
    edge: '#b5b5b5',
    accent: '#ffffff',
  }),
  monochromeMarkers: OPEN_MONOCHROME_MARKERS,
});

const NEUTRAL_HEX_RE = /^#([0-9a-fA-F]{2})\1\1$/;
const COLOR_HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Return true iff `hex` is a 6-digit neutral gray `#rrggbb` with `r === g === b`. */
export function isNeutralHex(hex: string): boolean {
  return NEUTRAL_HEX_RE.test(hex);
}

/** Return true iff `hex` is a 6-digit hex color `#rrggbb`. */
export function isColorHex(hex: string): boolean {
  return COLOR_HEX_RE.test(hex);
}

/** Return the canonical open monochrome slot contract for `polarity`. */
export function createOpenStyleSlotContract(polarity: StylePolarity = 'light'): OpenStyleSlotContract {
  const template = polarity === 'dark' ? OPEN_DARK_STYLE_SLOTS : OPEN_LIGHT_STYLE_SLOTS;
  return {
    ...template,
    slots: { ...template.slots },
    monochromeMarkers: { ...OPEN_MONOCHROME_MARKERS },
  };
}

/** Validate a StyleSlotContract against open monochrome-bw vs closed polychrome invariants. */
export function isValidStyleSlotContract(contract: StyleSlotContract): boolean {
  if (!contract || !contract.slots) return false;
  if (contract.polarity !== 'light' && contract.polarity !== 'dark') return false;
  if (!contract.preset || typeof contract.preset !== 'string') return false;

  const isOpenMono = contract.colorMode === 'monochrome-bw';
  if (contract.edition === 'open' && !isOpenMono) return false;
  if (isOpenMono && contract.chromaMax !== 0) return false;

  for (const key of STYLE_SLOT_KEYS) {
    const val = contract.slots[key];
    if (typeof val !== 'string') return false;
    if (isOpenMono ? !isNeutralHex(val) : !isColorHex(val)) return false;
  }
  return true;
}

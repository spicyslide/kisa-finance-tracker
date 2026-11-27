// Starting data created on first sign-in.

export const DEFAULT_ACCOUNTS = [
  { name: 'TBC', currency: 'GEL', kind: 'free', icon: 'tbc', sort_order: 1 },
  { name: 'Ameria Bank', currency: 'AMD', kind: 'free', icon: 'ameria', sort_order: 2 },
  { name: 'Cash', currency: 'GEL', kind: 'free', icon: 'cash', sort_order: 3 },
  { name: 'Credo Bank', currency: 'GEL', kind: 'reserve', icon: 'credo', sort_order: 4 },
];

// tile background / glyph colour per category
export const DEFAULT_CATEGORIES = [
  ['Groceries', 'groceries', '#E3F5E1', '#2E7D32'],
  ['Restaurants & Cafe', 'restaurants-cafe', '#FFE9D6', '#B45309'],
  ['Transport', 'transport', '#E1EEFF', '#1E5BB8'],
  ['Health', 'health', '#FDE2E4', '#C62839'],
  ['Entertainment', 'entertainment', '#EFE4FF', '#6B3FB8'],
  ['Clothes', 'clothes', '#FCE4F1', '#B0306E'],
  ['Household', 'household', '#FFF3CC', '#8A6500'],
  ['Utilities', 'utilities', '#DDF4F2', '#0F766E'],
  ['Pets', 'pets', '#F3E9DD', '#7A4E1F'],
  ['Autoservice', 'autoservice', '#E6E8EC', '#3D4451'],
  ['Other', 'other', '#EEEEF0', '#48484A'],
].map(([name, icon, tile_bg, tile_fg], i) => ({ name, icon, tile_bg, tile_fg, sort_order: i + 1 }));

export const DEFAULT_GOALS = [{ name: 'Safety Fund', currency: 'GEL', saved: 0, target: 0, sort_order: 1 }];

// Icons a user can pick for a new category, and tile palettes.
export const CATEGORY_ICONS = [
  'groceries', 'restaurants-cafe', 'transport', 'health', 'entertainment', 'clothes',
  'household', 'utilities', 'pets', 'autoservice', 'other', 'default', 'piggybank',
];
export const PALETTE = [
  ['#E3F5E1', '#2E7D32'], ['#FFE9D6', '#B45309'], ['#E1EEFF', '#1E5BB8'], ['#FDE2E4', '#C62839'],
  ['#EFE4FF', '#6B3FB8'], ['#FCE4F1', '#B0306E'], ['#FFF3CC', '#8A6500'], ['#DDF4F2', '#0F766E'],
  ['#F3E9DD', '#7A4E1F'], ['#E6E8EC', '#3D4451'], ['#EEEEF0', '#48484A'],
];

// Currencies the National Bank of Georgia publishes rates for (plus GEL).
export const QUICK_CURRENCIES = ['GEL', 'USD', 'EUR', 'AMD'];
export const ALL_CURRENCIES = [
  'GEL', 'USD', 'EUR', 'AMD', 'GBP', 'RUB', 'TRY', 'AZN', 'UAH', 'BYN', 'KZT', 'CHF', 'CNY', 'JPY',
  'AED', 'ILS', 'PLN', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'BGN', 'RSD', 'CAD', 'AUD', 'NZD',
  'INR', 'KRW', 'SGD', 'HKD', 'EGP', 'KWD', 'QAR', 'SAR', 'UZS', 'KGS', 'TJS', 'TMT', 'MDL', 'IRR', 'ISK', 'BRL',
];

export const THEMES = [
  { id: 'orange', name: 'Оранжевая', color: '#ff8a3d' },
  { id: 'pink', name: 'Розовая', color: '#ff4f9a' },
  { id: 'green', name: 'Зелёная', color: '#4fc23a' },
  { id: 'purple', name: 'Фиолетовая', color: '#8b5cf6' },
  { id: 'blue', name: 'Голубая', color: '#2f9bff' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const KEY = 'ostatok.theme';

export function getTheme(): ThemeId {
  const t = localStorage.getItem(KEY);
  return THEMES.some((x) => x.id === t) ? (t as ThemeId) : 'orange';
}

export function applyTheme(t: ThemeId) {
  localStorage.setItem(KEY, t);
  if (t === 'orange') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

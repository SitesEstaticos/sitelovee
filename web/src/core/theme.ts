type Theme = 'light' | 'dark';

const media = window.matchMedia('(prefers-color-scheme: dark)');

export function currentTheme(): Theme {
  const forced = document.documentElement.dataset.theme as Theme | undefined;
  return forced ?? (media.matches ? 'dark' : 'light');
}

function syncThemeColor() {
  const color = currentTheme() === 'dark' ? '#120b0f' : '#fbf7f4';
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) m.content = color;
}

export function toggleTheme(): Theme {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  // Se o escolhido coincide com o do sistema, volta a seguir o sistema.
  if ((next === 'dark') === media.matches) {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem('theme');
  } else {
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
  }
  syncThemeColor();
  return next;
}

export function initTheme(onChange: (t: Theme) => void) {
  syncThemeColor();
  onChange(currentTheme());
  media.addEventListener('change', () => {
    syncThemeColor();
    onChange(currentTheme());
  });
}

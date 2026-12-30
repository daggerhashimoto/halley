export const themeKey = "halley-theme";

export function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === "light" ? "dark" : "light";
  root.dataset.theme = next;
  try {
    localStorage.setItem(themeKey, next);
  } catch {
    // The switch still works for this visit when browser storage is disabled.
  }
}

"use client";

import { useEffect } from "react";
import { MoonIcon, SunIcon } from "@/components/icons";
import {
  applyTheme,
  preferredTheme,
  THEME_STORAGE_KEY,
  type Theme,
  useTheme,
} from "@/components/theme-store";

export function ThemeToggle() {
  const theme = useTheme();

  useEffect(() => {
    const initialTheme = preferredTheme();
    applyTheme(initialTheme);
  }, []);

  const darkModeActive = theme === "dark";

  return (
    <button
      className="icon-button"
      type="button"
      onClick={() => {
        const currentTheme = document.documentElement.dataset.theme;
        const nextTheme: Theme = currentTheme === "dark" ? "light" : "dark";
        applyTheme(nextTheme);
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
        } catch {
          // Keep the applied theme for this page when persistence is blocked.
        }
      }}
      aria-label={darkModeActive ? "Activar modo claro" : "Activar modo oscuro"}
      aria-pressed={darkModeActive}
      title="Cambiar tema"
    >
      <span className="theme-icon theme-icon-sun">
        <SunIcon />
      </span>
      <span className="theme-icon theme-icon-moon">
        <MoonIcon />
      </span>
    </button>
  );
}

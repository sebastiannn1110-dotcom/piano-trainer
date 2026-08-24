"use client";

import { useEffect, useSyncExternalStore } from "react";
import { MoonIcon, SunIcon } from "@/components/icons";

type Theme = "light" | "dark";

const THEME_STORAGE_KEY = "piano-trainer.theme";
const THEME_CHANGE_EVENT = "piano-trainer:theme-change";

function preferredTheme(): Theme {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    // Storage can be blocked by browser privacy settings; the in-memory theme
    // must remain usable even when it cannot be restored.
  }
  if (stored === "light" || stored === "dark") {
    return stored;
  }

  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

function getThemeSnapshot(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function getServerThemeSnapshot(): Theme {
  return "light";
}

function subscribeToTheme(listener: () => void): () => void {
  window.addEventListener(THEME_CHANGE_EVENT, listener);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, listener);
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );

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

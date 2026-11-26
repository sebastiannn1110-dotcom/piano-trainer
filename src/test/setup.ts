import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Component unit tests run without the Next app-router provider. Navigation itself
// is exercised by production browser/API tests.
vi.mock("next/navigation", () => ({ useRouter: () => ({replace:vi.fn(),refresh:vi.fn(),push:vi.fn()}) }));

afterEach(() => {
  cleanup();
  if (typeof window !== "undefined") {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    document.documentElement.style.removeProperty("color-scheme");
  }
});

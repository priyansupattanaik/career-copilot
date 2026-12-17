import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { applyThemeToDocument } from "../theme";

describe("Marked page dark theme tokens", () => {
  const cssPath = path.resolve(__dirname, "../../globals.css");
  const cssContent = fs.readFileSync(cssPath, "utf8");

  const tokens = fs.readFileSync(path.resolve(__dirname, "../../styles/tokens.css"), "utf8");
  const dark = tokens.split('[data-theme="dark"] {')[1].split("}")[0];

  it("uses the dark canvas for the application background", () => {
    expect(dark).toContain("--wb-canvas: #191A1C;");
    expect(cssContent).toContain("--background: var(--wb-canvas);");
    expect(cssContent).toContain("--background-subtle: var(--wb-secondary);");
    expect(cssContent).toContain("--background-accent: var(--wb-secondary);");
  });

  it("distinguishes panels from inset controls", () => {
    expect(dark).toContain("--wb-panel: #191A1C;");
    expect(dark).toContain("--wb-secondary: #28292C;");
    expect(cssContent).toContain("--surface-raised: var(--wb-raised);");
    expect(cssContent).toContain("--surface-selected: var(--wb-selected);");
  });

  it("provides distinct borders for controls and separators", () => {
    expect(dark).toContain("--wb-divider: #42454C;");
    expect(dark).toContain("--wb-control: #9599A2;");
    expect(cssContent).toContain("--border-subtle: var(--wb-divider);");
  });

  it("does not use dark blue palette codes in [data-theme=\"dark\"] tokens", () => {
    // Extract [data-theme="dark"] token block
    const darkBlockMatch = tokens.match(/\[data-theme="dark"\]\s*\{([^}]+)\}/);
    expect(darkBlockMatch).not.toBeNull();
    const darkBlock = darkBlockMatch![1];

    const forbiddenBlueHex = [
      "#0b1220",
      "#111c2d",
      "#162942",
      "#17263b",
      "#142b45",
      "#101a2a",
      "#183a5b",
      "#14243b",
    ];
    for (const hex of forbiddenBlueHex) {
      expect(darkBlock).not.toContain(hex);
    }
  });

  it("uses the themed panel for the sidebar", () => {
    expect(tokens).toContain("--wb-sidebar: var(--wb-panel);");
    expect(dark).not.toMatch(/#101c2d|#0b1220/i);
  });

  it("uses panel surfaces for workspace cards", () => {
    const workspace = fs.readFileSync(path.resolve(__dirname, "../../styles/workbench.css"), "utf8");
    expect(workspace).toContain("--surface-1: var(--wb-panel);");
    expect(workspace).toMatch(/\.wb-surface\s*\{\s*background-color: var\(--surface-1\);/);
    expect(cssContent).toContain("--app-panel: var(--surface-raised);");
  });

  it("shares the same canvas with authentication", () => {
    const auth = fs.readFileSync(path.resolve(__dirname, "../../features/auth/auth.css"), "utf8");
    expect(auth).toContain("background: var(--auth-bg);");
    expect(auth).toContain("--auth-bg: var(--wb-canvas);");
  });
});

describe("applyThemeToDocument", () => {
  let docMock: {
    documentElement: {
      attributes: Record<string, string>;
      style: Record<string, string>;
      setAttribute: (k: string, v: string) => void;
      getAttribute: (k: string) => string | undefined;
      removeAttribute: (k: string) => void;
    };
    metaMock: {
      attributes: Record<string, string>;
      setAttribute: (k: string, v: string) => void;
      getAttribute: (k: string) => string | undefined;
    };
    querySelector: (selector: string) => unknown;
  };

  beforeEach(() => {
    const metaMock = {
      attributes: { name: "theme-color", content: "" } as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attributes[k] = v;
      },
      getAttribute(k: string) {
        return this.attributes[k];
      },
    };

    docMock = {
      documentElement: {
        attributes: {},
        style: {},
        setAttribute(k: string, v: string) {
          this.attributes[k] = v;
        },
        getAttribute(k: string) {
          return this.attributes[k];
        },
        removeAttribute(k: string) {
          delete this.attributes[k];
        },
      },
      metaMock,
      querySelector(selector: string) {
        if (selector === 'meta[name="theme-color"]') {
          return this.metaMock;
        }
        return null;
      },
    };
    (globalThis as unknown as { document: unknown }).document = docMock;
  });

  afterEach(() => {
    delete (globalThis as unknown as { document?: unknown }).document;
  });

  it("applies dark theme, colorScheme, and #191A1C meta theme-color", () => {
    applyThemeToDocument("dark");
    expect(docMock.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(docMock.documentElement.style.colorScheme).toBe("dark");
    expect(docMock.metaMock.getAttribute("content")).toBe("#191A1C");
  });

  it("applies light theme, colorScheme, and light meta theme-color", () => {
    applyThemeToDocument("light");
    expect(docMock.documentElement.getAttribute("data-theme")).toBe("light");
    expect(docMock.documentElement.style.colorScheme).toBe("light");
    expect(docMock.metaMock.getAttribute("content")).toBe("#FFFFFF");
  });
});

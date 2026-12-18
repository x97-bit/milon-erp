// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Package } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LauncherAppIcon } from "@/components/launcher/LauncherAppIcon";
import { getMilonAppHue } from "@/lib/milonAppHues";

const { catalog, saleImage, inventoryImage } = vi.hoisted(() => {
  const saleImage = "/brand/launcher-ios/new-sale.a1b2c3d4.webp";
  const inventoryImage = "/brand/launcher-ios/inventory.e5f6a7b8.webp";
  return {
    saleImage,
    inventoryImage,
    catalog: {
      "/new-sale": saleImage,
      "/inventory": inventoryImage,
    } as Record<string, string>,
  };
});

vi.mock("@/lib/launcherIosArtwork", () => ({ LAUNCHER_IOS_ARTWORK: catalog }));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  catalog["/new-sale"] = saleImage;
  catalog["/inventory"] = inventoryImage;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function renderIcon(href = "/new-sale", eager?: boolean) {
  act(() => root.render(h(LauncherAppIcon, { href, icon: Package, eager })));
}

function failImage() {
  const image = container.querySelector("img")!;
  act(() => image.dispatchEvent(new Event("error")));
}

describe("LauncherAppIcon", () => {
  it("uses the exact catalog URL in a native decorative image", () => {
    act(() =>
      root.render(
        h(LauncherAppIcon, {
          href: "/new-sale",
          icon: Package,
          className: "custom-visual",
        })
      )
    );
    const wrapper = container.querySelector(".launcher-3d-visual")!;
    const image = wrapper.querySelector("img")!;
    expect(wrapper.classList.contains("custom-visual")).toBe(true);
    expect(wrapper.getAttribute("aria-hidden")).toBe("true");
    expect(image.getAttribute("src")).toBe(saleImage);
    expect(image.classList.contains("launcher-3d-image")).toBe(true);
    expect(image.classList.contains("launcher-ios-image")).toBe(true);
    expect(image.getAttribute("alt")).toBe("");
    expect(image.getAttribute("aria-hidden")).toBe("true");
    expect(image.getAttribute("decoding")).toBe("async");
    expect(image.getAttribute("width")).toBe("160");
    expect(image.getAttribute("height")).toBe("160");
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("");
    expect(container.querySelector("[aria-label], [title]")).toBeNull();
  });

  it("defaults to lazy loading and honors eager loading", () => {
    renderIcon();
    expect(container.querySelector("img")?.getAttribute("loading")).toBe(
      "lazy"
    );
    renderIcon("/new-sale", true);
    expect(container.querySelector("img")?.getAttribute("loading")).toBe(
      "eager"
    );
    renderIcon("/new-sale", false);
    expect(container.querySelector("img")?.getAttribute("loading")).toBe(
      "lazy"
    );
  });

  it("retains a hue-styled application vector fallback after an image error", () => {
    renderIcon();
    failImage();
    const fallback = container.querySelector<SVGElement>(
      "svg.launcher-icon-fallback"
    )!;
    expect(container.querySelector("img")).toBeNull();
    expect(fallback.getAttribute("data-counter-icon")).toBe("application");
    expect(fallback.getAttribute("width")).toBe("28");
    expect(fallback.getAttribute("height")).toBe("28");
    expect(fallback.getAttribute("aria-hidden")).toBe("true");
    expect(fallback.getAttribute("focusable")).toBe("false");
    const expectedStyle = document.createElement("span").style;
    expectedStyle.color = getMilonAppHue("/new-sale")!;
    expect(fallback.style.color).toBe(expectedStyle.color);
    expect(container.textContent).toBe("");

    renderIcon();
    expect(container.querySelector("svg")).toBe(fallback);
    expect(container.querySelector("img")).toBeNull();
  });

  it("recovers when href changes, including routes sharing an image URL", () => {
    catalog["/inventory"] = saleImage;
    renderIcon();
    failImage();
    renderIcon("/inventory");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(saleImage);
    expect(container.querySelector("svg")).toBeNull();
    renderIcon("/new-sale");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(saleImage);
  });

  it("recovers when the catalog URL changes for the same href", () => {
    renderIcon();
    failImage();
    catalog["/new-sale"] = "/brand/launcher-ios/new-sale.c9d0e1f2.webp";
    renderIcon();
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      catalog["/new-sale"]
    );
    expect(container.querySelector("svg")).toBeNull();
  });

  it.each(["/not-in-catalog", "/inventory?view=all", "constructor"])(
    "immediately uses the fallback without an image for unknown href %s",
    href => {
      renderIcon(href);
      expect(container.querySelector("img")).toBeNull();
      expect(
        container.querySelector("svg.launcher-icon-fallback")
      ).not.toBeNull();
      expect(container.querySelector(".launcher-3d-visual")).not.toBeNull();
      expect(container.textContent).toBe("");
    }
  );

  it("keeps the parent's labeled link with no nested interactive elements", () => {
    act(() =>
      root.render(
        h(
          "a",
          { href: "/new-sale", "aria-label": "New sale" },
          h(LauncherAppIcon, { href: "/new-sale", icon: Package })
        )
      )
    );
    const link = container.querySelector("a")!;
    const wrapper = link.querySelector(".launcher-3d-visual")!;
    const interactiveSelector =
      "a, button, input, select, textarea, summary, [role='button'], [role='link'], [tabindex], [contenteditable='true']";
    expect(wrapper.querySelector(interactiveSelector)).toBeNull();
    failImage();
    expect(container.querySelector("a")).toBe(link);
    expect(link.getAttribute("href")).toBe("/new-sale");
    expect(link.getAttribute("aria-label")).toBe("New sale");
    expect(link.querySelector(".launcher-3d-visual")).toBe(wrapper);
    expect(wrapper.querySelector("svg.launcher-icon-fallback")).not.toBeNull();
    expect(wrapper.querySelector(interactiveSelector)).toBeNull();
    expect(wrapper.querySelector("[aria-label], [title]")).toBeNull();
    expect(link.textContent).toBe("");
  });
});

/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOWNLOAD_3MF, DOWNLOAD_STL } from "../src/webview/exportActions";
import { DownloadMenu } from "../src/webview/DownloadMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("DownloadMenu", () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(onDownload = vi.fn()) {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(DownloadMenu, { onDownload }));
    });
    return onDownload;
  }

  const button = () => container.querySelector(".mb-download-button") as HTMLButtonElement;
  const items = () => [...container.querySelectorAll("[role='menuitem']")] as HTMLButtonElement[];

  it("opens a drop-up with STL and 3MF and downloads the chosen format", () => {
    const onDownload = render();
    expect(container.textContent).toContain("Download");
    expect(items()).toHaveLength(0);

    act(() => button().click());
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(items().map((item) => item.textContent)).toEqual(["STL", "3MF"]);

    act(() => items()[0]!.click());
    expect(onDownload).toHaveBeenCalledWith(DOWNLOAD_STL);
    expect(items()).toHaveLength(0);

    act(() => button().click());
    act(() => items()[1]!.click());
    expect(onDownload).toHaveBeenCalledWith(DOWNLOAD_3MF);
  });

  it("closes without downloading on a second click, Escape, or a click outside", () => {
    const onDownload = render();
    act(() => button().click());
    act(() => button().click());
    expect(items()).toHaveLength(0);

    act(() => button().click());
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(items()).toHaveLength(0);

    act(() => button().click());
    act(() => {
      items()[0]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(items()).toHaveLength(2);

    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(items()).toHaveLength(0);
    expect(onDownload).not.toHaveBeenCalled();
  });

  it("ignores keys other than Escape while the menu is open", () => {
    render();
    act(() => button().click());
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
    expect(items()).toHaveLength(2);
  });
});

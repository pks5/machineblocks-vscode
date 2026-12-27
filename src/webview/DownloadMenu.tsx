import { useEffect, useRef, useState } from "react";
import { DOWNLOAD_3MF, DOWNLOAD_STL } from "./exportActions";

export interface DownloadMenuProps {
  onDownload(actionId: string): void;
}

/** Download button in the lower left of the 3D view; the menu opens upward with STL and 3MF. */
export function DownloadMenu({ onDownload }: DownloadMenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOutside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const choose = (actionId: string) => {
    setOpen(false);
    onDownload(actionId);
  };

  return (
    <div className="mb-download" ref={root}>
      {open && (
        <div className="mb-download-menu" role="menu" aria-label="Download format">
          <button type="button" role="menuitem" onClick={() => choose(DOWNLOAD_STL)}>
            STL
          </button>
          <button type="button" role="menuitem" onClick={() => choose(DOWNLOAD_3MF)}>
            3MF
          </button>
        </div>
      )}
      <button
        type="button"
        className="mb-download-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        Download
      </button>
    </div>
  );
}

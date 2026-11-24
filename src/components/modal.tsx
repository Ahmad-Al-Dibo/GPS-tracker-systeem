"use client";

// Modal — centraal invoervenster voor toevoegen/bijwerken (vervangt de
// inline formulieren die onderaan de pagina "opdoken" en veel scrollen
// kostten). Donker thema via de bestaande remap (.text-slate-900 → wit
// etc.); geen portal zodat de .app-context-stijlen blijven gelden.
import { useEffect, type ReactNode } from "react";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** Titel in de sticky kopbalk */
  title?: string;
  children: ReactNode;
  /** Paneelbreedte */
  size?: "sm" | "md" | "lg";
}

const WIDTH = {
  sm: "max-w-md",
  md: "max-w-2xl",
  lg: "max-w-4xl",
} as const;

export function Modal({ open, onClose, title, children, size = "md" }: ModalProps) {
  // ESC sluit + scroll vergrendelen zodat de pagina erachter niet meebeweegt
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto p-4 sm:p-6">
      {/* Backdrop: klik sluit */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`fade-in relative z-10 my-6 w-full ${WIDTH[size]} overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Sluiten"
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {/* Scrollbaar invoer-gebied: velden raken nooit buiten beeld */}
        <div className="max-h-[calc(100vh-11rem)] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export default Modal;

"use client";

import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { CrossIcon } from "./icons";

/** A native modal dialog: focus is kept inside, and Escape closes it. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // A layout effect closes the dialog before React removes it, which is what
  // lets the browser return focus to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="m-auto max-h-[92dvh] w-[min(34rem,calc(100vw-1.5rem))] animate-rise rounded-[28px] bg-paper p-0 text-ink max-sm:mb-3"
    >
      <div className="p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="font-display text-[30px] font-medium leading-tight tracking-[-0.025em]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 grid size-11 shrink-0 place-items-center rounded-full hover:bg-sage">
            <CrossIcon />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

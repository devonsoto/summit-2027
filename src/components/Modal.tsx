import { useId, useLayoutEffect, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { IconClose } from './Icons';

interface ModalProps {
  title: string;
  /** Small line above the title, e.g. "Step 2 of 7". */
  eyebrow?: string;
  onClose: () => void;
  size?: 'small' | 'medium' | 'large';
  /** Keep a steady height from step to step, so buttons in the footer do not move. */
  tall?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * A native <dialog> opened with showModal(): the browser traps focus, makes
 * the rest of the page inert, closes on Escape and returns focus afterwards.
 */
export function Modal({ title, eyebrow, onClose, size = 'medium', tall = false, children, footer }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    // Start at the field or button marked for it, otherwise at the heading; never on the Close button.
    // (React's autoFocus cannot do this: it runs while the dialog is still closed.)
    const wanted = dialog.querySelector<HTMLElement>('[data-autofocus]');
    (wanted ?? headingRef.current)?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
      // Hand focus back to whatever opened the dialog (browsers do not always do this on unmount).
      if (opener?.isConnected && !opener.closest('dialog:not([open])')) opener.focus({ preventScroll: true });
    };
  }, []);

  const onBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === ref.current) onClose();
  };

  return (
    <dialog
      ref={ref}
      className={`modal modal-${size}${tall ? ' modal-tall' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // React bubbles `cancel` from a nested dialog (a confirmation) to this one; only react to our own.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onMouseDown={onBackdrop}
    >
      <div className="modal-inner">
        <header className="modal-head">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </dialog>
  );
}

interface ConfirmProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, danger, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Modal
      title={title}
      size="small"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="button" onClick={onCancel} data-autofocus>
            Cancel
          </button>
          <button type="button" className={danger ? 'button button-danger' : 'button button-primary'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-text">{children}</div>
    </Modal>
  );
}

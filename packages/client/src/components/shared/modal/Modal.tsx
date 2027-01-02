import { cn } from 'cn';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { useClickOutside } from '@yuji/client/hooks/useClickOutside';

import type { FC, ReactNode } from 'react';

export const ModalHeader: FC<{ readonly title: ReactNode }> = ({ title }) => (
  <div className="modal-header">
    <div className="header-title">{title}</div>
  </div>
);

export const ModalFooter: FC<{ readonly children: ReactNode; readonly className?: string }> = ({ children, className }) => (
  <div className={cn('modal-footer', className)}>{children}</div>
);

interface ModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly className?: string;
  readonly containerClassName?: string;
}

export const Modal: FC<ModalProps> = ({ isOpen, onClose, children, className, containerClassName }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useClickOutside(containerRef, onClose, undefined, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div className={cn('modal-overlay', className)}>
      <div ref={containerRef} className={cn('modal-container', containerClassName)}>
        {children}
      </div>
    </div>,
    document.body,
  );
};

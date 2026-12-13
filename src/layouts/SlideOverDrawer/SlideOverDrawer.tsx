import { useEffect, type ReactNode } from 'react';
import cn from 'classnames';
import './SlideOverDrawer.css';

export interface SlideOverDrawerProps {
  open: boolean;
  onClose: () => void;
  width?: string | number;
  label?: string;
  backdrop?: ReactNode;
  children?: ReactNode;
  className?: string;
}

function SlideOverDrawer({
  open,
  onClose,
  width = 320,
  label = '侧边抽屉',
  backdrop,
  children,
  className = '',
}: SlideOverDrawerProps) {
  useEffect(() => {
    if (!open) {
      return () => {};
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  const panelWidth = typeof width === 'number' ? `${width}px` : width;

  return (
    <>
      {backdrop ? (
        <div
          className={cn('slide-over-drawer-backdrop', { 'is-open': open })}
          aria-hidden={!open}
        >
          {backdrop}
        </div>
      ) : null}

      <aside
        role="dialog"
        aria-modal={open}
        aria-label={label}
        aria-hidden={!open}
        className={cn(
          'slide-over-drawer-panel',
          { 'is-open': open },
          className,
        )}
        style={{ width: panelWidth }}
      >
        {children}
      </aside>
    </>
  );
}

export default SlideOverDrawer;

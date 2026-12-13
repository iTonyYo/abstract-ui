import type { CSSProperties, ReactNode } from 'react';
import cn from 'classnames';
import SlideOverDrawer from 'layouts/SlideOverDrawer';
import './AdaptiveShell.css';

export type SidebarPresentation = 'docked' | 'drawer';

export interface AdaptiveShellProps {
  main: ReactNode;
  sidebar?: ReactNode;
  sidebarVisible?: boolean;
  sidebarMode?: SidebarPresentation;
  sidebarWidth?: number;
  drawerWidth?: string | number;
  drawerOpen?: boolean;
  drawerLabel?: string;
  drawerTrigger?: ReactNode;
  drawerBackdrop?: ReactNode;
  onDrawerClose?: () => void;
  className?: string;
}

function AdaptiveShell({
  main,
  sidebar,
  sidebarVisible = false,
  sidebarMode = 'docked',
  sidebarWidth = 337,
  drawerWidth = 320,
  drawerOpen = false,
  drawerLabel = '清单列表',
  drawerTrigger,
  drawerBackdrop,
  onDrawerClose = () => {},
  className = '',
}: AdaptiveShellProps) {
  const isDocked =
    sidebarVisible && sidebarMode === 'docked' && sidebarWidth > 0;
  const isDrawer = sidebarVisible && sidebarMode === 'drawer';

  const mainStyle = {
    '--shell-dock-width': isDocked ? `${sidebarWidth}px` : '0px',
  } as CSSProperties;

  return (
    <div className={cn('adaptive-shell', className)}>
      <div className="adaptive-shell-main" style={mainStyle}>
        {main}
      </div>

      {isDocked && sidebar ? (
        <aside
          className="adaptive-shell-sidebar-dock"
          style={{ width: `${sidebarWidth}px` }}
          aria-label={drawerLabel}
        >
          {sidebar}
        </aside>
      ) : null}

      {isDrawer && drawerTrigger ? (
        <div className="adaptive-shell-drawer-trigger">{drawerTrigger}</div>
      ) : null}

      {isDrawer && sidebar ? (
        <SlideOverDrawer
          open={drawerOpen}
          onClose={onDrawerClose}
          width={drawerWidth}
          label={drawerLabel}
          backdrop={drawerBackdrop}
        >
          {sidebar}
        </SlideOverDrawer>
      ) : null}
    </div>
  );
}

export default AdaptiveShell;

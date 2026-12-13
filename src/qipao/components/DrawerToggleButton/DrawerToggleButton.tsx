import type { ButtonHTMLAttributes } from 'react';
import cn from 'classnames';
import './DrawerToggleButton.css';

export interface DrawerToggleButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  expanded: boolean;
  labelWhenClosed?: string;
  labelWhenOpen?: string;
}

function DrawerToggleButton({
  expanded,
  labelWhenClosed = '打开清单列表',
  labelWhenOpen = '关闭清单列表',
  className = '',
  type = 'button',
  ...restProps
}: DrawerToggleButtonProps) {
  return (
    <button
      type={type}
      className={cn('drawer-toggle-button', className)}
      aria-expanded={expanded}
      aria-label={expanded ? labelWhenOpen : labelWhenClosed}
      {...restProps}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        aria-hidden="true"
      >
        {expanded ? (
          <>
            <path
              d="M4 4L14 14"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M14 4L4 14"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        ) : (
          <>
            <path
              d="M2.5 4.5H15.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M2.5 9H15.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M2.5 13.5H15.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
    </button>
  );
}

export default DrawerToggleButton;

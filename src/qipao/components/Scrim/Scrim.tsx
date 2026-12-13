import type { HTMLAttributes } from 'react';
import cn from 'classnames';
import './Scrim.css';

export type ScrimProps = HTMLAttributes<HTMLDivElement>;

function Scrim({ className = '', ...restProps }: ScrimProps) {
  return <div className={cn('scrim', className)} {...restProps} />;
}

export default Scrim;

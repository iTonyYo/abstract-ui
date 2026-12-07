import type { AnchorHTMLAttributes } from 'react';
import cn from 'classnames';

import isEmpty from 'utilities/isEmpty';

import CleanHref from 'components/CleanHref';

import BrickCover from './BrickCover';
import BrickDescription from './BrickDescription';
import BrickTitle from './BrickTitle';
import type { BrickCoverData, BrickData } from './collections';

import './Brick.css';

export interface BrickProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  data: BrickData;
  className?: string;
}

function isCoverData(
  cover: BrickCoverData | string | undefined,
): cover is BrickCoverData {
  return typeof cover === 'object' && cover !== null && !isEmpty(cover);
}

function Brick({
  data: { title, cover, description, sturl },
  className = '',
  ...restProps
}: BrickProps) {
  const hasCover = isCoverData(cover);
  const hasTitle = !isEmpty(title);
  const hasDescription = !isEmpty(description);

  return (
    <CleanHref
      to={sturl}
      className={cn('unselectable brick', className, {
        'has-cover': hasCover,
        'no-cover': !hasCover,

        'has-title': hasTitle,
        'no-title': !hasTitle,

        'has-description': hasDescription,
        'no-description': !hasDescription,
      })}
      {...restProps}
    >
      {hasCover && (
        <BrickCover size={`${cover.width} ${cover.height}`} src={cover.src} />
      )}

      {hasTitle && <BrickTitle>{title}</BrickTitle>}

      {hasDescription && <BrickDescription>{description}</BrickDescription>}
    </CleanHref>
  );
}

export default Brick;

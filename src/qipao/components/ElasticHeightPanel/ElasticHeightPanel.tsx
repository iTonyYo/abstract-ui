import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';
import SimpleBar from 'simplebar-react';
import 'simplebar-react/dist/simplebar.min.css';

import merge from 'utilities/merge';
import parse2dSizeProp from 'utilities/parse2dSizeProp';

import PaddingBox from 'layouts/PaddingBox';

import './ElasticHeightPanel.css';

export interface ElasticHeightPanelProps extends HTMLAttributes<HTMLDivElement> {
  /** 格式："宽 极限高度"，例："240px 480px" */
  size?: string;
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
}

/**
 * <ElasticHeightPanel />
 *
 * 💥特点，
 *   1️⃣高度弹性但有极限；
 */
function ElasticHeightPanel({
  size = 'auto',
  children,
  style = {},
  className = '',
  ...restProps
}: ElasticHeightPanelProps) {
  const { width, height } = parse2dSizeProp({
    size,
    placeholder: { width: 'auto', height: 'auto' },
  });

  const heightDigits = typeof height === 'string' ? height.match(/\d+/g) : null;
  const simpleBarStyle: CSSProperties = heightDigits
    ? { maxHeight: `${Number(heightDigits[0])}px`, width: '100%' }
    : { width: '100%' };

  return (
    <PaddingBox
      padding="1px"
      className={cn('elastic-height-panel', className)}
      style={merge<CSSProperties>({ width }, style)}
      {...restProps}
    >
      <SimpleBar style={simpleBarStyle}>{children}</SimpleBar>
    </PaddingBox>
  );
}

export default ElasticHeightPanel;

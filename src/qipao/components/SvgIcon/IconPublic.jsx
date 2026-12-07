import PropTypes from 'prop-types';

import SvgIcon from './SvgIcon';
import SvgPublic24Px from './public-24px.svg';

const IconPublic = ({ size = '24px', ...restProps } = {}) => (
  <SvgIcon
    size={size}
    src={SvgPublic24Px}
    className="icon-public"
    {...restProps}
  />
);

IconPublic.propTypes = {
  size: PropTypes.string,
};

export default IconPublic;

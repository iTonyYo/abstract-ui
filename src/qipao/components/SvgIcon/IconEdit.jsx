import PropTypes from 'prop-types';

import SvgIcon from './SvgIcon';
import SvgEdit24Px from './create-24px.svg';

const IconEdit = ({ size = '24px', ...restProps } = {}) => (
  <SvgIcon size={size} src={SvgEdit24Px} className="icon-edit" {...restProps} />
);

IconEdit.propTypes = {
  size: PropTypes.string,
};

export default IconEdit;

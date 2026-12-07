/**
 * strongPasswordPattern:
 * /^(?=.*[A-Za-z])(?=.*\d)(?=.*[$@$!%*#?&])[A-Za-z\d$@$!%*#?&]{8,18}$/
 */

import size from './size.ts';

const hasDigitSize = (password: string): boolean => {
  const digitPattern = /\d/;

  return (
    digitPattern.test(password) && size(password) >= 8 && size(password) <= 18
  );
};

export default hasDigitSize;

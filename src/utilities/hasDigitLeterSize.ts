import size from './size.ts';

const hasDigitLeterSize = (password: string): boolean => {
  const letterPattern = /[A-Za-z]/;
  const digitPattern = /\d/;

  return (
    letterPattern.test(password) &&
    digitPattern.test(password) &&
    size(password) >= 8
  );
};

export default hasDigitLeterSize;

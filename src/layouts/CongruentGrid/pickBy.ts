export default function pickBy<T extends Record<string, unknown>>(
  object: T | undefined,
  predicate: (key: string) => boolean,
): Partial<T> {
  const obj: Partial<T> = {};

  if (!object) {
    return obj;
  }

  for (const key in object) {
    if (Object.hasOwn(object, key) && predicate(key)) {
      obj[key] = object[key];
    }
  }

  return obj;
}

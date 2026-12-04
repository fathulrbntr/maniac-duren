export function scanQueueLocks() {
  const tails = new Map();
  return {
    request(name, options, callback) {
      if (options.ifAvailable && tails.has(name)) return Promise.resolve(callback(null));
      const previous = tails.get(name) || Promise.resolve();
      const result = previous.then(() => callback({ name }));
      const tail = result
        .catch(() => {})
        .finally(() => {
          if (tails.get(name) === tail) tails.delete(name);
        });
      tails.set(name, tail);
      return result;
    },
  };
}
export function scanQueueStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}
export const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

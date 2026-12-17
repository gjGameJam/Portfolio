// A stable number in [0, 1) from a string, so anything varied per project (a spoke's
// length, a drift rhythm) is the same on every load. `salt` gives independent numbers
// for the same string.
export function hash(text, salt = 0) {
  let x = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i++) {
    x ^= text.charCodeAt(i);
    x = Math.imul(x, 16777619);
  }
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519);
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

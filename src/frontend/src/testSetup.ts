// Bind jsdom's in-memory localStorage when Node's built-in global getter masks it
const jsdomWindow = (globalThis as { jsdom?: { window?: Window } }).jsdom
  ?.window;

if (jsdomWindow?.localStorage) {
  Object.defineProperty(globalThis, "localStorage", {
    value: jsdomWindow.localStorage,
    configurable: true,
    writable: true,
  });
}

// One compatibility boundary for all financial and draft clients. Some embedded
// browsers provide getRandomValues but not randomUUID. This does not authorize
// non-TLS traffic or substitute a predictable identity if Web Crypto is absent.
export function installBrowserUuid(provider: Crypto | undefined) {
  if (!provider || typeof provider.randomUUID === 'function' ||
      typeof provider.getRandomValues !== 'function' || !Object.isExtensible(provider)) return;
  Object.defineProperty(provider, 'randomUUID', {
    configurable: true, writable: true,
    value() {
      const bytes = provider.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
      return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    },
  });
}
if (typeof window !== 'undefined') installBrowserUuid(window.crypto);

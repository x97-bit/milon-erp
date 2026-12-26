import { expect, it, vi } from 'vitest';
import { installBrowserUuid } from '../client/src/lib/browserUuid';

it('preserves the native implementation, including repeat installation', () => {
  const native = vi.fn();
  const provider = { randomUUID: native } as unknown as Crypto;
  installBrowserUuid(provider); installBrowserUuid(provider);
  expect(provider.randomUUID).toBe(native);
});
it('formats a new strong RFC 4122 v4 identifier per operation on older renderers', () => {
  const provider = { getRandomValues: vi.fn((a: Uint8Array) => a.fill(255)) } as unknown as Crypto;
  installBrowserUuid(provider);
  expect(provider.randomUUID()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  provider.randomUUID();
  expect(provider.getRandomValues).toHaveBeenCalledTimes(2);
});
it('never invents an identifier when strong random bytes are unavailable', () => {
  const none = {} as Crypto;
  installBrowserUuid(none); expect(none.randomUUID).toBeUndefined();
  const rejected = { getRandomValues() { throw Error('unavailable'); } } as unknown as Crypto;
  installBrowserUuid(rejected); expect(() => rejected.randomUUID()).toThrow('unavailable');
});

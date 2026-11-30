import { describe, it, expect } from 'vitest';
import { resolveKeyEnv } from '../../services/declarative-config.js';

describe('declarative config keyEnv (ELP)', () => {
  it('reads the key from the named variable and applies the prefix', () => {
    expect(resolveKeyEnv({ platform: 'cloudflare', keyEnv: 'CF_TOKEN', keyPrefix: 'acct:' }, { CF_TOKEN: ' tok ' }).key).toBe('acct:tok');
  });
  it('leaves the key empty when the variable is unset, so the entry is skipped', () => {
    expect(resolveKeyEnv({ platform: 'cloudflare', keyEnv: 'CF_TOKEN' }, {}).key).toBeUndefined();
  });
  it('an inline key wins over keyEnv', () => {
    expect(resolveKeyEnv({ platform: 'groq', key: 'inline', keyEnv: 'X_KEY' }, { X_KEY: 'env' }).key).toBe('inline');
  });
});

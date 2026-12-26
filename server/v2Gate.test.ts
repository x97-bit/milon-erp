import { afterEach,describe,expect,it,vi } from 'vitest';
import {requireV2,v2Enabled,v2Features} from './v2Gate';

afterEach(()=>vi.unstubAllEnvs());
describe('development-only store capability gating',()=>{
  it.each(v2Features)('isolates %s and requires an exact grant',feature=>{
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({A:[feature]}));
    expect(v2Enabled('A',feature)).toBe(true);
    expect(v2Enabled('A','other')).toBe(false);
    expect(()=>requireV2('B',feature)).toThrow();
    vi.stubEnv('NODE_ENV','production');
    expect(()=>requireV2('A',feature)).toThrow();
  });
  it.each(['','null','{}','{','{"A":["*"]}','{"A":["bank",false]}','{"A":"bank"}'])('refuses %s',input=>{
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',input);
    expect(v2Enabled('A','bank')).toBe(false);
    expect(v2Enabled('constructor','bank')).toBe(false);
  });
});

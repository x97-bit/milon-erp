import {readFileSync,statSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
const fixture=(name:string)=>new URL(`./fixtures/featuresV2/${name}`,import.meta.url);
const read=(name:string)=>JSON.parse(readFileSync(fixture(name),'utf8'));
describe('features recorded execution evidence — no full-feature closure from partial probes',()=>{
  it('reconciles executed isolated MySQL guest sale and inventory cost without duplicate posting',()=>{
    const e=read('database.json');
    expect(e.moduleName).toBe('features');expect(e.storeA).not.toBe(e.storeB);
    expect(e.result.checks).toHaveLength(4);expect(e.result.checks.every((x:any)=>x.verified===true)).toBe(true);
    expect(e.result.report).toEqual({totalDinar:250000,costDinar:200000,profitDinar:50000});
    expect(e.result.cashRows).toEqual([{amount_iqd:250000,direction:'in'}]);
    expect(e.result.movement).toEqual([{movement_type:'in',quantity:1},{movement_type:'out',quantity:1}]);
    expect(e.result.checks.flatMap((x:any)=>x.featureIds)).toEqual(expect.arrayContaining(['F002','F003','F006','F008','F010','F011','F023']));
    expect(e.result.checks[3].workflow).toContain('rejected by server');
    expect(e.result.limitations.length).toBeGreaterThan(0);
  });
  it('keeps exactly all 65 original entries, actual before/after browser run details, and explicit limitations',()=>{
    const r=read('matrix.json');expect(r.entries).toHaveLength(65);
    expect(new Set(r.entries.map((e:any)=>e.id)).size).toBe(65);
    expect(r.summary.executed).toBe(65);expect(r.summary.fullyVerified).toBe(0);
    expect(r.execution.sharedBrowser).toBe(false);
    expect(r.beforeRoot).toBe('read-only-eight23');
    expect(statSync(fixture('matrix.json')).size).toBeLessThan(1000000);
    expect(r.fixtureNotice).toContain('not a new browser or database execution');
    for(const e of r.entries){
      expect(e.verified).toBe(false);expect(e.remaining).toBeTruthy();
      expect(e.runs.map((x:any)=>x.source)).toContain('before');expect(e.runs.map((x:any)=>x.source)).toContain('after');
      for(const x of e.runs){
        if(x.stage==='bundle'){expect(x.error).toBeTruthy();continue;}
        expect(['desktop','mobile']).toContain(x.device);expect(['owner','granted','denied']).toContain(x.role);
        if(x.rendered){
          if(e.id==='F004')expect(x.initial.url).toMatch(/^\/(reports|accounting)/);
          else expect(x.initial.text).toBeTruthy();
          expect(x.actions.length).toBeGreaterThan(0);expect(Array.isArray(x.trace)).toBe(true);
        }else expect(x.error||x.browserErrors?.length||x.initial?.renderError||x.initial?.text==='').toBeTruthy();
      }
    }
  });
  it('proves supplier submission and Escape cancellation in both actual versions on desktop and mobile',()=>{
    const r=read('matrix.json');const e=r.entries.find((x:any)=>x.id==='F006');
    for(const source of ['before','after'])for(const device of ['desktop','mobile']){
      const x=e.runs.find((x:any)=>x.source===source&&x.device===device&&x.role==='owner');
      expect(x.rendered).toBe(true);expect(x.browserErrors).toEqual([]);
      const a=x.actions.find((x:any)=>x.action==='supplier-submit');
      expect(a.mutation.path).toBe('suppliers.create');expect(a.visibleCreated).toBe(true);
      expect(a.mutation.input.name).toBe('مورد تحقق محفوظ');expect(a.mutation.input.phone).toBe('07700000002');
      expect(x.actions.find((x:any)=>x.action==='Escape-cancel').dialogsRemaining).toBe(0);
      expect(x.trace.some((t:any)=>t.path==='suppliers.create'&&t.type==='mutation')).toBe(true);
      expect(x.trace.some((t:any)=>t.path==='suppliers.list'&&t.type==='query')).toBe(true);
    }
    for(const source of ['before','after']){
      const denied=e.runs.find((x:any)=>x.source===source&&x.role==='denied');
      expect(denied.roleEvidence.businessCalls).toBe(0);expect(denied.roleEvidence.privateChildMounted).toBe(false);
    }
    expect(r.limitations.join(' ')).toContain('not native Electron');
  });
  it('contains only portable sanitized synthetic evidence, not external paths or connections',()=>{
    for(const name of ['matrix.json','database.json']){
      const text=readFileSync(fixture(name),'utf8');expect(text).not.toContain('/home/ubuntu/');
      expect(text).not.toMatch(/mysql:\/\/|DATABASE_URL|DB_NAME/);
    }
  });
});

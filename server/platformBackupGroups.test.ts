import { describe, expect, it, vi } from 'vitest';
import { platformBackupTables, platformGroups, validatePlatformSnapshot } from './platformBackupGroups';
import { PARTY_BACKUP_TABLES } from './backupPartyDirectory';
vi.mock('./db', () => ({ db: {}, pool: {} }));
import { backupCatalogForInstalledSchema as catalog, TABLES_TO_BACKUP } from './scheduledBackup';
const all = Object.keys(platformBackupTables), renewal = ['renewal_requests','renewal_request_events'];
const absentDirectory = ['store_customers', 'customer_guest_sales', 'customer_contract_links'];
import { REM24_BACKUP_TABLES } from './backupRem24';
const absentParty = [...Object.keys(PARTY_BACKUP_TABLES), ...Object.keys(REM24_BACKUP_TABLES)];
const keys = (o: object) => Object.keys(o).sort();
describe('optional platform schemas are preserved across switch-off', () => {
 it('keeps all prior tables and no uninstalled schema on an old database',()=>expect(keys(catalog([],false,{}))).toEqual(Object.keys(TABLES_TO_BACKUP).filter(n=>![...all,...renewal,...absentDirectory,...absentParty].includes(n)).sort()));
 it('records every installed platform table, even with all flags disabled',()=>expect(keys(catalog([...all,...renewal],false,{}))).toEqual(keys(TABLES_TO_BACKUP).filter(n=>![...absentDirectory,...absentParty].includes(n))));
 it('refuses either workflow relation without the base directory',()=>{
  for (const table of absentDirectory.slice(1)) expect(()=>catalog([...all,...renewal,table],false,{})).toThrow(/incomplete/i);
 });
 it('keeps the B2 request guard independent',()=>{expect(()=>catalog(all,true,{})).toThrow(/incomplete/);expect(()=>catalog([...all,renewal[0]],false,{})).toThrow(/incomplete/)});
 for(const g of platformGroups){
  it(`${g.label}: no new schema or financial read allowed if enabled with no tables`,()=>expect(()=>catalog([],false,{[g.flag]:'1'})).toThrow(/Incomplete/));
  it(`${g.label}: installed independently from the other groups`,()=>{const c = catalog(g.names,false,{});expect(Object.keys(c).filter(n=>all.includes(n)).sort()).toEqual([...g.names].sort());});
  it.each(g.names)(`${g.label}: missing %s refuses backup with flag off and on`,missing=>{for(const f of [{},{[g.flag]:'1'}])expect(()=>catalog(g.names.filter(n=>n!==missing),false,f)).toThrow(/Incomplete/);});
  it(`${g.label}: snapshot missing a business parent or optional table is not restorable`,()=>{const full=new Set([...g.names,...g.parents]);expect(()=>validatePlatformSnapshot(full,full)).not.toThrow();for(const n of [...g.names,...g.parents]){const partial=new Set(full);partial.delete(n);expect(()=>validatePlatformSnapshot(partial,full)).toThrow();}});
  it(`${g.label}: never mixes a drill target generation with earlier/later snapshot`,()=>{const full=new Set([...g.names,...g.parents]);expect(()=>validatePlatformSnapshot(new Set(),full)).toThrow(/generation/);expect(()=>validatePlatformSnapshot(full,new Set())).toThrow(/generation/)});
 }
});

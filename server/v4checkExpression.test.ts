import {expect,it} from 'vitest';
import {checkSignature as sig} from './v4checkExpression';
it('preserves equality, SQL null semantics, grouping and case across MySQL serialization',()=>{
 const s="`t`.`a` in ('Claimed','done') and b is not null or c = 1";
 expect(sig(s)).toEqual(sig("(((`a` IN (_utf8mb4'Claimed',_utf8mb4'done')) AND (`b` IS NOT NULL)) OR (`c` = 1))"));
 for(const drift of [s.replace('Claimed','claimed'),s.replace('is not','is'),s.replace('=','<>'),s.replace('b is','(b is')+')',s.replace('and','or'),s.replace('1','2')]) expect(sig(drift)).not.toEqual(sig(s));
 expect(sig('a OR b AND c')).not.toEqual(sig('(a OR b) AND c'));
});

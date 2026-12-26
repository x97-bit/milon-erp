// MySQL prints explicit grouping around every predicate and an introducer
// for utf8mb4 literals. Preserve order, case of data, operators and grouping.
export function checkSignature(input: string): string {
  const source = input.replace(/_utf8mb4\\'([A-Za-z0-9_-]+)\\'/g, "'$1'").replace(/'(?:''|[^'])*'|`[^`]+`\./g, v => v.startsWith("'") ? v : '');
  const tokens = source.match(/'(?:''|[^'])*'|`[^`]+`|_utf8mb4(?=')|[a-zA-Z_][\w$]*|\d+|<>|>=|<=|!=|[^\s]/g) ?? [];
  const xs = tokens.filter(x=>x !== '_utf8mb4').map(x=>x.startsWith("'") ? x : x.replace(/^`([^`]+)`$/, '$1').toLowerCase());
  let i=0;
  function take(token:string) {if(xs[i]!==token)return false; i++;return true;}
  function group():unknown {
    if(take('(')) { const item=or(); if(!take(')'))throw Error();return item; }
    const atom:string[]=[];
    while(i<xs.length && !['and','or',')'].includes(xs[i])) {
      if(xs[i]==='('){if(atom.at(-1)!=='in')throw Error();atom.push(xs[i++]);while(i<xs.length&&xs[i]!==')'){if(xs[i]==='(')throw Error();atom.push(xs[i++]);}if(!take(')'))throw Error();atom.push(')');}
      else atom.push(xs[i++]);
    }
    if(!atom.length)throw Error();return ['predicate',atom];
  }
  function and():unknown {let left=group();while(take('and'))left=['and',left,group()];return left;}
  function or():unknown {let left=and();while(take('or'))left=['or',left,and()];return left;}
  try {const result=or();if(i!==xs.length)throw Error();return JSON.stringify(result);}
  catch {return 'literal:'+input.trim();}
}

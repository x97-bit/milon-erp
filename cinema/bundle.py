from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from hashlib import sha256
import re,os
src=Path(__file__).resolve().parent; root=src.parent; out=root/'client/public/assets';out.mkdir(exist_ok=True)
with TemporaryDirectory() as temp:
 tmp=Path(temp)
 run([root/'node_modules/.bin/esbuild','Tour.jsx','Cinema.css','--bundle','--splitting','--format=esm','--minify','--legal-comments=inline','--entry-names=Xm[name]-[hash]','--chunk-names=Xm[name]-[hash]','--loader:.webp=dataurl','--loader:.woff2=dataurl','--loader:.gz=base64','--define:process.env.NODE_ENV="production"','--outdir='+temp],check=True,cwd=src)
 names={};files={p.name:p.read_bytes() for p in tmp.iterdir()};seen=set()
 def rewrite(k):
  if k in names:return names[k]
  assert k not in seen;seen.add(k);b=files[k]
  for ref in files:
   if ref.encode() in b:b=b.replace(ref.encode(),rewrite(ref).encode())
  digest=sha256(b).hexdigest();name=k.split('-')[0]
  if name=='Xmchunk':name+='_'+digest[8:14]
  new=name+'-'+digest[:8]+Path(k).suffix
  names[k]=new
  assert not (out/new).exists() or (out/new).read_bytes()==b
  (out/new).write_bytes(b);return new
 for k in sorted(files):rewrite(k)
 landing=root/'client/src/pages/Landing.tsx';text=landing.read_text()
 for prefix in ['XmTour','XmCinema']:
  n=next(x for x in names.values() if x.startswith(prefix+'-'));text,count=re.subn('/assets/'+prefix+r'-[a-zA-Z0-9_-]{8}\.(js|css)','/assets/'+n,text);assert count==1
 landing.write_text(text)
 for old in out.glob('Xm*'):
  if old.name not in names.values() and re.fullmatch(r'Xm(?:chunk_[a-f0-9]{6}|Tour|Cinema|Phone|StockGL)-[a-f0-9]{8}\.(?:css|js)',old.name) and sha256(old.read_bytes()).hexdigest()[:8]==old.name.split('-')[1][:8]:old.unlink()
 print('hashed modules:',list(names.values()))

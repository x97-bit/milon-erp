import glass from './glass.webp';
import React from 'react';
import StockPair from './StockPair';
import { Check, BatteryCharging, Cpu, ShieldCheck, CalendarDays, TrendingUp } from 'lucide-react';

export default function Visuals({ i, t, lang, gpu }) {
  const tr = (ar, en, ckb) => lang === 'en' ? en : lang === 'ckb' ? ckb : ar;
  const rtl = lang !== 'en';
  const p = Math.max(0, Math.min(1, t || 0));
  const ease = x => {
    x = Math.max(0, Math.min(1, x));
    return x * x * (3 - 2 * x);
  };
  const k = ease(p / (i === 2 ? .48 : .62));
  const out = ease((p - .62) / .38);
  const a = .32 + .68 * k;
  const q = n => `${n}cqw`;
  const num = n => Math.round(n).toLocaleString('en-US');
  const rose = '#ef2349';
  const id = React.useId().replace(/:/g, '');
  const abs = { position: 'absolute', boxSizing: 'border-box' };
  const center = { ...abs, left: '50%', top: '50%' };
  const flex = { display: 'flex', alignItems: 'center', justifyContent: 'center' };
  const space = { display: 'flex', alignItems: 'center', justifyContent: 'space-between' };
  const d3 = { transformStyle: 'preserve-3d' };
  const metal = 'linear-gradient(125deg,#f4f4f3,#797b80 18%,#34363b 39%,#aaaeb5 65%,#44464a 83%,#dadce0)';
  const dark = 'linear-gradient(135deg,#48494e,#17181c 45%,#303136 80%,#101114)';
  const shadow = '0 3cqw 5cqw #0009,0 .5cqw 1cqw #0007';
  const icon = { width: '2.6cqw', height: '2.6cqw', strokeWidth: 1.7 };
  const layer = (w, h, z, bg, r = 3) => ({
    ...center, width: q(w), height: q(h), borderRadius: q(r),
    transform: `translate(-50%,-50%) translateZ(${q(z)})`,
    background: bg, boxShadow: 'inset 0 .16cqw .2cqw #ffffff70,inset 0 -.2cqw .3cqw #0009'
  });
  const lens = (x, y, size) => (
    <div key={x + '-' + y} style={{
      ...abs, left: q(x), top: q(y), width: q(size), height: q(size),
      borderRadius: '50%', background: 'conic-gradient(#aaa,#28292e,#ccc,#555,#222,#aaa)',
      boxShadow: '.25cqw .35cqw .5cqw #0009', ...flex
    }}>
      <div style={{
        width: '82%', height: '82%', borderRadius: '50%',
        background: 'radial-gradient(circle at 36% 30%,#b9d6ff 0%,#355489 5%,transparent 13%),radial-gradient(circle,#05070c 23%,#17243b 31%,#070911 43%,#252731 49%,#060608 57%)',
        boxShadow: 'inset 0 0 .4cqw #000'
      }} />
    </div>
  );
  const screen = (w, h, z) => (
    <div style={{
      ...layer(w, h, z, metal, w * .155), padding: q(w * .023),
      boxShadow: '0 1cqw 2cqw #0007,inset .15cqw .15cqw .2cqw #fff9'
    }}>
      <div style={{
        position: 'relative', width: '100%', height: '100%', overflow: 'hidden',
        borderRadius: q(w * .135), border: `${q(w * .022)} solid #08090b`,
        boxSizing: 'border-box',
        background: `linear-gradient(125deg,#ffffff25,transparent 36%,#0002 72%,#ffffff16),url(${glass}) center/cover,radial-gradient(ellipse at 80% 70%,#9c1537,#260c19 43%,#090a10 72%)`
      }}>
        <div style={{
          ...abs, top: '3%', left: '34%', width: '32%', height: '4%',
          borderRadius: '5cqw', background: '#030305',
          boxShadow: '0 .1cqw .1cqw #fff2'
        }} />
        <div style={{
          ...abs, inset: 0,
          background: 'linear-gradient(115deg,transparent 15%,#ffffff15 34%,transparent 35%,transparent 67%,#ffffff0a)'
        }} />
      </div>
    </div>
  );

  const receipt = () => {
    const rows = [
      [tr('رقم الفاتورة', 'Invoice', 'ژمارەی پسوڵە'), '#1042'],
      [tr('المنتج', 'Product', 'بەرهەم'), 'iPhone 16 Pro'],
      [tr('السعة', 'Capacity', 'بیرگە'), '256 GB'],
      ['IMEI', '•••4821']
    ];
    const dash = { borderTop: '.18cqw dashed #9c9990', margin: '1.65cqw 0' };
    const teeth = Array.from({ length: 25 }, (_, j) => `${j * 100 / 24}% ${j % 2 ? 1.1 : 0}%`);
    return (
      <div style={{
        ...center, width: '43cqw', height: '67cqw',
        transform: `translate(-50%,-50%) rotateY(${18 - 25 * k + out * 12}deg) rotateX(${9 - 6 * k}deg) rotateZ(${-10 + 6 * k + 5 * out}deg)`,
        filter: 'drop-shadow(1cqw 3cqw 2.5cqw #000a)'
      }}>
        <div dir={rtl ? 'rtl' : 'ltr'} style={{
          ...abs, inset: 0, padding: '3.8cqw 3.6cqw', color: '#252421',
          background: 'repeating-linear-gradient(0deg,#00000003 0 .08cqw,transparent .08cqw .29cqw),linear-gradient(100deg,#d8d4c9,#fffdf4 13%,#f4f1e7 76%,#e7e2d7)',
          clipPath: `polygon(${teeth.join(',')},${teeth.reverse().map((_, j) => `${100 - j * 100 / 24}% ${j % 2 ? 98.9 : 100}%`).join(',')})`,
          fontSize: '2.15cqw', lineHeight: 1.5
        }}>
          <div style={{ textAlign: 'center', fontSize: '4.6cqw', fontWeight: 900, letterSpacing: '-.22cqw', direction: 'ltr' }}>
            <span style={{ color: '#c01b39' }}>X</span>-Milon
          </div>
          <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '1.9cqw' }}>
            {tr('فاتورة مبيعات', 'SALES RECEIPT', 'پسوڵەی فرۆشتن')}
          </div>
          <div style={dash} />
          {rows.map(([label, value], j) => {
            const v = ease((p - j * .065) / .27);
            return <div key={j} style={{
              ...space, height: '4.8cqw', opacity: .4 + .6 * v,
              transform: `translateY(${q(1.2 * (1 - v))})`
            }}>
              <span>{label}</span><b dir="ltr">{value}</b>
            </div>;
          })}
          <div style={dash} />
          <div style={{ ...space, fontWeight: 850, fontSize: '2.65cqw' }}>
            <span>{tr('الإجمالي', 'Total', 'کۆی گشتی')}</span>
            <span dir="ltr">1,200,000 IQD</span>
          </div>
          <div style={dash} />
          <div style={{ ...flex, gap: '.17cqw', height: '6cqw', opacity: .55 + .45 * k }}>
            {Array.from({ length: 54 }, (_, j) => <div key={j} style={{
              width: q(.19 + ((j * 13 + j * j) % 7) * .062),
              height: j % 13 ? '88%' : '100%', background: '#242321'
            }} />)}
          </div>
          <div dir="ltr" style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: '1.7cqw', letterSpacing: '.6cqw' }}>
            1042 4821
          </div>
        </div>
      </div>
    );
  };

  const accounts = () => (
    <div style={{ ...center, width: '82cqw', height: '68cqw', transform: 'translate(-50%,-50%)' }}>
      <div style={{ ...flex, gap: '1.5cqw', fontSize: '6.5cqw', fontWeight: 750, letterSpacing: '-.25cqw' }}>
        <TrendingUp style={{ width: '5cqw', height: '5cqw', color: rose }} />
        {num(250000 * a)} <span style={{ fontSize: '2.4cqw', color: '#aaa', letterSpacing: 0 }}>IQD</span>
      </div>
      {[1200000, 950000, 250000].map((n, j) => {
        const h = (n / 1200000) * 38 * a;
        const c = ['#cccdd3', '#676a75', rose][j];
        return <div key={j} style={{ ...abs, bottom: '7cqw', left: q(7 + j * 26), width: '15cqw', height: q(h), background: `linear-gradient(110deg,#fff3,transparent 55%,#0003),${c}`, boxShadow: shadow }}>
          <div style={{ ...abs, width: '100%', height: '4cqw', top: '-4cqw', transformOrigin: 'bottom', transform: 'skewX(-49deg)', background: `linear-gradient(#fff5,#fff2),${c}` }} />
          <div style={{ ...abs, left: '100%', width: '4.6cqw', height: '100%', transformOrigin: 'left', transform: 'skewY(-41deg)', background: `linear-gradient(#0004,#0009),${c}` }} />
          <b style={{ ...abs, top: '-8.5cqw', left: '-.7cqw', width: '21cqw', textAlign: 'center', fontSize: '2.5cqw' }}>{num(n * a)}</b>
          <span style={{ ...abs, top: '100%', left: '0', marginTop: '2cqw', width: '19cqw', textAlign: 'center', fontSize: '2.35cqw' }}>
            {[tr('المبيعات','Sales','فرۆشتن'),tr('التكلفة','Cost','تێچوو'),tr('الربح','Profit','قازانج')][j]}
          </span>
        </div>;
      })}
    </div>
  );

  const repairs = () => {
    const gap = 1 + 9 * (k - out);
    return <div style={{ ...center, ...d3, transform: `rotateX(56deg) rotateZ(${-37 + 9 * k}deg)` }}>
      <div style={{ ...layer(27, 53, -2 * gap, metal), boxShadow: shadow }} />
      <div style={{ ...layer(25.7, 51.5, -gap, dark), border: '.55cqw solid #92959b' }}>
        {Array.from({ length: 12 }, (_, j) => <div key={j} style={{
          ...abs, left: q(j % 2 ? 22 : .5), top: q(3 + Math.floor(j / 2) * 8),
          width: '1.2cqw', height: '1.2cqw', background: 'linear-gradient(45deg,#ccc 42%,#222 43% 57%,#aaa 58%)', borderRadius: '50%'
        }} />)}
        <div style={{ ...layer(18, 18, .2, 'repeating-radial-gradient(circle,#b76e42 0 .24cqw,#38241c .28cqw .48cqw)', 12) }} />
      </div>
      <div style={{ ...layer(24, 49, 0, 'transparent'), boxShadow: 'none' }}>
        <div style={{ ...abs, width: '100%', height: '29%', borderRadius: '2cqw', background: 'repeating-linear-gradient(90deg,#203631 0 .8cqw,#ad7140 .85cqw 1cqw)', boxShadow: shadow }}>
          {lens(1, 1, 5)}{lens(1, 7, 5)}{lens(6.5, 4, 5)}
          <Cpu style={{ ...abs, right: '2cqw', top: '2cqw', width: '8cqw', height: '8cqw', background: '#191b1e', color: '#b3aa94' }} />
        </div>
        <div style={{ ...layer(21, 29, gap, dark, 1.2), top: '64%', ...flex, border: '.3cqw solid #555', boxShadow: shadow }}>
          <BatteryCharging style={{ width: '7cqw', height: '7cqw', color: '#aaa' }} />
        </div>
      </div>
      {screen(27, 53, 2 * gap)}
    </div>;
  };

  return (
    <div style={{ ...abs, width: '100cqw', height: '80cqw', position: 'relative', perspective: '150cqw', color: '#fafafa', direction: 'ltr', fontVariantNumeric: 'tabular-nums' }}>
      {i === 0 ? receipt() : i === 1 ? <StockPair progress={p} gpu={gpu}/> : i === 2 ? accounts() : i === 3 ? repairs() : i === 4 ? (
        <div style={{ ...center, ...d3, transform: `rotateY(${-18 + 24 * k}deg) rotateZ(-5deg)` }}>
          {screen(29, 57, -4)}
          <svg viewBox="0 0 100 110" style={{ ...center, width: '61cqw', height: '67cqw', transform: `translate(-50%,-50%) translateZ(${q(4 + 4 * k)})`, filter: 'drop-shadow(0 2cqw 3cqw #ef234955)' }}>
            <defs>
              <linearGradient id={id} x2="1" y2="1">
                <stop stopColor="#ffe0e7" /><stop offset=".38" stopColor={rose} /><stop offset=".7" stopColor="#92142e" /><stop offset="1" stopColor="#ffb6c6" />
              </linearGradient>
            </defs>
            {[3, 0].map(y => <path key={y} transform={`translate(0 ${y})`} d="M50 4 Q70 17 94 20 V48 Q93 83 50 104 Q7 83 6 48 V20 Q30 17 50 4Z" fill={rose} fillOpacity=".1" stroke={`url(#${id})`} strokeWidth="2.5" />)}
            <path d="M13 26L50 12V96Q14 77 13 47Z" fill="#fff" opacity=".08" />
            <path d="M30 53L44 67L72 37" stroke="white" fill="none" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" pathLength="1" strokeDasharray="1" strokeDashoffset={1-a} />
          </svg>
        </div>
      ) : (
        <div style={{ ...center, width: '90cqw', height: '72cqw', transform: 'translate(-50%,-50%)' }}>
          {Array.from({ length: 12 }, (_, j) => {
            const angle = (j - 5.5) * .445;
            const paid = j < 3;
            return <div key={j} style={{
              ...abs, ...flex, left: q(45 + Math.sin(angle) * 38), top: q(36 - Math.cos(angle) * 30),
              width: '8cqw', height: '8cqw', borderRadius: '50%', fontSize: '2.5cqw', fontWeight: 700,
              transform: `translate(-50%,-50%) scale(${.75 + .25 * ease((p - j * .024) / .35)})`,
              background: paid ? `linear-gradient(140deg,#ff7890,${rose} 55%,#a40b29)` : dark,
              boxShadow: `inset .15cqw .2cqw .3cqw #fff6,0 .65cqw 0 ${paid ? '#860b22' : '#111'},0 1.5cqw 2cqw #0009`
            }}>{paid ? <Check style={{ ...icon, width: '4cqw', height: '4cqw' }} /> : j + 1}</div>;
          })}
          <div style={{ ...center, transform: 'translate(-50%,-45%)', textAlign: 'center', fontSize: '2.5cqw', whiteSpace: 'nowrap' }}>
            <CalendarDays style={{ ...icon, color: rose }} /> {tr('١٢ شهراً','12 months','١٢ مانگ')}
            <div style={{ fontSize: '6cqw', fontWeight: 800, margin: '1cqw 0' }}>100,000 <small style={{ fontSize: '2.4cqw' }}>IQD</small></div>
            <div style={{ color: '#ff6582' }}>{tr('٣ أقساط مدفوعة','3 installments paid','٣ قیست دراوە')}</div>
          </div>
        </div>
      )}
    </div>
  );
}

"""Finance-only compiled Chromium evidence. Shared runner blocks all external I/O/writes."""
import asyncio, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'qa/runner'))
from lab import environment, FLAGS, DOM
from playwright.async_api import async_playwright
OUT = Path(__file__).resolve().parents[2] / 'notes/follow-finance-chromium'
OUT.mkdir(exist_ok=True)

GEOMETRY = """() => {
const rect=e=>{if(!e)return null;let r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,r:r.right}};
const page=document.querySelector('[data-counter-page]');
const head=page?.querySelector('[data-counter-header]');
const status=page?.querySelector('.pearl-08-installment-tabs [aria-pressed=true],.pearl-08-tabs [aria-pressed=true]');
const action=head?.querySelector('.counter-header-actions');
const title=head?.querySelector('.counter-heading-group');
const overlap=(a,b)=>!!(a&&b&&a.x<b.r&&b.x<a.r&&a.y<b.b&&b.y<a.b);
const activeCounts=[...document.querySelectorAll('.pearl-08-contract-counts>div')].map(e=>({text:e.innerText,box:rect(e),children:[...e.children].map(rect)}));
return {url:location.href,width:innerWidth,docWidth:document.documentElement.scrollWidth,head:rect(head),status:rect(status),action:rect(action),title:rect(title),headerActionOverlap:overlap(rect(action),rect(title)),headerStatusOverlap:overlap(rect(head),rect(status)),activeCounts,headText:head?.innerText};
}"""

async def ready(h, p):
    await h.goto(DOM + p, wait_until='domcontentloaded')
    await h.locator('[data-milon-page="Debts"], [data-milon-page="Installments"]').wait_for(state='visible')
    await h.wait_for_timeout(700)

async def run():
    records=[]
    async with async_playwright() as pw:
        b=await pw.chromium.launch(executable_path='/usr/bin/chromium',args=FLAGS)
        for p in ['/debts','/installments']:
            for width,height,locale in [(390,844,'ar'),(320,568,'ar'),(390,844,'en')]:
                ctx,h,audit=await environment(b,p,width,height,locale,'light',True)
                rec={'route':p,'width':width,'height':height,'locale':locale}
                records.append(rec)
                try:
                    await ready(h,p)
                    rec['geometry']=await h.evaluate(GEOMETRY)
                    await h.screenshot(path=str(OUT/f'{p[1:]}-{width}-{locale}-page.png'))
                    selector='[data-testid^="debt-statement-"]' if p=='/debts' else '[data-testid^="installment-statement-"]'
                    opener=h.locator(selector).first
                    rec['escapeCycles']=[]
                    for _ in range(2):
                        await opener.focus();await h.keyboard.press('Enter')
                        dialog=h.locator('.pearl-09-financial-dialog[data-state="open"]')
                        await dialog.wait_for(state='visible')
                        await h.wait_for_timeout(100)
                        focused=await dialog.evaluate('e=>e.contains(document.activeElement) && document.activeElement.hasAttribute("data-statement-heading")')
                        await h.keyboard.press('Escape');await dialog.wait_for(state='hidden');await h.wait_for_timeout(100)
                        returned=await opener.evaluate('e=>e===document.activeElement')
                        rec['escapeCycles'].append({'headingFocused':focused,'exactOpenerReturned':returned})
                    if p=='/installments':
                        details=h.get_by_role('button',name='التفاصيل' if locale=='ar' else 'Details',exact=True).first
                        await details.focus();await h.keyboard.press('Enter')
                        await h.get_by_role('button',name='سحب كشف حساب العقد' if locale=='ar' else 'Open contract statement',exact=True).click()
                        await h.locator('.pearl-09-financial-dialog[data-state="open"]').wait_for(state='visible')
                        await h.wait_for_timeout(100)
                        rec['detailsHandoff']={'openDialogs':await h.locator('[role="dialog"][data-state="open"]').count(),'headingFocused':await h.locator('[data-statement-heading]').evaluate('e=>e===document.activeElement')}
                        await h.keyboard.press('Escape');await h.locator('.pearl-09-financial-dialog').wait_for(state='hidden');await h.wait_for_timeout(100)
                        rec['detailsHandoff']['exactDetailsOpenerReturned']=await details.evaluate('e=>e===document.activeElement')
                    # Native Back is a page exit: no local synthetic history entry is created for read-only dialogs.
                    await h.goto(DOM+'/dashboard',wait_until='domcontentloaded')
                    tile=h.locator(f'a.launcher-tile[href="{p}"]').first
                    await tile.wait_for(state='visible');await tile.click()
                    await h.locator(selector).first.wait_for(state='visible');await h.wait_for_timeout(350)
                    await h.locator(selector).first.click()
                    await h.locator('.pearl-09-financial-dialog[data-state="open"]').wait_for(state='visible')
                    await h.go_back(wait_until='domcontentloaded');await h.wait_for_timeout(500)
                    rec['nativeBackWithStatement']={'path':await h.evaluate('location.pathname'),'dialogs':await h.locator('[role="dialog"][data-state="open"]').count(),'focusConnected':await h.evaluate('document.activeElement.isConnected')}
                    await h.locator(f'a.launcher-tile[href="{p}"]').first.click()
                    await h.locator(selector).first.wait_for(state='visible');await h.wait_for_timeout(350)
                    # A modal makes the page Return inert. Close via Escape, then use the real shell Return.
                    await h.locator(selector).first.click();await h.locator('.pearl-09-financial-dialog[data-state="open"]').wait_for(state='visible')
                    rec['appBackWhileModalInert']=await h.locator('.xm-page-context-rail button').first.evaluate('e=>!!e.closest("[aria-hidden=true], [inert]")')
                    await h.keyboard.press('Escape');await h.locator('.pearl-09-financial-dialog').wait_for(state='hidden');await h.wait_for_timeout(100)
                    back=h.locator('.xm-page-context-rail button').first
                    await back.click();await h.wait_for_timeout(500)
                    rec['appBackAfterEscape']={'path':await h.evaluate('location.pathname'),'dialogs':await h.locator('[role="dialog"][data-state="open"]').count()}
                except Exception as exc:
                    rec['error']=str(exc).split('\n')[0]
                rec['audit']={k:sorted(v) if isinstance(v,set) else v for k,v in audit.items()}
                await ctx.close()
                (OUT/'results.json').write_text(json.dumps(records,ensure_ascii=False,indent=2))
                print(p,width,locale,'error='+rec.get('error','none'),flush=True)
        await b.close()
    print(OUT/'results.json',flush=True)
    failed=[r for r in records if r.get('error') or r['geometry']['headerActionOverlap'] or r['geometry']['headerStatusOverlap']
        or r['geometry']['docWidth']>r['width']+1 or not all(c['headingFocused'] and c['exactOpenerReturned'] for c in r.get('escapeCycles', []))
        or r.get('nativeBackWithStatement', {}).get('path')!='/dashboard' or r.get('appBackAfterEscape', {}).get('path')!='/dashboard'
        or r['audit']['writes'] or r['audit']['errors']]
    if failed:raise SystemExit(f'{len(failed)} finance Chromium cases failed; see results.json')

if __name__=='__main__':asyncio.run(run())

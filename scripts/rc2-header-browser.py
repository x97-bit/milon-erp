"""Offline Chromium gate for the built app. No app server, DB, login or writes."""
import json
import mimetypes
import shutil
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

root = (Path(__file__).resolve().parents[1] / 'dist/public').resolve()
assert (root/'index.html').is_file(), 'Run pnpm build first'
problems, errors, blocked = [], [], []


def route(r):
    u = urlparse(r.request.url)
    if r.request.method != 'GET':
        blocked.append(r.request.method)
        return r.abort()
    if u.hostname == 'fonts.googleapis.com':
        return r.fulfill(body='', content_type='text/css')
    if u.hostname != 'demo.test':
        blocked.append(u.hostname)
        return r.abort()
    if u.path.startswith('/api/trpc/'):
        return r.fulfill(json={'result': {'data': {'json': None}}})
    relative = 'index.html' if u.path in ('/', '/login') else u.path.lstrip('/')
    f = (root/relative).resolve()
    if f.is_relative_to(root) and f.is_file():
        return r.fulfill(path=str(f), content_type=mimetypes.guess_type(relative)[0] or 'application/octet-stream')
    return r.abort()


styles = '''e => {const s=getComputedStyle(e), a=getComputedStyle(e,'::after'), b=e.getBoundingClientRect();
return {name:e.className||e.tagName, color:s.color, bg:s.backgroundColor, border:s.borderColor,
 w:b.width, h:b.height, dir:s.direction, line:[a.height,a.opacity,a.backgroundColor], transition:a.transitionDuration,
 focus:[e.matches(':focus-visible'),s.outlineWidth,s.outlineOffset,s.outlineColor]}}'''
clear = 'rgba(0, 0, 0, 0)'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--disable-background-networking', '--disable-dev-shm-usage', '--disk-cache-size=1'])
    print('Chromium', browser.version)
    for locale in ('ar', 'en', 'ckb'):
        for path in ('/', '/login'):
            p = browser.new_page(service_workers='block', viewport={'width': 1366, 'height': 850}, timezone_id='Asia/Baghdad')
            p.route('**/*', route)
            p.on('pageerror', lambda e: errors.append(str(e)[:140]))
            p.set_default_timeout(12000)
            p.add_init_script(f"localStorage.setItem('milon-public-language','{locale}')")
            p.goto('https://demo.test' + path, wait_until='domcontentloaded')
            header = p.locator('.public-header')
            header.wait_for()
            for width in (1366, 390):
                case = [locale, path, width]
                def check(ok, note):
                    if not ok:
                        problems.append([*case, note])
                p.set_viewport_size({'width': width, 'height': 850})
                p.emulate_media(reduced_motion='no-preference', forced_colors='none')
                p.mouse.move(1, 780)
                p.evaluate('document.activeElement?.blur()')
                p.wait_for_timeout(380)
                control = header.locator('.public-header-login' if path == '/' else '.public-back')
                control.wait_for()
                s = control.evaluate(styles)
                check(p.evaluate('document.documentElement.lang') == locale, 'locale')
                check(s['dir'] == ('ltr' if locale == 'en' else 'rtl'), 'direction')
                check(p.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'horizontal overflow')
                check(s['bg'] == clear and s['border'] == clear, 'button paint')
                check(min(s['w'], s['h']) >= 44, 'touch target')
                if path == '/':
                    check(s['color'] == 'rgb(246, 241, 238)' and s['line'] == ['2px','1','rgb(214, 77, 92)'], 'sign-in paint')
                control.hover()
                p.wait_for_timeout(210)
                hover = control.evaluate(styles)
                check(hover['bg'] == clear and hover['line'][1:] == ['1','rgb(227, 107, 119)'], 'hover')
                p.mouse.move(1, 780)
                p.emulate_media(reduced_motion='reduce')
                target = header.locator('.public-desktop-nav button').first if width == 1366 and path == '/' else control
                p.keyboard.press('Tab')
                target.focus()
                p.wait_for_timeout(170)
                focused = target.evaluate(styles)
                check(focused['transition'] == '0s', 'reduced motion')
                check(focused['focus'] == [True,'2px','2px','rgb(241, 140, 149)'], 'keyboard focus')
                p.emulate_media(forced_colors='active')
                forced = target.evaluate(styles)['focus']
                check(forced[:3] == [True, '2px', '2px'] and forced[3] != clear, 'forced colors')
                p.emulate_media(forced_colors='none')
                menu = None
                if width == 390 and path == '/':
                    toggle = header.locator('.public-menu-toggle')
                    toggle.click()
                    action = header.locator('.public-mobile-menu a.public-button')
                    action.wait_for()
                    menu = action.evaluate(styles)
                    check(menu['bg'] == clear and menu['border'] == clear and menu['color'] == 'rgb(25, 25, 27)', 'mobile menu contrast')
                    p.keyboard.press('Escape')
                    action.wait_for(state='hidden')
                print(json.dumps(dict(case=case, button=s, focus=focused['focus'], forced=forced, menu=menu)), flush=True)
            p.close()
    browser.close()
print('problems', problems, 'page errors', errors, 'blocked', blocked)
assert not problems and not errors and not blocked

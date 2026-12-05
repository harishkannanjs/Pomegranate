import sys, re
from playwright.sync_api import sync_playwright
URL='file://'+(sys.argv[1] if len(sys.argv)>1 else '/home/claude/home-feed/index.html')
OUT=sys.argv[2] if len(sys.argv)>2 else '/tmp/claude-0/-home-claude/4d91f684-6ef1-5fb9-89d2-f1da5a019496/scratchpad'
res=[]
def check(n,ok,i=''): res.append(ok); print(('PASS ' if ok else 'FAIL ')+n,i)
def lum(c):
    r=[x/255 for x in c]; r=[x/12.92 if x<=.03928 else ((x+.055)/1.055)**2.4 for x in r]; return .2126*r[0]+.7152*r[1]+.0722*r[2]
def cr(a,b):
    la,lb=lum(a),lum(b); h,l=max(la,lb),min(la,lb); return (h+.05)/(l+.05)
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1366,'height':768}); errs=[]
    pg.on('console',lambda m: errs.append(m.text) if m.type=='error' else None); pg.on('pageerror',lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(300)
    check('no console errors',not errs,errs)
    for w in (1366,1024,768,390,320):
        pg.set_viewport_size({'width':w,'height':800}); pg.wait_for_timeout(100)
        ov=pg.evaluate('document.documentElement.scrollWidth-innerWidth')
        check(f'no horizontal overflow @{w}',ov<=0,ov)
        r=pg.evaluate('(()=>{const c=document.querySelector(".col").getBoundingClientRect();return [c.left,innerWidth-c.right,c.width]})()')
        check(f'column centered @{w}',abs(r[0]-r[1])<=1.5,r)
        if w>=768: check('column max 576px @'+str(w),r[2]<=576.5,r[2])
    pg.set_viewport_size({'width':1366,'height':768})
    n0=pg.locator('.post').count(); check('8 posts then load more',n0==8 and pg.locator('#more').is_visible(),n0)
    pg.click('#more'); check('load more reveals rest',pg.locator('.post').count()==12)
    pg.click('.tab:has-text("Series")'); check('series tab',pg.locator('.post').count()==3)
    pg.click('.tab:has-text("Standalone")'); check('standalone tab',pg.locator('.post').count()==8 and not pg.locator('.ser').count())
    pg.click('.tab:has-text("Latest")'); pg.click('.filt'); pg.click('#panel button:has-text("Astro")')
    check('tag filter',pg.locator('.post').count()==4,pg.locator('.post').count())
    pg.click('#panel .clear'); check('clear filter',pg.locator('.post').count()==8)
    pg.uncheck('#p-ser'); check('series off: tab, pill and posts gone',pg.locator('.tab:has-text("Series")').count()==0 and 'series' not in pg.inner_text('#stats') and not pg.locator('.ser').count())
    pg.check('#p-ser'); pg.uncheck('#p-local'); check('gear hidden when not localhost',not pg.locator('#gear').is_visible()); pg.check('#p-local')
    pg.uncheck('#p-soc'); check('socials off',pg.locator('#socials a').count()==0); pg.check('#p-soc')
    check('excerpt single line',pg.evaluate('getComputedStyle(document.querySelector(".ex")).whiteSpace')=='nowrap')
    check('post has real link',pg.locator('.post h2 a').first.get_attribute('href')!=None)
    themes=pg.evaluate('Object.keys(__feed.THEMES)')
    P=lambda s:[round(float(x)*255) for x in re.findall(r'[\d.]+',s)[:3]] if s.startswith('color(') else [int(float(x)) for x in re.findall(r'[\d.]+',s)[:3]]
    for t in themes:
        for light in (False,True):
            if light and not pg.evaluate('t=>!!__feed.LIGHT[t]',t): continue
            pg.evaluate('([t,l])=>__feed.theme(t,l)',[t,light]); pg.wait_for_timeout(350)
            nm=t+('-light' if light else '')
            d=pg.evaluate('''(()=>{const g=(e,p)=>getComputedStyle(e)[p];const ac=document.querySelector(".tab[aria-pressed=true]");return {bg:g(document.body,"backgroundColor"),ex:g(document.querySelector(".ex"),"color"),ti:g(document.querySelector(".post h2"),"color"),ml:g(document.querySelector(".meta"),"color"),tf:g(ac,"color"),tb:g(ac,"backgroundColor"),rad:g(ac,"borderRadius"),mode:document.body.dataset.mode}})()''')
            check(f'{nm}: excerpt contrast >=4.5',cr(P(d['ex']),P(d['bg']))>=4.5,round(cr(P(d['ex']),P(d['bg'])),2))
            check(f'{nm}: meta contrast >=4.5',cr(P(d['ml']),P(d['bg']))>=4.5,round(cr(P(d['ml']),P(d['bg'])),2))
            check(f'{nm}: title contrast >=7',cr(P(d['ti']),P(d['bg']))>=7,round(cr(P(d['ti']),P(d['bg'])),2))
            check(f'{nm}: active tab contrast >=4.5',cr(P(d['tf']),P(d['tb']))>=4.5,round(cr(P(d['tf']),P(d['tb'])),2))
            check(f'{nm}: mode shape',(d['rad']=='0px') if d['mode']=='tui' else d['rad']!='0px',d['rad'])
            pg.screenshot(path=f'{OUT}/feed_1366_{nm}.png')
    # header controls: theme, light/dark, settings all at the top right of the centered column
    pg.evaluate("__feed.theme('nord',false)")
    pos=pg.evaluate('''(()=>{const c=document.querySelector(".col").getBoundingClientRect(),h=document.querySelector(".top").getBoundingClientRect(),r=document.getElementById("topright").getBoundingClientRect(),b=document.querySelector(".brand").getBoundingClientRect();return {rightGap:c.right-16-r.right,top:r.top-h.top,brandLeft:b.left-c.left,ids:[...document.getElementById("topright").querySelectorAll(".icon")].map(e=>e.id)}})()''')
    check('theme, light/dark, settings sit top-right of the column',abs(pos['rightGap'])<=1.5 and pos['top']<=12 and pos['ids'][:3]==['themebtn','modebtn','gear'],pos)
    pg.click('#themebtn'); check('theme menu opens with 7 themes',pg.locator('#thememenu button').count()==7 and pg.locator('#thememenu').is_visible())
    pg.click('#thememenu button:has-text("Dracula")'); check('theme menu switches theme',pg.evaluate('__feed.THEMES.dracula&&document.documentElement.style.getPropertyValue("--bg")')=='#282a36' and not pg.locator('#thememenu').is_visible())
    pg.click('#modebtn'); check('light/dark toggles to light',pg.evaluate('document.body.dataset.scheme')=='light')
    check('sun icon shown in light mode, moon hidden',pg.evaluate('getComputedStyle(document.getElementById("ico-sun")).display!=="none"&&getComputedStyle(document.getElementById("ico-moon")).display==="none"'))
    pg.click('#modebtn'); check('light/dark toggles back',pg.evaluate('document.body.dataset.scheme')=='dark')
    pg.evaluate("__feed.theme('pomegranate',false)"); check('TUI theme: light toggle disabled',pg.locator('#modebtn').is_disabled())
    pg.click('#themebtn'); pg.keyboard.press('Escape'); check('Esc closes theme menu',not pg.locator('#thememenu').is_visible())
    pg.evaluate("__feed.theme('nord',true)")
    pg.set_viewport_size({'width':390,'height':844})
    for t in ('pomegranate','tokyo-night'):
        pg.evaluate('t=>__feed.theme(t,false)',t); pg.screenshot(path=f'{OUT}/feed_390_{t}.png')
    b.close()
print('ALL PASS' if all(res) else 'SOME FAILED'); sys.exit(0 if all(res) else 1)

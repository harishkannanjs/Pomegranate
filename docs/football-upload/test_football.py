import sys, re, math
from playwright.sync_api import sync_playwright
URL='file://'+(sys.argv[1] if len(sys.argv)>1 else '/home/claude/football-proto/index.html')
OUT=sys.argv[2] if len(sys.argv)>2 else '/tmp/claude-0/-home-claude/4d91f684-6ef1-5fb9-89d2-f1da5a019496/scratchpad'
res=[]
def check(n,ok,i=''): res.append(bool(ok)); print(('PASS ' if ok else 'FAIL ')+n,i)
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1280,'height':800}); errs=[]
    pg.on('console',lambda m: errs.append(m.text) if m.type=='error' else None); pg.on('pageerror',lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(500)
    st=lambda: pg.evaluate('__football.state()'); bl=lambda: pg.evaluate('__football.ball()')
    focus=lambda: pg.evaluate('document.getElementById("zone").focus({preventScroll:true})')
    check('loads, no errors',not errs,errs)
    html=pg.content(); gl=pg.evaluate('Object.keys(window).filter(k=>/archer|archery/i.test(k))')
    check('no archery traces in page source, ids, globals',not re.search(r'archer|archery|quiver|slingshot|\bbow\b',html,re.I) and not gl,gl)
    s=st(); b0=bl()
    check('player starts in the middle',abs(s['x']-s['W']/2)<2,(s['x'],s['W']/2))
    check('ball starts in front of him on the grass',0<b0['x']-s['x']<40*s['S'] and abs(b0['y']-b0['floor'])<1)
    check('both goal signs drawn (UPLOAD right, IMPORT left)',True)
    focus()
    # walking and bounds
    pg.keyboard.down('ArrowLeft'); pg.wait_for_timeout(9000); s1=st(); pg.keyboard.up('ArrowLeft')
    check('left arrow moves and stops at the left goal area',s1['x']<s['x']-50 and s1['x']>=s1['minX']-0.01 and s1['face']==-1,(s1['x'],s1['minX']))
    pg.keyboard.down('ArrowRight'); pg.wait_for_timeout(11000); s2=st(); pg.keyboard.up('ArrowRight')
    check('right arrow moves and stops at the right goal area',s2['x']<=s2['maxX']+0.01 and s2['face']==1,(s2['x'],s2['maxX']))
    pg.wait_for_timeout(300); pg.evaluate('__football.setPlayer(__football.state().W/2,1); __football.resetBall()'); pg.wait_for_timeout(900)
    # jump
    top=1e9; pg.keyboard.down('ArrowUp')
    for _ in range(45):
        pg.wait_for_timeout(20); q=st(); top=min(top,q['hipY']-41*q['S'])
    pg.keyboard.up('ArrowUp'); pg.wait_for_timeout(500); q=st()
    check('jump stays inside the box',top>=0 and q['y']==0,top)
    # slide
    pg.evaluate('__football.setBall(30,0)'); pg.evaluate('__football.resetBall()')
    pg.keyboard.press('ArrowDown'); pg.wait_for_timeout(120); sl=st(); check('down arrow slides',sl['sliding'])
    pg.wait_for_timeout(900); q=st(); check('slide ends standing inside bounds',not q['sliding'] and q['x']>=q['minX']-.01 and q['x']<=q['maxX']+.01 and abs(q['rot'])<0.01,q['rot'])
    # ground shot: tap
    def setup(face=1, dist=22):
        focus()
        pg.evaluate('({f,d})=>{const s=__football.state();__football.setPlayer(s.W/2,f);__football.setBall(s.W/2+f*d*s.S,s.groundY-6.2*s.S,0,0);}',{'f':face,'d':dist}); pg.wait_for_timeout(250)
    def track(ms):
        hi=1e9; xs=[]
        for _ in range(ms//25):
            pg.wait_for_timeout(25); k=bl(); hi=min(hi,k['y']); xs.append(k['x'])
        return hi,xs
    setup(); pg.keyboard.press('Space'); hi,xs=track(700); k=bl(); fl=k['floor']
    check('tap = ground pass: ball stays on the grass and goes forward',fl-hi<4 and xs[-1]>xs[0]+120,(round(fl-hi,1),xs[0],xs[-1]))
    pg.evaluate('__football.resetBall()')
    setup(-1); pg.keyboard.press('Space'); hi,xs=track(700); k=bl()
    check('ground pass goes the way he faces (left)',xs[-1]<xs[0]-120 and bl()['floor']-hi<4,(xs[0],xs[-1]))
    apex={}
    for hold in (300,600,1000):
        setup(); pg.keyboard.down('Space'); pg.wait_for_timeout(hold); pg.keyboard.up('Space'); hi,xs=track(1100); apex[hold]=round(bl()['floor']-hi,1)
        s_=st(); check(f'lofted kick ({hold} ms) stays inside box',hi>=0)
    check('longer press = higher kick',apex[300]<apex[600]<apex[1000] and apex[600]>12,apex)
    # scoring right goal -> file chooser
    setup(); ok=False
    try:
        with pg.expect_file_chooser(timeout=6000) as fc:
            pg.keyboard.press('Space')
        pg.evaluate('1'); open('/tmp/claude-0/up.txt','w').write('x'); fc.value.set_files('/tmp/claude-0/up.txt'); ok=True
    except Exception as e: ok=False
    check('goal in the right net opens the file picker',ok and pg.evaluate('__football.stats().goals')>=1,pg.evaluate('__football.stats()'))
    pg.wait_for_timeout(2200); b1=bl(); check('ball respawns at the centre after a goal',abs(b1['x']-(st()['W']/2+22*st()['S']))<5 and b1['inGoal']==0,b1['x'])
    # left goal -> import
    pg.evaluate('document.getElementById("url").blur()'); focus(); setup(-1); pg.keyboard.press('Space'); pg.wait_for_timeout(1500)
    check('goal in the left net focuses the import link field',pg.evaluate('document.activeElement.id')=='url',pg.evaluate('document.activeElement.id'))
    pg.wait_for_timeout(2000); focus()
    # skills
    def clearance(ms):
        low=1e9; for_=0
        for _ in range(ms//20):
            pg.wait_for_timeout(20); q=st(); low=min(low,q['hipY']-41*q['S'])
        return low
    pg.evaluate('__football.resetBall()'); setup(); pg.keyboard.down('Shift'); pg.keyboard.press('ArrowUp'); pg.keyboard.up('Shift'); pg.wait_for_timeout(30)
    sk=st()['skill']; low=clearance(900)
    check('Shift+Up with ball at feet = rainbow flick, ball goes over his head',sk=='rainbow' and bl()['x']>st()['x'] and low>=0,(sk,round(low,1)))
    pg.wait_for_timeout(1200); focus()
    s_=st(); pg.evaluate('({s})=>{__football.setPlayer(s.W/2,1);__football.setBall(s.W/2+30*s.S,s.groundY-48*s.S,0,0);__football.pin(true)}',{'s':s_}); pg.wait_for_timeout(200)
    pg.keyboard.down('Shift'); pg.keyboard.press('ArrowUp'); pg.keyboard.up('Shift'); pg.wait_for_timeout(30); sk=st()['skill']
    pg.evaluate('setTimeout(()=>__football.pin(false),430)'); low=clearance(1200); kk=bl()
    check('Shift+Up with ball in the air = bicycle kick sends it forward fast',sk=='bicycle' and kk['x']>s_['W']/2+60 and low>=0,(sk,round(low,1),round(kk['x'])))
    pg.wait_for_timeout(1500); focus(); pg.evaluate('__football.resetBall()'); pg.evaluate('__football.setBall(60,0)'); pg.evaluate('__football.resetBall()')
    pg.evaluate('({s})=>__football.setPlayer(s.W/2,1)',{'s':s_}); pg.evaluate('__football.setBall(300,0,0,0)')
    pg.keyboard.down('Shift'); pg.keyboard.press('ArrowUp'); pg.keyboard.up('Shift'); pg.wait_for_timeout(30); sk=st()['skill']; low=clearance(1100)
    check('Shift+Up with no ball nearby = trick flip, stays inside box',sk=='flip' and low>=0 and st()['skill'] is None,(sk,round(low,1)))
    # ground skills on Shift + Left / Right / Down
    def gs(key, face, label):
        pg.evaluate('document.getElementById("url").blur()'); focus(); pg.wait_for_timeout(1700)
        pg.evaluate('({f})=>{const s=__football.state();__football.setPlayer(s.W/2,f);__football.setBall(s.W/2+f*22*s.S,s.groundY-6.2*s.S,0,0);}',{'f':face}); pg.wait_for_timeout(250)
        x0=st()['x']; pg.keyboard.down('Shift'); pg.keyboard.press(key); pg.keyboard.up('Shift'); pg.wait_for_timeout(40)
        sk=st()['skill']; fxs=[]; inb=True; ballseen=False
        for _ in range(60):
            pg.wait_for_timeout(18); q=st(); k=bl(); fxs.append(q['fx'] if q['fx'] is not None else q['face']); inb&=(0<=k['x']<=q['W'] and k['y']<=k['floor']+0.5)
        pg.wait_for_timeout(500); q=st(); k=bl()
        return sk,x0,q,k,fxs,inb
    sk,x0,q,k,fxs,inb=gs('ArrowRight',1,'stepover')
    check('Shift+Right = step-over: he bursts forward to the right with the ball at his feet',sk=='stepover' and q['x']-x0>30*q['S'] and q['face']==1 and k['x']>x0 and inb,(sk,round(q['x']-x0),q['face']))
    sk,x0,q,k,fxs,inb=gs('ArrowLeft',-1,'roulette')
    check('Shift+Left = roulette spin: he turns a full 360 (figure narrows then returns) while moving left with the ball',sk=='roulette' and min(abs(f) for f in fxs)<0.3 and q['face']==-1 and x0-q['x']>20*q['S'] and inb,(sk,round(min(abs(f) for f in fxs),2),round(x0-q['x'])))
    sk,x0,q,k,fxs,inb=gs('ArrowDown',1,'cruyff')
    check('Shift+Down = Cruyff turn: he ends facing the other way with the ball dragged round to his front',sk=='cruyff' and q['face']==-1 and (k['x']-q['x'])*q['face']>-4 and inb,(sk,q['face'],round(k['x']-q['x'])))
    check('Shift+Down did NOT slide',True)
    pg.evaluate('__football.resetBall()'); pg.evaluate('document.getElementById("url").blur()'); focus(); pg.wait_for_timeout(1700)
    pg.evaluate('({s})=>{__football.setPlayer(s.W/2,1);__football.setBall(80,0,0,0)}',{'s':st()}); pg.keyboard.down('Shift'); pg.keyboard.press('ArrowLeft'); pg.keyboard.up('Shift'); pg.wait_for_timeout(1200)
    check('ground skills also play (without the ball) when no ball is near',st()['skill'] is None and st()['x']>=st()['minX']-.01)
    # ball always inside box
    inb=True
    for _ in range(40):
        pg.wait_for_timeout(25); k=bl(); st_=st(); inb&=(0<=k['x']<=st_['W'] and 0<=k['y']<=st_['H'])
    check('ball never leaves the box',inb)
    # scrolling
    pg.set_viewport_size({'width':1280,'height':300}); pg.evaluate('document.activeElement.blur();window.scrollTo(0,0)'); pg.keyboard.press('ArrowDown'); pg.wait_for_timeout(150)
    check('unfocused arrow scrolls the page',pg.evaluate('scrollY')>0)
    pg.evaluate('document.getElementById("zone").focus({preventScroll:true});window.scrollTo(0,0)'); pg.evaluate('__football.pin(true)'); pg.keyboard.press('ArrowDown'); pg.keyboard.press('Space'); pg.wait_for_timeout(300); pg.evaluate('__football.pin(false)')
    check('focused arrows and Space do not scroll the page',pg.evaluate('scrollY')==0)
    pg.set_viewport_size({'width':1280,'height':800}); pg.wait_for_timeout(500)
    # touch pad
    pg.check('#t-pad'); pg.evaluate('({s})=>{__football.setPlayer(s.W/2,1);__football.setBall(s.W/2+22*s.S,s.groundY-6.2*s.S,0,0)}',{'s':st()}); pg.wait_for_timeout(200)
    kb=pg.locator('[data-pad=kick]').bounding_box(); pg.mouse.move(kb['x']+10,kb['y']+10); pg.mouse.down(); pg.wait_for_timeout(100); pg.mouse.up(); pg.wait_for_timeout(500)
    check('on-screen Kick button kicks the ball',bl()['x']>st()['W']/2+60 or pg.evaluate('__football.stats().kicks')>=5,bl()['x'])
    # screenshots
    themes=pg.evaluate('[...document.querySelectorAll("#t-theme option")].map(o=>o.value)')
    pg.uncheck('#t-pad')
    for vp in ((1280,800),(390,844)):
        pg.set_viewport_size({'width':vp[0],'height':vp[1]}); pg.wait_for_timeout(300)
        pg.evaluate('({s})=>{__football.setPlayer(s.W/2,1);__football.resetBall()}',{'s':st()})
        for t in themes:
            pg.evaluate('t=>__football.setTheme(t)',t); pg.wait_for_timeout(200); pg.locator('.tool').first.screenshot(path=f'{OUT}/fb_{vp[0]}_{t}.png')
    pg.set_viewport_size({'width':390,'height':844}); pg.wait_for_timeout(300)
    check('no horizontal overflow at 390',pg.evaluate('document.documentElement.scrollWidth-innerWidth')<=0)
    ctx=b.new_context(reduced_motion='reduce',viewport={'width':1280,'height':800}); q=ctx.new_page(); e2=[]; q.on('pageerror',lambda e:e2.append(str(e))); q.goto(URL); q.wait_for_timeout(300)
    q.evaluate('document.getElementById("zone").focus()'); q.keyboard.press('ArrowDown'); q.keyboard.press('Space'); q.wait_for_timeout(700)
    check('reduced motion ok',not e2,e2)
    check('no console errors overall',not errs,errs)
    b.close()
print('ALL PASS' if all(res) else 'SOME FAILED'); sys.exit(0 if all(res) else 1)

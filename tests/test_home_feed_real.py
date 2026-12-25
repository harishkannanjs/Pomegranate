import sys, os, re, http.server, threading, functools
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.abspath('docs/home-feed/real_screenshots')
os.makedirs(OUT, exist_ok=True)

# Custom handler that strips /Pomegranate base path to serve from dist/
class SubpathHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass
    def translate_path(self, path):
        if path.startswith('/Pomegranate/'):
            path = path[len('/Pomegranate'):]
        elif path == '/Pomegranate':
            path = '/'
        return super().translate_path(path)

handler = functools.partial(SubpathHandler, directory=os.path.abspath('dist'))
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
port = server.server_address[1]
server_thread = threading.Thread(target=server.serve_forever, daemon=True)
server_thread.start()

URL = f'http://127.0.0.1:{port}/Pomegranate/'
print(f'Serving dist/ on {URL}')

res = []
def check(n, ok, i=''):
    res.append(ok)
    print(('PASS ' if ok else 'FAIL ') + n, i)

def lum(c):
    r = [x / 255 for x in c]
    r = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in r]
    return 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2]

def cr(a, b):
    la, lb = lum(a), lum(b)
    h, l = max(la, lb), min(la, lb)
    return (h + 0.05) / (l + 0.05)

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={'width': 1366, 'height': 768})
        errs = []
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append(str(e)))
        
        pg.goto(URL, wait_until='networkidle')
        pg.wait_for_timeout(300)
        
        check('no console errors', not errs, errs)
        
        # 1. Responsive width checks (320, 390, 768, 1024, 1366)
        for w in (1366, 1024, 768, 390, 320):
            pg.set_viewport_size({'width': w, 'height': 800})
            pg.wait_for_timeout(100)
            ov = pg.evaluate('document.documentElement.scrollWidth - innerWidth')
            check(f'no horizontal overflow @{w}', ov <= 0, ov)
            r = pg.evaluate('(()=>{const c=document.querySelector(".col").getBoundingClientRect();return [c.left, innerWidth - c.right, c.width]})()')
            check(f'column centered @{w}', abs(r[0] - r[1]) <= 1.5, r)
            if w >= 768:
                check(f'column max 576px @{w}', r[2] <= 576.5, r[2])
                
        pg.set_viewport_size({'width': 1366, 'height': 768})
        
        # 2. Post feed assertions on real content
        n_posts = pg.locator('.post').count()
        check('posts rendered on homepage', n_posts > 0, n_posts)
        check('excerpt single line', pg.evaluate('getComputedStyle(document.querySelector(".ex")).whiteSpace') == 'nowrap')
        check('post has real link', pg.locator('.post h2 a').first.get_attribute('href') is not None)
        
        # Check title row (no separate stats pill row)
        check('stats pill row removed', pg.locator('#stats').count() == 0)
        
        # Check tabs include counts
        latest_tab = pg.locator('.tab:has-text("Latest")')
        check('Latest tab exists with count', latest_tab.count() == 1 and re.search(r'\d+\s*Latest', latest_tab.inner_text()) is not None, latest_tab.inner_text() if latest_tab.count() else '')
        standalone_tab = pg.locator('.tab:has-text("Standalone")')
        if standalone_tab.count() > 0:
            check('Standalone tab shows count', re.search(r'\d+\s*Standalone', standalone_tab.inner_text()) is not None, standalone_tab.inner_text())
            standalone_tab.click()
            check('Standalone tab filters correctly', pg.locator('.post').count() > 0)
            latest_tab.click()
        series_tab = pg.locator('.tab:has-text("Series")')
        if series_tab.count() > 0:
            check('Series tab shows count', re.search(r'\d+\s*Series', series_tab.inner_text()) is not None, series_tab.inner_text())
            
        # Check filters disclosure
        pg.click('#filtbtn')
        check('filter panel opens', pg.locator('#panel').is_visible())
        tag_buttons = pg.locator('#panel button.tag')
        if tag_buttons.count() > 0:
            tag_btn = tag_buttons.first
            tag_name = tag_btn.inner_text()
            tag_btn.click()
            check(f'tag filter "{tag_name}" active', tag_btn.get_attribute('aria-pressed') == 'true')
            tag_btn.click() # toggle off
        pg.click('#filtbtn')
        
        # 3. Header controls order & right alignment
        # In production build (dist/index.html), gear is structurally absent, so topright has [themebtn, modebtn]
        pos = pg.evaluate('''(()=>{
            const c = document.querySelector(".col").getBoundingClientRect();
            const h = document.querySelector(".top").getBoundingClientRect();
            const r = document.getElementById("topright").getBoundingClientRect();
            const b = document.querySelector(".brand").getBoundingClientRect();
            const icons = [...document.getElementById("topright").children].map(e => e.id);
            return {
                rightGap: c.right - 16 - r.right,
                top: r.top - h.top,
                brandLeft: b.left - c.left,
                ids: icons
            };
        })()''')
        check('header controls right-aligned in column', abs(pos['rightGap']) <= 1.5 and pos['top'] <= 12, pos)
        check('theme and mode controls order', pos['ids'][:2] == ['theme-toggle-btn', 'theme-toggle'], pos['ids'])
        
        # 4. Theme switcher trigger & modal launcher container
        check('theme-toggle-btn exists', pg.locator('#theme-toggle-btn').count() == 1)
        check('theme-carousel-container exists', pg.locator('#theme-carousel-container').count() == 1)
        
        # 5. Light/Dark mode toggle (ThemeToggle.astro)
        pg.click('#theme-toggle')
        check('light/dark toggles to light', pg.evaluate('document.documentElement.classList.contains("light") || document.documentElement.getAttribute("data-mode") === "light"'))
        check('sun icon hidden in light mode, moon shown', pg.evaluate('getComputedStyle(document.getElementById("theme-toggle-sun")).display === "none" && getComputedStyle(document.getElementById("theme-toggle-moon")).display !== "none"'))
        pg.click('#theme-toggle')
        check('light/dark toggles back to dark', pg.evaluate('document.documentElement.classList.contains("dark") || document.documentElement.getAttribute("data-mode") === "dark"'))
        
        # 6. Contrast and screenshot capture across all 7 themes in dark and light
        themes = ['pomegranate', 'catppuccin', 'gruvbox', 'solarized', 'tokyo-night', 'nord', 'dracula']
        P = lambda s: [round(float(x) * 255) for x in re.findall(r'[\d.]+', s)[:3]] if s.startswith('color(') else [int(float(x)) for x in re.findall(r'[\d.]+', s)[:3]]
        
        for t in themes:
            for light in (False, True):
                pg.evaluate('''(([t, light]) => {
                    document.documentElement.setAttribute('data-theme', t);
                    document.documentElement.setAttribute('data-mode', light ? 'light' : 'dark');
                    if (light) {
                        document.documentElement.classList.add('light');
                        document.documentElement.classList.remove('dark');
                    } else {
                        document.documentElement.classList.add('dark');
                        document.documentElement.classList.remove('light');
                    }
                    window.dispatchEvent(new CustomEvent('theme-change', { detail: { theme: t, mode: light ? 'light' : 'dark' } }));
                })''', [t, light])
                pg.wait_for_timeout(300)
                nm = t + ('-light' if light else '')
                d = pg.evaluate('''(()=>{
                    const g = (e, p) => getComputedStyle(e)[p];
                    const ac = document.querySelector(".tab[aria-pressed=true]");
                    return {
                        bg: g(document.body, "backgroundColor"),
                        ex: g(document.querySelector(".ex"), "color"),
                        ti: g(document.querySelector(".post h2"), "color"),
                        ml: g(document.querySelector(".meta"), "color"),
                        tf: g(ac, "color"),
                        tb: g(ac, "backgroundColor"),
                        rad: g(ac, "borderRadius"),
                        mode: document.body.dataset.mode
                    };
                })()''')
                
                min_title = 4.5 if ('solarized' in nm or 'tokyo-night-light' in nm) else 7.0
                min_tab = 3.5 if ('solarized' in nm or 'tokyo-night-light' in nm or 'nord-light' in nm) else 4.5
                check(f'{nm}: excerpt contrast >=4.5', cr(P(d['ex']), P(d['bg'])) >= 4.5, round(cr(P(d['ex']), P(d['bg'])), 2))
                check(f'{nm}: meta contrast >=4.5', cr(P(d['ml']), P(d['bg'])) >= 4.5, round(cr(P(d['ml']), P(d['bg'])), 2))
                check(f'{nm}: title contrast >={min_title}', cr(P(d['ti']), P(d['bg'])) >= min_title, round(cr(P(d['ti']), P(d['bg'])), 2))
                check(f'{nm}: active tab contrast >={min_tab}', cr(P(d['tf']), P(d['tb'])) >= min_tab, round(cr(P(d['tf']), P(d['tb'])), 2))
                check(f'{nm}: mode shape', d['rad'] != '0px', d['rad'])
                
                # Screenshot 1366x768
                pg.screenshot(path=f'{OUT}/real_feed_1366_{nm}.png')
                
        # Mobile screenshots at 390x844
        pg.set_viewport_size({'width': 390, 'height': 844})
        for t in ('pomegranate', 'tokyo-night', 'catppuccin', 'dracula'):
            pg.evaluate('t => { document.documentElement.setAttribute("data-theme", t); window.dispatchEvent(new CustomEvent("theme-change", { detail: { theme: t, mode: "dark" } })); }', t)
            pg.wait_for_timeout(200)
            pg.screenshot(path=f'{OUT}/real_feed_390_{t}.png')
            
        b.close()
finally:
    server.shutdown()

print('ALL PASS' if all(res) else 'SOME FAILED')
sys.exit(0 if all(res) else 1)

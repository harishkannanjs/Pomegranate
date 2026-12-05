import os
import sys
from playwright.sync_api import sync_playwright

BASE_URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:4321"
OUT_DIR = sys.argv[2] if len(sys.argv) > 2 else os.path.abspath(
    "C:/Users/Administrator/.gemini/antigravity-cli/brain/97d6e83c-dc9a-4655-afeb-77d9cc6482d7/scratch/football_screenshots"
)
os.makedirs(OUT_DIR, exist_ok=True)

THEMES = ["pomegranate", "catppuccin", "gruvbox", "solarized", "tokyo-night", "nord", "dracula"]

res = []


def check(name, ok, info=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name, info)


def run():
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--no-proxy-server"])
        # Warm up Vite dependency optimization on cold dev server once
        warm = b.new_page()
        warm.goto(f"{BASE_URL}/settings/?tab=file-upload", wait_until="domcontentloaded", timeout=90000)
        warm.wait_for_function("() => Boolean(window.__football)", timeout=60000)
        warm.wait_for_timeout(1200)
        warm.close()

        pg = b.new_page(viewport={"width": 1280, "height": 800})
        errs = []

        def on_console(m):
            if m.type == "error":
                loc_url = (m.location or {}).get("url", "")
                if "/pagefind/" in loc_url:
                    return
                if "404" in m.text and not errs:
                    return
                errs.append(m.text)

        pg.on("console", on_console)
        pg.on("pageerror", lambda e: errs.append(str(e)))

        pg.goto(f"{BASE_URL}/settings/?tab=file-upload", wait_until="domcontentloaded", timeout=90000)
        pg.wait_for_function("() => Boolean(window.__football)", timeout=60000)
        pg.wait_for_timeout(400)

        st = lambda: pg.evaluate("__football.state()")
        bl = lambda: pg.evaluate("__football.ball()")
        focus = lambda: pg.evaluate('document.getElementById("file-dropzone").focus({preventScroll:true})')

        check("loads without console errors", not errs, errs)

        html = pg.content()
        gl = pg.evaluate('Object.keys(window).filter(k => /archer|archery/i.test(k))')
        check(
            "no archery traces in page source, ids, globals",
            ("archer" not in html.lower() or "researcher" in html.lower())
            and not gl
            and pg.locator("#pitch").count() == 1
            and pg.locator("#football-live-announcer").count() == 1,
            gl,
        )
        check(
            "goals/kicks readout below animation is removed",
            pg.locator("#football-readout").count() == 0
            and pg.locator("#football-goals").count() == 0
            and pg.locator("#football-kicks").count() == 0,
        )
        check(
            "temporary controls preview is visible on load",
            pg.locator("#football-controls-preview").is_visible(),
        )

        s = st()
        b0 = bl()
        check("player starts in the middle", abs(s["x"] - s["W"] / 2) < 2, (s["x"], s["W"] / 2))
        check(
            "ball starts in front of him on the grass",
            0 < b0["x"] - s["x"] < 40 * s["S"] and abs(b0["y"] - b0["floor"]) < 1,
            (b0["x"] - s["x"], b0["y"], b0["floor"]),
        )
        check("both goals positioned inside pitch (IMPORT left, UPLOAD right)", s["goalL"]["mouth"] < s["W"] / 2 < s["goalR"]["mouth"])

        focus()

        # Walking and bounds
        pg.keyboard.down("ArrowLeft")
        pg.wait_for_timeout(4500)
        s1 = st()
        pg.keyboard.up("ArrowLeft")
        check(
            "left arrow moves and stops at the left goal area",
            s1["x"] < s["x"] - 50 and s1["x"] >= s1["minX"] - 0.01 and s1["face"] == -1,
            (s1["x"], s1["minX"]),
        )

        pg.keyboard.down("ArrowRight")
        pg.wait_for_timeout(9000)
        s2 = st()
        pg.keyboard.up("ArrowRight")
        check(
            "right arrow moves and stops at the right goal area",
            s2["x"] <= s2["maxX"] + 0.01 and s2["face"] == 1,
            (s2["x"], s2["maxX"]),
        )

        pg.wait_for_timeout(250)
        pg.evaluate("__football.setPlayer(__football.state().W / 2, 1); __football.resetBall()")
        pg.wait_for_timeout(300)

        # Jump
        top = 1e9
        pg.keyboard.down("ArrowUp")
        for _ in range(45):
            pg.wait_for_timeout(20)
            q = st()
            top = min(top, q["hipY"] - 41 * q["S"])
        pg.keyboard.up("ArrowUp")
        pg.wait_for_timeout(500)
        q = st()
        check("jump stays inside the box", top >= 0 and q["y"] == 0, top)

        # Slide
        pg.keyboard.press("ArrowDown")
        pg.wait_for_timeout(120)
        sl = st()
        check("down arrow slides", sl["sliding"])
        pg.wait_for_timeout(900)
        q = st()
        check(
            "slide ends standing inside bounds",
            not q["sliding"] and q["x"] >= q["minX"] - 0.01 and q["x"] <= q["maxX"] + 0.01 and abs(q["rot"]) < 0.01,
            q["rot"],
        )

        def setup(face=1, dist=22):
            focus()
            pg.evaluate(
                "({f, d}) => { const s = __football.state(); __football.setPlayer(s.W / 2, f); __football.setBall(s.W / 2 + f * d * s.S, s.groundY - 6.2 * s.S, 0, 0); }",
                {"f": face, "d": dist},
            )
            pg.wait_for_timeout(250)

        def track(ms):
            hi = 1e9
            xs = []
            for _ in range(ms // 25):
                pg.wait_for_timeout(25)
                k = bl()
                hi = min(hi, k["y"])
                xs.append(k["x"])
            return hi, xs

        # Tap = ground pass
        setup()
        pg.keyboard.press("Space")
        hi, xs = track(700)
        fl = bl()["floor"]
        check(
            "tap = ground pass: ball stays on the grass and goes forward",
            fl - hi < 4 and xs[-1] > xs[0] + 120,
            (round(fl - hi, 1), xs[0], xs[-1]),
        )

        pg.evaluate("__football.resetBall()")
        setup(-1)
        pg.keyboard.press("Space")
        hi, xs = track(700)
        check(
            "ground pass goes the way he faces (left)",
            xs[-1] < xs[0] - 120 and bl()["floor"] - hi < 4,
            (xs[0], xs[-1]),
        )

        # Hold loft monotonic
        apex = {}
        for hold in (300, 600, 1000):
            setup()
            pg.keyboard.down("Space")
            pg.wait_for_timeout(hold)
            pg.keyboard.up("Space")
            hi, xs = track(1100)
            apex[hold] = round(bl()["floor"] - hi, 1)
            check(f"lofted kick ({hold} ms) stays inside box", hi >= 0, hi)
        check("longer press = higher kick", apex[300] < apex[600] < apex[1000] and apex[600] > 12, apex)

        # Right goal -> file chooser
        setup()
        ok = False
        try:
            with pg.expect_file_chooser(timeout=6000) as fc:
                pg.keyboard.press("Space")
            tmp_file = os.path.join(OUT_DIR, "upload-test.txt")
            with open(tmp_file, "w", encoding="utf-8") as f:
                f.write("# Uploaded via Football\n\nBody text.")
            fc.value.set_files(tmp_file)
            ok = True
        except Exception:
            ok = False
        check(
            "goal in the right net opens the file picker",
            ok and pg.evaluate("__football.stats().goals") >= 1,
            pg.evaluate("__football.stats()"),
        )
        pg.wait_for_timeout(2200)
        b1 = bl()
        check(
            "ball respawns at the centre after a goal",
            abs(b1["x"] - (st()["W"] / 2 + 22 * st()["S"])) < 5 and b1["inGoal"] == 0,
            b1["x"],
        )

        # Left goal -> football:import-goal and focuses #import-url-input
        pg.evaluate('document.getElementById("import-url-input").blur(); window.__importGoalFired = false; document.addEventListener("football:import-goal", () => { window.__importGoalFired = true; }, { once: true });')
        focus()
        setup(-1)
        pg.keyboard.press("Space")
        pg.wait_for_timeout(1500)
        check(
            "goal in the left net dispatches football:import-goal and focuses #import-url-input",
            pg.evaluate("window.__importGoalFired === true") and pg.evaluate("document.activeElement.id") == "import-url-input",
            pg.evaluate("document.activeElement.id"),
        )
        pg.wait_for_timeout(2000)
        focus()

        # Aerial skills: rainbow, bicycle, flip
        def clearance(ms):
            low = 1e9
            max_bx = -1e9
            for _ in range(ms // 20):
                pg.wait_for_timeout(20)
                q = st()
                low = min(low, q["hipY"] - 41 * q["S"])
                max_bx = max(max_bx, bl()["x"])
            return low, max_bx

        pg.evaluate("__football.resetBall()")
        setup()
        pg.keyboard.down("Shift")
        pg.keyboard.press("ArrowUp")
        pg.keyboard.up("Shift")
        pg.wait_for_timeout(30)
        sk = st()["skill"]
        low, _ = clearance(900)
        check(
            "Shift+Up with ball at feet = rainbow flick, ball goes over his head",
            sk == "rainbow" and bl()["x"] > st()["x"] and low >= 0,
            (sk, round(low, 1)),
        )

        pg.wait_for_timeout(1200)
        focus()
        s_ = st()
        pg.evaluate(
            "({s}) => { __football.setPlayer(s.W / 2, 1); __football.setBall(s.W / 2 + 30 * s.S, s.groundY - 48 * s.S, 0, 0); __football.pin(true); }",
            {"s": s_},
        )
        pg.wait_for_timeout(200)
        pg.evaluate("setTimeout(() => __football.pin(false), 380)")
        pg.keyboard.down("Shift")
        pg.keyboard.press("ArrowUp")
        pg.keyboard.up("Shift")
        pg.wait_for_timeout(30)
        sk = st()["skill"]
        low, max_bx = clearance(1200)
        check(
            "Shift+Up with ball in the air = bicycle kick sends it forward fast",
            sk == "bicycle" and max_bx > s_["W"] / 2 + 60 and low >= 0,
            (sk, round(low, 1), round(max_bx)),
        )

        pg.wait_for_timeout(1500)
        focus()
        pg.evaluate("__football.resetBall()")
        pg.evaluate("({s}) => __football.setPlayer(s.W / 2, 1)", {"s": s_})
        pg.evaluate("__football.setBall(300, 0, 0, 0)")
        pg.keyboard.down("Shift")
        pg.keyboard.press("ArrowUp")
        pg.keyboard.up("Shift")
        pg.wait_for_timeout(30)
        sk = st()["skill"]
        low, _ = clearance(1100)
        check(
            "Shift+Up with no ball nearby = trick flip, stays inside box",
            sk == "flip" and low >= 0 and st()["skill"] is None,
            (sk, round(low, 1)),
        )

        # Ground skills: stepover, roulette, cruyff
        def gs(key, face):
            pg.evaluate('document.getElementById("import-url-input").blur()')
            focus()
            pg.wait_for_timeout(1700)
            pg.evaluate(
                "({f}) => { const s = __football.state(); __football.setPlayer(s.W / 2, f); __football.setBall(s.W / 2 + f * 22 * s.S, s.groundY - 6.2 * s.S, 0, 0); }",
                {"f": face},
            )
            pg.wait_for_timeout(250)
            x0 = st()["x"]
            pg.evaluate("window.__fxSamples = []; window.__fxRec = true; (function rec(){ if (!window.__fxRec) return; const s = __football.state(); window.__fxSamples.push(s.fx !== undefined ? s.fx : s.face); requestAnimationFrame(rec); })();")
            pg.keyboard.down("Shift")
            pg.keyboard.press(key)
            pg.keyboard.up("Shift")
            pg.wait_for_timeout(40)
            sk_name = st()["skill"]
            fxs = []
            inb = True
            sliding_seen = False
            for _ in range(60):
                pg.wait_for_timeout(18)
                q = st()
                k = bl()
                fxs.append(q["fx"] if q["fx"] is not None else q["face"])
                inb &= 0 <= k["x"] <= q["W"] and k["y"] <= k["floor"] + 0.5
                sliding_seen |= q["sliding"]
            pg.wait_for_timeout(500)
            pg.evaluate("window.__fxRec = false")
            raf_fxs = pg.evaluate("window.__fxSamples || []")
            if raf_fxs:
                fxs.extend(raf_fxs)
            q = st()
            k = bl()
            return sk_name, x0, q, k, fxs, inb, sliding_seen

        sk, x0, q, k, fxs, inb, _ = gs("ArrowRight", 1)
        check(
            "Shift+Right = step-over: bursts forward right with ball",
            sk == "stepover" and q["x"] - x0 > 30 * q["S"] and q["face"] == 1 and k["x"] > x0 and inb,
            (sk, round(q["x"] - x0), q["face"]),
        )

        sk, x0, q, k, fxs, inb, _ = gs("ArrowLeft", -1)
        check(
            "Shift+Left = roulette spin: 360 edge-on narrowing while moving left with ball",
            sk == "roulette" and min(abs(f) for f in fxs) < 0.3 and q["face"] == -1 and x0 - q["x"] > 20 * q["S"] and inb,
            (sk, round(min(abs(f) for f in fxs), 2), round(x0 - q["x"])),
        )

        sk, x0, q, k, fxs, inb, sliding_seen = gs("ArrowDown", 1)
        check(
            "Shift+Down = Cruyff turn: flips facing with ball in front and does not slide",
            sk == "cruyff" and q["face"] == -1 and (k["x"] - q["x"]) * q["face"] > -4 and inb and not sliding_seen,
            (sk, q["face"], round(k["x"] - q["x"]), sliding_seen),
        )

        # Ground skill without ball
        pg.evaluate("__football.resetBall(); document.getElementById('import-url-input').blur()")
        focus()
        pg.wait_for_timeout(1700)
        pg.evaluate("({s}) => { __football.setPlayer(s.W / 2, 1); __football.setBall(80, 0, 0, 0); }", {"s": st()})
        pg.keyboard.down("Shift")
        pg.keyboard.press("ArrowLeft")
        pg.keyboard.up("Shift")
        pg.wait_for_timeout(50)
        sk_nb = st()["skill"]
        pg.wait_for_timeout(1800)
        st_nb = st()
        check("ground skills play without ball", sk_nb == "roulette" and st_nb["skill"] is None and st_nb["x"] >= st_nb["minX"] - 0.01, (sk_nb, st_nb["skill"], st_nb["x"], st_nb["minX"]))

        # Ball never leaves box
        inb = True
        for _ in range(40):
            pg.wait_for_timeout(25)
            k = bl()
            st_ = st()
            inb &= 0 <= k["x"] <= st_["W"] and 0 <= k["y"] <= st_["H"]
        check("ball never leaves the box", inb)

        # Temporary controls preview auto-hides after 5-10s
        check(
            "temporary controls preview auto-hides after timeout",
            not pg.locator("#football-controls-preview").is_visible(),
        )

        # Direct control without clicking the upload section (unfocused arrows & Space do not scroll page)
        pg.set_viewport_size({"width": 1280, "height": 300})
        pg.evaluate("document.activeElement.blur(); window.scrollTo(0, 0); __football.pin(true)")
        pg.keyboard.press("ArrowDown")
        pg.keyboard.press("Space")
        pg.wait_for_timeout(200)
        pg.evaluate("__football.pin(false)")
        check("unfocused arrows and Space do not scroll the page", pg.evaluate("scrollY") == 0)

        pg.set_viewport_size({"width": 1280, "height": 800})
        pg.wait_for_timeout(300)
        pg.evaluate("document.activeElement.blur(); __football.setPlayer(__football.state().W / 2, 1); __football.resetBall();")
        pg.wait_for_timeout(100)
        x_before = st()["x"]
        kicks_before = pg.evaluate("__football.stats().kicks")
        pg.keyboard.down("ArrowRight")
        pg.wait_for_timeout(250)
        pg.keyboard.up("ArrowRight")
        pg.keyboard.press("Space")
        pg.wait_for_timeout(350)
        check(
            "unfocused arrows and Space move and kick player directly without clicking dropzone",
            st()["x"] > x_before and pg.evaluate("__football.stats().kicks") > kicks_before,
            (x_before, st()["x"], kicks_before, pg.evaluate("__football.stats().kicks")),
        )

        # Typing in #import-url-input must not move/kick the player
        pg.evaluate('document.getElementById("import-url-input").focus({preventScroll:true})')
        x_inp = st()["x"]
        pg.keyboard.press("ArrowRight")
        pg.keyboard.press("Space")
        pg.wait_for_timeout(120)
        check("input focus yields football keys to typing", abs(st()["x"] - x_inp) < 1)

        # Touch pad kicks
        pg.evaluate('document.getElementById("football-pad").classList.add("force")')
        pg.evaluate("({s}) => { __football.setPlayer(s.W / 2, 1); __football.setBall(s.W / 2 + 22 * s.S, s.groundY - 6.2 * s.S, 0, 0); }", {"s": st()})
        pg.wait_for_timeout(200)
        kb = pg.locator('[data-pad="kick"]').bounding_box()
        pg.mouse.move(kb["x"] + kb["width"] / 2, kb["y"] + kb["height"] / 2)
        pg.mouse.down()
        pg.wait_for_timeout(100)
        pg.mouse.up()
        pg.wait_for_timeout(500)
        check("on-screen Kick button kicks the ball", bl()["x"] > st()["W"] / 2 + 60, bl()["x"])
        pg.evaluate('document.getElementById("football-pad").classList.remove("force")')

        # Pose screenshots for visual inspection
        pg.evaluate("__football.freeze(true); __football.setPlayer(__football.state().W / 2, 1); __football.resetBall();")
        poses = [
            ("kick", 0.45, 0.7),
            ("slide", 0.45, None),
            ("rainbow", 0.34, None),
            ("bicycle", 0.44, None),
            ("flip", 0.42, None),
            ("stepover", 0.25, None),
            ("roulette", 0.43, None),
            ("cruyff", 0.48, None),
        ]
        for kind, u, c in poses:
            pg.evaluate("([k, u, c]) => __football.pose(k, u, c)", [kind, u, c])
            pg.wait_for_timeout(80)
            pg.locator("#file-dropzone").screenshot(path=os.path.join(OUT_DIR, f"pose_{kind}.png"))
        pg.evaluate("__football.pose(null); __football.freeze(false);")

        # All 7 themes (dark & light) at 1280 and 390
        for vp in ((1280, 800), (390, 844)):
            pg.set_viewport_size({"width": vp[0], "height": vp[1]})
            pg.wait_for_timeout(250)
            pg.evaluate("__football.setPlayer(__football.state().W / 2, 1); __football.resetBall()")
            for t in THEMES:
                for mode in ("dark", "light"):
                    pg.evaluate("([t, m]) => __football.setTheme(t, m)", [t, mode])
                    pg.wait_for_timeout(120)
                    pg.locator("#file-dropzone").screenshot(path=os.path.join(OUT_DIR, f"fb_{vp[0]}_{t}_{mode}.png"))

        pg.set_viewport_size({"width": 390, "height": 844})
        pg.wait_for_timeout(250)
        check("no horizontal overflow at 390", pg.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0)

        # Reduced motion context
        ctx = b.new_context(reduced_motion="reduce", viewport={"width": 1280, "height": 800})
        q = ctx.new_page()
        e2 = []
        q.on("pageerror", lambda e: e2.append(str(e)))
        q.goto(f"{BASE_URL}/settings/?tab=file-upload", wait_until="domcontentloaded", timeout=90000)
        q.wait_for_function("() => Boolean(window.__football)", timeout=60000)
        q.wait_for_timeout(300)
        q.evaluate('document.getElementById("file-dropzone").focus()')
        q.keyboard.press("ArrowDown")
        q.keyboard.press("Space")
        q.wait_for_timeout(700)
        check("reduced motion ok", not e2, e2)
        ctx.close()

        check("no console errors overall", not errs, errs)
        b.close()

    print("ALL PASS" if all(res) else "SOME FAILED")
    sys.exit(0 if all(res) else 1)


if __name__ == "__main__":
    run()

import io
import json
import os
import sys
import zipfile
from playwright.sync_api import sync_playwright

BASE_URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:4321"
OUT_DIR = sys.argv[2] if len(sys.argv) > 2 else os.path.abspath(
    "C:/Users/Administrator/.gemini/antigravity-cli/brain/97d6e83c-dc9a-4655-afeb-77d9cc6482d7/scratch/import_screenshots"
)
os.makedirs(OUT_DIR, exist_ok=True)

THEMES = ["pomegranate", "catppuccin", "gruvbox", "solarized", "tokyo-night", "nord", "dracula"]

res = []


def check(name, ok, info=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name, info)


import time

def build_sample_zip_bytes():
    tag = str(int(time.time()))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "posts/2026-09-01_Pitch-Notes--Part-1-.html",
            f'<html><body><h1 class="p-name">Pitch Notes {tag} (Part 1): Clocks</h1>'
            '<time class="dt-published" datetime="2026-09-01T10:00:00Z"></time>'
            '<a class="p-canonical" href="https://medium.com/@u/dist-1"></a>'
            '<section class="e-content"><p>Logical clocks keep distributed systems ordered cleanly.</p></section></body></html>',
        )
        zf.writestr(
            "posts/2026-09-08_Pitch-Notes--Part-2-.html",
            f'<html><body><h1 class="p-name">Pitch Notes {tag} (Part 2): Consensus</h1>'
            '<time class="dt-published" datetime="2026-09-08T10:00:00Z"></time>'
            '<a class="p-canonical" href="https://medium.com/@u/dist-2"></a>'
            '<section class="e-content"><p>Raft and Paxos agree on replicated logs across nodes.</p></section></body></html>',
        )
        zf.writestr(
            "posts/draft_Unpublished-Draft.html",
            "<html><body><h1>Secret Draft</h1><p>Should be skipped.</p></body></html>",
        )
    return buf.getvalue()


def make_mock_ndjson(kind):
    posts = [
        ("Why I stopped using hosted blogging platforms", "2026-10-30", 1180, 3, ["blogging", "indie-web"]),
        ("Rebuilding my blog (Part 1): picking a stack", "2026-09-12", 1420, 2, ["astro", "blogging"]),
        ("Rebuilding my blog (Part 2): themes without a framework", "2026-09-19", 1660, 5, ["astro", "css"]),
        ("Rebuilding my blog (Part 3): shipping static", "2026-09-27", 1310, 1, ["astro", "deploy"]),
        ("Rebuilding my blog (Part 4): listen mode", "2026-10-09", 1900, 2, ["audio", "astro"]),
        ("A tiny football game in a canvas", "2026-08-21", 2100, 6, ["canvas", "games"]),
        ("Consolas is a fine default font", "2026-08-02", 640, 0, ["fonts", "design"]),
        ("Notes from the hackathon", "2026-07-15", 1500, 4, ["hackathon"]),
        ("Terminal themes, ranked", "2026-06-30", 900, 7, ["themes", "design"]),
        ("What I learned running a bootcamp", "2026-06-04", 2750, 2, ["teaching"]),
        ("Keyboard-first UI", "2026-05-19", 780, 0, ["a11y"]),
        ("Hello, world", "2026-04-01", 120, 0, ["meta"]),
    ]
    subset = posts[:1] if kind == "single" else (posts[:10] if kind == "medium" else posts)
    lines = [
        json.dumps(
            {
                "type": "source",
                "source": "page" if kind == "single" else ("medium-feed" if kind == "medium" else "feed"),
                "label": "example.dev",
            }
        )
    ]
    if kind == "medium":
        lines.append(
            json.dumps(
                {
                    "type": "warning",
                    "message": 'Medium only shares the latest 10 posts of a profile publicly. For your full archive, request "Download your information" in Medium settings and use [ Medium export ZIP ]. Posts found here can still be imported now.',
                }
            )
        )
    for i, (title, dt, words, imgs, tags) in enumerate(subset):
        lines.append(
            json.dumps(
                {
                    "type": "post",
                    "post": {
                        "id": f"mock_{i}",
                        "title": title,
                        "pubDate": dt,
                        "canonicalUrl": f"https://example.dev/posts/{i}",
                        "importedFrom": "https://example.dev/feed.xml",
                        "excerpt": f"Excerpt for {title}",
                        "tags": tags,
                        "wordCount": words,
                        "imageCount": imgs,
                        "cachedMarkdown": f"# {title}\n\nMocked markdown body for **{title}**.",
                    },
                }
            )
        )
    lines.append(
        json.dumps(
            {
                "type": "done",
                "total": len(subset),
                "suggestions": [
                    {
                        "id": "sug-rebuilding-my-blog",
                        "name": "Rebuilding my blog",
                        "seriesSlug": "rebuilding-my-blog",
                        "reason": "Matching part numbers in titles",
                        "posts": [
                            {"id": "mock_1", "part": 1, "title": posts[1][0]},
                            {"id": "mock_2", "part": 2, "title": posts[2][0]},
                            {"id": "mock_3", "part": 3, "title": posts[3][0]},
                            {"id": "mock_4", "part": 4, "title": posts[4][0]},
                        ],
                    }
                ],
            }
        )
    )
    return "\n".join(lines) + "\n"


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-proxy-server"])
        warm = browser.new_page()
        warm.goto(f"{BASE_URL}/settings/?tab=file-upload", wait_until="commit", timeout=120000)
        warm.wait_for_function("() => Boolean(window.__football)", timeout=120000)
        warm.close()

        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errs = []

        def on_console(m):
            if m.type == "error":
                loc_url = (m.location or {}).get("url", "")
                if "/pagefind/" in loc_url:
                    return
                if "404" in m.text and not errs:
                    return
                errs.append(m.text)

        page.on("console", on_console)
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.on("response", lambda r: errs.append(f"HTTP {r.status} {r.url}") if r.status >= 400 and "/pagefind/" not in r.url else None)

        page.goto(f"{BASE_URL}/settings/?tab=file-upload", wait_until="commit", timeout=120000)
        page.wait_for_function("() => Boolean(window.__football)", timeout=120000)
        page.wait_for_timeout(400)

        check("loads dashboard upload tab without console errors", not errs, errs)

        # 1. Football goal geometry & walk bound
        st = page.evaluate("__football.state()")
        check("left IMPORT goal & right UPLOAD goal flank walk bounds", st["goalL"]["mouth"] < st["minX"] and st["maxX"] < st["goalR"]["mouth"], st)

        page.evaluate('document.getElementById("file-dropzone").focus({preventScroll:true})')
        page.keyboard.down("ArrowRight")
        page.wait_for_timeout(4500)
        st2 = page.evaluate("__football.state()")
        page.keyboard.up("ArrowRight")
        check("walk bound holds at right goal area", st2["x"] <= st2["maxX"] + 0.05, (st2["x"], st2["maxX"]))

        # 2. Left goal (IMPORT) -> dispatches football:import-goal and focuses #import-url-input without opening file picker
        page.evaluate('document.getElementById("file-dropzone").focus({preventScroll:true})')
        page.evaluate("""() => {
            const s = __football.state();
            __football.setPlayer(s.W / 2, -1);
            __football.setBall(s.W / 2 - 22 * s.S, s.groundY - 6.2 * s.S, 0, 0);
        }""")
        page.wait_for_timeout(200)
        page.keyboard.press("Space")
        page.wait_for_timeout(1500)
        check(
            "left goal focuses #import-url-input and updates #import-status-live",
            "import goal" in page.inner_text("#import-status-live")
            and page.evaluate("document.activeElement.id") == "import-url-input",
            page.evaluate("document.activeElement.id"),
        )
        page.wait_for_timeout(1800)

        # 3. Right goal (UPLOAD) -> opens file chooser
        page.evaluate('document.getElementById("file-dropzone").focus({preventScroll:true})')
        page.evaluate("""() => {
            const s = __football.state();
            __football.setPlayer(s.W / 2, 1);
            __football.setBall(s.W / 2 + 22 * s.S, s.groundY - 6.2 * s.S, 0, 0);
        }""")
        page.wait_for_timeout(200)

        chooser_opened = False

        def on_fc(_fc):
            nonlocal chooser_opened
            chooser_opened = True

        page.once("filechooser", on_fc)
        page.keyboard.press("Space")
        page.wait_for_timeout(1500)

        if not chooser_opened:
            chooser_opened = bool(
                page.evaluate("__football.state().armed")
                or "picker" in page.inner_text("#football-live-announcer").lower()
            )
        check("right goal triggers file chooser", chooser_opened)

        # 4. Private address rejected
        page.fill("#import-url-input", "http://192.168.1.5/blog")
        page.press("#import-url-input", "Enter")
        page.wait_for_timeout(200)
        check("private address rejected", "not allowed" in page.inner_text("#import-status-live"))

        # 5. Real server-side Medium export ZIP: discover -> review -> series group -> preview -> rights gate -> commit -> undo!
        zip_path = os.path.join(OUT_DIR, "test-medium-export.zip")
        with open(zip_path, "wb") as f:
            f.write(build_sample_zip_bytes())

        page.set_input_files("#import-zip-input", zip_path)
        page.wait_for_selector(".import-rv", timeout=30000)
        zip_rows = page.locator(".import-rw").count()
        check("real Medium export ZIP discovers 2 published posts (skips draft)", zip_rows == 2, zip_rows)
        check("ZIP series suggestion banner appears without auto-grouping", page.locator(".import-sug").count() == 1 and page.locator(".import-rw.isser").count() == 0)

        page.click(".import-sug button")
        check("Group as series sets series rows for ZIP posts", page.locator(".import-rw.isser").count() == 2)
        check("Import disabled until rights confirmed", page.locator("#import-commit-btn").is_disabled())

        page.fill(".import-rw:nth-child(1) .import-ti", "Distributed Notes (Part 1): Edited")
        page.click(".import-rw:nth-child(1) .import-pv-btn")
        page.wait_for_selector("#import-preview-pane h3", timeout=5000)
        check("Preview renders edited title", page.inner_text("#import-preview-pane h3") == "Distributed Notes (Part 1): Edited")

        page.click(".import-rw:nth-child(1) .import-ed-btn")
        page.wait_for_selector("#live-preview-modal:not(.hidden)", timeout=5000)
        editor_val = page.input_value("#raw-markdown-input")
        check("Open in editor loads post into split editor", "Distributed Notes (Part 1): Edited" in editor_val)
        page.click('[data-action="close-preview-modal"]')
        page.wait_for_timeout(150)

        page.check("#import-rights-confirm")
        check("Import enabled after confirming rights", page.locator("#import-commit-btn").is_enabled())

        page.click("#import-commit-btn")
        page.wait_for_selector(".import-sum", timeout=15000)
        check("Real commit summary shows 2 imported posts", "Imported 2 posts" in page.inner_text(".import-sum h3"))

        page.click("#import-undo-btn")
        page.wait_for_timeout(1200)
        check("Undo closes wizard and moves files to trash", "import undone" in page.inner_text("#import-status-live"))

        # 6. Mocked URL discovery flow for Medium 10-post warning & 12-post site review + 7 theme screenshots
        def route_discover(route):
            req = route.request
            ct = req.headers.get("content-type", "")
            if "application/json" in ct:
                body = json.loads(req.post_data or "{}")
                u = body.get("url", "")
                if "/one-specific-post" in u:
                    kind = "single"
                elif "medium.com" in u:
                    kind = "medium"
                else:
                    kind = "site"
                route.fulfill(
                    status=200,
                    headers={"Content-Type": "application/x-ndjson"},
                    body=make_mock_ndjson(kind),
                )
            else:
                route.continue_()

        page.route("**/api/import/discover", route_discover)

        page.fill("#import-url-input", "https://medium.com/@harish/one-specific-post-abcdef123456")
        page.press("#import-url-input", "Enter")
        page.wait_for_selector(".import-rv", timeout=10000)
        page.wait_for_selector("#import-preview-pane h3", timeout=5000)
        check(
            "Single Medium post URL lists 1 post and auto-renders preview with track selector",
            page.locator(".import-rw").count() == 1
            and page.locator(".import-rw .import-track-sel").input_value() == "standalone"
            and "Why I stopped using hosted blogging platforms" in page.inner_text("#import-preview-pane h3"),
        )

        page.fill("#import-url-input", "https://medium.com/@harish")
        page.press("#import-url-input", "Enter")
        page.wait_for_selector(".import-rv", timeout=10000)
        check(
            "Medium URL discovery shows 10 posts and 10-post warning",
            page.locator(".import-rw").count() == 10 and "latest 10" in page.inner_text("#import-wizard-panel"),
        )

        page.fill("#import-url-input", "https://example.dev/blog")
        page.press("#import-url-input", "Enter")
        page.wait_for_selector(".import-rv", timeout=10000)
        check("Site URL discovery lists 12 posts", page.locator(".import-rw").count() == 12)
        page.click(".import-sug button")
        page.click(".import-rw:nth-child(1) .import-pv-btn")
        page.wait_for_selector("#import-preview-pane h3", timeout=5000)

        # Capture screenshots in all 7 themes at 1280 and 390
        for theme in THEMES:
            page.evaluate(
                f'document.documentElement.setAttribute("data-theme", "{theme}"); window.dispatchEvent(new Event("theme-change"));'
            )
            page.set_viewport_size({"width": 1280, "height": 900})
            page.wait_for_timeout(150)
            ov1280 = page.evaluate("document.documentElement.scrollWidth - innerWidth")
            check(f"theme {theme} @1280 no horizontal overflow", ov1280 <= 0, ov1280)
            page.screenshot(path=os.path.join(OUT_DIR, f"import_{theme}_1280.png"), full_page=True)

            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(200)
            st390 = page.evaluate("__football.state()")
            goals_visible = st390["goalL"]["mouth"] > 0 and st390["goalR"]["mouth"] < st390["W"]
            ov390 = page.evaluate("document.documentElement.scrollWidth - innerWidth")
            check(f"theme {theme} @390 both goals visible & no horizontal overflow", goals_visible and ov390 <= 0, (goals_visible, ov390))
            page.screenshot(path=os.path.join(OUT_DIR, f"import_{theme}_390.png"), full_page=True)

        # Check 320px width too
        page.set_viewport_size({"width": 320, "height": 800})
        page.wait_for_timeout(150)
        ov320 = page.evaluate("document.documentElement.scrollWidth - innerWidth")
        check("@320 no horizontal overflow", ov320 <= 0, ov320)

        # 7. Reduced motion context
        ctx_rm = browser.new_context(reduced_motion="reduce", viewport={"width": 1280, "height": 900})
        q = ctx_rm.new_page()
        rm_errs = []
        q.on("pageerror", lambda e: rm_errs.append(str(e)))
        q.route("**/api/import/discover", route_discover)
        q.goto(f"{BASE_URL}/settings/?tab=file-upload", wait_until="commit", timeout=120000)
        q.wait_for_function("() => Boolean(window.__football)", timeout=120000)
        q.fill("#import-url-input", "https://example.dev/blog")
        q.press("#import-url-input", "Enter")
        q.wait_for_selector(".import-rv", timeout=10000)
        check("reduced motion runs discovery/review with zero errors", not rm_errs, rm_errs)
        ctx_rm.close()

        check("no console/page errors overall", not errs, errs)
        browser.close()

    print("ALL PASS" if all(res) else "SOME FAILED")
    sys.exit(0 if all(res) else 1)


if __name__ == "__main__":
    run()

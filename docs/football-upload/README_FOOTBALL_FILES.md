# Football upload: file guide (final)
Place all files in `docs/football-upload/` (outside `src/`), then paste PROMPT_FOOTBALL_FILE_UPLOAD_MASTER.md into the coding agent.
1. PROMPT_FOOTBALL_FILE_UPLOAD_MASTER.md  the master prompt (do this first)
2. PROMPT_BULK_IMPORT_FOOTBALL_ADDENDUM.md  apply after the bulk-import master prompt (left goal = import; no arrow volley)
3. index.html  the working prototype, the behaviour reference (open in a browser, click the pitch, use the keys)
4. test_football.py  Playwright acceptance test for the prototype; port it to the real dashboard
5. check_no_archery.sh  run from the repo root, must print CLEAN
Controls: Left/Right run, Up jump, Down slide, Space tap = ground pass, Space hold = lofted kick, Shift+Up aerial skill (rainbow flick / bicycle kick / flip), Shift+Right step-over, Shift+Left roulette spin, Shift+Down Cruyff turn, Enter open file, Ctrl+O open file.

# ADDENDUM to PROMPT_BULK_IMPORT_MASTER.md and PLAN_BULK_IMPORT.md: football replaces the archery game

The upload tab's game is now a football pitch (see PROMPT_FOOTBALL_FILE_UPLOAD_MASTER.md). Apply these changes to the bulk-import work; everything not mentioned stays as specified.
1. **Replace section 4 "Archery integration" entirely.** The second target is the **LEFT GOAL (sign: IMPORT)**. Scoring in it dispatches `football:import-goal`. The right goal (UPLOAD) opens the file picker.
2. The import UI listens for `football:import-goal`: pulse the link field for 1.6 s and focus it; if it already contains a valid URL, submit. Do not open the file picker.
3. **No decorative volley** during discovery/commit (that was archery). Optional: nothing. Progress is the bar, counts and per-post status only.
4. The link field, `[ Find posts ]` and `[ Medium export ZIP ]` stay under the pitch and always work without the game; they are real, labelled inputs outside the focusable pitch, so typing in them never triggers game keys.
5. Wherever the plan or tests mention an archer, arrows, the LINK board or `archer:link-hit`, use the football equivalents. The repo must contain no archery vocabulary (`check_no_archery.sh`).
6. Narrow screens: both goals stay visible; the touch pad drives the player. The link field remains the primary mobile path.

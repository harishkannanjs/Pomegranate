#!/usr/bin/env bash
# Run from the repo root. Fails if ANY trace of the old archery game remains in code, tests, docs, config or built output.
# Keyboard names such as ArrowLeft/ArrowUp are fine; only archery vocabulary is searched.
set -u
PAT='archer|archery|quiver|slingshot|longbow|crossbow|\bbow(string)?\b|arrowhead|arrow-game|bullseye|__archer|archer-game|HIT TO UPLOAD|IMPORT BLOGS'
FAIL=0
echo "== text search (excluding node_modules, .git, dist, lockfiles) =="
if grep -RniE "$PAT" . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=.astro --exclude=bun.lockb --exclude=bun.lock --exclude=package-lock.json --exclude=check_no_archery.sh; then FAIL=1; fi
echo "== file and folder names =="
if find . -path ./node_modules -prune -o -path ./.git -prune -o -path ./dist -prune -o -iname '*archer*' ! -name check_no_archery.sh -print | grep .; then FAIL=1; fi
echo "== the identifier 'arrows' used as a projectile list (keyboard names are allowed) =="
if grep -RnE "\barrows\b|\barrow\b" src tests --include=*.ts --include=*.astro --include=*.js 2>/dev/null | grep -vE "Arrow(Left|Right|Up|Down)|arrow keys?|arrow-key"; then FAIL=1; fi
if [ -d dist ]; then echo "== built output =="; if grep -RniE "$PAT" dist; then FAIL=1; fi; fi
[ $FAIL -eq 0 ] && echo "CLEAN: no archery traces found" || { echo "FOUND TRACES: remove them"; exit 1; }

#!/usr/bin/env bash
# Builds a throwaway workspace to test Git Weave and take its screenshots: two nested repositories with merged and
# open branches, tags, a remote, commits to push / pull, a stash, a worktree and working changes. Fixed authors and
# dates: the graph looks the same on every run. Outside this repo, so its branches never reach our own graph or origin.
#   scripts/demo-repo.sh [target]    (default: ../../git-weave-demo, outside a workspace holding this repo: its Git Weave would open the demo repositories; deleted and rebuilt)
set -euo pipefail

TARGET="${1:-$(cd "$(dirname "$0")/../../.." && pwd)/git-weave-demo}"
"$(dirname "$0")/demo-clear.sh" "$TARGET"
mkdir -p "$TARGET/remotes" "$TARGET/workspace"
echo "[demo] building in $TARGET"

DAY=0
# commit <author> <message> <file> <line>: appends line to file, one day after the previous commit.
commit() {
  local who="$1" msg="$2" file="$3" line="$4"
  DAY=$((DAY + 1))
  local date="2026-10-$(printf %02d $(( (DAY - 1) % 28 + 1 ))) $(printf %02d $((9 + DAY % 9))):1$((DAY % 6)):00 +0100"
  mkdir -p "$(dirname "$file")"
  printf '%s\n' "$line" >>"$file"
  git add "$file"
  GIT_AUTHOR_NAME="$who" GIT_AUTHOR_EMAIL="$(echo "$who" | tr 'A-Z ' 'a-z.')@example.com" GIT_AUTHOR_DATE="$date" \
    GIT_COMMITTER_NAME="$who" GIT_COMMITTER_EMAIL="$(echo "$who" | tr 'A-Z ' 'a-z.')@example.com" GIT_COMMITTER_DATE="$date" \
    git commit -q -m "$msg"
}
merge() {
  local branch="$1"
  DAY=$((DAY + 1))
  local date="2026-10-$(printf %02d $(( (DAY - 1) % 28 + 1 ))) 17:30:00 +0100"
  GIT_AUTHOR_NAME="Alice Martin" GIT_AUTHOR_EMAIL=alice.martin@example.com GIT_AUTHOR_DATE="$date" \
    GIT_COMMITTER_NAME="Alice Martin" GIT_COMMITTER_EMAIL=alice.martin@example.com GIT_COMMITTER_DATE="$date" \
    git merge -q --no-ff "$branch" -m "Merge branch '$branch'"
}
new_repo() {
  local name="$1"
  git init -q --bare -b main "$TARGET/remotes/$name.git"
  git init -q -b main "$TARGET/workspace/$name"
  cd "$TARGET/workspace/$name"
  git config user.name "Alice Martin"
  git config user.email alice.martin@example.com
  git config core.autocrlf false
  git remote add origin "$TARGET/remotes/$name.git"
}

# --- weave-app: the busy one ---
new_repo weave-app
commit "Alice Martin" "Initial commit" README.md "# Weave App"
commit "Alice Martin" "Add app shell" src/app.js "export const app = {};"
commit "Bob Chen" "Add router" src/router.js "export const routes = [];"
git tag v0.1.0
git push -q -u origin main

git switch -q -c feature/login
commit "Bob Chen" "Login form" src/login.js "export function login() {}"
commit "Bob Chen" "Validate the password field" src/login.js "// password rules"
git switch -q main
commit "Alice Martin" "Theme colors" src/theme.css ":root { --accent: #7c5cff; }"
merge feature/login
git tag -a v1.0.0 -m "First release" HEAD
git push -q origin main feature/login --tags

git switch -q -c feature/search
commit "Chloe Durand" "Search index" src/search.js "export const index = new Map();"
commit "Chloe Durand" "Fuzzy matching" src/search.js "// fuzzy"
git push -q -u origin feature/search
commit "Chloe Durand" "Highlight the matches" src/search.js "// highlight" # not pushed: ↑1

git switch -q main
git switch -q -c fix/router-crash
commit "Bob Chen" "Fix a crash on an empty route" src/router.js "// guard empty route"
git switch -q main
merge fix/router-crash
git branch -q -d fix/router-crash
commit "Alice Martin" "Update the README" README.md "Weave all the things."
git tag v1.1.0
git push -q origin main --tags

git switch -q -c feature/dark-mode
commit "Alice Martin" "Dark palette" src/theme.css ":root.dark { --bg: #111; }" # never pushed

# Remote-only work, then main moves on the remote: main is ↓1 locally.
git switch -q main
git switch -q -c feature/export
commit "David Leroy" "Export to CSV" src/export.js "export function toCsv() {}"
git push -q -u origin feature/export
git switch -q main
git branch -q -D feature/export
git clone -q "$TARGET/remotes/weave-app.git" "$TARGET/remotes/other-clone"
(
  cd "$TARGET/remotes/other-clone"
  commit "David Leroy" "Bump dependencies" package.json '{ "name": "weave-app" }'
  git push -q origin main
)
rm -rf "$TARGET/remotes/other-clone"
git fetch -q origin

# A worktree on its own branch, with a change of its own; outside workspace/, else VS Code opens it as a third
# repository and the graph shows every commit twice.
git worktree add -q -b hotfix/login-timeout "$TARGET/worktrees/weave-app-hotfix" v1.0.0
printf '%s\n' "// timeout 30s" >>"$TARGET/worktrees/weave-app-hotfix/src/login.js"

# A stash, then working changes in progress (on feature/search).
git switch -q feature/search
printf '%s\n' "// stashed idea" >>src/app.js
GIT_AUTHOR_DATE="2026-10-20 11:00:00 +0100" GIT_COMMITTER_DATE="2026-10-20 11:00:00 +0100" git stash push -q -m "WIP: search shortcuts"
printf '%s\n' "// debounce the input" >>src/search.js
printf '%s\n' "export const cache = {};" >src/cache.js

# --- weave-api: a second repository shown next to the first ---
new_repo weave-api
commit "Bob Chen" "Initial commit" README.md "# Weave API"
commit "Bob Chen" "Health endpoint" src/health.js "export const health = () => 'ok';"
git tag v0.1.0
git push -q -u origin main
git switch -q -c feature/auth
commit "Chloe Durand" "JWT middleware" src/auth.js "export function verify() {}"
git push -q -u origin feature/auth
git switch -q main
commit "Bob Chen" "Rate limiting" src/limit.js "export const limit = 100;"
git push -q origin main

echo "[demo] done: open $TARGET/workspace in VS Code (Run Extension, then File > Open Folder)"

#!/usr/bin/env bash
# Commits the next application patch version directly to main after a fully
# successful CI run. Only the exact validated application tree may advance the
# version. Usage: commit-version.sh   (GH_TOKEN: repository write token)
set -euo pipefail
# Documentation-only paths: keep in sync with paths-ignore in ci.yml and the
# Workers Builds watch-path exclusions (docs/README.md#documentation-only-paths).
documentation=(':!README.md' ':!AGENTS.md' ':!CLAUDE.md' ':!docs/' ':!spec/canonical-markdown.md'
  ':!spec/operational-contract.md' ':!spec/public-responses.md' ':!spec/request-validation.md' ':!spec/security.md')
node scripts/application-version.mjs
if git diff --quiet -- package.json; then exit 0; fi
git diff --exit-code -- . ':!package.json'
test -n "${GH_TOKEN:-}"
gh auth setup-git
expected="$(git rev-parse HEAD)"
current="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)"
if [[ "$expected" != "$current" ]]; then
  git fetch origin main
  test "$(git rev-parse FETCH_HEAD)" = "$current"
  git merge-base --is-ancestor "$expected" "$current"
  # An exact previously committed increment already satisfies this retry.
  if git show "$current:package.json" | cmp -s - package.json; then
    if git diff --quiet "$expected" "$current" -- . ':!package.json' "${documentation[@]}"; then
      echo "Version increment already present; no additional commit."
      exit 0
    fi
  fi
  if ! git diff --quiet "$expected" "$current" -- . "${documentation[@]}"; then
    echo "::error::Main advanced with non-documentation changes; version reconciliation required."
    exit 1
  fi
  # Only excluded documentation differs; preserve the validated application tree.
  git switch --detach "$current"
fi
git config user.name 'pmcp-version-bot'
git config user.email 'pmcp-version-bot@users.noreply.github.com'
git add -- package.json
git commit -m "chore: increment application patch version"
git push origin HEAD:refs/heads/main

#!/usr/bin/env bash
# Appends a durable evidence note for the checked-out commit under
# refs/notes/ci-evidence. Workflow runs are deleted by the four-run retention
# policy, so notes are the durable record. The notes ref is not a branch: it
# never moves main, triggers no workflow or Workers Build and leaves the upload
# guard unaffected. Notes are appended, never overwritten or forced.
# Usage: append-evidence-note.sh <note-file> [<commit>]   (GH_TOKEN: repository write token)
# Without <commit> the note is for the checked-out commit, which must be the run's
# own. With <commit> (promotion and rollback, which run from main) the note is for
# that commit, which must be a full SHA reachable from the checked-out main.
set -euo pipefail
note="$1"
test -s "$note"
test -n "${GH_TOKEN:-}"
if [[ $# -ge 2 ]]; then
  sha="$2"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]]
  git merge-base --is-ancestor "$sha" HEAD
else
  sha="$(git rev-parse HEAD)"
  test "$sha" = "$GITHUB_SHA"
fi
test -z "$(git status --porcelain --untracked-files=normal)"
gh auth setup-git
git config user.name 'pmcp-evidence-bot'
git config user.email 'pmcp-evidence-bot@users.noreply.github.com'
ref=refs/notes/ci-evidence
# Concurrent runs may append at the same time. Refetch and append again on a
# rejected fast-forward; never force push.
for attempt in 1 2 3; do
  git update-ref -d "$ref" 2>/dev/null || true
  if git ls-remote --exit-code origin "$ref" > /dev/null; then
    git fetch --no-tags origin "+$ref:$ref"
  fi
  git notes --ref=ci-evidence append -F "$note" "$sha"
  if git push origin "$ref:$ref"; then
    echo "Recorded evidence note for $sha."
    exit 0
  fi
  echo "Evidence ref changed concurrently; refetching ($attempt/3)."
done
echo "::error::Could not record the evidence note."
exit 1

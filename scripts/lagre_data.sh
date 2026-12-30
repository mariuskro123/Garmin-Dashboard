#!/usr/bin/env bash
# Lagrer den krypterte filen som eneste fil i grenen «data».
# Grenen har alltid bare én commit, så repoet ikke vokser for hver dag.
# --force-with-lease stopper hvis grenen er endret siden vi leste den.
set -euo pipefail
file="$1"
remote="$2"

export GIT_AUTHOR_NAME="github-actions[bot]" GIT_COMMITTER_NAME="github-actions[bot]"
export GIT_AUTHOR_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

blob=$(git hash-object -w "$file")
tree=$(printf '100644 blob %s\tgarmin.json\n' "$blob" | git mktree)
commit=$(git commit-tree "$tree" -m "Oppdater krypterte Garmin-data")
if ! git push --quiet --force-with-lease="refs/heads/data:${GAMMEL_COMMIT:-}" \
    "$remote" "$commit:refs/heads/data"; then
  echo "::error::Klarte ikke å lagre dataene i GitHub. De gamle dataene er urørt."
  exit 1
fi
echo "Lagret i grenen «data»."

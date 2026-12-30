#!/usr/bin/env bash
# Finner den krypterte filen i grenen «data».
# Skiller mellom «grenen finnes ikke ennå» og «klarte ikke å lese den», slik at en
# nettverksfeil aldri blir tolket som at vi starter med blanke ark.
set -euo pipefail
target="$1"

status=0
line=$(git ls-remote --exit-code origin refs/heads/data) || status=$?
if [ "$status" -eq 2 ]; then
  echo "Ingen lagrede data ennå."
  exit 0
elif [ "$status" -ne 0 ]; then
  echo "::error::Klarte ikke å lese lagrede data fra GitHub. Prøv igjen senere."
  exit 1
fi

commit="${line%%[[:space:]]*}"
echo "commit=$commit" >> "$GITHUB_OUTPUT"
if [ "${START_PAA_NYTT:-false}" = "true" ]; then
  echo "Starter på nytt. De gamle dataene erstattes når hentingen har lykkes."
  exit 0
fi

git fetch --quiet --depth=1 origin "$commit"
git show "$commit:garmin.json" > "$target"
echo "fil=$target" >> "$GITHUB_OUTPUT"
echo "Fant lagrede data."

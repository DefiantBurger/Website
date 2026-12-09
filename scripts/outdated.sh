#!/usr/bin/env bash
# Prints a Markdown report of everything pinned that has a newer release: frontend and
# backend packages, Terraform providers, SHA-pinned GitHub Actions, and a boot image
# older than IMAGE_MAX_AGE_DAYS. Prints nothing when all is current. The Outdated
# workflow posts the report as an issue; `just outdated` prints it locally.
# Needs pnpm (with node_modules installed), uv, jq, curl, and an authenticated gh.
# shellcheck disable=SC2016  # the backticks are Markdown
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

IMAGE_MAX_AGE_DAYS=60

# shellcheck source=/dev/null
[ -s "$HOME/.nvm/nvm.sh" ] && \. "$HOME/.nvm/nvm.sh"

# Prints a "## title" section around a table, only when the table has rows.
section() {
  local title="$1" rows="$2"
  [ -n "$rows" ] || return 0
  printf '## %s\n\n| Name | Pinned | Latest |\n| --- | --- | --- |\n%s\n\n' "$title" "$rows"
}

# pnpm outdated exits 1 when anything is outdated.
pnpm_rows="$(cd frontend && { pnpm outdated --format json || true; } |
  jq -r 'to_entries[] | "| \(.key) | \(.value.current) | \(.value.latest) |"')"
section 'Frontend (`pnpm update -i --latest` in frontend/)' "$pnpm_rows"

uv_rows="$(cd backend && uv tree --outdated --depth 1 --quiet |
  sed -nE 's/.* ([^ ]+) v([^ ]+) .*\(latest: v([^)]+)\).*/| \1 | \2 | \3 |/p')"
section 'Backend (`uv lock --upgrade` in backend/)' "$uv_rows"

# The lock file holds the exact versions; versions.tf's ~> constraints may also need widening.
tf_rows=""
while read -r source version; do
  latest="$(curl -fsS "https://registry.terraform.io/v1/providers/${source#registry.terraform.io/}" | jq -r .version)"
  [ "$latest" = "$version" ] || tf_rows+="| ${source#registry.terraform.io/} | $version | $latest |"$'\n'
done < <(awk -F'"' '/^provider "/ { src = $2 } /^  version / { print src, $2 }' infrastructure/.terraform.lock.hcl)
section 'Terraform providers (versions.tf, then `just tf init -upgrade`)' "${tf_rows%$'\n'}"

# Compares commits, not tags: some actions' latest release is a floating tag like "v3".
action_rows=""
while read -r action sha tag; do
  repo="$(cut -d/ -f1-2 <<< "$action")"
  latest="$(gh api "repos/$repo/releases/latest" --jq .tag_name 2>/dev/null || echo '?')"
  latest_sha="$(gh api "repos/$repo/commits/$latest" --jq .sha 2>/dev/null || echo '?')"
  [ "$latest_sha" = "$sha" ] || action_rows+="| $action | $tag | $latest |"$'\n'
done < <(grep -rhoE 'uses: [^.][^@ ]*@[0-9a-f]{40} # [^ ]+' .github | sort -u |
  sed -E 's/uses: ([^@]+)@([0-9a-f]+) # (.+)/\1 \2 \3/')
section 'GitHub Actions (SHA pins in .github/)' "${action_rows%$'\n'}"

image="$(grep -oE 'image *= *"[^"]+"' infrastructure/main.tf | cut -d'"' -f2)"
image_date="$(grep -oE '[0-9]{8}$' <<< "$image")"
age_days=$(( ($(date -u +%s) - $(date -u -d "$image_date" +%s)) / 86400 ))
if (( age_days > IMAGE_MAX_AGE_DAYS )); then
  printf '## Boot image\n\n`%s` is %d days old. See "Update the Kernel" in documentation/RUNBOOK.md.\n\n' \
    "$image" "$age_days"
fi

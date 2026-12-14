#!/usr/bin/env bash
set -euo pipefail
set +x

: "${SUPABASE_PROJECT_NAME:?Set SUPABASE_PROJECT_NAME}"
: "${SUPABASE_ORG_ID:?Set SUPABASE_ORG_ID}"
: "${SUPABASE_REGION:?Set SUPABASE_REGION}"

for command in supabase jq; do
  command -v "$command" >/dev/null || { printf 'Missing required command: %s\n' "$command" >&2; exit 1; }
done

version=$(supabase --version 2>/dev/null)
if [[ ! $version =~ ^3\. ]]; then
  printf 'Supabase CLI v3 is required.\n' >&2
  exit 1
fi

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

list_projects() {
  local projects
  if ! projects=$(supabase projects list -o json 2>/dev/null); then
    printf 'Could not list Supabase projects. Check CLI authentication and permissions.\n' >&2
    return 1
  fi
  if ! jq -e 'type == "array" and all(.[]; (.name | type == "string") and (.organization_id | type == "string") and (.region | type == "string") and (.ref | type == "string"))' <<<"$projects" >/dev/null; then
    printf 'Unexpected project list format. Check the dashboard before retrying.\n' >&2
    return 1
  fi
  printf '%s' "$projects"
}

select_project() {
  jq -c --arg name "$SUPABASE_PROJECT_NAME" --arg org "$SUPABASE_ORG_ID" \
    '[.[] | select(.name == $name and .organization_id == $org)]' <<<"$1"
}

projects=$(list_projects)
matches=$(select_project "$projects")
count=$(jq 'length' <<<"$matches")

if [[ -n ${SUPABASE_PROJECT_REF:-} ]]; then
  matches=$(jq -c --arg ref "$SUPABASE_PROJECT_REF" '[.[] | select(.ref == $ref)]' <<<"$matches")
  if [[ $(jq 'length' <<<"$matches") != 1 ]]; then
    printf 'SUPABASE_PROJECT_REF must identify a project with the selected name and organization.\n' >&2
    exit 1
  fi
elif (( count > 1 )); then
  printf 'Multiple projects match this name and organization. Set SUPABASE_PROJECT_REF.\n' >&2
  exit 1
elif (( count == 0 )); then
  printf 'Creating hosted Supabase project.\n'
  if [[ -z ${SUPABASE_DB_PASSWORD:-} ]]; then
    read -rsp 'Database password for the new project: ' SUPABASE_DB_PASSWORD
    printf '\n'
  fi
  if [[ -z ${SUPABASE_DB_PASSWORD:-} ]]; then
    printf 'A database password is required to create a project.\n' >&2
    exit 1
  fi
  if ! supabase projects create "$SUPABASE_PROJECT_NAME" --org-id "$SUPABASE_ORG_ID" \
    --region "$SUPABASE_REGION" --db-password "$SUPABASE_DB_PASSWORD" --yes >/dev/null 2>&1; then
    printf 'Project creation failed. Check the Supabase dashboard before retrying.\n' >&2
    exit 1
  fi
  projects=$(list_projects)
  matches=$(select_project "$projects")
  if [[ $(jq 'length' <<<"$matches") != 1 ]]; then
    printf 'Could not identify one created project. Check the dashboard and set SUPABASE_PROJECT_REF before retrying.\n' >&2
    exit 1
  fi
fi

ref=$(jq -r '.[0].ref' <<<"$matches")
region=$(jq -r '.[0].region' <<<"$matches")
if [[ ! $ref =~ ^[a-z]{20}$ || $region != "$SUPABASE_REGION" ]]; then
  printf 'Project ref is invalid or project region does not match SUPABASE_REGION.\n' >&2
  exit 1
fi

printf 'Linking project %s and applying migrations.\n' "$ref"
if ! env -u SUPABASE_DB_PASSWORD supabase link "$ref" --yes >/dev/null 2>&1; then
  printf 'Project link failed. Check project status and CLI permissions.\n' >&2
  exit 1
fi
if ! supabase db push --remote --skip-vault --yes >/dev/null 2>&1; then
  printf 'Migration push failed. Check project status, database credentials, and migration history.\n' >&2
  exit 1
fi
printf 'Hosted project is linked and migrations are applied.\n'

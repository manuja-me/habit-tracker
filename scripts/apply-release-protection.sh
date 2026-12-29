#!/usr/bin/env bash
set -euo pipefail

REPO="${REPO:-manuja-me/habit-tracker}"
RULESET_NAME="${RULESET_NAME:-Protect main}"
ENVIRONMENT="${ENVIRONMENT:-Production}"
BRANCH_NAME="${BRANCH_NAME:-main}"
REQUIRED_APPROVING_REVIEW_COUNT="${REQUIRED_APPROVING_REVIEW_COUNT:-0}"

if ! command -v gh >/dev/null 2>&1; then
  echo "Error: GitHub CLI (gh) is required. Install it from https://cli.github.com/ and run 'gh auth login'." >&2
  exit 1
fi

if [[ ! "${REQUIRED_APPROVING_REVIEW_COUNT}" =~ ^[0-9]+$ ]]; then
  echo "Error: REQUIRED_APPROVING_REVIEW_COUNT must be a non-negative integer (got '${REQUIRED_APPROVING_REVIEW_COUNT}')." >&2
  exit 1
fi

RULESET_PAYLOAD="$(cat <<EOF
{
  "name": "${RULESET_NAME}",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": {
      "include": ["~DEFAULT_BRANCH"],
      "exclude": []
    }
  },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": ${REQUIRED_APPROVING_REVIEW_COUNT},
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "Lint, Format & Typecheck", "integration_id": 15368 },
          { "context": "Dependency Audit", "integration_id": 15368 },
          { "context": "Test", "integration_id": 15368 },
          { "context": "Build", "integration_id": 15368 }
        ]
      }
    }
  ]
}
EOF
)"

echo "Applying '${RULESET_NAME}' ruleset on ${REPO}..."
EXISTING_RULESET_ID="$(
  gh api "repos/${REPO}/rulesets" \
    --jq "[.[] | select(.name == \"${RULESET_NAME}\") | .id][0] // empty"
)"

if [[ -n "${EXISTING_RULESET_ID}" ]]; then
  RULESET_ID="$(
    printf '%s\n' "${RULESET_PAYLOAD}" | \
      gh api --method PUT "repos/${REPO}/rulesets/${EXISTING_RULESET_ID}" --input - --jq '.id'
  )"
  echo "Updated existing ruleset '${RULESET_NAME}' (id: ${RULESET_ID})."
else
  RULESET_ID="$(
    printf '%s\n' "${RULESET_PAYLOAD}" | \
      gh api --method POST "repos/${REPO}/rulesets" --input - --jq '.id'
  )"
  echo "Created ruleset '${RULESET_NAME}' (id: ${RULESET_ID})."
fi

echo "Configuring '${ENVIRONMENT}' environment deployment branch policy on ${REPO}..."
gh api --method PUT "repos/${REPO}/environments/${ENVIRONMENT}" --input - >/dev/null <<'EOF'
{
  "deployment_branch_policy": {
    "protected_branches": false,
    "custom_branch_policies": true
  }
}
EOF

EXISTING_POLICIES="$(
  gh api "repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies" \
    --jq '.branch_policies[]? | "\(.id)\t\(.type)\t\(.name)"'
)"

HAS_MAIN_POLICY=false
while IFS=$'\t' read -r policy_id policy_type policy_name; do
  [[ -z "${policy_id}" ]] && continue
  if [[ "${policy_type}" == "branch" && "${policy_name}" == "${BRANCH_NAME}" && "${HAS_MAIN_POLICY}" == "false" ]]; then
    HAS_MAIN_POLICY=true
  else
    gh api --method DELETE "repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies/${policy_id}" >/dev/null
    echo "Removed extra deployment branch policy '${policy_name}' (${policy_type}, id: ${policy_id})."
  fi
done <<< "${EXISTING_POLICIES}"

if [[ "${HAS_MAIN_POLICY}" == "false" ]]; then
  gh api --method POST "repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies" \
    -f name="${BRANCH_NAME}" \
    -f type="branch" >/dev/null
  echo "Created deployment branch policy allowing '${BRANCH_NAME}'."
else
  echo "Deployment branch policy allowing '${BRANCH_NAME}' already exists."
fi

echo ""
echo "=== Release Protection Verification Summary (${REPO}) ==="
MAIN_PROTECTED="$(gh api "repos/${REPO}/branches/${BRANCH_NAME}" --jq '.protected')"
echo "Branch '${BRANCH_NAME}' protected: ${MAIN_PROTECTED}"

RULESET_SUMMARY="$(
  gh api "repos/${REPO}/rulesets/${RULESET_ID}" \
    --jq '"Ruleset: \(.name) (id: \(.id), enforcement: \(.enforcement), strict_checks: \((.rules[] | select(.type == "required_status_checks") | .parameters.strict_required_status_checks_policy)))"'
)"
echo "${RULESET_SUMMARY}"

REQUIRED_CHECKS_LIST="$(
  gh api "repos/${REPO}/rulesets/${RULESET_ID}" \
    --jq '.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks[] | "  - \(.context) (integration_id: \(.integration_id))"'
)"
echo "Required status checks:"
echo "${REQUIRED_CHECKS_LIST}"

ENV_POLICY="$(
  gh api "repos/${REPO}/environments/${ENVIRONMENT}" \
    --jq '.deployment_branch_policy | "protected_branches=\(.protected_branches), custom_branch_policies=\(.custom_branch_policies)"'
)"
echo "Environment '${ENVIRONMENT}' policy: ${ENV_POLICY}"

ENV_BRANCHES="$(
  gh api "repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies" \
    --jq '.branch_policies[] | "  - \(.name) (\(.type))"'
)"
echo "Allowed deployment branches:"
echo "${ENV_BRANCHES}"
echo ""
echo "Note: Also verify Vercel GitHub Deployment Checks for Production in Vercel Project Settings (where supported by your Vercel plan)."

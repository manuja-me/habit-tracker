import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ciWorkflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const deploymentDoc = readFileSync(new URL('../DEPLOYMENT.md', import.meta.url), 'utf8');
const applyScriptUrl = new URL('../scripts/apply-release-protection.sh', import.meta.url);
const applyScriptPath = fileURLToPath(applyScriptUrl);
const applyScript = readFileSync(applyScriptUrl, 'utf8');

const REQUIRED_CHECK_NAMES = ['Lint, Format & Typecheck', 'Dependency Audit', 'Test', 'Build'];

function extractCiJobNames(workflowYaml) {
  const jobsSection = workflowYaml.split(/^jobs:\s*$/m)[1] ?? '';
  const jobNames = [];
  const matches = jobsSection.matchAll(/^ {2}[a-z0-9_-]+:\s*\n {4}name:\s*(.+)$/gm);
  for (const match of matches) {
    jobNames.push(match[1].trim().replace(/^['"]|['"]$/g, ''));
  }
  return jobNames;
}

test('ci.yml defines stable required status check job names and triggers on main', () => {
  assert.match(
    ciWorkflow,
    /on:\s*\n\s+push:\s*\n\s+branches:\s*\n\s+-\s+main/,
    'ci.yml must trigger on push to main'
  );
  assert.match(
    ciWorkflow,
    /pull_request:\s*\n\s+branches:\s*\n\s+-\s+main/,
    'ci.yml must trigger on pull_request to main'
  );

  const ciJobNames = extractCiJobNames(ciWorkflow);
  assert.deepEqual(
    ciJobNames,
    REQUIRED_CHECK_NAMES,
    'ci.yml job names must stay synchronized with REQUIRED_CHECK_NAMES'
  );
});

test('ci.yml does not add Vercel API tokens or custom deployment scripts', () => {
  assert.equal(
    /VERCEL_TOKEN|VERCEL_ORG_ID|VERCEL_PROJECT_ID|vercel\s+deploy/i.test(ciWorkflow),
    false,
    'ci.yml must not introduce Vercel API tokens or custom deployment commands'
  );
});

test('DEPLOYMENT.md documents release protection, ruleset checks, Production policy, script, and Vercel checks', () => {
  assert.match(
    deploymentDoc,
    /##\s+\d+\.\s+Release Protection/i,
    'DEPLOYMENT.md must include a Release Protection section'
  );
  assert.ok(
    deploymentDoc.includes('scripts/apply-release-protection.sh'),
    'DEPLOYMENT.md must reference scripts/apply-release-protection.sh'
  );

  const ciJobNames = extractCiJobNames(ciWorkflow);
  for (const checkName of ciJobNames) {
    assert.ok(
      deploymentDoc.includes(`\`${checkName}\``),
      `DEPLOYMENT.md must document required check "${checkName}"`
    );
    assert.ok(
      deploymentDoc.includes(`"context": "${checkName}", "integration_id": 15368`),
      `DEPLOYMENT.md ruleset payload must include required check "${checkName}" with GitHub Actions integration_id 15368`
    );
  }

  assert.ok(
    deploymentDoc.includes('strict_required_status_checks_policy'),
    'DEPLOYMENT.md must document requiring branches to be up to date before merging'
  );
  assert.ok(
    deploymentDoc.includes('deployment_branch_policy'),
    'DEPLOYMENT.md must document the Production environment deployment_branch_policy'
  );
  assert.match(
    deploymentDoc,
    /Wait for GitHub Checks|GitHub Deployment Checks/i,
    'DEPLOYMENT.md must document Vercel GitHub Deployment Checks'
  );
  assert.match(
    deploymentDoc,
    /Hobby/i,
    'DEPLOYMENT.md must document Vercel Hobby plan considerations'
  );
});

test('scripts/apply-release-protection.sh stays synchronized with ci.yml and enforces ruleset & Production policy', () => {
  const ciJobNames = extractCiJobNames(ciWorkflow);
  for (const checkName of ciJobNames) {
    assert.ok(
      applyScript.includes(`"context": "${checkName}", "integration_id": 15368`),
      `scripts/apply-release-protection.sh must require CI check "${checkName}" with integration_id 15368`
    );
  }

  assert.ok(
    applyScript.includes('Protect main'),
    'scripts/apply-release-protection.sh must manage the Protect main ruleset'
  );
  assert.ok(
    applyScript.includes('"~DEFAULT_BRANCH"'),
    'scripts/apply-release-protection.sh must target ~DEFAULT_BRANCH'
  );
  assert.ok(
    applyScript.includes('"enforcement": "active"'),
    'scripts/apply-release-protection.sh must set enforcement to active'
  );
  assert.ok(
    applyScript.includes('"strict_required_status_checks_policy": true'),
    'scripts/apply-release-protection.sh must enable strict_required_status_checks_policy'
  );
  assert.ok(
    applyScript.includes('"custom_branch_policies": true'),
    'scripts/apply-release-protection.sh must enable custom_branch_policies on Production'
  );
  assert.ok(
    applyScript.includes('REQUIRED_APPROVING_REVIEW_COUNT="${REQUIRED_APPROVING_REVIEW_COUNT:-0}"'),
    'scripts/apply-release-protection.sh must default required_approving_review_count to 0 with an override variable'
  );
});

test('scripts/apply-release-protection.sh is idempotent across repeated runs and respects overrides', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'release-protection-test-'));
  const statePath = join(tempDir, 'state.json');
  const mockGhPath = join(tempDir, 'gh');

  writeFileSync(
    statePath,
    JSON.stringify({
      nextId: 100,
      rulesets: [],
      environment: { deployment_branch_policy: null },
      branchPolicies: [{ id: 99, name: 'staging', type: 'branch' }],
      calls: [],
    })
  );

  const mockGhSource = `#!/usr/bin/env node
const fs = require('node:fs');

const statePath = process.env.MOCK_GH_STATE;
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);

if (args[0] !== 'api') {
  console.error('Unexpected gh subcommand:', args[0]);
  process.exit(1);
}

let method = 'GET';
let jqExpr = null;
let readStdin = false;
const fields = {};
let endpoint = null;

for (let i = 1; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--method') {
    method = args[++i];
  } else if (arg === '--jq') {
    jqExpr = args[++i];
  } else if (arg === '--input') {
    readStdin = args[++i] === '-';
  } else if (arg === '-f') {
    const pair = args[++i];
    const eq = pair.indexOf('=');
    fields[pair.slice(0, eq)] = pair.slice(eq + 1);
  } else if (!arg.startsWith('-')) {
    endpoint = arg;
  }
}

const body = readStdin ? JSON.parse(fs.readFileSync(0, 'utf8')) : null;
state.calls.push({ method, endpoint });

const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));

if (method === 'GET' && endpoint === 'repos/manuja-me/habit-tracker/rulesets') {
  if (jqExpr && jqExpr.includes('select(.name ==')) {
    const match = state.rulesets.find((r) => r.name === 'Protect main');
    if (match) console.log(String(match.id));
  } else {
    console.log(JSON.stringify(state.rulesets));
  }
  save();
  process.exit(0);
}

if (method === 'POST' && endpoint === 'repos/manuja-me/habit-tracker/rulesets') {
  const created = { id: state.nextId++, ...body };
  state.rulesets.push(created);
  save();
  console.log(jqExpr === '.id' ? String(created.id) : JSON.stringify(created));
  process.exit(0);
}

if (method === 'PUT' && endpoint.startsWith('repos/manuja-me/habit-tracker/rulesets/')) {
  const id = Number(endpoint.split('/').pop());
  const idx = state.rulesets.findIndex((r) => r.id === id);
  if (idx === -1) process.exit(1);
  state.rulesets[idx] = { id, ...body };
  save();
  console.log(jqExpr === '.id' ? String(id) : JSON.stringify(state.rulesets[idx]));
  process.exit(0);
}

if (method === 'GET' && endpoint.startsWith('repos/manuja-me/habit-tracker/rulesets/')) {
  const id = Number(endpoint.split('/').pop());
  const ruleset = state.rulesets.find((r) => r.id === id);
  if (!ruleset) process.exit(1);
  const statusRule = ruleset.rules.find((r) => r.type === 'required_status_checks');
  if (jqExpr && jqExpr.includes('strict_checks')) {
    console.log(
      \`Ruleset: \${ruleset.name} (id: \${ruleset.id}, enforcement: \${ruleset.enforcement}, strict_checks: \${statusRule.parameters.strict_required_status_checks_policy})\`
    );
  } else if (jqExpr && jqExpr.includes('integration_id')) {
    for (const check of statusRule.parameters.required_status_checks) {
      console.log(\`  - \${check.context} (integration_id: \${check.integration_id})\`);
    }
  } else {
    console.log(JSON.stringify(ruleset));
  }
  save();
  process.exit(0);
}

if (method === 'PUT' && endpoint === 'repos/manuja-me/habit-tracker/environments/Production') {
  state.environment = body;
  save();
  console.log(JSON.stringify(state.environment));
  process.exit(0);
}

if (method === 'GET' && endpoint === 'repos/manuja-me/habit-tracker/environments/Production') {
  const p = state.environment.deployment_branch_policy;
  console.log(\`protected_branches=\${p.protected_branches}, custom_branch_policies=\${p.custom_branch_policies}\`);
  save();
  process.exit(0);
}

if (method === 'GET' && endpoint === 'repos/manuja-me/habit-tracker/environments/Production/deployment-branch-policies') {
  if (jqExpr && jqExpr.includes('\\\\t')) {
    for (const p of state.branchPolicies) {
      console.log(\`\${p.id}\\t\${p.type}\\t\${p.name}\`);
    }
  } else {
    for (const p of state.branchPolicies) {
      console.log(\`  - \${p.name} (\${p.type})\`);
    }
  }
  save();
  process.exit(0);
}

if (method === 'POST' && endpoint === 'repos/manuja-me/habit-tracker/environments/Production/deployment-branch-policies') {
  const created = { id: state.nextId++, name: fields.name, type: fields.type };
  state.branchPolicies.push(created);
  save();
  console.log(JSON.stringify(created));
  process.exit(0);
}

if (method === 'DELETE' && endpoint.startsWith('repos/manuja-me/habit-tracker/environments/Production/deployment-branch-policies/')) {
  const id = Number(endpoint.split('/').pop());
  state.branchPolicies = state.branchPolicies.filter((p) => p.id !== id);
  save();
  process.exit(0);
}

if (method === 'GET' && endpoint === 'repos/manuja-me/habit-tracker/branches/main') {
  const isProtected = state.rulesets.some((r) => r.enforcement === 'active');
  console.log(String(isProtected));
  save();
  process.exit(0);
}

console.error('Unhandled mock gh call:', method, endpoint);
process.exit(1);
`;

  writeFileSync(mockGhPath, mockGhSource);
  chmodSync(mockGhPath, 0o755);

  const env = {
    ...process.env,
    PATH: `${tempDir}:${process.env.PATH ?? ''}`,
    MOCK_GH_STATE: statePath,
  };

  try {
    const firstOutput = execFileSync('bash', [applyScriptPath], { env, encoding: 'utf8' });
    assert.match(firstOutput, /Created ruleset 'Protect main'/);
    assert.match(firstOutput, /Branch 'main' protected: true/);

    const secondOutput = execFileSync('bash', [applyScriptPath], {
      env: { ...env, REQUIRED_APPROVING_REVIEW_COUNT: '2' },
      encoding: 'utf8',
    });
    assert.match(secondOutput, /Updated existing ruleset 'Protect main'/);
    assert.match(secondOutput, /already exists/);

    const finalState = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(finalState.rulesets.length, 1, 'should leave exactly one Protect main ruleset');
    assert.equal(
      finalState.branchPolicies.length,
      1,
      'should leave exactly one main deployment branch policy'
    );
    assert.equal(finalState.branchPolicies[0].name, 'main');
    assert.equal(finalState.branchPolicies[0].type, 'branch');
    assert.deepEqual(finalState.environment.deployment_branch_policy, {
      protected_branches: false,
      custom_branch_policies: true,
    });

    const prRule = finalState.rulesets[0].rules.find((r) => r.type === 'pull_request');
    assert.equal(prRule.parameters.required_approving_review_count, 2);

    const statusRule = finalState.rulesets[0].rules.find(
      (r) => r.type === 'required_status_checks'
    );
    assert.equal(statusRule.parameters.strict_required_status_checks_policy, true);
    assert.deepEqual(
      statusRule.parameters.required_status_checks,
      REQUIRED_CHECK_NAMES.map((context) => ({ context, integration_id: 15368 }))
    );

    assert.throws(
      () =>
        execFileSync('bash', [applyScriptPath], {
          env: { ...env, REQUIRED_APPROVING_REVIEW_COUNT: 'invalid' },
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      'invalid REQUIRED_APPROVING_REVIEW_COUNT must fail'
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

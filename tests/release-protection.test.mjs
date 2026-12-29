import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const ciWorkflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const deploymentDoc = readFileSync(new URL('../DEPLOYMENT.md', import.meta.url), 'utf8');

const REQUIRED_CHECK_NAMES = ['Lint, Format & Typecheck', 'Test', 'Build'];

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

  for (const checkName of REQUIRED_CHECK_NAMES) {
    assert.ok(
      ciWorkflow.includes(`name: ${checkName}`),
      `ci.yml must keep required check job name "${checkName}" stable`
    );
  }
});

test('ci.yml does not add Vercel API tokens or custom deployment scripts', () => {
  assert.equal(
    /VERCEL_TOKEN|VERCEL_ORG_ID|VERCEL_PROJECT_ID|vercel\s+deploy/i.test(ciWorkflow),
    false,
    'ci.yml must not introduce Vercel API tokens or custom deployment commands'
  );
});

test('DEPLOYMENT.md documents release protection, ruleset checks, Production policy, and Vercel checks', () => {
  assert.match(
    deploymentDoc,
    /##\s+\d+\.\s+Release Protection/i,
    'DEPLOYMENT.md must include a Release Protection section'
  );

  for (const checkName of REQUIRED_CHECK_NAMES) {
    assert.ok(
      deploymentDoc.includes(`\`${checkName}\``),
      `DEPLOYMENT.md must document required check "${checkName}"`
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

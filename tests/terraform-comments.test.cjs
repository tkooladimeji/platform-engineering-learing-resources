const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

// Execute the actual inline scripts, without loading code from an untrusted PR.
const workflow = JSON.parse(execFileSync('ruby', [
  '-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_file(ARGV[0]))',
  path.join(__dirname, '../.github/workflows/terraform-comments.yml')
], { encoding: 'utf8' }));
const steps = workflow.jobs.terraform.steps;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const repo = { owner: 'tkooladimeji', repo: 'platform-engineering-learing-resources' };
const fullName = `${repo.owner}/${repo.repo}`;
const runUrl = `https://github.com/${fullName}/actions/runs/123`;
const deploymentConfiguration = {
  azure_client_id: '11111111-1111-1111-1111-111111111111',
  azure_tenant_id: '22222222-2222-2222-2222-222222222222',
  subscription_id: '33333333-3333-3333-3333-333333333333',
  backend_storage_account: 'stateaccount', backend_container: 'tfstate',
  backend_key: 'platform.tfstate'
};
const terraformVariables = {
  resource_group_name: 'rg-platform-engineering',
  location: 'eastus', acr_name: 'sharedacr', cosmos_account_name: 'stockroom-test',
  cosmos_allowed_ip_ranges: ['8.8.8.8/32'],
  future_module: { enabled: true, replicas: 2, zones: ['zone-a'] }
};
const inputs = {
  TF_ENVIRONMENT: 'dev',
  TF_VERSION: '1.17.2', ARM_USE_OIDC: 'true', ARM_USE_CLI: 'false',
  ARM_USE_AZUREAD: 'true'
};

function fixture(command = 'terraform plan') {
  const outputs = {};
  const writes = [];
  const comments = [];
  const reactions = [];
  const labels = [];
  const failures = [];
  const errors = [];
  const exported = {};
  const state = {
    pr: {
      number: 7, state: 'open', draft: false, user: { login: 'author' },
      head: { sha: head, repo: { full_name: fullName } },
      base: { ref: 'main', sha: base, repo: { full_name: fullName } }
    },
    main: base, permissions: { author: 'write', commenter: 'maintain' },
    comparison: 'ahead', locks: [], existingComments: [],
    statuses: [{
      context: 'Terraform plan', state: 'success', target_url: runUrl,
      creator: { login: 'github-actions[bot]' }
    }],
    run: {
      workflow_id: 42, path: '.github/workflows/terraform-comments.yml',
      display_title: 'Terraform plan - PR #7',
      repository: { full_name: fullName }, event: 'issue_comment',
      head_branch: 'main', head_sha: base, status: 'completed',
      conclusion: 'success', html_url: runUrl, run_attempt: 1
    },
    artifacts: [{
      id: 321, name: `terraform-plan-metadata-7-${head}`, expired: false,
      digest: `sha256:${'c'.repeat(64)}`
    }]
  };
  const context = {
    repo, issue: { number: 7 }, runId: 456, sha: base,
    eventName: 'issue_comment', ref: 'refs/heads/main',
    payload: {
      issue: { pull_request: {} },
      comment: { id: 654, body: command, user: { login: 'commenter' } },
      pull_request: { number: 7, merged: true }
    }
  };
  function requirePullRequestWrite() {
    if (state.tokenPermissions?.['pull-requests'] !== 'write') {
      throw new Error('Resource not accessible by integration: PR comments and labels require pull_requests=write.');
    }
  }
  const github = {
    rest: {
      reactions: {
        createForIssueComment: async value => {
          requirePullRequestWrite();
          reactions.push(value);
        }
      },
      repos: {
        getCollaboratorPermissionLevel: async ({ username }) => ({
          data: { permission: state.permissions[username] }
        }),
        getBranch: async () => ({ data: { commit: { sha: state.main } } }),
        compareCommitsWithBasehead: async ({ basehead }) => {
          assert.equal(basehead, `${base}...${head}`);
          return { data: { status: state.comparison } };
        },
        listCommitStatusesForRef: async ({ ref }) => {
          assert.equal(ref, head);
          return { data: state.statuses };
        },
        createCommitStatus: async (value) => { writes.push(value); }
      },
      pulls: { get: async () => ({ data: state.pr }) },
      issues: {
        getLabel: async () => ({ data: { name: 'terraform-platform-lock' } }),
        listForRepo: async (query) => {
          assert.equal(query.state, 'all');
          assert.equal(query.labels, 'terraform-platform-lock');
          return { data: state.locks };
        },
        addLabels: async (value) => {
          requirePullRequestWrite();
          labels.push(value);
        },
        createComment: async (value) => {
          requirePullRequestWrite();
          comments.push(value);
        },
        listComments: async () => ({ data: state.existingComments }),
        updateComment: async (value) => {
          requirePullRequestWrite();
          comments.push(value);
        },
        listLabelsOnIssue: async () => ({ data: [{ name: 'terraform-platform-lock' }] }),
        removeLabel: async (value) => {
          requirePullRequestWrite();
          labels.push(value);
        }
      },
      actions: {
        getWorkflow: async ({ workflow_id }) => {
          assert.equal(workflow_id, 'terraform-comments.yml');
          return { data: { id: 42 } };
        },
        getWorkflowRun: async ({ run_id }) => {
          assert.equal(run_id, 123);
          return { data: state.run };
        },
        listWorkflowRunArtifacts: async ({ run_id }) => {
          assert.equal(run_id, 123);
          return { data: state.artifacts };
        }
      }
    },
    paginate: async (method, parameters) => (await method(parameters)).data
  };
  const core = {
    exportVariable: (key, value) => { exported[key] = value; },
    setOutput: (key, value) => { outputs[key] = value; },
    setFailed: (message) => { failures.push(message); },
    error: (message) => { errors.push(message); }
  };
  return { state, context, github, core, outputs, writes, comments, reactions, labels, failures, errors, exported };
}

async function script(name, f) {
  const step = Object.values(workflow.jobs).flatMap(job => job.steps).find(item => item.name === name);
  assert.ok(step?.with?.script, `Missing script: ${name}`);
  const job = Object.values(workflow.jobs).find(item => item.steps.includes(step));
  f.state.tokenPermissions = job.permissions;
  const invoke = () => new AsyncFunction('github', 'context', 'core', 'require', step.with.script)(
    f.github, f.context, f.core, f.require || require
  );
  const result = step.id === 'request' && process.env.ADMISSION_SHA === undefined
    ? await withEnv({ ADMISSION_SHA: head }, invoke) : await invoke();
  // github-script writes its reserved result output after the embedded script returns.
  f.core.setOutput('result', JSON.stringify(result) ?? '');
  return result;
}

function withEnv(env, callback) {
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  return Promise.resolve().then(callback).finally(() => {
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

const authorize = 'Authorize command and reserve platform';
const metadata = 'Validate inputs and exact saved plan';
const recheck = 'Recheck authorization, PR snapshot and platform lock before execution';
const finish = 'Finalize required status and command result';
const report = 'Post or update one PR command result (metadata only)';
const extract = 'Extract only non-sensitive resource changes from the saved plan';
const noOpSummary = {
  version: 1, counts: { add: 0, change: 0, destroy: 0, replace: 0, read: 0, no_op: 0, forget: 0 },
  resources: [], omitted: 0
};

test('workflow contract: exact PR commands, immutable checkout and metadata-only cleanup', () => {
  const job = workflow.jobs.terraform;
  const admission = workflow.jobs.admission;
  assert.match(admission.if, /github\.event\.issue\.pull_request/);
  assert.match(admission.if, /comment\.body == 'terraform plan'/);
  assert.match(admission.if, /comment\.body == 'terraform apply'/);
  assert.equal(admission.permissions['id-token'], undefined);
  assert.equal(admission.concurrency, undefined);
  assert.equal(job.needs, 'admission');
  assert.match(job.if, /needs\.admission\.outputs\.authorized == 'true'/);
  assert.equal(job.concurrency.group, 'terraform-platform');
  assert.equal(job.concurrency['cancel-in-progress'], false);
  assert.equal(job.env.TF_ENVIRONMENT, 'dev');
  assert.ok(!JSON.stringify(workflow).includes('${{ vars.'));
  const triggers = workflow.on || workflow.true;
  assert.deepEqual(triggers.issue_comment.types, ['created']);
  assert.deepEqual(triggers.pull_request_target.types, ['closed']);
  const checkout = steps.find(item => item.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with.ref, '${{ steps.request.outputs.sha }}');
  assert.equal(checkout.with['persist-credentials'], false);
  assert.ok(steps.indexOf(steps.find(item => item.id === 'request')) < steps.indexOf(checkout));
  for (const step of Object.values(workflow.jobs).flatMap(job => job.steps)) {
    if (step.with?.script) assert.ok(!step.with.script.includes('${{'));
    if (step.run) assert.ok(!step.run.includes('${{'));
    if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
  }
  const download = steps.find(item => item.uses?.startsWith('actions/download-artifact@'));
  assert.equal(download.with['digest-mismatch'], 'error');
  assert.equal(download.with['artifact-ids'], '${{ steps.request.outputs.artifact_id }}');
  const upload = steps.find(item => item.id === 'upload');
  assert.equal(upload.with['retention-days'], 1);
  assert.equal(upload.with.path.trim().split('\n').length, 3);
  assert.ok(!upload.with.path.includes('plan.json'));
  assert.ok(!upload.with.path.includes('terraform.tfplan'));
  for (const id of ['private-download', 'private-upload']) {
    const command = steps.find(item => item.id === id).run;
    assert.match(command, /--auth-mode login/);
    assert.match(command, /--output none/);
    assert.ok(!command.includes('account-key'));
  }
  assert.match(steps.find(item => item.id === 'storage-private').run, /properties.publicAccess/);
  assert.ok(steps.indexOf(steps.find(item => item.id === 'private-verify')) <
    steps.indexOf(steps.find(item => item.id === 'apply')));
  const plan = steps.find(item => item.id === 'plan');
  assert.match(plan.run, /-var-file="\$TF_VARS_FILE"/);
  const apply = steps.find(item => item.id === 'apply');
  assert.ok(!apply.run.includes('-var-file'), 'Apply must use only the verified saved plan.');
  const loader = steps.find(item => item.id === 'metadata').with.script;
  assert.ok(!loader.includes('cosmos'), 'The runner must not contain module-specific inputs.');
  assert.ok(!loader.includes('aks'), 'Future modules must not require workflow changes.');
  const reporter = workflow.jobs.report;
  assert.deepEqual(reporter.needs, ['admission', 'terraform']);
  assert.match(reporter.if, /always\(\)/);
  assert.match(reporter.if, /github\.event\.issue\.pull_request/);
  assert.deepEqual(reporter.permissions, { 'pull-requests': 'write', statuses: 'write' });
  assert.equal(reporter.steps.length, 1);
  assert.ok(!reporter.steps[0].uses.startsWith('actions/checkout'));
  const cleanup = workflow.jobs['release-lock'];
  assert.match(cleanup.if, /merged == true/);
  assert.equal(cleanup.permissions['id-token'], undefined);
  assert.equal(cleanup.permissions.contents, undefined);
  assert.equal(cleanup.steps.length, 1);
  assert.ok(!cleanup.steps[0].uses.startsWith('actions/checkout'));
});

test('private plan storage rejects anonymous container access and storage-check failures', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'private-plan-storage-'));
  try {
    const az = path.join(directory, 'az');
    fs.writeFileSync(az, '#!/bin/sh\nif [ "$MOCK_ACCESS" = "error" ]; then exit 1; fi\n' +
      'for arg do\nif [ "$arg" = "properties.publicAccess" ]; then exit 0; fi\ndone\n' +
      'printf "%s\\n" "$MOCK_ACCESS"\n', { mode: 0o700 });
    const check = steps.find(item => item.id === 'storage-private').run;
    const privateContainer = JSON.stringify({ name: 'offline', properties: { publicAccess: null } });
    for (const access of [
      privateContainer,
      JSON.stringify({ name: 'offline', properties: { publicAccess: 'blob' } }),
      JSON.stringify({ name: 'offline', properties: { publicAccess: 'container' } }),
      JSON.stringify({ name: 'offline', properties: {} }),
      JSON.stringify({ name: 'different-container', properties: { publicAccess: null } }),
      '{}', 'null', '', 'invalid JSON', 'error'
    ]) {
      const result = spawnSync('bash', ['-c', `set -euo pipefail\n${check}`], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, MOCK_ACCESS: access,
          TF_STATE_STORAGE_ACCOUNT: 'offline', TF_STATE_CONTAINER: 'offline' }
      });
      assert.ifError(result.error);
      assert.equal(result.status === 0, access === privateContainer, access);
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test('untrusted comments cannot enter the privileged shared concurrency queue', async () => {
  const name = workflow.jobs.admission.steps[0].name;
  for (const mutate of [
    f => { f.state.permissions.commenter = 'read'; },
    f => { f.state.permissions.author = 'read'; },
    f => { f.state.pr.head.repo.full_name = 'fork/repo'; },
    f => { f.state.pr.draft = true; },
    f => { f.state.pr.state = 'closed'; }
  ]) {
    const bad = fixture();
    mutate(bad);
    await assert.rejects(script(name, bad));
    assert.equal(bad.outputs.authorized, undefined);
    assert.ok(bad.outputs.reason);
    assert.equal(bad.comments.length, 0, 'Only the independent result job posts comments.');
    await withEnv({
      ADMISSION_RESULT: 'failure', ADMISSION_REASON: bad.outputs.reason,
      TERRAFORM_RESULT: 'skipped', COMMAND_RESULT: '', COMMAND_REASON: '',
      PR_SHA: bad.outputs.sha, CHANGE_SUMMARY: '', GITHUB_SERVER_URL: 'https://github.com'
    }, () => script(report, bad));
    assert.equal(bad.comments.length, 1);
    assert.match(bad.comments[0].body, /terraform plan: rejected/);
    assert.match(bad.comments[0].body, /Change summary unavailable/);
    assert.deepEqual(bad.labels, []);
    assert.deepEqual(bad.writes, []);
  }
  const f = fixture();
  await script(name, f);
  assert.equal(f.outputs.authorized, 'true');
});

test('each recognized command receives eyes and apply is rejected before admission until plan completes', async () => {
  const name = workflow.jobs.admission.steps[0].name;
  await withEnv({ GITHUB_SERVER_URL: 'https://github.com' }, async () => {
    for (const command of ['terraform plan', 'terraform apply']) {
      const f = fixture(command);
      await script(name, f);
      assert.equal(f.outputs.authorized, 'true');
      assert.deepEqual(f.reactions, [{ ...repo, comment_id: 654, content: 'eyes' }]);
    }
    for (const mutate of [
      f => { f.state.statuses = []; },
      f => { f.state.statuses[0].state = 'pending'; },
      f => { f.state.statuses[0].state = 'failure'; },
      f => { f.state.statuses[0].creator.login = 'commenter'; },
      f => { f.state.run.status = 'in_progress'; },
      f => { f.state.run.conclusion = 'failure'; },
      f => { f.state.run.head_sha = head; }
    ]) {
      const f = fixture('terraform apply');
      mutate(f);
      await assert.rejects(script(name, f), /plan/i);
      assert.equal(f.outputs.authorized, undefined);
      assert.equal(f.reactions.length, 1);
      assert.deepEqual(f.labels, []);
      assert.deepEqual(f.writes, []);
    }
    const f = fixture();
    f.github.rest.reactions.createForIssueComment = async () => { throw new Error('Reaction API unavailable'); };
    await assert.rejects(script(name, f), /Reaction API unavailable/);
    assert.equal(f.outputs.authorized, undefined);
    assert.match(f.outputs.reason, /Reaction API unavailable/);
  });
});

test('queued commands invalidate old merge eligibility and a queued replan prevents applying the old plan', async () => {
  const name = workflow.jobs.admission.steps[0].name;
  await withEnv({ GITHUB_SERVER_URL: 'https://github.com' }, async () => {
    const planning = fixture();
    await script(name, planning);
    assert.deepEqual(planning.writes.map(value => value.context), [
      'Terraform merge gate', 'Terraform apply', 'Terraform plan'
    ]);
    assert.ok(planning.writes.every(value => value.state === 'pending' && value.sha === head));
    assert.equal(planning.outputs.invalidated, 'true');
    const applying = fixture('terraform apply');
    applying.state.statuses.unshift({ ...planning.writes.at(-1), creator: { login: 'github-actions[bot]' } });
    await assert.rejects(script(name, applying), /plan first/);
    assert.equal(applying.outputs.authorized, undefined);
    assert.deepEqual(applying.writes, []);
    const changed = fixture();
    changed.state.pr.head.sha = 'c'.repeat(40);
    await withEnv({ ADMISSION_SHA: head }, () =>
      assert.rejects(script(authorize, changed), /head changed while.*queued/));
    assert.equal(changed.outputs.sha, undefined);
    assert.deepEqual(changed.labels, []);
  });
});

test('partial pre-queue status failures are explicitly finalized without authorizing Azure execution', async () => {
  const f = fixture();
  f.github.rest.repos.createCommitStatus = async value => {
    if (value.context === 'Terraform apply') throw new Error('Status API unavailable');
    f.writes.push(value);
  };
  await withEnv({ GITHUB_SERVER_URL: 'https://github.com' }, async () => {
    await assert.rejects(script(workflow.jobs.admission.steps[0].name, f), /Status API unavailable/);
    assert.equal(f.outputs.authorized, undefined);
    assert.equal(f.outputs.invalidated, 'true');
    await withEnv({
      ADMISSION_RESULT: 'failure', ADMISSION_REASON: f.outputs.reason,
      ADMISSION_INVALIDATED: f.outputs.invalidated, ADMISSION_SHA: head,
      TERRAFORM_RESULT: 'skipped', COMMAND_RESULT: '', COMMAND_REASON: '',
      PR_SHA: head, CHANGE_SUMMARY: ''
    }, () => script(report, f));
    assert.deepEqual(f.writes.filter(value => value.state === 'failure').map(value => value.context),
      ['Terraform plan', 'Terraform merge gate']);
    assert.ok(f.writes.every(value => value.sha === head && value.state !== 'success'));
    assert.match(f.comments[0].body, /terraform plan: rejected/);
    assert.deepEqual(f.labels, []);
  });
});

test('authorization and all-state label locking reject untrusted or stale requests', async () => {
  const cases = [
    ['read-only commenter', f => { f.state.permissions.commenter = 'read'; }],
    ['read-only author', f => { f.state.permissions.author = 'triage'; }],
    ['fork', f => { f.state.pr.head.repo.full_name = 'fork/repo'; }],
    ['deleted fork', f => { f.state.pr.head.repo = null; }],
    ['wrong base repository', f => { f.state.pr.base.repo.full_name = 'other/repo'; }],
    ['draft', f => { f.state.pr.draft = true; }],
    ['closed', f => { f.state.pr.state = 'closed'; }],
    ['wrong base', f => { f.state.pr.base.ref = 'develop'; }],
    ['main moved', f => { f.state.main = 'c'.repeat(40); }],
    ['outdated branch', f => { f.state.comparison = 'diverged'; }],
    ['behind branch', f => { f.state.comparison = 'behind'; }],
    ['closed unmerged lock holder', f => { f.state.locks = [{ number: 8, state: 'closed' }]; }],
    ['plain issue', f => { delete f.context.payload.issue.pull_request; }],
    ['extra command text', f => { f.context.payload.comment.body = 'terraform plan\nanything'; }],
    ['shell injection', f => { f.context.payload.comment.body = 'terraform plan; touch /tmp/no'; }]
  ];
  for (const [name, mutate] of cases) {
    const f = fixture();
    mutate(f);
    await assert.rejects(script(authorize, f), undefined, name);
    assert.ok(f.outputs.rejection, name);
    assert.deepEqual(f.labels, [], name);
    assert.equal(f.outputs.sha, undefined, name);
  }
  const f = fixture();
  await script(authorize, f);
  assert.equal(f.outputs.sha, head);
  assert.equal(f.outputs.base_sha, base);
  assert.deepEqual(f.labels[0].labels, ['terraform-platform-lock']);
  f.state.locks = [{ number: 7 }];
  await script(authorize, f); // Replans retain the same lock.
});

test('apply selects only the latest successful trusted run and exact artifact', async () =>
  withEnv({ GITHUB_SERVER_URL: 'https://github.com' }, async () => {
  const cases = [
    ['no lock', f => { f.state.locks = []; }],
    ['new pending plan', f => { f.state.statuses.unshift({ context: 'Terraform plan', state: 'pending' }); }],
    ['untrusted status writer', f => { f.state.statuses[0].creator.login = 'commenter'; }],
    ['arbitrary status URL', f => { f.state.statuses[0].target_url = 'https://example.com/123'; }],
    ['URL suffix injection', f => { f.state.statuses[0].target_url += '/jobs/456'; }],
    ['unsafe run number', f => { f.state.statuses[0].target_url = runUrl.replace('123', '99999999999999999999'); }],
    ['wrong workflow', f => { f.state.run.workflow_id = 99; }],
    ['wrong workflow path', f => { f.state.run.path = '.github/workflows/terraform-plan.yml'; }],
    ['different PR plan run', f => { f.state.run.display_title = 'Terraform plan - PR #8'; }],
    ['wrong repository', f => { f.state.run.repository.full_name = 'other/repo'; }],
    ['manual execution', f => { f.state.run.event = 'workflow_dispatch'; }],
    ['wrong workflow branch', f => { f.state.run.head_branch = 'feature'; }],
    ['old main run', f => { f.state.run.head_sha = head; }],
    ['incomplete run', f => { f.state.run.status = 'in_progress'; }],
    ['failed run', f => { f.state.run.conclusion = 'failure'; }],
    ['canonical URL mismatch', f => { f.state.run.html_url = 'https://example.com'; }],
    ['missing artifact', f => { f.state.artifacts = []; }],
    ['different PR artifact', f => { f.state.artifacts[0].name = `terraform-plan-metadata-8-${head}`; }],
    ['different SHA artifact', f => { f.state.artifacts[0].name = `terraform-plan-metadata-7-${base}`; }],
    ['old public binary artifact', f => { f.state.artifacts[0].name = `terraform-plan-7-${head}`; }],
    ['expired artifact', f => { f.state.artifacts[0].expired = true; }],
    ['missing digest', f => { delete f.state.artifacts[0].digest; }],
    ['ambiguous artifact', f => { f.state.artifacts.push({ ...f.state.artifacts[0] }); }]
  ];
  for (const [name, mutate] of cases) {
    const f = fixture('terraform apply');
    f.state.locks = [{ number: 7 }];
    mutate(f);
    await assert.rejects(script(authorize, f), undefined, name);
    assert.equal(f.outputs.sha, undefined);
  }
  const f = fixture('terraform apply');
  f.state.locks = [{ number: 7 }];
  await script(authorize, f);
  assert.equal(f.outputs.plan_run_id, '123');
  assert.equal(f.outputs.artifact_id, '321');
  assert.equal(f.outputs.plan_attempt, '1');
  assert.deepEqual(f.labels, []);
}));

test('snapshot manifest binds PR, SHA, base, inputs, run attempt and file hashes', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'terraform-comments-'));
  const root = path.join(directory, 'deployments/platform');
  const temp = path.join(directory, 'temp');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(temp);
  const configDirectory = path.join(root, 'environments');
  fs.mkdirSync(configDirectory);
  const configPath = path.join(configDirectory, 'dev.json');
  const saveConfig = value => fs.writeFileSync(configPath, JSON.stringify(value));
  const variablePath = path.join(configDirectory, 'dev.tfvars.json');
  const saveVariables = value => fs.writeFileSync(variablePath, JSON.stringify(value));
  saveConfig(deploymentConfiguration);
  saveVariables(terraformVariables);
  fs.writeFileSync(path.join(configDirectory, 'prod.json'), JSON.stringify({
    ...deploymentConfiguration, backend_key: 'prod/platform.tfstate'
  }));
  fs.writeFileSync(path.join(configDirectory, 'prod.tfvars.json'), JSON.stringify({
    ...terraformVariables, resource_group_name: 'rg-platform-engineering-prod'
  }));
  for (const file of ['main.tf', 'providers.tf', 'backend.tf', 'variables.tf']) {
    fs.writeFileSync(path.join(root, file), 'mock Terraform configuration');
  }
  const f = fixture();
  const env = {
    ...inputs, GITHUB_WORKSPACE: directory, RUNNER_TEMP: temp,
    COMMAND: 'plan', PR_SHA: head, BASE_SHA: base, GITHUB_RUN_ATTEMPT: '1'
  };
  try {
    await withEnv(env, async () => {
      await script(metadata, f);
      assert.equal(f.exported.ARM_CLIENT_ID, deploymentConfiguration.azure_client_id);
      assert.equal(f.exported.ARM_SUBSCRIPTION_ID, deploymentConfiguration.subscription_id);
      assert.equal(f.exported.TF_VAR_subscription_id, deploymentConfiguration.subscription_id);
      assert.equal(f.exported.TF_STATE_KEY, 'platform.tfstate');
      assert.equal(f.exported.TF_VARS_FILE, 'environments/dev.tfvars.json');
      assert.equal(f.exported.TF_VAR_environment, 'dev');
      assert.equal(f.exported.TF_VAR_cosmos_allowed_ip_ranges, undefined);
      const snapshot = JSON.parse(fs.readFileSync(path.join(temp, 'terraform-snapshot.json'), 'utf8'));
      assert.equal(snapshot.variable_file, 'environments/dev.tfvars.json');
      assert.equal(snapshot.variable_file_sha256, require('node:crypto')
        .createHash('sha256').update(fs.readFileSync(variablePath)).digest('hex'));
      // Existing flattened configuration stays usable until the new workflow reaches main.
      saveConfig({ ...deploymentConfiguration, ...terraformVariables });
      await script(metadata, f);
      saveConfig({ ...deploymentConfiguration, location: 'different' });
      await assert.rejects(script(metadata, f), /matching legacy Terraform variables/);
      saveConfig(deploymentConfiguration);
      await withEnv({ ARM_CLIENT_ID: 'ignored-repo-setting', TF_STATE_KEY: 'ignored-repo-setting' }, async () => {
        await script(metadata, f);
        assert.equal(f.exported.ARM_CLIENT_ID, deploymentConfiguration.azure_client_id);
        assert.equal(f.exported.TF_STATE_KEY, deploymentConfiguration.backend_key);
      });
      fs.writeFileSync(path.join(temp, 'terraform.tfplan'), 'PRIVATE-PLAN-CREDENTIAL');
      fs.writeFileSync(path.join(root, '.terraform.lock.hcl'), 'matching lockfile');
      const savedSummary = {
        ...noOpSummary, counts: { ...noOpSummary.counts, add: 1 },
        resources: [{
          address: 'module.acr.azurerm_container_registry.this',
          address_truncated: false, actions: ['create']
        }]
      };
      fs.writeFileSync(path.join(temp, 'changes.json'), JSON.stringify(savedSummary));
      f.context.runId = 123;
      await script('Package explicit plan files and manifest', f);
      const downloaded = path.join(temp, 'terraform-plan');
      const manifestPath = path.join(downloaded, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(manifest.plan_blob, `terraform-plans/pr-7/${head}/123-1.tfplan`);
      assert.deepEqual(fs.readdirSync(downloaded).sort(), ['.terraform.lock.hcl', 'changes.json', 'manifest.json']);
      for (const file of fs.readdirSync(downloaded)) {
        assert.ok(!fs.readFileSync(path.join(downloaded, file), 'utf8').includes('PRIVATE-PLAN-CREDENTIAL'));
      }
      const applyEnv = { COMMAND: 'apply', PLAN_RUN_ID: '123', PLAN_ATTEMPT: '1' };
      await withEnv(applyEnv, async () => {
        await script(metadata, f);
        assert.equal(f.outputs.plan_blob, manifest.plan_blob);
        const privatePlan = path.join(downloaded, 'terraform.tfplan');
        await assert.rejects(script('Verify the private saved-plan digest', f), /missing/);
        fs.writeFileSync(privatePlan, 'PRIVATE-PLAN-CREDENTIAL');
        await script('Verify the private saved-plan digest', f);
        fs.writeFileSync(privatePlan, 'tampered');
        await assert.rejects(script('Verify the private saved-plan digest', f), /digest mismatch/);
        fs.unlinkSync(privatePlan);
        fs.symlinkSync(path.join(temp, 'terraform.tfplan'), privatePlan);
        await assert.rejects(script('Verify the private saved-plan digest', f), /regular file/);
        fs.unlinkSync(privatePlan);
        assert.deepEqual(JSON.parse(f.outputs.summary), savedSummary);
        const applied = fixture('terraform apply');
        await withEnv(resultEnv(JSON.parse(f.outputs.summary), {
          TERRAFORM_RESULT: 'failure', COMMAND_RESULT: 'failure',
          COMMAND_REASON: 'Saved-plan apply failed.'
        }), () => script(report, applied));
        assert.match(applied.comments[0].body, /1 to add, 0 to change, 0 to destroy/);
        assert.match(applied.comments[0].body, /Intended saved-plan changes/);
        assert.equal(fs.readFileSync(path.join(root, '.terraform.lock.hcl'), 'utf8'), 'matching lockfile');
        for (const key of Object.keys(inputs)) {
          const changed = key === 'TF_ENVIRONMENT' ? 'prod' : `${inputs[key]}-changed`;
          await withEnv({ [key]: changed }, async () => {
            await assert.rejects(script(metadata, f), /changed/, key);
          });
        }
        for (const [key, value] of Object.entries(deploymentConfiguration)) {
          const changed = Array.isArray(value) ? ['9.9.9.9/32']
            : key.endsWith('_id') ? '44444444-4444-4444-4444-444444444444' : `${value}-changed`;
          saveConfig({ ...deploymentConfiguration, [key]: changed });
          await assert.rejects(script(metadata, f), /changed/, key);
          saveConfig(deploymentConfiguration);
        }
        for (const [key, value] of Object.entries(terraformVariables)) {
          const changed = Array.isArray(value) ? ['9.9.9.9/32']
            : value && typeof value === 'object' ? { ...value, replicas: 3 } : `${value}-changed`;
          saveVariables({ ...terraformVariables, [key]: changed });
          await assert.rejects(script(metadata, f), /changed/, key);
          saveVariables(terraformVariables);
        }
        for (const [key, value] of Object.entries(terraformVariables.future_module)) {
          const changed = typeof value === 'boolean' ? !value
            : typeof value === 'number' ? value + 1 : [...value, 'zone-b'];
          saveVariables({
            ...terraformVariables,
            future_module: { ...terraformVariables.future_module, [key]: changed }
          });
          await assert.rejects(script(metadata, f), /changed/, `future_module.${key}`);
          saveVariables(terraformVariables);
        }
        fs.appendFileSync(variablePath, '\n');
        await assert.rejects(script(metadata, f), /changed/, 'Variable file bytes must match exactly.');
        saveVariables(terraformVariables);
        for (const key of ['PR_SHA', 'BASE_SHA', 'PLAN_RUN_ID', 'PLAN_ATTEMPT']) {
          await withEnv({ [key]: 'different' }, async () => {
            await assert.rejects(script(metadata, f), /changed/, key);
          });
        }
        manifest.snapshot.pr_number = 8;
        fs.writeFileSync(manifestPath, JSON.stringify(manifest));
        await assert.rejects(script(metadata, f), /changed/);
        manifest.snapshot.pr_number = 7;
        fs.writeFileSync(manifestPath, JSON.stringify(manifest));
        manifest.plan_blob = 'platform.tfstate';
        fs.writeFileSync(manifestPath, JSON.stringify(manifest));
        await assert.rejects(script(metadata, f), /changed/);
        manifest.plan_blob = `terraform-plans/pr-7/${head}/123-1.tfplan`;
        fs.writeFileSync(manifestPath, JSON.stringify(manifest));
        for (const file of ['.terraform.lock.hcl', 'changes.json']) {
          const target = path.join(downloaded, file);
          const original = fs.readFileSync(target);
          fs.writeFileSync(target, 'tampered');
          await assert.rejects(script(metadata, f), /Digest mismatch/);
          fs.writeFileSync(target, original);
        }
        fs.writeFileSync(path.join(downloaded, 'terraform.tfstate'), 'must not upload state');
        await assert.rejects(script(metadata, f), /only the lockfile/);
        fs.unlinkSync(path.join(downloaded, 'terraform.tfstate'));
        await withEnv({ TF_VERSION: '' }, async () => {
          await assert.rejects(script(metadata, f), /not configured/);
        });
      });
      for (const key of Object.keys(deploymentConfiguration)) {
        saveConfig({ ...deploymentConfiguration, [key]: '' });
        await assert.rejects(script(metadata, f), /not configured/);
      }
      saveConfig(deploymentConfiguration);
      for (const value of [[], null, 'not-an-object']) {
        saveVariables(value);
        await assert.rejects(script(metadata, f), /Terraform variables must be an object/);
      }
      for (const key of ['subscription_id', 'environment', 'invalid.name']) {
        saveVariables({ ...terraformVariables, [key]: 'override' });
        await assert.rejects(script(metadata, f), /cannot override runner-owned/);
      }
      saveVariables({ ...terraformVariables, future_module: { nested: ['REPLACE_WITH_CONFIGURATION'] } });
      await assert.rejects(script(metadata, f), /not configured/);
      fs.writeFileSync(variablePath, 'not-json');
      await assert.rejects(script(metadata, f), /Invalid JSON Terraform variable file/);
      fs.unlinkSync(variablePath);
      await assert.rejects(script(metadata, f), /Missing checked-in Terraform variable file/);
      const linkedVariables = path.join(temp, 'linked.tfvars.json');
      fs.writeFileSync(linkedVariables, JSON.stringify(terraformVariables));
      fs.symlinkSync(linkedVariables, variablePath);
      await assert.rejects(script(metadata, f), /Missing checked-in Terraform variable file/);
      fs.unlinkSync(variablePath);
      saveVariables(terraformVariables);
      saveConfig({ ...deploymentConfiguration, cosmos_key: 'must-not-be-accepted' });
      await assert.rejects(script(metadata, f), /only supported non-secret runner fields/);
      saveConfig({ ...deploymentConfiguration, backend_container: 'tfstate\nTF_STATE_KEY=other' });
      await assert.rejects(script(metadata, f), /not configured/);
      saveConfig({ ...deploymentConfiguration, backend_key: 'terraform-plans/state.tfstate' });
      await assert.rejects(script(metadata, f), /reserved plan-blob namespace/);
      saveConfig({ ...deploymentConfiguration, azure_client_id: 'not-a-uuid' });
      await assert.rejects(script(metadata, f), /must be a UUID/);
      fs.writeFileSync(configPath, 'not-json');
      await assert.rejects(script(metadata, f), /Invalid JSON deployment configuration/);
      fs.unlinkSync(configPath);
      await assert.rejects(script(metadata, f), /Missing checked-in deployment configuration/);
      saveConfig(deploymentConfiguration);
      await withEnv({ TF_ENVIRONMENT: '../dev' }, () =>
        assert.rejects(script(metadata, f), /must select dev or prod/));
      const prodPath = path.join(configDirectory, 'prod.json');
      const production = {
        ...deploymentConfiguration, backend_key: 'prod/platform.tfstate'
      };
      for (const unsafe of [
        { ...production, backend_key: deploymentConfiguration.backend_key }
      ]) {
        fs.writeFileSync(prodPath, JSON.stringify(unsafe));
        await withEnv({ TF_ENVIRONMENT: 'prod' }, () =>
          assert.rejects(script(metadata, f), /must not reuse the dev backend state/));
      }
      fs.writeFileSync(prodPath, JSON.stringify(production));
      await withEnv({ TF_ENVIRONMENT: 'prod' }, async () => {
        await script(metadata, f);
        assert.equal(f.exported.TF_STATE_KEY, 'prod/platform.tfstate');
        assert.equal(f.exported.TF_VARS_FILE, 'environments/prod.tfvars.json');
        assert.equal(f.exported.TF_VAR_environment, 'prod');
      });
      fs.copyFileSync(path.join(__dirname, '../deployments/platform/environments/prod.json'), prodPath);
      fs.copyFileSync(path.join(__dirname, '../deployments/platform/environments/prod.tfvars.json'),
        path.join(configDirectory, 'prod.tfvars.json'));
      await withEnv({ TF_ENVIRONMENT: 'prod' }, () =>
        assert.rejects(script(metadata, f), /not configured/));
      fs.copyFileSync(path.join(__dirname, '../deployments/platform/environments/dev.json'), configPath);
      fs.copyFileSync(path.join(__dirname, '../deployments/platform/environments/dev.tfvars.json'), variablePath);
      await assert.rejects(script(metadata, f), /not configured/);
      const configuredDev = JSON.parse(fs.readFileSync(variablePath, 'utf8'));
      configuredDev.aks_delivery.ssh_public_key = `ssh-ed25519 ${'A'.repeat(68)} offline-loader-fixture`;
      configuredDev.aks_delivery.ssh_allowed_ip_ranges = ['8.8.8.8/32'];
      saveVariables(configuredDev);
      await script(metadata, f);
      saveConfig(deploymentConfiguration);
      saveVariables(terraformVariables);
      fs.writeFileSync(path.join(root, 'main.tf'), ' \n');
      await assert.rejects(script(metadata, f), /missing or empty/);
      fs.unlinkSync(path.join(root, 'main.tf'));
      await assert.rejects(script(metadata, f), /missing or empty/);
      fs.writeFileSync(path.join(root, 'main.tf'), 'resource "mock" "root" {}');
      const workflows = path.join(directory, '.github/workflows');
      fs.mkdirSync(workflows, { recursive: true });
      fs.writeFileSync(path.join(workflows, 'terraform-apply.yml'), 'manual workflow');
      await assert.rejects(script(metadata, f), /conflicting manual workflow/);
    });
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test('execution-time gates recheck head, main, permissions and exclusive lock', async () => {
  await withEnv({ PR_SHA: head, BASE_SHA: base }, async () => {
    const f = fixture();
    f.state.locks = [{ number: 7 }];
    await script(recheck, f);
    const cases = [
      f => { f.state.pr.head.sha = base; },
      f => { f.state.main = head; },
      f => { f.state.pr.draft = true; },
      f => { f.state.permissions.author = 'read'; },
      f => { f.state.permissions.commenter = 'read'; },
      f => { f.state.locks = []; },
      f => { f.state.locks.push({ number: 8, state: 'closed' }); }
    ];
    for (const mutate of cases) {
      const bad = fixture();
      bad.state.locks = [{ number: 7 }];
      mutate(bad);
      await assert.rejects(script(recheck, bad));
    }
    await withEnv({ COMMAND: 'apply', PLAN_RUN_ID: '123', GITHUB_SERVER_URL: 'https://github.com' }, async () => {
      await script(recheck, f);
      for (const mutate of [
        bad => { bad.state.statuses[0].state = 'pending'; },
        bad => { bad.state.statuses[0].target_url = runUrl.replace('123', '999'); }
      ]) {
        const bad = fixture('terraform apply');
        bad.state.locks = [{ number: 7 }];
        mutate(bad);
        await assert.rejects(script(recheck, bad), /plan changed or a replan was requested/);
      }
    });
  });
});

test('status transitions never credit a new SHA, failed/cancelled or incomplete operations', async () => {
  const env = {
    PR_SHA: head, BASE_SHA: base, COMMAND: 'plan',
    GITHUB_SERVER_URL: 'https://github.com', STARTED: 'true',
    JOB_STATUS: 'success', PLAN_OUTCOME: 'success', UPLOAD_OUTCOME: 'success',
    PRIVATE_UPLOAD_OUTCOME: 'success',
    APPLY_OUTCOME: 'skipped', REJECTION: '',
    STEP_RESULTS: JSON.stringify({ request: { outcome: 'success' }, upload: { outcome: 'success' } })
  };
  await withEnv(env, async () => {
    const f = fixture();
    await script('Invalidate required statuses', f);
    assert.deepEqual(f.writes.map(item => [item.context, item.state]), [
      ['Terraform merge gate', 'pending'], ['Terraform apply', 'pending'], ['Terraform plan', 'pending']
    ]);
    assert.ok(f.writes.every(item => item.sha === head));
    assert.equal(f.outputs.started, 'true');
    await script(finish, f);
    assert.equal(f.writes.at(-1).state, 'success');
    assert.equal(f.writes.at(-1).sha, head);
    assert.equal(f.outputs.command_result, 'success');
    assert.deepEqual(f.comments, []);
    assert.deepEqual(f.failures, []);
    for (const status of ['failure', 'cancelled']) {
      await withEnv({ JOB_STATUS: status }, async () => {
        const bad = fixture();
        await script(finish, bad);
        assert.equal(bad.writes[0].state, 'failure');
        assert.equal(bad.failures.length, 1);
      });
    }
    await withEnv({ UPLOAD_OUTCOME: 'failure' }, async () => {
      const bad = fixture();
      await script(finish, bad);
      assert.equal(bad.writes[0].state, 'failure');
    });
    await withEnv({ PRIVATE_UPLOAD_OUTCOME: 'failure' }, async () => {
      const bad = fixture();
      await script(finish, bad);
      assert.equal(bad.writes[0].state, 'failure');
    });
    const moved = fixture();
    moved.state.pr.head.sha = base;
    await script(finish, moved);
    assert.equal(moved.writes[0].sha, head);
    assert.equal(moved.writes[0].state, 'failure');
    assert.match(moved.outputs.reason, /changed during execution/);
    await withEnv({ COMMAND: 'apply', APPLY_OUTCOME: 'success' }, async () => {
      const applied = fixture('terraform apply');
      await script('Invalidate required statuses', applied);
      assert.deepEqual(applied.writes.map(item => item.context), ['Terraform merge gate', 'Terraform apply']);
      await script(finish, applied);
      assert.equal(applied.writes.at(-1).state, 'success');
    });
    await withEnv({ STARTED: '', REJECTION: 'Platform locked by #8.' }, async () => {
      const rejected = fixture();
      await script(finish, rejected);
      assert.deepEqual(rejected.writes, []);
      assert.match(rejected.outputs.reason, /Platform locked by #8/);
      assert.equal(rejected.failures.length, 1);
    });
    const partial = fixture();
    partial.github.rest.repos.createCommitStatus = async () => { throw new Error('API unavailable'); };
    await assert.rejects(script('Invalidate required statuses', partial), /API unavailable/);
    assert.equal(partial.outputs.started, 'true');
  });
});

test('metadata cleanup never releases an unmerged PR', async () => {
  const cleanup = workflow.jobs['release-lock'].steps[0].name;
  const f = fixture();
  f.state.pr.merged = false;
  await assert.rejects(script(cleanup, f), /confirmed merge/);
  assert.deepEqual(f.labels, []);
  f.state.pr.merged = true;
  await script(cleanup, f);
  assert.equal(f.labels[0].name, 'terraform-platform-lock');
  assert.equal(f.labels[0].issue_number, 7);
});

async function summarize(plan, showResult) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'terraform-summary-'));
  const f = fixture();
  f.require = name => name === 'child_process' ? {
    spawnSync: (program, args, options) => {
      assert.equal(program, 'terraform');
      assert.deepEqual(args, ['show', '-json', path.join(directory, 'terraform.tfplan')]);
      assert.equal(options.encoding, 'utf8');
      return showResult || { status: 0, stdout: JSON.stringify(plan) };
    }
  } : require(name);
  try {
    await withEnv({ RUNNER_TEMP: directory, GITHUB_WORKSPACE: directory }, () => script(extract, f));
    const json = fs.readFileSync(path.join(directory, 'changes.json'), 'utf8');
    assert.deepEqual(fs.readdirSync(directory), ['changes.json']);
    assert.equal(json, f.outputs.summary);
    return JSON.parse(json);
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
}

function machinePlan() {
  return {
    format_version: '1.2', terraform_version: '1.17.2',
    prior_state: { values: { password: 'SECRET-BEFORE' } },
    planned_values: { outputs: { password: { value: 'SECRET-AFTER' } } },
    output_changes: { password: { after: 'SECRET-AFTER' } },
    resource_changes: [
      ['azurerm_container_registry.new', ['create']],
      ['azurerm_container_registry.updated', ['update']],
      ['azurerm_container_registry.old', ['delete']],
      ['azurerm_container_registry.replaced_first', ['create', 'delete']],
      ['azurerm_container_registry.replaced_last', ['delete', 'create']],
      ['data.azurerm_client_config.current', ['read']],
      ['azurerm_resource_group.unchanged', ['no-op']]
    ].map(([address, actions]) => ({
      address, mode: address.startsWith('data.') ? 'data' : 'managed',
      change: {
        actions, before: { password: 'SECRET-BEFORE' },
        after: { password: 'SECRET-AFTER' }, after_sensitive: { password: true }
      }
    }))
  };
}

function resultEnv(summary, overrides = {}) {
  return {
    ADMISSION_RESULT: 'success', ADMISSION_REASON: '',
    TERRAFORM_RESULT: 'success', COMMAND_RESULT: 'success',
    COMMAND_REASON: 'Saved Terraform command completed.',
    PR_SHA: head, CHANGE_SUMMARY: summary ? JSON.stringify(summary) : '',
    GITHUB_SERVER_URL: 'https://github.com', ...overrides
  };
}

test('machine-readable plan summaries count mutations, replacements, reads and no-ops without values', async () => {
  const summary = await summarize(machinePlan());
  assert.deepEqual(summary.counts, {
    add: 3, change: 1, destroy: 3, replace: 2, read: 1, no_op: 1, forget: 0
  });
  assert.equal(summary.resources.length, 6);
  assert.equal(summary.omitted, 0);
  assert.ok(!JSON.stringify(summary).includes('SECRET'));
  assert.ok(!JSON.stringify(summary).includes('password'));
  for (const resource of summary.resources) {
    assert.deepEqual(Object.keys(resource).sort(), ['actions', 'address', 'address_truncated']);
  }
  const f = fixture();
  await withEnv(resultEnv(summary), () => script(report, f));
  const body = f.comments[0].body;
  assert.match(body, /terraform plan: success/);
  assert.match(body, /3 to add, 1 to change, 3 to destroy; 2 replacements/);
  assert.match(body, /Replace \(create then destroy\)/);
  assert.match(body, /Replace \(destroy then create\)/);
  assert.match(body, /azurerm\\_container\\_registry/);
  assert.match(body, new RegExp(head));
  assert.match(body, /actions\/runs\/456/);
  assert.ok(!body.includes('SECRET'));
});

test('no-op and read-only plans report real zero mutation counts, not unavailable-plan fallbacks', async () => {
  for (const changes of [undefined, [], [
    { address: 'data.azurerm_client_config.current', change: { actions: ['read'] } }
  ]]) {
    const summary = await summarize({ format_version: '1.2', resource_changes: changes });
    assert.equal(summary.counts.add, 0);
    assert.equal(summary.counts.change, 0);
    assert.equal(summary.counts.destroy, 0);
    const f = fixture();
    await withEnv(resultEnv(summary), () => script(report, f));
    assert.match(f.comments[0].body, /No infrastructure mutations are planned/);
    assert.ok(!f.comments[0].body.includes('summary unavailable'));
  }
});

test('failed plan and saved-plan apply report intended changes, never completed-operation claims', async () => {
  const summary = await summarize(machinePlan());
  for (const command of ['terraform plan', 'terraform apply']) {
    for (const status of ['success', 'failure', 'cancelled']) {
      const f = fixture(command);
      await withEnv(resultEnv(summary, {
        TERRAFORM_RESULT: status, COMMAND_RESULT: status === 'success' ? 'success' : 'failure',
        COMMAND_REASON: status === 'success' ? 'Completed.' : 'Saved-plan apply failed.'
      }), () => script(report, f));
      const body = f.comments[0].body;
      assert.match(body, new RegExp(`${command}: ${status === 'success' ? 'success' : 'failure'}`));
      assert.match(body, /3 to add, 1 to change, 3 to destroy/);
      if (command === 'terraform apply') {
        assert.match(body, /Intended saved-plan changes \(not a record of completed operations\)/);
      } else {
        assert.match(body, /Saved-plan changes \(not applied\)/);
      }
    }
  }
});

test('early failures and invalid/missing summaries produce explicit unavailable comments without guessed zeroes', async () => {
  for (const env of [
    { COMMAND_RESULT: 'rejected', COMMAND_REASON: 'Update this branch with current main.' },
    { COMMAND_REASON: 'Shared platform configuration is missing or empty: main.tf.' },
    { COMMAND_REASON: 'Azure OIDC/backend initialization failed.' },
    { COMMAND_REASON: 'Required commit status publication failed.' }
  ]) {
    const f = fixture();
    await withEnv(resultEnv(null, { TERRAFORM_RESULT: 'failure', COMMAND_RESULT: 'failure', ...env }),
      () => script(report, f));
    assert.equal(f.comments.length, 1);
    const body = f.comments[0].body;
    assert.match(body, /Change summary unavailable/);
    assert.ok(!body.includes('0 to add'));
    assert.ok(body.includes('does not mean zero changes'));
  }
  const leaked = {
    ...noOpSummary, prior_state: { password: 'SECRET-MUST-NOT-POST' }
  };
  const bad = fixture();
  await withEnv(resultEnv(leaked), () => script(report, bad));
  assert.match(bad.comments[0].body, /Change summary unavailable/);
  assert.ok(!bad.comments[0].body.includes('SECRET'));
  assert.equal(bad.errors.length, 1);
});

test('reporting updates the existing bot result and surfaces GitHub delivery failures explicitly', async () => {
  const f = fixture();
  f.state.existingComments = [
    { id: 8, user: { login: 'commenter' }, body: '<!-- terraform-command:456 -->' },
    { id: 9, user: { login: 'github-actions[bot]' }, body: '<!-- terraform-command:456 --> old result' }
  ];
  await withEnv(resultEnv(noOpSummary), () => script(report, f));
  assert.equal(f.comments.length, 1);
  assert.equal(f.comments[0].comment_id, 9);
  assert.equal(f.comments[0].issue_number, undefined);
  const blocked = fixture();
  blocked.github.rest.issues.createComment = async () => {
    throw new Error('Resource not accessible by integration');
  };
  await withEnv(resultEnv(null), async () => {
    await assert.rejects(script(report, blocked), /Resource not accessible/);
  });
  assert.match(blocked.failures[0], /GitHub could not deliver the PR result comment/);
});

test('long resource lists preserve all counts and escape/truncate Markdown without values', async () => {
  const address = 'azurerm_resource.example["<img>`*test*' + 'x'.repeat(300) + '"]';
  const summary = await summarize({
    format_version: '1.2',
    resource_changes: Array.from({ length: 101 }, (_, index) => ({
      address: `${address}${index}`, change: { actions: ['create'] }
    }))
  });
  assert.equal(summary.counts.add, 101);
  assert.equal(summary.resources.length, 80);
  assert.equal(summary.omitted, 21);
  assert.equal(summary.resources[0].address.length, 240);
  const f = fixture();
  await withEnv(resultEnv(summary, { COMMAND_REASON: 'y'.repeat(6000) }), () => script(report, f));
  assert.match(f.comments[0].body, /101 to add/);
  assert.match(f.comments[0].body, /21 additional changes omitted/);
  assert.match(f.comments[0].body, /address truncated/);
  assert.match(f.comments[0].body, /reason truncated/);
  assert.ok(!f.comments[0].body.includes('y'.repeat(1201)));
  assert.ok(f.comments[0].body.length < 60000);
  assert.ok(!f.comments[0].body.includes('<img>'));
});

test('invalid Terraform show output fails explicitly without leaking captured plan values', async () => {
  for (const result of [
    { status: 1, stdout: 'SECRET', stderr: 'SECRET' },
    { status: 0, stdout: '{ "password": "SECRET" invalid' },
    { status: 0, stdout: JSON.stringify({ format_version: '999' }) },
    { status: 0, stdout: JSON.stringify({
      format_version: '1.2',
      resource_changes: [{ address: 'resource', change: { actions: ['SECRET'] } }]
    }) }
  ]) {
    await assert.rejects(summarize(null, result), error => {
      assert.ok(!error.message.includes('SECRET'));
      return true;
    });
  }
});

test('failure-stage detail is preserved for early integrity and backend failures', async () => {
  for (const [id, detail] of [
    ['metadata', 'Retire the conflicting manual workflow terraform-apply.yml in this PR before running Terraform.'],
    ['init', undefined]
  ]) {
    const f = fixture();
    await withEnv({
      STARTED: 'true', PR_SHA: head, BASE_SHA: base, REJECTION: '',
      JOB_STATUS: 'failure', PLAN_OUTCOME: 'skipped', UPLOAD_OUTCOME: 'skipped',
      APPLY_OUTCOME: 'skipped',
      STEP_RESULTS: JSON.stringify({ request: { outcome: 'success' },
        [id]: { outcome: 'failure', outputs: detail ? { error: detail } : {} } })
    }, () => script(finish, f));
    assert.equal(f.outputs.command_result, 'failure');
    assert.match(f.outputs.reason, detail ? /Retire the conflicting/ : /Azure OIDC\/backend initialization/);
  }
});

test('a required-status API failure still gives the independent reporter a useful failure reason', async () => {
  const f = fixture();
  f.github.rest.repos.createCommitStatus = async () => { throw new Error('Resource not accessible by integration'); };
  await withEnv({
    STARTED: 'true', PR_SHA: head, BASE_SHA: base, REJECTION: '',
    JOB_STATUS: 'success', PLAN_OUTCOME: 'success', UPLOAD_OUTCOME: 'success',
    PRIVATE_UPLOAD_OUTCOME: 'success',
    APPLY_OUTCOME: 'skipped', STEP_RESULTS: JSON.stringify({ request: { outcome: 'success' } })
  }, async () => {
    await assert.rejects(script(finish, f), /Resource not accessible/);
  });
  assert.equal(f.outputs.command_result, 'failure');
  await withEnv(resultEnv(null, {
    TERRAFORM_RESULT: 'failure', COMMAND_RESULT: f.outputs.command_result, COMMAND_REASON: f.outputs.reason
  }), () => script(report, f));
  assert.match(f.comments[0].body, /required status publication failed/);
  assert.match(f.comments[0].body, /terraform plan: failure/);
});

test('github-script reserved result overwrite cannot erase command outcomes propagated to the reporter', async () => {
  const stepOutput = workflow.jobs.terraform.outputs.command_result.match(
    /^\$\{\{ steps\.finish\.outputs\.(\w+) \}\}$/
  )[1];
  const jobOutput = workflow.jobs.report.env.COMMAND_RESULT.match(
    /^\$\{\{ needs\.terraform\.outputs\.(\w+) \}\}$/
  )[1];
  for (const command of ['terraform plan', 'terraform apply']) {
    for (const outcome of ['success', 'failure', 'rejected']) {
      const f = fixture(command);
      await withEnv({
        STARTED: outcome === 'rejected' ? '' : 'true',
        PR_SHA: head, BASE_SHA: base, REJECTION: outcome === 'rejected' ? 'Plan prerequisite missing.' : '',
        JOB_STATUS: outcome === 'success' ? 'success' : 'failure',
        PLAN_OUTCOME: outcome === 'success' ? 'success' : 'failure',
        UPLOAD_OUTCOME: outcome === 'success' ? 'success' : 'skipped',
        PRIVATE_UPLOAD_OUTCOME: outcome === 'success' ? 'success' : 'skipped',
        APPLY_OUTCOME: outcome === 'success' ? 'success' : 'failure',
        STEP_RESULTS: JSON.stringify({ request: { outcome: outcome === 'rejected' ? 'failure' : 'success' } })
      }, () => script(finish, f));
      assert.equal(f.outputs.result, '', 'The action overwrites its reserved output with the undefined script return.');
      assert.equal(f.outputs[stepOutput], outcome);
      const jobOutputs = { command_result: f.outputs[stepOutput] };
      await withEnv(resultEnv(noOpSummary, {
        TERRAFORM_RESULT: outcome === 'success' ? 'success' : 'failure',
        COMMAND_RESULT: jobOutputs[jobOutput], COMMAND_REASON: f.outputs.reason
      }), () => script(report, f));
      assert.match(f.comments[0].body, new RegExp(`${command}: ${outcome}`));
    }
  }
  const missing = fixture();
  await withEnv(resultEnv(noOpSummary, { COMMAND_RESULT: '' }), () => script(report, missing));
  assert.match(missing.comments[0].body, /terraform plan: failure/);
});

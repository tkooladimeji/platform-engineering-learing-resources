const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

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
const inputs = {
  ARM_CLIENT_ID: 'client', ARM_TENANT_ID: 'tenant', ARM_SUBSCRIPTION_ID: 'subscription',
  TF_VAR_subscription_id: 'subscription', TF_VAR_acr_name: 'sharedacr',
  TF_VAR_location: 'eastus', TF_STATE_STORAGE_ACCOUNT: 'stateaccount',
  TF_STATE_CONTAINER: 'tfstate', TF_STATE_KEY: 'platform.tfstate',
  TF_VERSION: '1.17.2', ARM_USE_OIDC: 'true', ARM_USE_CLI: 'false',
  ARM_USE_AZUREAD: 'true'
};

function fixture(command = 'terraform plan') {
  const outputs = {};
  const writes = [];
  const comments = [];
  const labels = [];
  const failures = [];
  const state = {
    pr: {
      number: 7, state: 'open', draft: false, user: { login: 'author' },
      head: { sha: head, repo: { full_name: fullName } },
      base: { ref: 'main', sha: base, repo: { full_name: fullName } }
    },
    main: base, permissions: { author: 'write', commenter: 'maintain' },
    comparison: 'ahead', locks: [],
    statuses: [{
      context: 'Terraform plan', state: 'success', target_url: runUrl,
      creator: { login: 'github-actions[bot]' }
    }],
    run: {
      workflow_id: 42, path: '.github/workflows/terraform-comments.yml',
      repository: { full_name: fullName }, event: 'issue_comment',
      head_branch: 'main', head_sha: base, status: 'completed',
      conclusion: 'success', html_url: runUrl, run_attempt: 1
    },
    artifacts: [{
      id: 321, name: `terraform-plan-7-${head}`, expired: false,
      digest: `sha256:${'c'.repeat(64)}`
    }]
  };
  const context = {
    repo, issue: { number: 7 }, runId: 456, sha: base,
    eventName: 'issue_comment', ref: 'refs/heads/main',
    payload: {
      issue: { pull_request: {} },
      comment: { body: command, user: { login: 'commenter' } },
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
    setOutput: (key, value) => { outputs[key] = value; },
    setFailed: (message) => { failures.push(message); }
  };
  return { state, context, github, core, outputs, writes, comments, labels, failures };
}

async function script(name, f) {
  const step = steps.find(item => item.name === name) ||
    workflow.jobs.admission.steps.find(item => item.name === name) ||
    workflow.jobs['release-lock'].steps.find(item => item.name === name);
  assert.ok(step?.with?.script, `Missing script: ${name}`);
  const job = Object.values(workflow.jobs).find(item => item.steps.includes(step));
  f.state.tokenPermissions = job.permissions;
  return new AsyncFunction('github', 'context', 'core', 'require', step.with.script)(
    f.github, f.context, f.core, require
  );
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
const report = 'Report result against the original PR commit';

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
  const triggers = workflow.on || workflow.true;
  assert.deepEqual(triggers.issue_comment.types, ['created']);
  assert.deepEqual(triggers.pull_request_target.types, ['closed']);
  const checkout = steps.find(item => item.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with.ref, '${{ steps.request.outputs.sha }}');
  assert.equal(checkout.with['persist-credentials'], false);
  assert.ok(steps.indexOf(steps.find(item => item.id === 'request')) < steps.indexOf(checkout));
  for (const step of steps) {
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
  const cleanup = workflow.jobs['release-lock'];
  assert.match(cleanup.if, /merged == true/);
  assert.equal(cleanup.permissions['id-token'], undefined);
  assert.equal(cleanup.permissions.contents, undefined);
  assert.equal(cleanup.steps.length, 1);
  assert.ok(!cleanup.steps[0].uses.startsWith('actions/checkout'));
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
    assert.equal(bad.comments.length, 1, 'Admission rejection must post a PR reply.');
    assert.match(bad.comments[0].body, /command rejected/);
    assert.deepEqual(bad.labels, []);
    assert.deepEqual(bad.writes, []);
  }
  const f = fixture();
  await script(name, f);
  assert.equal(f.outputs.authorized, 'true');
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
    ['wrong repository', f => { f.state.run.repository.full_name = 'other/repo'; }],
    ['manual execution', f => { f.state.run.event = 'workflow_dispatch'; }],
    ['wrong workflow branch', f => { f.state.run.head_branch = 'feature'; }],
    ['old main run', f => { f.state.run.head_sha = head; }],
    ['incomplete run', f => { f.state.run.status = 'in_progress'; }],
    ['failed run', f => { f.state.run.conclusion = 'failure'; }],
    ['canonical URL mismatch', f => { f.state.run.html_url = 'https://example.com'; }],
    ['missing artifact', f => { f.state.artifacts = []; }],
    ['different PR artifact', f => { f.state.artifacts[0].name = `terraform-plan-8-${head}`; }],
    ['different SHA artifact', f => { f.state.artifacts[0].name = `terraform-plan-7-${base}`; }],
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
      fs.writeFileSync(path.join(temp, 'terraform.tfplan'), 'saved binary plan');
      fs.writeFileSync(path.join(root, '.terraform.lock.hcl'), 'matching lockfile');
      f.context.runId = 123;
      await script('Package explicit plan files and manifest', f);
      const downloaded = path.join(temp, 'terraform-plan');
      const manifestPath = path.join(downloaded, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const applyEnv = { COMMAND: 'apply', PLAN_RUN_ID: '123', PLAN_ATTEMPT: '1' };
      await withEnv(applyEnv, async () => {
        await script(metadata, f);
        assert.equal(fs.readFileSync(path.join(root, '.terraform.lock.hcl'), 'utf8'), 'matching lockfile');
        for (const key of Object.keys(inputs)) {
          await withEnv({ [key]: `${inputs[key]}-changed` }, async () => {
            await assert.rejects(script(metadata, f), /changed/, key);
          });
        }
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
        for (const file of ['terraform.tfplan', '.terraform.lock.hcl']) {
          const target = path.join(downloaded, file);
          const original = fs.readFileSync(target);
          fs.writeFileSync(target, 'tampered');
          await assert.rejects(script(metadata, f), /Digest mismatch/);
          fs.writeFileSync(target, original);
        }
        fs.writeFileSync(path.join(downloaded, 'terraform.tfstate'), 'must not upload state');
        await assert.rejects(script(metadata, f), /only the plan/);
        fs.unlinkSync(path.join(downloaded, 'terraform.tfstate'));
        await withEnv({ ARM_CLIENT_ID: '' }, async () => {
          await assert.rejects(script(metadata, f), /not configured/);
        });
      });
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
  });
});

test('status transitions never credit a new SHA, failed/cancelled or incomplete operations', async () => {
  const env = {
    PR_SHA: head, BASE_SHA: base, COMMAND: 'plan',
    GITHUB_SERVER_URL: 'https://github.com', STARTED: 'true',
    JOB_STATUS: 'success', PLAN_OUTCOME: 'success', UPLOAD_OUTCOME: 'success',
    APPLY_OUTCOME: 'skipped', REJECTION: ''
  };
  await withEnv(env, async () => {
    const f = fixture();
    await script('Invalidate required statuses', f);
    assert.deepEqual(f.writes.map(item => [item.context, item.state]), [
      ['Terraform apply', 'pending'], ['Terraform plan', 'pending']
    ]);
    assert.ok(f.writes.every(item => item.sha === head));
    assert.equal(f.outputs.started, 'true');
    await script(report, f);
    assert.equal(f.writes.at(-1).state, 'success');
    assert.equal(f.writes.at(-1).sha, head);
    assert.match(f.comments[0].body, /actions\/runs\/456/);
    assert.deepEqual(f.failures, []);
    for (const status of ['failure', 'cancelled']) {
      await withEnv({ JOB_STATUS: status }, async () => {
        const bad = fixture();
        await script(report, bad);
        assert.equal(bad.writes[0].state, 'failure');
        assert.equal(bad.failures.length, 1);
      });
    }
    await withEnv({ UPLOAD_OUTCOME: 'failure' }, async () => {
      const bad = fixture();
      await script(report, bad);
      assert.equal(bad.writes[0].state, 'failure');
    });
    const moved = fixture();
    moved.state.pr.head.sha = base;
    await script(report, moved);
    assert.equal(moved.writes[0].sha, head);
    assert.equal(moved.writes[0].state, 'failure');
    assert.match(moved.comments[0].body, /changed during execution/);
    await withEnv({ COMMAND: 'apply', APPLY_OUTCOME: 'success' }, async () => {
      const applied = fixture('terraform apply');
      await script('Invalidate required statuses', applied);
      assert.deepEqual(applied.writes.map(item => item.context), ['Terraform apply']);
      await script(report, applied);
      assert.equal(applied.writes.at(-1).state, 'success');
    });
    await withEnv({ STARTED: '', REJECTION: 'Platform locked by #8.' }, async () => {
      const rejected = fixture();
      await script(report, rejected);
      assert.deepEqual(rejected.writes, []);
      assert.match(rejected.comments[0].body, /Platform locked by #8/);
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

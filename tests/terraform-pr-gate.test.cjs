const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const workflow = JSON.parse(execFileSync('ruby', [
  '-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_file(ARGV[0]))',
  path.join(__dirname, '../.github/workflows/terraform-pr-gate.yml')
], { encoding: 'utf8' }));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const repo = { owner: 'tkooladimeji', repo: 'platform-engineering-learing-resources' };
const fullName = `${repo.owner}/${repo.repo}`;
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const runUrl = id => `https://github.com/${fullName}/actions/runs/${id}`;

function fixture() {
  const writes = [];
  const errors = [];
  const state = {
    pr: {
      number: 7, state: 'open', draft: false, changed_files: 1,
      head: { sha: head, repo: { full_name: fullName } },
      base: { ref: 'main', sha: base, repo: { full_name: fullName } }
    },
    files: [{ filename: 'deployments/platform/main.tf' }], labels: [], labelReads: 0,
    main: base, comparison: 'ahead', statusReads: 0, pullReads: 0, branchReads: 0,
    statuses: ['plan', 'apply'].map((phase, index) => ({
      id: index + 1, context: `Terraform ${phase}`, state: 'success',
      created_at: `2026-11-29T10:0${index}:00Z`,
      creator: { login: 'github-actions[bot]' }, target_url: runUrl(123 + index)
    })),
    runs: Object.fromEntries([123, 124].map(id => [id, {
      workflow_id: 42, path: '.github/workflows/terraform-comments.yml',
      display_title: `Terraform ${id === 123 ? 'plan' : 'apply'} - PR #7`,
      repository: { full_name: fullName }, event: 'issue_comment',
      head_branch: 'main', head_sha: base, status: 'completed',
      conclusion: 'success', html_url: runUrl(id)
    }]))
  };
  const github = {
    rest: {
      pulls: {
        list: async parameters => {
          assert.equal(parameters.state, 'open');
          assert.equal(parameters.base, 'main');
          return { data: [state.pr] };
        },
        get: async () => {
          state.pullReads++;
          if (state.changeHeadAtFinalRead && state.pullReads === 2) state.pr.head.sha = 'c'.repeat(40);
          return { data: state.pr };
        },
        listFiles: async () => ({ data: state.files })
      },
      repos: {
        getBranch: async () => {
          state.branchReads++;
          return { data: { commit: { sha: state.changeMainAtFinalRead && state.branchReads === 2
            ? 'c'.repeat(40) : state.main } } };
        },
        compareCommitsWithBasehead: async () => ({ data: { status: state.comparison } }),
        listCommitStatusesForRef: async () => {
          state.statusReads++;
          if (state.replanAtFinalRead && state.statusReads === 2) {
            state.statuses[0] = { ...state.statuses[0], id: 99, state: 'pending' };
          }
          return { data: state.statuses };
        },
        createCommitStatus: async value => { writes.push(value); }
      },
      actions: {
        getWorkflow: async () => ({ data: { id: 42 } }),
        getWorkflowRun: async ({ run_id }) => ({ data: state.runs[run_id] })
      },
      issues: {
        listLabelsOnIssue: async () => {
          state.labelReads++;
          if (state.acquireLockDuringDocsCheck && state.labelReads === 2) {
            state.labels = [{ name: 'terraform-platform-lock' }];
          }
          return { data: state.labels };
        }
      }
    },
    paginate: async (method, parameters) => (await method(parameters)).data
  };
  return { state, writes, errors, github };
}

async function evaluate(f) {
  const previous = process.env.GITHUB_SERVER_URL;
  process.env.GITHUB_SERVER_URL = 'https://github.com';
  try {
    await new AsyncFunction('github', 'context', 'core', workflow.jobs.evaluate.steps[0].with.script)(
      f.github, { repo, runId: 999 }, { error: message => f.errors.push(message) }
    );
    return f.writes.at(-1);
  } finally {
    if (previous === undefined) delete process.env.GITHUB_SERVER_URL;
    else process.env.GITHUB_SERVER_URL = previous;
  }
}

test('merge gate uses trusted metadata-only events with no checkout, Azure or platform queue', () => {
  const triggers = workflow.on || workflow.true;
  assert.ok(triggers.pull_request_target.types.includes('opened'));
  assert.ok(triggers.pull_request_target.types.includes('synchronize'));
  assert.deepEqual(triggers.push.branches, ['main']);
  assert.deepEqual(triggers.workflow_run.workflows, ['Terraform PR commands']);
  assert.ok(triggers.workflow_run.types.includes('completed'));
  assert.equal(workflow.permissions['id-token'], undefined);
  assert.equal(workflow.concurrency.group, 'terraform-merge-gate');
  assert.notEqual(workflow.concurrency.group, 'terraform-platform');
  assert.equal(workflow.jobs.evaluate.steps.length, 1);
  assert.match(workflow.jobs.evaluate.steps[0].uses, /^actions\/github-script@[a-f0-9]{40}$/);
});

test('the main ruleset requires the conditional gate, not unconditional Terraform phases', () => {
  const ruleset = JSON.parse(fs.readFileSync(path.join(__dirname, '../.github/terraform-merge-ruleset.json'), 'utf8'));
  assert.deepEqual(ruleset.conditions.ref_name, { include: ['~DEFAULT_BRANCH'], exclude: [] });
  assert.deepEqual(ruleset.bypass_actors, []);
  const statusRule = ruleset.rules.find(rule => rule.type === 'required_status_checks');
  assert.deepEqual(statusRule.parameters.required_status_checks, [
    { context: 'Terraform merge gate', integration_id: 15368 }
  ]);
  assert.equal(statusRule.parameters.strict_required_status_checks_policy, true);
  assert.ok(ruleset.rules.some(rule => rule.type === 'pull_request'));
});

test('documentation-only changes pass without Terraform, including fork documentation PRs', async () => {
  for (const fork of [false, true]) {
    const f = fixture();
    f.state.files = [{ filename: 'docs/aks-dev.md' }];
    f.state.statuses = [];
    if (fork) f.state.pr.head.repo.full_name = 'fork/resources';
    const result = await evaluate(f);
    assert.equal(result.state, 'success');
    assert.match(result.description, /Terraform is not required/);
    assert.equal(f.state.statusReads, 0);
  }
});

test('a docs PR holding or acquiring the platform lock cannot skip explicitly requested Terraform operations', async () => {
  const f = fixture();
  f.state.files = [{ filename: 'docs/aks-dev.md' }];
  f.state.labels = [{ name: 'terraform-platform-lock' }];
  f.state.statuses = [];
  assert.match((await evaluate(f)).description, /run terraform plan/);
  const raced = fixture();
  raced.state.files = [{ filename: 'docs/aks-dev.md' }];
  raced.state.acquireLockDuringDocsCheck = true;
  assert.equal((await evaluate(raced)).state, 'failure');
  assert.ok(!raced.writes.some(value => value.state === 'success'));
});

test('infrastructure paths, removed files and renamed-away infrastructure require a plan', async () => {
  for (const file of [
    { filename: 'main.tf' },
    { filename: 'generated.tf.json' },
    { filename: '.terraform.lock.hcl' },
    { filename: 'deployments/platform/environments/dev.json' },
    { filename: 'deployments/platform/environments/dev.tfvars.json' },
    { filename: 'modules/new-module/bootstrap.sh' },
    { filename: '.github/workflows/terraform-comments.yml' },
    { filename: '.github/workflows/deploy.yml' },
    { filename: '.github/terraform-merge-ruleset.json' },
    { filename: 'modules/removed/main.tf', status: 'removed' },
    { filename: 'docs/renamed.txt', previous_filename: 'modules/old/main.tf' }
  ]) {
    const f = fixture();
    f.state.files = [file];
    f.state.statuses = [];
    const result = await evaluate(f);
    assert.equal(result.state, 'failure', JSON.stringify(file));
    assert.match(result.description, /run terraform plan/);
  }
  const incomplete = fixture();
  incomplete.state.pr.changed_files = 3001;
  assert.match((await evaluate(incomplete)).description, /complete changed-file list/);
});

test('plan is required first, then successful apply; pending or failed phases cannot pass', async () => {
  for (const [phase, status, expected] of [
    ['plan', undefined, 'failure'], ['plan', 'pending', 'pending'], ['plan', 'failure', 'failure'],
    ['apply', undefined, 'failure'], ['apply', 'pending', 'pending'], ['apply', 'failure', 'failure']
  ]) {
    const f = fixture();
    if (status === undefined) f.state.statuses = f.state.statuses.filter(value => value.context !== `Terraform ${phase}`);
    else f.state.statuses.find(value => value.context === `Terraform ${phase}`).state = status;
    const result = await evaluate(f);
    assert.equal(result.state, expected);
    assert.match(result.description, new RegExp(`terraform ${phase}`));
  }
  const f = fixture();
  const result = await evaluate(f);
  assert.equal(result.state, 'success');
  assert.equal(result.context, 'Terraform merge gate');
  assert.equal(result.sha, head);
});

test('gate rejects untrusted statuses, stale runs, failed runs, forks and outdated bases', async () => {
  for (const mutate of [
    f => { f.state.statuses[0].creator.login = 'author'; },
    f => { f.state.statuses[1].target_url = 'https://example.com/run'; },
    f => { f.state.runs[123].workflow_id = 1; },
    f => { f.state.runs[123].display_title = 'Terraform plan - PR #8'; },
    f => { f.state.runs[123].event = 'workflow_dispatch'; },
    f => { f.state.runs[124].head_sha = head; },
    f => { f.state.runs[124].conclusion = 'failure'; },
    f => { f.state.pr.head.repo.full_name = 'fork/resources'; },
    f => { f.state.comparison = 'diverged'; },
    f => { f.state.pr.base.sha = head; },
    f => { f.state.pr.draft = true; }
  ]) {
    const f = fixture();
    mutate(f);
    assert.equal((await evaluate(f)).state, 'failure');
    assert.ok(f.errors.length);
  }
  const running = fixture();
  running.state.runs[124].status = 'in_progress';
  assert.equal((await evaluate(running)).state, 'pending');
  const oldApply = fixture();
  oldApply.state.statuses[1].target_url = runUrl(122);
  oldApply.state.statuses[1].created_at = '2026-11-29T09:59:00Z';
  oldApply.state.runs[122] = { ...oldApply.state.runs[124], html_url: runUrl(122) };
  assert.match((await evaluate(oldApply)).description, /Apply must follow/);
  oldApply.state.statuses[1].created_at = '2026-11-29T10:01:00Z';
  assert.equal((await evaluate(oldApply)).state, 'success', 'A later successful rerun may retain an older run ID.');
});

test('head, main and replan races invalidate merge eligibility; API failures are explicit', async () => {
  for (const key of ['changeHeadAtFinalRead', 'changeMainAtFinalRead', 'replanAtFinalRead']) {
    const f = fixture();
    f.state[key] = true;
    assert.equal((await evaluate(f)).state, 'failure', key);
    assert.ok(!f.writes.some(value => value.state === 'success'));
  }
  const f = fixture();
  f.github.rest.repos.createCommitStatus = async () => { throw new Error('Status API unavailable'); };
  await assert.rejects(evaluate(f), /Status API unavailable/);
});

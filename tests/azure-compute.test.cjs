const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { authorize, configuration, operate } = require('../.github/scripts/azure-compute.cjs');

const targets = configuration();
const main = 'a'.repeat(40);

function admission() {
  const state = {
    sha: main, locks: [], permissions: { author: 'write', rerunner: 'maintain' }
  };
  return {
    state,
    context: {
      repo: { owner: 'tkooladimeji', repo: 'platform-engineering-learing-resources' },
      eventName: 'workflow_dispatch', ref: 'refs/heads/main', sha: main, actor: 'author'
    },
    env: { CONFIRMATION: 'suspend dev', GITHUB_TRIGGERING_ACTOR: 'rerunner' },
    github: {
      rest: {
        repos: {
          getCollaboratorPermissionLevel: async ({ username }) => ({
            data: { permission: state.permissions[username] }
          }),
          getBranch: async () => ({ data: { commit: { sha: state.sha } } })
        },
        issues: { listForRepo: 'issues-list' }
      },
      paginate: async (method, options) => {
        assert.equal(method, 'issues-list');
        assert.equal(options.state, 'all');
        assert.equal(options.labels, 'terraform-platform-lock');
        return state.locks;
      }
    }
  };
}

function azureFixture(clusterPower = 'Running', vmPower = 'PowerState/running') {
  const state = {
    cluster: { power: clusterPower, provisioning: 'Succeeded' },
    vm: { power: vmPower, provisioning: 'Succeeded' },
    calls: [], mutations: []
  };
  const az = args => {
    state.calls.push(args);
    for (const [option, value] of [
      ['--subscription', targets.ARM_SUBSCRIPTION_ID], ['--resource-group', targets.RESOURCE_GROUP],
      ['--name', args[0] === 'aks' ? targets.AKS_NAME : targets.RUNNER_VM_NAME]
    ]) {
      assert.equal(args[args.indexOf(option) + 1], value);
    }
    if (args[1] === 'show') return structuredClone(state.cluster);
    if (args[1] === 'get-instance-view') return structuredClone(state.vm);
    state.mutations.push(args.slice(0, 2).join(' '));
    if (state.fail === args[0]) throw new Error('Azure operation failed');
    if (state.noChange !== args[0]) {
      const target = args[0] === 'aks' ? state.cluster : state.vm;
      target.power = {
        stop: 'Stopped', start: args[0] === 'aks' ? 'Running' : 'PowerState/running',
        deallocate: 'PowerState/deallocated'
      }[args[1]];
    }
    return null;
  };
  return { state, az };
}

const quiet = () => {};

test('suspend stops AKS and deallocates even a powered-off allocated VM; reruns are no-ops', () => {
  const { state, az } = azureFixture('Running', 'PowerState/stopped');
  operate('suspend', targets, az, quiet);
  assert.deepEqual(state.mutations, ['aks stop', 'vm deallocate']);
  assert.equal(state.cluster.power, 'Stopped');
  assert.equal(state.vm.power, 'PowerState/deallocated');
  state.mutations = [];
  operate('suspend', targets, az, quiet);
  assert.deepEqual(state.mutations, []);
});

test('resume starts retained compute; retry after VM failure skips already-running AKS', () => {
  const { state, az } = azureFixture('Stopped', 'PowerState/deallocated');
  state.fail = 'vm';
  assert.throws(() => operate('resume', targets, az, quiet), /Azure operation failed/);
  assert.equal(state.cluster.power, 'Running');
  state.fail = undefined;
  state.mutations = [];
  const summary = operate('resume', targets, az, quiet);
  assert.deepEqual(state.mutations, ['vm start']);
  assert.equal(state.vm.power, 'PowerState/running');
  assert.match(summary, /not a Kubernetes\/application readiness check/);
  state.mutations = [];
  operate('resume', targets, az, quiet);
  assert.deepEqual(state.mutations, []);
});

test('missing, failed or transitioning targets abort before any mutation', () => {
  for (const alter of [
    state => { state.vm = null; },
    state => { state.cluster.provisioning = 'Updating'; },
    state => { state.vm.power = 'PowerState/deallocating'; },
    state => { state.cluster.provisioning = 'Failed'; }
  ]) {
    const { state, az } = azureFixture();
    alter(state);
    assert.throws(() => operate('suspend', targets, az, quiet), /missing, unhealthy or transitioning/);
    assert.deepEqual(state.mutations, []);
  }
});

test('failed AKS command or incorrect postcondition fails without stopping the VM', () => {
  for (const mode of ['fail', 'noChange']) {
    const { state, az } = azureFixture();
    state[mode] = 'aks';
    assert.throws(() => operate('suspend', targets, az, quiet),
      mode === 'fail' ? /Azure operation failed/ : /did not reach Stopped/);
    assert.deepEqual(state.mutations, ['aks stop']);
    assert.equal(state.vm.power, 'PowerState/running');
  }
});

test('only explicit suspend/resume operations can reach Azure', () => {
  for (const operation of ['destroy', 'apply', '', undefined]) {
    let called = false;
    assert.throws(() => operate(operation, targets, () => { called = true; }, quiet),
      /destroy\/recreate is not supported/);
    assert.equal(called, false);
  }
});

test('admission checks dispatchers, rerunners, exact confirmation, current main and every Terraform lock', async () => {
  await authorize({ ...admission(), operation: 'suspend' });
  for (const change of [
    value => { value.context.eventName = 'pull_request'; },
    value => { value.context.ref = 'refs/heads/untrusted'; },
    value => { value.context.repo.owner = 'fork'; },
    value => { value.env.CONFIRMATION = 'suspend prod'; },
    value => { value.env.CONFIRMATION = 'suspend dev\n'; },
    value => { value.state.permissions.author = 'read'; },
    value => { value.state.permissions.rerunner = 'read'; },
    value => { delete value.env.GITHUB_TRIGGERING_ACTOR; },
    value => { value.state.sha = 'b'.repeat(40); },
    value => { value.state.locks = [{ number: 15, state: 'closed' }]; }
  ]) {
    const value = admission();
    change(value);
    await assert.rejects(authorize({ ...value, operation: 'suspend' }));
  }
});

test('resume requires a separate explicit cooldown attestation', async () => {
  const value = admission();
  value.env.CONFIRMATION = 'resume dev';
  await assert.rejects(authorize({ ...value, operation: 'resume' }), /30 minutes/);
  value.env.SHUTDOWN_COOLDOWN_COMPLETE = 'false';
  await assert.rejects(authorize({ ...value, operation: 'resume' }), /30 minutes/);
  value.env.SHUTDOWN_COOLDOWN_COMPLETE = 'true';
  await authorize({ ...value, operation: 'resume' });
});

test('both committed workflows execute the real guard twice and load checked-in dev authentication', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  for (const operation of ['suspend', 'resume']) {
    const file = path.join(__dirname, `../.github/workflows/azure-${operation}.yml`);
    const workflow = JSON.parse(execFileSync('ruby', [
      '-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_file(ARGV[0]))', file
    ], { encoding: 'utf8' }));
    assert.deepEqual(Object.keys(workflow.on || workflow.true), ['workflow_dispatch']);
    const job = workflow.jobs[operation];
    assert.equal(job.if, "github.ref == 'refs/heads/main'");
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.deepEqual(job.concurrency, { group: 'terraform-platform', 'cancel-in-progress': false });
    const guards = job.steps.filter(step => step.with?.script);
    assert.equal(guards.length, 2);
    const exported = {};
    for (const step of guards) {
      const value = admission();
      const invoke = async () => {
        const requireModule = name => {
          assert.equal(name, './.github/scripts/azure-compute.cjs');
          return {
            authorize: args => authorize({
              ...args, env: { ...value.env, CONFIRMATION: `${operation} dev`, SHUTDOWN_COOLDOWN_COMPLETE: 'true' }
            }),
            exportConfiguration: core => {
              for (const [name, setting] of Object.entries(configuration())) core.exportVariable(name, setting);
            }
          };
        };
        await new AsyncFunction('github', 'context', 'core', 'require', step.with.script)(
          value.github, value.context,
          { exportVariable: (name, setting) => { exported[name] = setting; } }, requireModule);
      };
      await invoke();
      value.state.locks = [{ number: 15 }];
      await assert.rejects(invoke(), /Platform reserved/);
    }
    assert.equal(exported.ARM_SUBSCRIPTION_ID, targets.ARM_SUBSCRIPTION_ID);
    assert(job.steps.some(step => step.run === `node .github/scripts/azure-compute.cjs ${operation}`));
  }
});

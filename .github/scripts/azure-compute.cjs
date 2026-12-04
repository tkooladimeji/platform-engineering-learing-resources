const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');

function configuration(directory = root) {
  const read = name => JSON.parse(fs.readFileSync(path.join(directory,
    `deployments/platform/environments/dev${name}.json`), 'utf8'));
  const identity = read('');
  const resources = read('.tfvars');
  for (const key of ['azure_client_id', 'azure_tenant_id', 'subscription_id']) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(identity[key])) {
      throw new Error(`Configure dev.json ${key} before using compute lifecycle workflows.`);
    }
  }
  const targets = {
    ARM_CLIENT_ID: identity.azure_client_id,
    ARM_TENANT_ID: identity.azure_tenant_id,
    ARM_SUBSCRIPTION_ID: identity.subscription_id,
    RESOURCE_GROUP: resources.resource_group_name,
    AKS_NAME: resources.aks?.name,
    RUNNER_VM_NAME: resources.aks_delivery?.name
  };
  for (const key of ['RESOURCE_GROUP', 'AKS_NAME', 'RUNNER_VM_NAME']) {
    if (typeof targets[key] !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,89}$/.test(targets[key]) ||
        targets[key].includes('REPLACE_WITH_')) {
      throw new Error(`A configured dev ${key} is required; no resources will be created.`);
    }
  }
  return targets;
}

function exportConfiguration(core) {
  for (const [name, value] of Object.entries(configuration())) {
    core.exportVariable(name, value);
  }
}

async function authorize({ github, context, operation, env = process.env }) {
  if (!['suspend', 'resume'].includes(operation) ||
      context.eventName !== 'workflow_dispatch' || context.ref !== 'refs/heads/main' ||
      `${context.repo.owner}/${context.repo.repo}` !== 'tkooladimeji/platform-engineering-learing-resources') {
    throw new Error('Compute lifecycle is restricted to manual runs on this repository main branch.');
  }
  if (env.CONFIRMATION !== `${operation} dev`) {
    throw new Error(`Type exactly "${operation} dev" to confirm.`);
  }
  if (operation === 'resume' && env.SHUTDOWN_COOLDOWN_COMPLETE !== 'true') {
    throw new Error('Allow at least 30 minutes after AKS finishes stopping, then confirm the shutdown cooldown.');
  }
  for (const username of new Set([context.actor, env.GITHUB_TRIGGERING_ACTOR])) {
    if (!username) throw new Error('Both the original actor and triggering actor must be identified.');
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
      ...context.repo, username
    });
    if (!['write', 'maintain', 'admin'].includes(data.permission)) {
      throw new Error(`${username} must have live repository write permission.`);
    }
  }
  const { data: main } = await github.rest.repos.getBranch({ ...context.repo, branch: 'main' });
  if (main.commit.sha !== context.sha) {
    throw new Error('Main changed while this run was queued. Dispatch a fresh run from main.');
  }
  const locks = await github.paginate(github.rest.issues.listForRepo, {
    ...context.repo, state: 'all', labels: 'terraform-platform-lock', per_page: 100
  });
  if (locks.length) {
    throw new Error(`Platform reserved by #${locks[0].number}. Complete/reconcile its Terraform work first; do not remove its lock to bypass this check.`);
  }
}

function azure(args) {
  const output = execFileSync('az', [...args, '--only-show-errors', '--output', 'json'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 35 * 60 * 1000
  }).trim();
  return output ? JSON.parse(output) : null;
}

function operate(operation, targets, az = azure, log = console.log) {
  if (!['suspend', 'resume'].includes(operation)) {
    throw new Error('Choose suspend or resume; destroy/recreate is not supported.');
  }
  const common = ['--subscription', targets.ARM_SUBSCRIPTION_ID, '--resource-group', targets.RESOURCE_GROUP];
  const aksArgs = [...common, '--name', targets.AKS_NAME];
  const vmArgs = [...common, '--name', targets.RUNNER_VM_NAME];
  const aksState = () => az(['aks', 'show', ...aksArgs, '--query',
    '{power:powerState.code,provisioning:provisioningState}']);
  const vmState = () => az(['vm', 'get-instance-view', ...vmArgs, '--query',
    "{power:instanceView.statuses[?starts_with(code, 'PowerState/')].code | [0],provisioning:provisioningState}"]);
  const validate = (name, state, powers) => {
    if (state?.provisioning !== 'Succeeded' || !powers.includes(state?.power)) {
      throw new Error(`${name} is missing, unhealthy or transitioning (${JSON.stringify(state)}). Inspect Azure and retry only after it is stable.`);
    }
    return state.power;
  };
  const clusterPowers = ['Running', 'Stopped'];
  const vmPowers = ['PowerState/running', 'PowerState/stopped', 'PowerState/deallocated'];
  // Inspect both targets before the first mutation to catch missing resources early.
  const clusterBefore = validate('AKS', aksState(), clusterPowers);
  const vmBefore = validate('Runner VM', vmState(), vmPowers);
  const clusterTarget = operation === 'suspend' ? 'Stopped' : 'Running';
  const vmTarget = operation === 'suspend' ? 'PowerState/deallocated' : 'PowerState/running';
  const steps = [
    { name: 'AKS', before: clusterBefore, target: clusterTarget, read: aksState,
      command: ['aks', operation === 'suspend' ? 'stop' : 'start', ...aksArgs], powers: clusterPowers },
    { name: 'Runner VM', before: vmBefore, target: vmTarget, read: vmState,
      command: ['vm', operation === 'suspend' ? 'deallocate' : 'start', ...vmArgs], powers: vmPowers }
  ];
  for (const step of steps) {
    log(`${step.name}: ${step.before}; requested ${step.target}.`);
    if (step.before !== step.target) az(step.command);
    const actual = validate(step.name, step.read(), step.powers);
    if (actual !== step.target) {
      throw new Error(`${step.name} did not reach ${step.target}; observed ${actual}. No automatic rollback was attempted.`);
    }
    log(`${step.name}: verified ${actual}.`);
  }
  return `## Azure dev ${operation === 'suspend' ? 'suspended' : 'compute resumed'}

AKS: **${clusterTarget}**. Runner VM: **${vmTarget}**.

Cosmos DB data, ACR images, disks, networking, Terraform state and Kubernetes configuration were not deleted.
Retained resources may still incur charges.

${operation === 'suspend'
    ? 'Allow at least **30 minutes after shutdown** before resuming AKS. Port-forwards will disconnect.'
    : 'Azure compute is running. This is **not a Kubernetes/application readiness check**: the hosted runner has no access to the restricted Kubernetes API. Allow workloads/Argo CD to recover, then follow [the resume checks](docs/azure-compute-lifecycle.md#resume-and-test) in the repository. No image rebuild, bootstrap import or manual sync is normally needed.'}
`;
}

module.exports = { configuration, exportConfiguration, authorize, operate };

if (require.main === module) {
  try {
    const summary = operate(process.argv[2], configuration());
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    console.log(summary);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

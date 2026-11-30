const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('Terraform rejects production sharing the dev resource group in the same subscription', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'platform-variables-'));
  const root = path.join(__dirname, '../deployments/platform');
  try {
    // Only variable declarations and configuration: no providers, backend or resources.
    fs.copyFileSync(path.join(root, 'variables.tf'), path.join(directory, 'variables.tf'));
    fs.mkdirSync(path.join(directory, 'environments'));
    for (const file of ['dev.json', 'dev.tfvars.json']) {
      fs.copyFileSync(path.join(root, 'environments', file), path.join(directory, 'environments', file));
    }
    const dev = JSON.parse(fs.readFileSync(path.join(root, 'environments/dev.json'), 'utf8'));
    const variables = JSON.parse(fs.readFileSync(path.join(root, 'environments/dev.tfvars.json'), 'utf8'));
    for (const { environment, subscription, group, valid } of [
      { environment: 'dev', subscription: dev.subscription_id, group: variables.resource_group_name, valid: true },
      { environment: 'prod', subscription: dev.subscription_id, group: variables.resource_group_name, valid: false },
      { environment: 'prod', subscription: dev.subscription_id, group: 'rg-isolated-prod', valid: true },
      { environment: 'prod', subscription: 'different-subscription', group: variables.resource_group_name, valid: true },
      { environment: 'invalid', subscription: dev.subscription_id, group: variables.resource_group_name, valid: false }
    ]) {
      const result = spawnSync('terraform', [
        `-chdir=${directory}`, 'console', '-no-color',
        '-var-file=environments/dev.tfvars.json',
        `-var=environment=${environment}`,
        `-var=subscription_id=${subscription}`,
        `-var=resource_group_name=${group}`,
        '-var=aks_delivery=null'
      ], {
        input: 'true\n', encoding: 'utf8',
        env: { ...process.env, TF_DATA_DIR: path.join(directory, '.terraform'), TF_INPUT: 'false' }
      });
      assert.ifError(result.error);
      if (valid) {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr.trim(), '');
        assert.equal(result.stdout.trim(), 'true');
      } else {
        assert.match(result.stderr, /Error: Invalid value for variable/);
        assert.match(result.stderr, environment === 'invalid'
          ? /Environment must be dev or prod/ : /Production must not reuse/);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

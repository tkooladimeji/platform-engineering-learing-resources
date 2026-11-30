const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('immutable OIDC prefix produces the exact main subject and rejects missing IDs or mismatched repositories', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aks-oidc-'));
  try {
    fs.copyFileSync(path.join(__dirname, '../modules/aks-delivery/variables.tf'),
      path.join(directory, 'variables.tf'));
    const config = JSON.parse(fs.readFileSync(
      path.join(__dirname, '../deployments/platform/environments/dev.tfvars.json'), 'utf8'));
    const prefix = config.aks_delivery.application_oidc_subject_prefix;
    for (const { value, repo = 'tkooladimeji/platform-engineering-learning', valid = false } of [
      { value: prefix, valid: true },
      { value: 'repo:another-owner@123/another-repo@456', repo: 'another-owner/another-repo', valid: true },
      ...['', 'REPLACE_WITH_PREFIX',
        'repo:tkooladimeji/platform-engineering-learning',
        'repo:tkooladimeji@117646304/platform-engineering-learning',
        'repo:tkooladimeji/platform-engineering-learning@1473236534',
        'repo:tkooladimeji@0/platform-engineering-learning@1473236534',
        'repo:tkooladimeji@117646304/platform-engineering-learning@-1',
        'repo:another-owner@117646304/platform-engineering-learning@1473236534',
        'repo:tkooladimeji@117646304/another-repo@1473236534',
        `${prefix}:ref:refs/heads/main`, `${prefix}:environment:dev`, `${prefix}*`
      ].map(value => ({ value }))
    ]) {
      const result = spawnSync('terraform', [
        `-chdir=${directory}`, 'console', '-no-color',
        `-var=configuration=${JSON.stringify(config.aks_delivery)}`,
        `-var=application_repo=${repo}`,
        `-var=application_oidc_subject_prefix=${value}`,
        ...['resource_group_name', 'location', 'virtual_network_name', 'public_ip_id',
          'cluster_id', 'acr_id', 'namespace'].map(name => `-var=${name}=offline`)
      ], {
        input: 'local.application_main_subject\n', encoding: 'utf8',
        env: { ...process.env, TF_DATA_DIR: path.join(directory, '.terraform'), TF_INPUT: 'false' }
      });
      assert.ifError(result.error);
      if (valid) {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr.trim(), '');
        assert.equal(JSON.parse(result.stdout), repo === 'another-owner/another-repo'
          ? 'repo:another-owner@123/another-repo@456:ref:refs/heads/main'
          : 'repo:tkooladimeji@117646304/platform-engineering-learning@1473236534:ref:refs/heads/main');
      } else {
        assert.match(result.stderr, /verified immutable OIDC prefix/);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test('runner bootstrap requires a public SSH key and individual public administrator addresses', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aks-delivery-'));
  try {
    fs.copyFileSync(path.join(__dirname, '../modules/aks-delivery/variables.tf'),
      path.join(directory, 'variables.tf'));
    const configuration = {
      name: 'offline-actions-dev', vm_size: 'Standard_B2s',
      ssh_public_key: `ssh-ed25519 ${'A'.repeat(68)} offline-format-fixture`,
      ssh_allowed_ip_ranges: ['8.8.8.8/32']
    };
    for (const { override, error } of [
      { override: {} },
      { override: { ssh_allowed_ip_ranges: ['1.1.1.1/32', '8.8.8.8/32'] } },
      ...['', 'REPLACE_WITH_KEY', '-----BEGIN OPENSSH PRIVATE KEY-----', 'ssh-rsa short']
        .map(ssh_public_key => ({ override: { ssh_public_key }, error: /real OpenSSH/ })),
      ...[[], ['REPLACE_WITH_IP/32'], ['0.0.0.0/0'], ['8.8.8.8/24'],
        ['0.0.0.0/32'], ['10.1.2.3/32'], ['100.64.0.1/32'], ['127.0.0.1/32'],
        ['169.254.169.254/32'], ['172.16.0.1/32'], ['192.168.1.1/32'],
        ['203.0.113.1/32'], ['255.255.255.255/32'], ['::1/128'],
        ['8.8.8.8/32', '10.0.0.1/32']]
        .map(ssh_allowed_ip_ranges => ({ override: { ssh_allowed_ip_ranges }, error: /public IPv4/ }))
    ]) {
      const result = spawnSync('terraform', [
        `-chdir=${directory}`, 'console', '-no-color',
        `-var=configuration=${JSON.stringify({ ...configuration, ...override })}`,
        '-var=application_repo=offline/repository',
        '-var=application_oidc_subject_prefix=repo:offline@1/repository@2',
        ...['resource_group_name', 'location', 'virtual_network_name', 'public_ip_id',
          'cluster_id', 'acr_id', 'namespace'].map(name => `-var=${name}=offline`)
      ], {
        input: 'true\n', encoding: 'utf8',
        env: { ...process.env, TF_DATA_DIR: path.join(directory, '.terraform'), TF_INPUT: 'false' }
      });
      assert.ifError(result.error);
      if (error) {
        assert.match(result.stderr, /Error: Invalid value for variable/);
        assert.match(result.stderr, error);
      } else {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr.trim(), '');
        assert.equal(result.stdout.trim(), 'true');
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test('delivery isolates OIDC scopes and keeps its independent static egress in the API allowlist only', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const delivery = read('modules/aks-delivery/main.tf');
  const platform = read('deployments/platform/main.tf');
  const aks = read('modules/aks/main.tf');
  assert.match(delivery, /for_each = azurerm_user_assigned_identity.actions/);
  assert.match(delivery, /subject\s+= local.application_main_subject/);
  assert.match(delivery, /role_definition_name\s+= "AcrPush"[\s\S]*?actions\["build"\]/);
  assert.match(delivery, /scope\s+= "\$\{var.cluster_id\}\/namespaces\/\$\{var.namespace\}"[\s\S]*?"Azure Kubernetes Service RBAC Writer"/);
  assert.match(delivery, /"Azure Kubernetes Service Cluster User Role"[\s\S]*?actions\["deploy"\]/);
  assert.doesNotMatch(delivery, /Cluster Admin|Owner|Contributor|custom_data|admin_password|identity\s*\{|cosmos|kubernetes_secret/);
  assert.match(delivery, /public_ip_address_id\s+= var.public_ip_id/);
  assert.match(delivery, /address_prefixes\s+= \["10.42.1.0\/24"\]/);
  assert.match(delivery, /source_address_prefixes\s+= var.configuration.ssh_allowed_ip_ranges/);
  assert.match(delivery, /name\s+= "DenyOtherInbound"[\s\S]*?access\s+= "Deny"/);
  assert.match(platform, /resource "azurerm_public_ip" "delivery"[\s\S]*?allocation_method\s+= "Static"[\s\S]*?ip_version\s+= "IPv4"/);
  assert.match(platform, /delivery_api_ip_ranges = toset\(\[[\s\S]*?azurerm_public_ip.delivery/);
  assert.match(aks, /authorized_ip_ranges = setunion\([\s\S]*?var.configuration.api_allowed_ip_ranges,[\s\S]*?var.delivery_api_ip_ranges,[\s\S]*?azurerm_public_ip.egress.ip_address/);
  assert.doesNotMatch(platform.slice(platform.indexOf('module "cosmosdb"')), /delivery/);
});

test('delivery can be disabled everywhere but can only be enabled with the dev AKS cluster', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'platform-delivery-'));
  const root = path.join(__dirname, '../deployments/platform');
  try {
    fs.copyFileSync(path.join(root, 'variables.tf'), path.join(directory, 'variables.tf'));
    fs.mkdirSync(path.join(directory, 'environments'));
    for (const file of ['dev.json', 'dev.tfvars.json']) {
      fs.copyFileSync(path.join(root, 'environments', file), path.join(directory, 'environments', file));
    }
    const dev = JSON.parse(fs.readFileSync(path.join(root, 'environments/dev.json'), 'utf8'));
    for (const { environment, delivery, cluster, valid } of [
      { environment: 'dev', delivery: true, cluster: true, valid: true },
      { environment: 'dev', delivery: true, cluster: false, valid: false },
      { environment: 'prod', delivery: true, cluster: true, valid: false },
      { environment: 'dev', delivery: false, cluster: false, valid: true },
      { environment: 'prod', delivery: false, cluster: false, valid: true }
    ]) {
      const result = spawnSync('terraform', [
        `-chdir=${directory}`, 'console', '-no-color',
        '-var-file=environments/dev.tfvars.json',
        `-var=environment=${environment}`,
        `-var=subscription_id=${dev.subscription_id}`,
        '-var=resource_group_name=rg-isolated',
        ...(!delivery ? ['-var=aks_delivery=null'] : []),
        ...(!cluster ? ['-var=aks=null'] : [])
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
        assert.match(result.stderr, /AKS delivery requires the dev AKS cluster/);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

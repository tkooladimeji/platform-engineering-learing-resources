const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('Cosmos firewall accepts explicit public IPv4 ranges and rejects unsafe or missing access', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-firewall-'));
  try {
    // Only variables/locals: no providers, resources, backend, state or cloud execution.
    fs.copyFileSync(
      path.join(__dirname, '../modules/cosmosdb/variables.tf'),
      path.join(directory, 'variables.tf')
    );
    const cases = [
      { ranges: ['8.8.8.8'], valid: true },
      { ranges: ['1.1.1.1/32', '11.0.0.0/8'], valid: true },
      ...[
        [], [''], ['not-an-ip'], ['8.8.8.8/33'], ['::1/128'],
        ['0.0.0.0'], ['0.0.0.0/0'], ['10.0.0.1'], ['172.16.0.0/12'],
        ['192.168.1.1/32'], ['127.0.0.1'], ['169.254.1.1'],
        ['100.64.0.1'], ['192.0.2.1'], ['198.51.100.1'], ['203.0.113.1'],
        ['224.0.0.1'], ['255.255.255.255'], ['8.0.0.0/6'],
        ['8.8.8.8/32', '10.0.0.1/32']
      ].map(ranges => ({ ranges, valid: false }))
    ];
    for (const { ranges, valid } of cases) {
      const result = spawnSync('terraform', [
        `-chdir=${directory}`, 'console', '-no-color',
        '-var=name=offline-cosmos', '-var=resource_group_name=offline',
        '-var=location=eastus', '-var=database_name=stockroom', '-var=containers={}',
        `-var=allowed_ip_ranges=${JSON.stringify(ranges)}`
      ], {
        input: 'true\n', encoding: 'utf8',
        env: { ...process.env, TF_DATA_DIR: path.join(directory, '.terraform'), TF_INPUT: 'false' }
      });
      assert.ifError(result.error);
      const label = JSON.stringify(ranges);
      if (valid) {
        assert.equal(result.status, 0, `${label}: ${result.stderr}`);
        assert.equal(result.stdout.trim(), 'true', label);
        assert.equal(result.stderr.trim(), '', label);
      } else {
        assert.match(result.stderr, /Error: Invalid value for variable/, label);
        assert.match(result.stderr, /public IPv4/, label);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

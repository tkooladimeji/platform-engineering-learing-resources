const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const repoURL = 'ssh://git@github.com/tkooladimeji/platform-engineering-learning.git';
const services = ['catalog', 'inventory', 'gateway', 'frontend'];
const destination = { server: 'https://kubernetes.default.svc', namespace: 'stockroom' };
const pointer = JSON.parse(fs.readFileSync(path.join(root, 'gitops/argocd/bootstrap.json'), 'utf8'));
const yaml = file => JSON.parse(execFileSync('ruby', [
  '-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.load_stream(File.read(ARGV[0])).compact)',
  file
], { encoding: 'utf8' }));

test('workload project permits only the application repository and current namespaced workload kinds', () => {
  const projects = yaml(path.join(root, 'gitops/argocd/projects.yaml'));
  assert.equal(projects.length, 2);
  const stockroom = projects.find(project => project.metadata.name === 'stockroom');
  assert.equal(stockroom.metadata.namespace, 'argocd');
  assert.deepEqual(stockroom.spec.sourceRepos, [repoURL]);
  assert.deepEqual(stockroom.spec.sourceNamespaces, []);
  assert.deepEqual(stockroom.spec.destinations, [destination]);
  assert.deepEqual(stockroom.spec.clusterResourceWhitelist, []);
  assert.deepEqual(stockroom.spec.clusterResourceBlacklist, [{ group: '*', kind: '*' }]);
  assert.deepEqual(stockroom.spec.namespaceResourceWhitelist, [
    { group: 'apps', kind: 'Deployment' }, { group: '', kind: 'Service' }
  ]);
  assert.equal(stockroom.spec.roles, undefined);
  const restricted = projects.find(project => project.metadata.name === 'default').spec;
  for (const key of ['sourceRepos', 'destinations', 'sourceNamespaces', 'clusterResourceWhitelist']) {
    assert.deepEqual(restricted[key], []);
  }
  assert.deepEqual(restricted.clusterResourceBlacklist, [{ group: '*', kind: '*' }]);
  assert.deepEqual(restricted.namespaceResourceBlacklist, [{ group: '*', kind: '*' }]);
});

test('unconfigured or floating bootstrap revisions fail before reading app files', () => {
  const context = fixture();
  try {
    for (const revision of ['REPLACE_WITH_REVIEWED_40_CHARACTER_COMMIT_SHA', 'main', 'HEAD', 'a'.repeat(39)]) {
      const result = context.render(context.apps, { revision });
      assert.equal(result.status, 1, revision);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /set the reviewed full commit SHA/);
    }
  } finally {
    fs.rmSync(context.directory, { recursive: true });
  }
});

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'argocd-bootstrap-'));
  const checkout = path.join(directory, 'app');
  fs.mkdirSync(checkout);
  const git = (...args) => execFileSync('git', ['-C', checkout,
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false',
    '-c', 'user.name=Offline test', '-c', 'user.email=offline@example.invalid', ...args],
  { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  git('-c', 'init.templateDir=', 'init', '--quiet');
  for (const service of services) {
    fs.mkdirSync(path.join(checkout, 'helm', service), { recursive: true });
    fs.writeFileSync(path.join(checkout, 'helm', service, 'values.yaml'), 'service:\n  type: ClusterIP\n');
  }
  git('add', '.');
  git('commit', '--quiet', '-m', 'Offline chart fixture');
  const chartRevision = git('rev-parse', 'HEAD');
  const apps = services.map(service => ({
    apiVersion: 'argoproj.io/v1alpha1',
    kind: 'Application',
    metadata: { name: `stockroom-${service}`, namespace: 'argocd' },
    spec: {
      project: 'stockroom', destination: { ...destination },
      source: {
        repoURL, targetRevision: chartRevision, path: `helm/${service}`,
        helm: { releaseName: service, skipTests: true, valueFiles: ['values.yaml'] }
      }
    }
  }));
  const scripts = path.join(directory, 'scripts');
  fs.mkdirSync(scripts);
  const script = path.join(scripts, 'render-stockroom-bootstrap.rb');
  fs.copyFileSync(path.join(root, 'scripts/render-stockroom-bootstrap.rb'), script);
  fs.mkdirSync(path.join(directory, 'gitops', 'argocd'), { recursive: true });
  fs.mkdirSync(path.join(checkout, 'gitops', 'dev'), { recursive: true });
  const commit = documents => {
    for (let index = 0; index < services.length; index++) {
      fs.writeFileSync(path.join(checkout, 'gitops', 'dev', `${services[index]}.yaml`),
        typeof documents[index] === 'string' ? documents[index] : JSON.stringify(documents[index]));
    }
    git('add', '.');
    git('commit', '--quiet', '--allow-empty', '-m', 'Offline application fixture');
    return git('rev-parse', 'HEAD');
  };
  const render = (documents = apps, override = {}) => {
    const revision = commit(documents);
    fs.writeFileSync(path.join(directory, 'gitops', 'argocd', 'bootstrap.json'),
      JSON.stringify({ ...pointer, revision, ...override }));
    return spawnSync('ruby', [script, checkout], { encoding: 'utf8' });
  };
  return { directory, checkout, apps, render, commit, script };
}

test('manual importer emits only four validated apps at pinned commits and ignores dirty working files', () => {
  const context = fixture();
  try {
    const result = context.render();
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.kind, 'List');
    assert.deepEqual(output.items.map(app => app.metadata.name), services.map(name => `stockroom-${name}`));
    for (const app of output.items) {
      assert.deepEqual(app.spec.syncPolicy, { syncOptions: ['FailOnSharedResource=true'] });
      assert.equal(app.metadata.finalizers, undefined);
    }
    fs.writeFileSync(path.join(context.checkout, 'gitops/dev/catalog.yaml'), 'not: the pinned file');
    const again = spawnSync('ruby', [context.script, context.checkout], { encoding: 'utf8' });
    assert.equal(again.status, 0, again.stderr);
    assert.deepEqual(JSON.parse(again.stdout), output);
  } finally {
    fs.rmSync(context.directory, { recursive: true });
  }
});

test('importer rejects privilege changes and destructive bootstrap inputs without partial output', () => {
  const context = fixture();
  try {
    for (const mutate of [
      app => { app.kind = 'AppProject'; },
      app => { app.operation = { sync: { prune: true } }; },
      app => { app.metadata.name = 'another-application'; },
      app => { app.metadata.namespace = 'stockroom'; },
      app => { app.metadata.finalizers = ['resources-finalizer.argocd.argoproj.io']; },
      app => { app.metadata.annotations = { 'argocd.argoproj.io/hook': 'PreSync' }; },
      app => { app.spec.project = 'default'; },
      app => { app.spec.destination.namespace = 'argocd'; },
      app => { app.spec.destination.server = 'https://other.example.invalid'; },
      app => { app.spec.syncPolicy = { automated: { prune: true, selfHeal: true } }; },
      app => { app.spec.syncPolicy = { syncOptions: ['Replace=true'] }; },
      app => { app.spec.sources = [app.spec.source]; },
      app => { app.spec.source.repoURL = 'ssh://git@github.com/other/repo.git'; },
      app => { app.spec.source.path = 'gitops/dev'; },
      app => { app.spec.source.targetRevision = 'main'; },
      app => { app.spec.source.targetRevision = '0'.repeat(40); },
      app => { app.spec.source.plugin = { name: 'untrusted' }; },
      app => { app.spec.source.helm.releaseName = 'replacement-release'; },
      app => { delete app.spec.source.helm.skipTests; },
      app => { app.spec.source.helm.valuesObject = { service: { type: 'LoadBalancer' } }; },
      app => { app.spec.source.helm.valueFiles = []; },
      ...['../../../outside.yaml', '/etc/secret.yaml', 'https://other.example.invalid/values.yaml',
        '$values/secret.yaml', '*.yaml', 'absent.yaml'].map(value => app => {
        app.spec.source.helm.valueFiles = [value];
      })
    ]) {
      const apps = structuredClone(context.apps);
      mutate(apps[3]);
      const result = context.render(apps);
      assert.equal(result.status, 1, JSON.stringify(apps[3]));
      assert.equal(result.stdout, '', 'must not emit the first three apps before rejecting the fourth');
      assert.match(result.stderr, /Bootstrap refused:/);
    }
    const docs = structuredClone(context.apps);
    docs[0] = `${JSON.stringify(docs[0])}\n---\nkind: ApplicationSet\n`;
    const multiple = context.render(docs);
    assert.equal(multiple.status, 1);
    assert.match(multiple.stderr, /exactly one document/);
    const missing = context.render(context.apps, { path: 'not-onboarded' });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /git show failed/);
  } finally {
    fs.rmSync(context.directory, { recursive: true });
  }
});

test('actual pinned Helm render stays private without workload Applications or active extra controllers',
  { skip: !process.env.ARGOCD_RENDERED && 'set ARGOCD_RENDERED to the helm template output' }, () => {
    const objects = yaml(process.env.ARGOCD_RENDERED);
    const find = (kind, name) => {
      const object = objects.find(item => item.kind === kind && item.metadata.name === name);
      assert.ok(object, `${kind}/${name} missing from rendered chart`);
      return object;
    };
    const version = fs.readFileSync(path.join(root, 'gitops/argocd/version.env'), 'utf8')
      .match(/^ARGOCD_VERSION=(.+)$/m)[1];
    assert.ok(objects.filter(item => item.kind === 'Service').length > 0);
    for (const service of objects.filter(item => item.kind === 'Service')) {
      assert.ok(!service.spec.type || service.spec.type === 'ClusterIP', service.metadata.name);
      assert.equal(service.spec.externalIPs, undefined);
    }
    assert.ok(!objects.some(item => [
      'Ingress', 'HTTPRoute', 'Gateway', 'Application', 'ApplicationSet', 'PersistentVolumeClaim'
    ].includes(item.kind)));
    const applicationSet = find('Deployment', 'argocd-applicationset-controller');
    assert.equal(applicationSet.spec.replicas, 0);
    const workloads = objects.filter(item =>
      ['Deployment', 'StatefulSet'].includes(item.kind) && item.spec.replicas !== 0);
    assert.deepEqual(workloads.map(item => item.metadata.name).sort(), [
      'argocd-application-controller', 'argocd-redis', 'argocd-repo-server', 'argocd-server'
    ]);
    for (const workload of workloads) {
      assert.equal(workload.spec.replicas, 1);
      for (const container of workload.spec.template.spec.containers) {
        assert.ok(container.resources.requests.cpu);
        assert.ok(container.resources.requests.memory);
        assert.ok(container.resources.limits.cpu);
        assert.ok(container.resources.limits.memory);
        if (container.image.includes('/argocd:')) assert.ok(container.image.endsWith(`:${version}`));
      }
    }
    const cm = find('ConfigMap', 'argocd-cm').data;
    assert.equal(cm['users.anonymous.enabled'], 'false');
    assert.equal(cm['exec.enabled'], 'false');
    assert.equal(cm['application.resourceTrackingMethod'], 'annotation');
    assert.equal(cm['application.instanceLabelKey'], 'argocd.argoproj.io/instance');
    const params = find('ConfigMap', 'argocd-cmd-params-cm').data;
    assert.equal(params['server.insecure'], 'false');
    assert.equal(params['application.namespaces'], '');
    const rbac = find('ConfigMap', 'argocd-rbac-cm').data;
    assert.equal(rbac['policy.default'], 'role:authenticated');
    assert.equal(rbac['policy.csv'], '');
    for (const object of objects.filter(item => item.kind === 'CustomResourceDefinition')) {
      assert.equal(object.metadata.annotations['helm.sh/resource-policy'], 'keep');
    }
  });

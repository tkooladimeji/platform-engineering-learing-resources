# Argo CD for the existing AKS development cluster

## What changed and why

This is the resources half of the Stockroom GitOps setup, **not an installation
or an application migration**. The existing AKS/ACR deployment is the prerequisite.
Nothing runs on merge, connects to Azure, changes credentials or takes over workloads.

| File | Purpose |
| --- | --- |
| `version.env` | Exact community argo-helm chart 10.20.2, Argo CD v3.6.3 and chart archive SHA-256 |
| `values.yaml` | Single-replica dev installation, TLS, private ClusterIP UI, bounded resources, ApplicationSet scaled to zero, Dex/notifications disabled |
| `projects.yaml` | Deny-all default project and Stockroom-only workload project |
| `bootstrap.json` | Manual pointer to the merged application-definition commit; does not create or sync Applications |
| `../../scripts/render-stockroom-bootstrap.rb` | Read-only importer that validates four app-owned Applications and emits a reviewable JSON List |

The version pins were checked against the official chart release and Argo CD
support policy on 2026-11-30. Argo CD supports the latest three minor versions;
3.6 is currently supported. The chart declares Kubernetes >=1.25, but Argo CD
3.6 is **tested on Kubernetes 1.34-1.37**. Check the actual AKS server version
before installation; do not treat the broad chart minimum as tested compatibility.
If outside that tested range, stop and review an appropriate supported release
and its chart/checksum rather than blindly installing this pin.
This chart always renders ApplicationSet deployment/RBAC/CRD objects; it has no
`applicationSet.enabled` switch. `replicas: 0` prevents its controller running.
Do not grant ApplicationSet creation rights or scale it up as an onboarding shortcut.

### Ownership

Resources repository `tkooladimeji/platform-engineering-learing-resources` owns
the Argo CD Helm release, version, settings, AppProjects and bootstrap approval.
Application repository `tkooladimeji/platform-engineering-learning` owns the four
service Helm charts, environment values, approved immutable image versions and
`gitops/dev/{catalog,inventory,gateway,frontend}.yaml` Applications, merged in
[application PR #7](https://github.com/tkooladimeji/platform-engineering-learning/pull/7).
`bootstrap.json` selects that merged definition commit,
`72644ce52016bbf1e09ea97a893f1d77f0f5514c`. All four Applications retain chart
revision `9eec14d0142abcf800b9fb9355fb2b59849958f0`, an ancestor of the merge,
including the app-owned immutable image values.
**The definitions are available for offline rendering; live installation,
Application creation and the single-writer handoff are not implied or authorized.**

Azure Terraform remains in `deployments/platform`, with the existing
`platform.tfstate` backend, Azure-only providers and PR-comment workflow.
There are no Kubernetes/Helm providers or runtime dependencies in that root.
Argo CD is installed separately by a trusted cluster operator after provisioning.
The existing Terraform merge-gate classifier does not classify `gitops/`,
`scripts/` or `tests/` as Terraform changes; it is unchanged. This work does not
bypass or relax the protections for Azure infrastructure changes.

### Security boundary: no privileged parent

There is deliberately **no app-of-apps Application**. Argo's official bootstrap
guide calls that pattern admin-only: any project allowed to deploy Applications
into `argocd` can create children choosing another project. Limiting the parent's
kind to Application does not constrain those children's `spec.project`.

Instead, an operator pins an application commit in this repository, runs the
importer and reviews its output before applying just four Application objects.
The importer accepts only `stockroom-{service}` in `argocd`, project `stockroom`,
the exact repository, `helm/{service}` chart path and in-cluster `stockroom`
destination. It rejects extra documents, parent manifests, alternate projects,
multiple sources, plugins, metadata annotations/finalizers, operation requests,
automatic sync and destructive sync options. Child chart revisions must also be
full commit SHAs; values must be explicit, existing files inside that repository.
Only `FailOnSharedResource=true` is added to the manual sync policy.
It never calls kubectl or writes to either checkout.

The Stockroom project allows **Deployment and Service only**, matching current
AKS chart output with ingress, autoscaling, service-account creation and Helm
test Pods disabled. No Secret, ConfigMap, Role, RoleBinding, Application,
AppProject, Namespace, CRD or other cluster kind is allowed. `stockroom-cosmos`
remains independently managed. ReplicaSet/Pod children may be hidden in Argo's
resource tree because they are not allowlisted; inspect them with kubectl.
Changing chart resource kinds requires a separately reviewed project change.
No project grants workload writes to `argocd`; `default` permits nothing.

These are Argo policy and import-time checks, **not Kubernetes admission policy
or a hostile-tenant sandbox**. The standard in-cluster chart gives the Argo
controller/server broad Kubernetes privileges. An operator with Kubernetes
write access to `argocd`, or the initial Argo `admin`, can bypass these checks;
do not give that access to application writers or the existing deploy identity.
No non-admin roles/users/tokens are granted here; the default authenticated role
has no policy, anonymous access and UI exec are disabled. Keep application-in-any-
namespace support disabled. Workload writers can still change code, pod settings,
Service type and data access within their allowed namespace. Review rendered
charts for ClusterIP Services, no privileged/host-access pods, no unexpected
service-account tokens, remote chart dependencies or secret exposure. The
repository allowlist alone does not block remote Helm dependencies.

## Local checks (no Kubernetes or Azure access)

From the resources repository root, use Helm 3, curl, shasum, Ruby (standard
YAML/JSON libraries) and Node 22+ for the tests:

```bash
set -euo pipefail
source gitops/argocd/version.env
WORK=$(mktemp -d)
CHART_ARCHIVE="$WORK/argo-cd-$ARGOCD_CHART_VERSION.tgz"
curl --fail --silent --show-error --location \
  "https://github.com/argoproj/argo-helm/releases/download/argo-cd-$ARGOCD_CHART_VERSION/argo-cd-$ARGOCD_CHART_VERSION.tgz" \
  -o "$CHART_ARCHIVE"
printf '%s  %s\n' "$ARGOCD_CHART_SHA256" "$CHART_ARCHIVE" | shasum -a 256 --check
tar -xzf "$CHART_ARCHIVE" -C "$WORK"
helm lint "$WORK/argo-cd" --strict -f gitops/argocd/values.yaml
helm template argocd "$CHART_ARCHIVE" --namespace argocd --kube-version 1.34.0 \
  -f gitops/argocd/values.yaml > "$WORK/argocd.yaml"
ARGOCD_RENDERED="$WORK/argocd.yaml" node --test tests/argocd.test.cjs
```

The rendered-output test is mandatory for a version/values change; it checks
the actual chart output, not just values keys. Without `ARGOCD_RENDERED`, that
one test is explicitly skipped and the project/importer tests still run.
Rendered files and downloaded archives stay outside Git. Keep this scratch
directory only for the review/install session; remove its specific files when done.

## Manual operator installation (future, explicit approval required)

All commands below are instructions, **not actions performed by this change**.
Use a trusted workstation with existing AKS access and the existing API IP
allowlist. Do not widen a firewall, use the app deploy identity, or add Azure roles.
Use kubectl within one minor of the server version and the existing Azure
login/kubelogin setup from the [AKS guide](../../docs/aks-dev.md).

Select an already-configured AKS context explicitly in the shell used below:

```bash
export AKS_CONTEXT='REPLACE_WITH_VERIFIED_AKS_CONTEXT'
kubectl config get-contexts "$AKS_CONTEXT"
kubectl --context "$AKS_CONTEXT" cluster-info
kubectl --context "$AKS_CONTEXT" version
helm list --kube-context "$AKS_CONTEXT" --all-namespaces
kubectl --context "$AKS_CONTEXT" get namespace stockroom
kubectl --context "$AKS_CONTEXT" -n stockroom get deployments,services
kubectl --context "$AKS_CONTEXT" -n stockroom get secret stockroom-cosmos -o name
```

Confirm this is `platform-engineering-aks-dev`, the expected subscription and
resource group, compatible Kubernetes, adequate allocatable capacity and a fresh
Argo installation. If Argo already exists, stop and reconcile its owner/settings
first; applying the deny-all default could disrupt unrelated applications.
Do not print Secret contents. ACR kubelet pull authorization, Cosmos runtime
Secret and Cosmos network access are separate from Argo Git credentials and
must already work; none are changed here.

Run the local checks above in the same shell and review `$WORK/argocd.yaml`.
Then, only with installation approval:

```bash
helm upgrade --install argocd "$CHART_ARCHIVE" \
  --kube-context "$AKS_CONTEXT" --namespace argocd --create-namespace \
  -f gitops/argocd/values.yaml --wait --timeout 10m
kubectl --context "$AKS_CONTEXT" wait --for=condition=Established --timeout=120s \
  crd/applications.argoproj.io crd/appprojects.argoproj.io crd/applicationsets.argoproj.io
kubectl --context "$AKS_CONTEXT" apply -f gitops/argocd/projects.yaml
kubectl --context "$AKS_CONTEXT" -n argocd get pods,services,appprojects
```

Installation creates only the Argo platform and projects, not workload Applications.
Inspect any failure before proceeding; `--wait` is not an automatic rollback.
Do not place credentials in Helm values: Helm stores release values in Kubernetes.
The platform release itself is not self-managed by Argo.

### Private UI and credentials

```bash
kubectl --context "$AKS_CONTEXT" -n argocd port-forward \
  --address 127.0.0.1 service/argocd-server 8080:443
```

Open `https://localhost:8080` on that workstation. TLS stays enabled; the default
self-signed certificate requires local verification. Do not expose the port on
`0.0.0.0`, create an ingress/LoadBalancer or disable TLS verification globally.
Use the matching Argo CLI v3.6.3 and the official
[initial login/password rotation procedure](https://argo-cd.readthedocs.io/en/stable/getting_started/#4-login-using-the-cli)
privately, rotate the initial admin password and remove the initial-password
Secret after rotation. Never put passwords in shell history/logs or this repo.
The local admin is a dev bootstrap identity, not application-team access.
SSO/narrow operator roles require a later explicit design; Dex is disabled now.

For private Git access, create a **dedicated read-only deploy key** on only the
application repository, outside this work. Leave GitHub's "Allow write access"
unchecked. Store its private key in a protected file outside either checkout;
the public key alone goes to GitHub. Verify GitHub's SSH host keys against the
[published fingerprints](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints);
retain the pinned chart's known-host configuration. Never use insecure host-key
options or trust unverified `ssh-keyscan` output.

After operator approval, register the key without embedding it in a manifest:

```bash
export STOCKROOM_DEPLOY_KEY_FILE='/absolute/protected/path/to/private-key'
kubectl --context "$AKS_CONTEXT" -n argocd create secret generic stockroom-repository \
  --from-literal=type=git \
  --from-literal=project=stockroom \
  --from-literal=url=ssh://git@github.com/tkooladimeji/platform-engineering-learning.git \
  --from-file=sshPrivateKey="$STOCKROOM_DEPLOY_KEY_FILE"
kubectl --context "$AKS_CONTEXT" -n argocd label secret stockroom-repository \
  argocd.argoproj.io/secret-type=repository
```

Do not run with shell tracing, dump the Secret, commit it, or reuse broad personal
credentials. This Secret is intentionally not Helm-managed. Confirm repository
connectivity in the private UI; an existing Secret needs a deliberate rotation,
not a blind overwrite. The operator's local Git checkout has its own existing
read authentication; the importer does not read the cluster key.

A GitHub App is an alternative: install it on only this repository with
Contents: read-only, keep its private key out of Git and configure the repository
through the authenticated Argo UI. That uses an HTTPS URL: deliberately update
both `sourceRepos` and `bootstrap.json.repoURL` plus the child sources to the same
exact HTTPS URL, and retain project-scoped credentials. See
[private repositories](https://argo-cd.readthedocs.io/en/stable/user-guide/private-repositories/).
Neither method requires Argo ACR credentials, Azure OIDC changes or cloud roles.

## Merged application definitions and safe migration

**Keep the current verified-release Helm pipeline running until a separately
approved ownership handoff.** Do not sync the same resources from two writers.
No app-repository files or pipeline behavior are changed here.

1. Application PR #7 has added the four single-document Application files
   under `gitops/dev`. They use names `stockroom-catalog`, `stockroom-inventory`,
   `stockroom-gateway`, `stockroom-frontend`, namespace `argocd`, project
   `stockroom`, and destination server `https://kubernetes.default.svc` /
   namespace `stockroom`. Each source uses the exact approved Git URL and
   `helm/{service}`, `helm.releaseName: {service}`, `helm.skipTests: true`, and
   explicit ordered `helm.valueFiles`. Their only sync policy is
   `syncOptions: [FailOnSharedResource=true]`. No finalizers or automated sync.
   Preserve this contract in future updates.
2. The pinned chart commit includes immutable ACR repository/tag selections in
   `helm/values/aks/images/{service}.yaml`, applied last in each value-file list.
   Before handoff, compare those selections with the actual deployed release;
   this offline verification does not establish current live image versions.
   Preserve the existing value-file precedence, chart release names, selectors
   and resource names (including `stockroom-gateway`).
   Disable Helm test Pods; do not enable ingress, autoscaling or service-account
   creation. The Cosmos key remains an existing Secret reference. Chart
   `targetRevision` is a reviewed 40-character commit containing charts/values;
   it need not be the commit containing the Application definitions (avoid a
   self-referencing commit). Document how future verified publications become
   reviewed Git image-version changes; Argo does not select images from ACR.
3. The application-definition merge and its chart ancestor are now pinned.
   Fetch both into a trusted local application checkout using existing Git
   credentials before running the importer (a shallow checkout may lack the
   chart ancestor). For future updates, change `bootstrap.json.revision` only
   after the new definition commit is reviewed. The importer reads Git
   blobs at the pinned revisions, not dirty files or scripts from the checkout.
   Render and review outside both repos:

   ```bash
   export APP_CHECKOUT='/absolute/path/to/platform-engineering-learning'
   BOOTSTRAP_OUTPUT="$WORK/stockroom-applications.json"
   ruby scripts/render-stockroom-bootstrap.rb "$APP_CHECKOUT" > "$BOOTSTRAP_OUTPUT"
   cat "$BOOTSTRAP_OUTPUT"
   ```

   A missing commit/path or an unconfigured/floating revision fails closed.
   Do not replace either pin with `main`, `HEAD` or an invented SHA.
   Review all four source commits, value-file order, approved images and chart
   renders; the importer constrains
   Application envelopes, not arbitrary Helm template behavior. Commit-pin
   updates also require re-import; app-repo pushes alone cannot update these
   Application objects or their project/destination.
4. With onboarding approval, apply that reviewed JSON List using explicit
   `kubectl --context "$AKS_CONTEXT" apply -f "$BOOTSTRAP_OUTPUT"`. This creates
   manual, unsynced Applications only. Inspect diffs in Argo without syncing.
   An unexpected live Application with these names is a blocker: resolve its
   ownership first; do not patch over pre-existing automation or finalizers.
   Render against the actual AKS version, check all resources stay in stockroom,
   and compare with the current Helm manifests/values and approved image tags.
5. In a separate coordinated handoff, stop/disable the direct Helm deployment
   writer **only after explicit approval**, drain in-flight/queued deployments,
   record the deployed release and confirm diffs preserve current behavior.
   Sync catalog, inventory, gateway, then frontend manually with pruning off;
   wait for health after each and smoke-test inventory/catalog/Cosmos/gateway/UI.
   Sync waves across independent Applications do not enforce this ordering.
   Do not bulk-sync or pass `--prune`, `--force` or `--replace`.

Argo uses Helm only for rendering, not `helm upgrade --atomic --wait` transactions.
Annotation tracking is selected so Argo does not rewrite Helm's instance label
and accidentally break Service selectors when Application and release names differ.
Existing Helm release history is not adopted as an Argo transaction or deleted.
**Never `helm uninstall` an old application release during adoption**: it would
delete live resources. `FailOnSharedResource` detects another Argo owner, not the
existing Helm pipeline, so it is not a two-writer lock. Automatic sync, pruning
and deletion finalizers remain separate, later decisions.

### Operation, upgrades, rollback and removal

Use the explicit AKS context for all kubectl/Helm commands and a trusted loopback
connection for Argo operations. Inspect `argocd` pods/events and controller /
repo-server logs for errors; never log credentials. A missing Git path is an
onboarding prerequisite, not a reason to loosen the project or use `default`.
For repository failures check read-only key scope and verified host keys; for
image pulls check existing kubelet ACR authorization; for Cosmos check the
existing runtime Secret and networking independently.

For each platform upgrade, review the official
[upgrade notes](https://argo-cd.readthedocs.io/en/stable/operator-manual/upgrading/overview/),
support window, Kubernetes compatibility, chart changelog and security advisories.
Change chart/version/checksum together from the official release, keep values
reviewed, rerun lint/render/tests, securely back up Argo settings and repository
credentials outside Git, then schedule the same explicit Helm upgrade procedure.
CRDs are installed/upgraded by this chart and retained on uninstall. Helm rollback
does not guarantee CRD/data-schema compatibility; consult version-specific notes
before any downgrade. Single replicas are a dev cost choice, not production HA.

Application rollback is normally a reviewed Git revert to a previously approved
immutable image/configuration, re-import if needed, then manual sync. Do not
silently re-enable the Helm writer while Argo owns reconciliation. A return to
Helm requires a separate handoff: stop Argo writes, remove Application objects
non-cascading after verifying no finalizers, check rendered release state, then
explicitly restore the single Helm writer. No automatic rollback is provided.

To remove Argo, first verify all Applications, pending operations, automation
and finalizers, and agree who owns the surviving workloads. Remove the four
Application objects non-cascading (Argo CLI `--cascade=false`) and verify workloads
and Cosmos Secret remain; deleting a namespace or an Application with a resource
finalizer is not a safe shortcut. Then delete only these AppProjects, uninstall
the **platform** Helm release with explicit context, revoke its Git deploy key /
App installation and remove the repository Secret. Retained CRDs and any other
configuration must be reviewed separately; do not delete CRDs or the `argocd`
namespace blindly, and never delete `stockroom` or its data.

### Cost and remaining prerequisites

Argo has no separate Azure service charge, but consumes existing paid AKS worker
capacity and outbound traffic/storage. The four steady-state containers request
550m CPU and 768Mi memory in total (plus init/job/rollout headroom); limits are
3 CPU and 2.75Gi memory. Verify actual rendered pod requests and node capacity,
monitor memory/OOM events and tune from measurements. No worker autoscaling,
public ingress/LB, public IP, Azure role, disk or Cosmos capacity is added here.
The existing AKS nodes, runner VM, load balancer, ACR and Cosmos costs remain.

The app-owned GitOps files, immutable image values and bootstrap commit are now
present and verified offline. Remaining prerequisites are a compatible live AKS
version/capacity, approved manual platform installation, private Git credentials,
initial admin rotation, explicit approval to create the manual Applications,
live diff/image-version checks and a separately approved single-writer migration.
None of those live prerequisites are claimed done by the presence of these files.

## References

- [Official chart release and archive digest](https://github.com/argoproj/argo-helm/releases/tag/argo-cd-10.20.2)
- [Pinned chart metadata](https://github.com/argoproj/argo-helm/blob/argo-cd-10.20.2/charts/argo-cd/Chart.yaml)
- [Installation and tested Kubernetes versions](https://argo-cd.readthedocs.io/en/stable/operator-manual/installation/)
- [Release support policy](https://argo-cd.readthedocs.io/en/stable/developer-guide/release-process-and-cadence/)
- [Projects](https://argo-cd.readthedocs.io/en/stable/user-guide/projects/)
- [RBAC and minimum default permissions](https://argo-cd.readthedocs.io/en/stable/operator-manual/rbac/)
- [Admin-only app-of-apps boundary](https://argo-cd.readthedocs.io/en/stable/operator-manual/cluster-bootstrapping/)
- [Helm rendering and adoption](https://argo-cd.readthedocs.io/en/stable/user-guide/helm/)

# Argo CD for the existing AKS development cluster

## What changed and why

This is the resources half of the Stockroom GitOps setup, **not an installation
or an application migration**. The existing AKS/ACR deployment is the prerequisite.
Merging this resources change does not connect to Azure, change credentials or
take over workloads. After the separately approved cutover below, application
publication **does** automatically deploy: the approval boundary has intentionally
moved from each manual Argo sync to the application PR merge and trusted publisher.

```text
Merge application PR
  -> Actions validates, builds and publishes immutable images
  -> Actions commits the published image tags to gitops-dev
  -> Argo CD detects the Git change and automatically syncs AKS
```

| File | Purpose |
| --- | --- |
| `version.env` | Exact community argo-helm chart 10.20.2, Argo CD v3.6.3 and chart archive SHA-256 |
| `values.yaml` | Single-replica dev installation, TLS, private ClusterIP UI, bounded resources, ApplicationSet scaled to zero, Dex/notifications disabled |
| `projects.yaml` | Deny-all default project and Stockroom-only workload project |
| `bootstrap.json` | Reviewed immutable application-definition pointer; currently retains the legacy manual definitions |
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
That existing pointer is deliberately unchanged and still imports pinned/manual
Applications. The companion automatic definitions are not yet selected here;
do not invent their eventual merge SHA or mistake this validator change for an
automatic cutover. The operator reports an installed, working manual setup;
this repository cannot verify current live Applications, settings or ownership.
No live changes are implied or authorized by these files.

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
multiple sources, plugins, metadata annotations/finalizers, operation requests
and destructive sync options. Exactly two source/policy combinations are accepted:

| Mode | `source.targetRevision` | `syncPolicy` |
| --- | --- | --- |
| Legacy migration | Existing full 40-character commit SHA | Omitted or only `syncOptions: [FailOnSharedResource=true]`; importer adds that option |
| Automatic | Literal `gitops-dev` only | Exactly the policy below, including all three explicit booleans |

```yaml
syncPolicy:
  automated:
    enabled: true
    prune: false
    selfHeal: true
  syncOptions:
    - FailOnSharedResource=true
```

No other branch, tag or floating ref is accepted. Automatic policy with a pinned
SHA and manual policy with `gitops-dev` are both rejected. `enabled: true` makes
auto-sync explicit; `selfHeal: true` reconciles live drift; `prune: false` does
not automatically delete removed resources. It is not a blanket deletion
prohibition: privileged manual pruning and malicious chart changes remain risks.
`allowEmpty`, namespace creation, force/replace and other options are rejected.

Value-file order is fixed: catalog/inventory use `../values/backend.yaml`,
`../values/{service}.yaml`, `../values/aks/backend.yaml`,
`../values/aks/cosmos.yaml`, then `../values/aks/images/{service}.yaml`.
Gateway uses the same order **without cosmos**; frontend uses
`../values/frontend.yaml`, `../values/aks/frontend.yaml`, then its image file.
All must be local existing Git blobs. Manual mode checks the pinned chart commit;
automatic mode resolves explicitly fetched `refs/remotes/origin/gitops-dev`
once to a commit for those checks, but **emits `targetRevision: gitops-dev`**,
not that commit. Missing deployment branch fails closed. It does not fetch,
create a branch, verify publication provenance, or prove that a snapshot is current.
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
To check committed companion automatic definitions against the same importer
contract using an offline deployment-values fixture (not a live branch):

```bash
APP_DEFINITIONS_CHECKOUT='/absolute/path/to/application-checkout' \
APP_DEFINITIONS_REVISION='REPLACE_WITH_REVIEWED_FULL_AUTOMATIC_DEFINITION_COMMIT' \
  node --test tests/argocd.test.cjs
```

Without those variables the companion interoperability case is explicitly
skipped. It does not update `bootstrap.json`, fetch or prove publication readiness.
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
Argo's read-only Git credential is independent of the publisher's narrowly scoped
Git write credential. Do not grant the Argo key write access to enable publication;
CI needs no AKS access or Argo API token for this flow.

## One-time automatic cutover (future operator action)

The application repository owns the publisher, four definitions and its cutover
runbook. This repository owns only their import contract and reviewed pointer.
Code can retire direct writers but **cannot verify live workflow settings or
drain queued/running jobs**. Do not let two systems reconcile the same resources.

1. Review and merge both repository changes through their normal review paths.
   The application definitions must retain the four fixed names, namespace,
   project, destination, repository, chart paths, Helm release names,
   `skipTests: true` and value-file order above, with the exact automatic policy.
   Keep the existing manual Applications pinned while preparing the branch;
   merging definitions alone does not update live Application objects.
2. Before enabling automatic reconciliation, explicitly disable all old direct
   Helm deployment **and rollback** writers, including dispatchable historic
   workflows, and drain queued/running jobs. Record the current deployed
   release/images and verify there is no remaining writer. Do not re-enable a
   retired writer as a recovery shortcut. If the manual migration has not
   happened yet, complete the same ownership checks before adoption.
3. Use the approved application publisher to initialize `gitops-dev` in the
   **same application repository**, from a validated main release. Its contents
   are the exact Helm snapshot plus `.gitops-release.json` provenance, not
   workflows, scripts or Application definitions. Verify the four immutable
   published image selections and provenance using the application runbook.
   No `latest` tags, force-pushes, Azure access or Argo API deployment are needed.
   Do not enable automatic Applications before this branch exists and is reviewed.
4. Only after the automatic definitions have actually merged, review their
   real full merge SHA and update `bootstrap.json.revision` through resources
   review **once**. It remains an immutable approval of Application envelopes,
   not a pointer to `main` or `gitops-dev`. Fetch the definition commit and the
   deployment branch into a trusted application checkout using existing Git
   read credentials:

   ```bash
   export APP_CHECKOUT='/absolute/path/to/platform-engineering-learning'
   git -C "$APP_CHECKOUT" fetch origin main \
     refs/heads/gitops-dev:refs/remotes/origin/gitops-dev
   BOOTSTRAP_OUTPUT="$WORK/stockroom-applications.json"
   ruby scripts/render-stockroom-bootstrap.rb "$APP_CHECKOUT" > "$BOOTSTRAP_OUTPUT"
   cat "$BOOTSTRAP_OUTPUT"
   ```

   Ensure the reviewed definition commit is present (shallow history may omit
   it). Do not use an unmerged revision or invent a SHA. The existing pointer
   still needs its historical chart ancestor and does not need `gitops-dev`.
   The importer reads committed blobs, never dirty files or checkout scripts.
   Branch checks describe the fetched snapshot only; review freshness and
   publisher activity again immediately before applying.
5. Render/review all four branch charts against the actual AKS version and
   compare live diffs, names, selectors, ordered values and immutable images.
   Preserve ClusterIP Services, no ingress/autoscaling/service-account creation,
   disabled Helm test Pods and existing Cosmos Secret references. The importer
   validates envelopes and file existence, not chart behavior or live readiness.
   Inspect existing Applications for unexpected ownership, policies, annotations
   or finalizers; stop rather than blindly overwriting them.
6. With explicit cutover approval, apply the reviewed List using
   `kubectl --context "$AKS_CONTEXT" apply -f "$BOOTSTRAP_OUTPUT"`.
   **This enables reconciliation immediately**, including for existing objects;
   unlike the legacy pointer, it is not an unsynced manual staging step.
   Verify all four live sources actually track `gitops-dev`, the exact policy,
   diffs/health and catalog/inventory/Cosmos/gateway/UI smoke tests.

After this handoff, each successful trusted publication advances `gitops-dev`
and Argo automatically reconciles its charts/images. There is **no recurring
resources-pointer change, Application re-import or manual sync per publication**.
Application-envelope changes still require a separately reviewed definition
commit, pointer update and import. Argo does not watch ACR for new tags.
The branch publisher writes one four-image release set, but the four independent
Applications reconcile independently: sync waves do not order them, deployment
is not an atomic four-service transaction, and mixed versions can occur.
Design releases for compatibility and investigate failed syncs; automatic sync
does not guarantee unlimited retries or application health.

Argo uses Helm only for rendering, not `helm upgrade --atomic --wait` transactions.
Annotation tracking is selected so Argo does not rewrite Helm's instance label
and accidentally break Service selectors when Application and release names differ.
Existing Helm release history is not adopted as an Argo transaction or deleted.
**Never `helm uninstall` an old application release during adoption**: it would
delete live resources. `FailOnSharedResource` detects another Argo owner, not the
existing Helm pipeline, so it is not a two-writer lock. Automatic sync is the
approved target flow; pruning and deletion finalizers remain prohibited by this
import contract. No live cutover is performed here.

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

In automatic mode, prefer a reviewed main revert followed by validated
publication (which rebuilds images). To reuse retained immutable images, follow
the application runbook for a reviewed fast-forward rollback commit restoring
the complete prior `helm/` snapshot/four-image set and recording rollback mode
while retaining the last automatic publication identity in `.gitops-release.json`.
Record the restored four actual image refs and set `blockedThroughSourceSha` to
the freshly fetched current-main SHA. That barrier makes every publisher at or
before that main commit a superseded no-op, including in-flight sources newer
than the last promotion. Only a strictly descendant main source resumes automatic
publication. Preserve full ancestry
and publisher stale-run/CAS safeguards; do not bypass them with an ad-hoc branch
reset, edit only one image or force-push. Argo then reconciles the new branch tip,
without re-importing unchanged Applications. This is not atomic all-service
rollback. Argo's imperative rollback is unavailable with automated sync enabled;
self-heal also undoes ad-hoc live changes. Emergency suspension needs explicit
operator coordination and verified live policies, not a second writer.
Legacy pinned/manual mode still requires a reviewed definition/pointer update,
re-import and manual sync to change its source revision.
Do not silently re-enable the Helm writer while Argo owns reconciliation. A return to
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

The current pointer remains the working legacy manual baseline, not evidence of
automatic readiness. Automatic cutover still requires merged companion code,
disabled/drained direct writers, an initialized and verified deployment branch,
the reviewed definition merge SHA repinned here, and explicit import approval
with live diff/health checks. Existing installation, credentials, admin rotation,
AKS compatibility/capacity and workload ownership must be verified by the operator,
not inferred from repository files. No live settings, branch protections,
credentials, API allowlists or cloud resources are changed by this work.

## References

- [Official chart release and archive digest](https://github.com/argoproj/argo-helm/releases/tag/argo-cd-10.20.2)
- [Pinned chart metadata](https://github.com/argoproj/argo-helm/blob/argo-cd-10.20.2/charts/argo-cd/Chart.yaml)
- [Installation and tested Kubernetes versions](https://argo-cd.readthedocs.io/en/stable/operator-manual/installation/)
- [Release support policy](https://argo-cd.readthedocs.io/en/stable/developer-guide/release-process-and-cadence/)
- [Projects](https://argo-cd.readthedocs.io/en/stable/user-guide/projects/)
- [RBAC and minimum default permissions](https://argo-cd.readthedocs.io/en/stable/operator-manual/rbac/)
- [Admin-only app-of-apps boundary](https://argo-cd.readthedocs.io/en/stable/operator-manual/cluster-bootstrapping/)
- [Helm rendering and adoption](https://argo-cd.readthedocs.io/en/stable/user-guide/helm/)
- [Automatic sync, self-heal, pruning and rollback semantics](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)
- [Sync options and destructive force/replace semantics](https://argo-cd.readthedocs.io/en/stable/user-guide/sync-options/)

# Platform Engineering Learning Resources

Learning resources and infrastructure examples for platform engineering.

## Shared Azure platform

The Azure-only Terraform root is `deployments/platform`, using reusable modules
under `modules/`. It provisions one shared resource group, ACR and a single-region
free-tier Cosmos DB for NoSQL account for the stock-management services.

Use the existing [Terraform PR command workflow](docs/terraform-comments.md) for
all cloud plans and applies, with the shared `platform.tfstate` backend.
The conditional `Terraform merge gate` requires plan then apply for infrastructure
PRs, while documentation-only PRs pass without Azure execution. Exact command
comments receive an `eyes` reaction when processing starts. Binary saved plans
stay in private Azure Blob storage; only safe metadata is published to Actions.
The repository-root Terraform files are legacy examples, not the deployment root.

See [Cosmos DB setup](docs/cosmosdb.md) for the required account name, explicit
public IP allowlist, free-tier quota checks and runtime connection contract.
Non-secret deployment inputs are checked in under
`deployments/platform/environments/`: `dev.json` configures the runner/backend,
and `dev.tfvars.json` supplies resource inputs directly to Terraform. The matching
production files are unconfigured templates. The generic workflow selects dev;
there are no required repository-settings variables.
Future modules add Terraform variables and entries in the variable file, not
module-specific workflow code. See the workflow documentation for the temporary
legacy-field migration needed while this support change reaches `main`.
Follow the [AKS development setup guide](docs/aks-dev.md) for the existing AKS
configuration and GitHub Actions delivery. Application images build on hosted
AMD64 runners; deployment uses a dedicated Azure VM registered only to the private
application repository. Terraform provisions its static API-allowlisted egress
and two narrowly scoped main-ref OIDC identities, not Kubernetes secrets or runner
registration. Required SSH public-key/administrator-IP placeholders deliberately
block planning until filled. Nothing is operational until the user applies the
reviewed infrastructure, bootstraps/registers the runner and configures the app.

## Stop and restart dev between testing sessions

After these workflows are merged into `main`, use this repository's **Actions**
tab. Both workflows are manual; merging does not stop or start anything.

| What you want | Workflow | Required confirmation |
| --- | --- | --- |
| Stop compute to reduce costs | **Suspend Azure dev** | Select `main`, type `suspend dev`, then run |
| Restart for testing | **Resume Azure dev** | Select `main`, type `resume dev`, confirm the shutdown cooldown, then run |

Before suspending, finish infrastructure changes and application releases.
Suspension stops AKS and deallocates the runner VM. Wait for success, then allow
**at least 30 minutes after shutdown completes** before running Resume.

After Resume succeeds, allow Argo CD and workloads to recover. Follow the
[readiness checks](docs/azure-compute-lifecycle.md#resume-and-test), then restart
your frontend port-forward:

```bash
kubectl --context platform-engineering-aks-dev -n stockroom \
  port-forward --address 127.0.0.1 service/frontend 18088:8080
```

Open <http://127.0.0.1:18088>. No bootstrap reimport or manual Argo sync is
normally needed. If your public IP changed, AKS administrator access may need
its existing `/32` allowlist update first.

**Cosmos data, images and cluster configuration are retained, not deleted.
Storage and networking can still incur charges.** Resume verifies Azure compute
power states, not application readiness. The complete
[suspend/resume runbook](docs/azure-compute-lifecycle.md) covers safeguards,
remaining costs and recovery if a workflow only partially completes.

## Argo CD GitOps platform

The [Argo CD README](gitops/argocd/README.md) explains the pinned, private dev
installation, restricted Stockroom project and manual bootstrap pointer. These
resources are deliberately separate from Azure Terraform and its state/workflows.
The application repository owns its four Applications, charts, environment values
and approved image versions. The bootstrap pointer selects the merged automatic
definitions from application PR #8. They track `gitops-dev` with automatic sync,
self-healing and pruning off: application publication updates that branch and,
after cutover, Argo deploys automatically. The runbook covers disabling/draining
direct writers, reviewing the branch and definition merge SHA, and the one-time
import. Applying that output enables automatic reconciliation immediately.
Repository files cannot establish live readiness. This resources change itself
does not install Argo CD, sync workloads or change live delivery settings.

## Security

Do not commit credentials, secrets, Terraform state files, or sensitive variable
files. Use GitHub OIDC for Azure authentication rather than long-lived credentials.

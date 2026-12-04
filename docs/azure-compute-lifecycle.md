# Suspend and resume Azure dev compute

Use the resources repository's **Suspend Azure dev** and **Resume Azure dev**
GitHub Actions workflows to save compute costs between testing sessions.
Both are manual, dev-only workflows. Adding/merging them does not run them.
They must be merged into `main` before use.

This is **stop/start**, not Terraform destroy/apply. AKS stops its control plane
and node VMs while retaining cluster objects, including Argo CD, Applications and
Secrets. The dedicated Actions VM is **deallocated**, not merely powered off.
Cosmos DB and its products/stock records, ACR images, managed disks, public IPs,
networking, identities and Terraform state are retained. The VM's installed
runner/service and registration remain on its OS disk.

**This is not zero cost.** ACR, disks, static public IPs, load balancers, storage
and Cosmos DB usage beyond applicable free-tier allowances can still be billed.
No Cosmos throughput, backup, free-tier or firewall settings are changed.
Do not delete the resource group, ACR, Cosmos account or Terraform backend.

## Prerequisites and safeguards

- The existing platform Azure OIDC identity from
  `deployments/platform/environments/dev.json` must trust the resources
  repository's `main` branch and have AKS read/start/stop and VM
  read/instance-view/start/deallocate permissions on the existing dev resources.
  These workflows reuse it; they do not create credentials or grant roles.
- Targets come from the checked-in `dev.tfvars.json`. Production and arbitrary
  subscription/resource/name inputs are not supported. Missing resources fail;
  resume does not provision replacements.
- Both the original dispatcher and a rerun's triggering actor need current
  repository write access. Runs from non-`main` refs are skipped; stale queued
  main revisions fail before Azure operations.
- Both workflows share the existing `terraform-platform` concurrency group
  (`cancel-in-progress: false`) and refuse any `terraform-platform-lock`,
  including locks on closed PRs. Finish/reconcile that Terraform work first.
  A saved plan is a reservation, even when no Terraform job is running.
- GitHub concurrency keeps only one pending job; a newer request can replace an
  older pending request. This is **not a durable FIFO queue**. Check the actual
  run result, do not queue opposite actions, and dispatch again if superseded.
- No workflow deletes resources, changes node counts, reads Kubernetes Secrets,
  changes network allowlists, rebuilds images, runs Terraform or applies manifests.

These safeguards serialize this repository's workflows, not manual Azure/CLI
operations or other repositories. Avoid concurrent infrastructure work and
stop submitting application releases while suspending/resuming. The current
GitOps image pipeline runs on GitHub-hosted runners and can publish while AKS is
off; Argo CD will deploy the latest `gitops-dev` snapshot after restart. To retain
the exact same application version, do not merge/publish new releases while off.
Do not suspend the dedicated VM if you are using it for an unrelated active job.

## Suspend

1. Finish active infrastructure changes and application releases first.
2. In this repository, open **Actions > Suspend Azure dev > Run workflow**.
   Select `main`, enter **`suspend dev`**, and run it.
3. Wait for success. The workflow stops AKS, verifies `Stopped`, deallocates
   the runner VM and verifies `PowerState/deallocated`.

The workflow inspects both resources before changing either. It does not report
success for a failed CLI command, unhealthy/transitional state or unexpected
final power state. Repeating a completed operation is a verified no-op.

Existing port-forwards will disconnect. Azure recommends allowing 15-30 minutes
after stopping before restarting; use **at least 30 minutes after shutdown
completes**, not after the workflow was dispatched. Resume requires you to
explicitly acknowledge this waiting period; the checkbox is an operator
attestation, not an automatic measurement of shutdown time.

## Resume and test

1. After the shutdown cooldown, open **Actions > Resume Azure dev > Run workflow**.
   Select `main`, enter **`resume dev`**, and check the cooldown confirmation.
2. Wait for success. The workflow starts AKS and the runner VM and verifies both
   Azure power states. Recovery can take several minutes.
3. On your laptop, verify Kubernetes and application readiness before forwarding:

   ```bash
   kubectl --context platform-engineering-aks-dev get nodes
   kubectl --context platform-engineering-aks-dev -n argocd get applications \
     -o custom-columns='NAME:.metadata.name,REVISION:.status.sync.revision,SYNC:.status.sync.status,HEALTH:.status.health.status'
   kubectl --context platform-engineering-aks-dev -n stockroom rollout status deployment/catalog --timeout=300s &&
   kubectl --context platform-engineering-aks-dev -n stockroom rollout status deployment/inventory --timeout=300s &&
   kubectl --context platform-engineering-aks-dev -n stockroom rollout status deployment/stockroom-gateway --timeout=300s &&
   kubectl --context platform-engineering-aks-dev -n stockroom rollout status deployment/frontend --timeout=300s
   ```

   Check nodes are Ready and all four Argo Applications are Synced/Healthy at the
   current `gitops-dev` revision. Azure `Running` alone does not establish this.
   The workflow intentionally does not temporarily expose the Kubernetes API or
   expand RBAC for a hosted-runner smoke check.
4. Restart your port-forward in a terminal:

   ```bash
   kubectl --context platform-engineering-aks-dev -n stockroom \
     port-forward --address 127.0.0.1 service/frontend 18088:8080
   ```

   Open <http://127.0.0.1:18088>. No bootstrap reimport, image edit or manual Argo
   sync should be needed: the existing Argo controllers resume reconciliation.

The public AKS API remains restricted. If your ISP address changed while off,
follow the existing administrator `/32` allowlist process before `kubectl` can
connect. Starting compute does not authorize your new laptop address. The API
server IP can change after restart; use the kubeconfig's DNS endpoint, not a
hard-coded address. If authentication expired, sign in to Azure again.

## Failure and recovery boundaries

If AKS stops/starts but the VM action fails (or a workflow is cancelled), the
resources can be in a **partially completed state**. The run fails, reports the
boundary, and does not undo a successful operation or automatically start
chargeable compute after a failed suspension. Inspect the Actions log and these
read-only Azure commands, wait for transitions to finish, then rerun the same
workflow; completed steps are verified and skipped:

```bash
az aks show --resource-group rg-platform-engineering \
  --name platform-engineering-aks-dev \
  --query '{power:powerState.code,provisioning:provisioningState}'
az vm get-instance-view --resource-group rg-platform-engineering \
  --name platform-engineering-actions-dev \
  --query '{provisioning:provisioningState,statuses:instanceView.statuses}'
```

Starting a stopped cluster depends on regional VM capacity and supported
Kubernetes versions; this cannot guarantee instant recovery. Azure preserves
stopped AKS state for **up to 12 months**, so this is not a long-term backup.
Standalone unmanaged pods are not retained; Stockroom uses Deployments.
Do not run routine Terraform changes against a stopped cluster; resume first.
Deleting resources, losing the runner's registration or losing cluster state
requires the existing provisioning/bootstrap recovery process, not this resume
workflow. Cosmos data is not rolled back.

Reference: [Microsoft AKS stop/start documentation](https://learn.microsoft.com/en-us/azure/aks/start-stop-cluster).

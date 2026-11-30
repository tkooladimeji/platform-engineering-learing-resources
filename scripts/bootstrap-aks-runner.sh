#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "Run as root on the dedicated Ubuntu 24.04 x64 runner VM." >&2
  exit 1
fi
source /etc/os-release
if [[ ${ID} != ubuntu || ${VERSION_ID} != 24.04 || $(uname -m) != x86_64 ]]; then
  echo "Only Ubuntu 24.04 x64 is supported." >&2
  exit 1
fi
if [[ ! ${KUBECTL_VERSION:-} =~ ^v1\.[0-9]+\.[0-9]+$ ]]; then
  echo "Set KUBECTL_VERSION to an exact release within one minor of the AKS server." >&2
  exit 1
fi
if [[ ! ${AZURE_CLI_VERSION:-} =~ ^[0-9][A-Za-z0-9.+:~_-]*$ ]]; then
  echo "Set AZURE_CLI_VERSION to an exact package version from Microsoft's noble repository." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg git jq unzip tar \
  libicu74 libssl3t64 zlib1g libkrb5-3

work=$(mktemp -d)
cleanup() {
  rm -f "$work/microsoft.asc" "$work/kubectl" "$work/kubectl.sha256" \
    "$work/helm.tar.gz" "$work/kubelogin.zip"
  rmdir "$work"
}
trap cleanup EXIT

curl --fail --silent --show-error --location \
  https://packages.microsoft.com/keys/microsoft.asc -o "$work/microsoft.asc"
install -d -m 0755 /etc/apt/keyrings
gpg --batch --yes --dearmor -o /etc/apt/keyrings/microsoft.gpg "$work/microsoft.asc"
chmod 0644 /etc/apt/keyrings/microsoft.gpg
printf '%s\n' \
  'deb [arch=amd64 signed-by=/etc/apt/keyrings/microsoft.gpg] https://packages.microsoft.com/repos/azure-cli/ noble main' \
  > /etc/apt/sources.list.d/azure-cli.list
apt-get update
apt-get install -y "azure-cli=$AZURE_CLI_VERSION"

curl --fail --silent --show-error --location \
  "https://dl.k8s.io/release/$KUBECTL_VERSION/bin/linux/amd64/kubectl" -o "$work/kubectl"
curl --fail --silent --show-error --location \
  "https://dl.k8s.io/release/$KUBECTL_VERSION/bin/linux/amd64/kubectl.sha256" -o "$work/kubectl.sha256"
printf '%s  %s\n' "$(cat "$work/kubectl.sha256")" "$work/kubectl" | sha256sum --check
install -m 0755 "$work/kubectl" /usr/local/bin/kubectl

curl --fail --silent --show-error --location \
  https://get.helm.sh/helm-v3.19.2-linux-amd64.tar.gz -o "$work/helm.tar.gz"
printf '%s  %s\n' \
  2114c9dea2844dce6d0ee2d792a9aae846be8cf53d5b19dc2988b5a0e8fec26e "$work/helm.tar.gz" |
  sha256sum --check
tar -xOzf "$work/helm.tar.gz" linux-amd64/helm > /usr/local/bin/helm
chmod 0755 /usr/local/bin/helm

curl --fail --silent --show-error --location \
  https://github.com/Azure/kubelogin/releases/download/v0.2.22/kubelogin-linux-amd64.zip \
  -o "$work/kubelogin.zip"
printf '%s  %s\n' \
  716cbcb1880bca8f0e976b8917d06fcfe04de2c1e737eaaabbb26e2782330119 "$work/kubelogin.zip" |
  sha256sum --check
unzip -p "$work/kubelogin.zip" bin/linux_amd64/kubelogin > /usr/local/bin/kubelogin
chmod 0755 /usr/local/bin/kubelogin

git --version
az version
kubectl version --client
kubelogin --version
helm version --short

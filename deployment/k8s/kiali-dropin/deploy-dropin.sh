#!/usr/bin/env bash
set -euo pipefail

# Drop-in Kiali installer for an existing Kubernetes cluster with an existing Istio mesh.
# Installs Kiali into `support-tools` (default) WITHOUT modifying `istio-system` and WITHOUT
# requiring Prometheus Operator / ztunnel PodMonitor.
#
# Environment overrides (optional):
#   KIALI_NAMESPACE=support-tools
#   ISTIO_NAMESPACE=istio-system
#   PROMETHEUS_URL=http://prometheus.istio-system.svc.cluster.local:9090
#   GRAFANA_INTERNAL_URL=http://idp-grafana.idp-system.svc.cluster.local:3001
#   GRAFANA_EXTERNAL_URL=http://localhost:3001
#   APPLY_INGRESS_ROUTE=false (default: zero Istio ingress changes; Backstage proxies /kiali directly)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELM_BIN="${HELM_BIN:-$(command -v helm || echo /opt/homebrew/bin/helm)}"
KUBECTL_BIN="${KUBECTL_BIN:-$(command -v kubectl || echo /usr/local/bin/kubectl)}"

KIALI_NAMESPACE="${KIALI_NAMESPACE:-support-tools}"
KIALI_CHART_VERSION="${KIALI_CHART_VERSION:-2.30.0}"
ISTIO_NAMESPACE="${ISTIO_NAMESPACE:-istio-system}"
PROMETHEUS_URL="${PROMETHEUS_URL:-http://prometheus.${ISTIO_NAMESPACE}.svc.cluster.local:9090}"
GRAFANA_INTERNAL_URL="${GRAFANA_INTERNAL_URL:-http://idp-grafana.idp-system.svc.cluster.local:3001}"
GRAFANA_EXTERNAL_URL="${GRAFANA_EXTERNAL_URL:-http://localhost:3001}"
APPLY_INGRESS_ROUTE="${APPLY_INGRESS_ROUTE:-false}"

echo "==> [1/4] Ensuring target namespace '${KIALI_NAMESPACE}' exists (preserving existing labels/policies)..."
if ! "${KUBECTL_BIN}" get namespace "${KIALI_NAMESPACE}" >/dev/null 2>&1; then
  "${KUBECTL_BIN}" create namespace "${KIALI_NAMESPACE}"
fi

echo "==> [2/4] Updating Kiali Helm repository..."
"${HELM_BIN}" repo add kiali https://kiali.org/helm-charts --force-update >/dev/null
"${HELM_BIN}" repo update kiali >/dev/null

echo "==> [3/4] Installing drop-in Kiali Server ${KIALI_CHART_VERSION} in '${KIALI_NAMESPACE}' (Istio control plane: '${ISTIO_NAMESPACE}')..."
"${HELM_BIN}" upgrade --install kiali-server kiali/kiali-server \
  -n "${KIALI_NAMESPACE}" \
  --version "${KIALI_CHART_VERSION}" \
  -f "${SCRIPT_DIR}/values-support-tools.yaml" \
  --set "istio_namespace=${ISTIO_NAMESPACE}" \
  --set "external_services.istio.root_namespace=${ISTIO_NAMESPACE}" \
  --set "external_services.prometheus.url=${PROMETHEUS_URL}" \
  --set "external_services.grafana.internal_url=${GRAFANA_INTERNAL_URL}" \
  --set "external_services.grafana.external_url=${GRAFANA_EXTERNAL_URL}" \
  --wait

if [[ "${APPLY_INGRESS_ROUTE}" == "true" ]]; then
  echo "==> [4/4] Applying istio-ingress framing VirtualService -> kiali.${KIALI_NAMESPACE}.svc.cluster.local:20001..."
  "${KUBECTL_BIN}" apply -f "${SCRIPT_DIR}/kiali-ingress-route.yaml"
else
  echo "==> [4/4] Skipping istio-ingress route (APPLY_INGRESS_ROUTE=false)."
fi

"${KUBECTL_BIN}" -n "${KIALI_NAMESPACE}" rollout status deployment/kiali --timeout=120s
echo "✔ Drop-in Kiali is running in namespace '${KIALI_NAMESPACE}'!"

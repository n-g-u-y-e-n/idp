#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELM_BIN="${HELM_BIN:-$(command -v helm || echo /opt/homebrew/bin/helm)}"
KUBECTL_BIN="${KUBECTL_BIN:-$(command -v kubectl || echo /usr/local/bin/kubectl)}"

ISTIO_VERSION="${ISTIO_VERSION:-1.28.10}"
ISTIO_HELM_REPO="${ISTIO_HELM_REPO:-https://blob.istio.io/istio-release/charts}"

echo "==> [1/6] Ensuring legacy 3-namespace UAT simulation & stub Istio CRDs are cleaned up (preserving idp-system)..."
"${KUBECTL_BIN}" delete namespace payment-uat omni-uat channels-uat integration-uat --ignore-not-found --wait=true
if "${KUBECTL_BIN}" get crd applications.argoproj.io >/dev/null 2>&1; then
  "${KUBECTL_BIN}" -n argocd delete applications.argoproj.io \
    payment-process-api-uat core-payment-system-api-uat napas-qr-adapter-uat \
    mobile-bff-uat customer-profile-process-api-uat t24-ledger-system-api-uat \
    esb-notification-worker-uat --ignore-not-found
fi

for crd in \
  gateways.networking.istio.io \
  virtualservices.networking.istio.io \
  destinationrules.networking.istio.io \
  authorizationpolicies.security.istio.io; do
  if "${KUBECTL_BIN}" get crd "${crd}" >/dev/null 2>&1; then
    has_istio_part="$("${KUBECTL_BIN}" get crd "${crd}" -o jsonpath='{.metadata.labels.app\.kubernetes\.io/part-of}' 2>/dev/null || true)"
    if [[ "${has_istio_part}" != "istio" ]]; then
      echo "    Removing legacy stub CRD ${crd}..."
      "${KUBECTL_BIN}" delete crd "${crd}" --ignore-not-found
    fi
  fi
done

echo "==> [2/6] Ensuring Kubernetes Gateway API Standard CRDs are installed (for Istio Ambient Waypoints)..."
"${KUBECTL_BIN}" apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/v1.2.1/standard-install.yaml

echo "==> [3/6] Creating istio-system & istio-ingress namespaces and updating Istio Helm repo..."
"${KUBECTL_BIN}" create namespace istio-system --dry-run=client -o yaml | "${KUBECTL_BIN}" apply -f -
"${KUBECTL_BIN}" label namespace istio-system idp.internal/enterprise-layer=mesh-control-plane --overwrite

"${KUBECTL_BIN}" create namespace istio-ingress --dry-run=client -o yaml | "${KUBECTL_BIN}" apply -f -
"${KUBECTL_BIN}" label namespace istio-ingress \
  idp.internal/environment=uat \
  idp.internal/enterprise-layer=edge \
  idp.internal/mesh-mode=ingress-gateway \
  --overwrite

"${HELM_BIN}" repo add istio "${ISTIO_HELM_REPO}" --force-update >/dev/null
"${HELM_BIN}" repo update istio >/dev/null

echo "==> [4/6] Installing Hybrid Istio ${ISTIO_VERSION} Mesh via Helm (base, istiod, cni, ztunnel, ingressgateway)..."
"${HELM_BIN}" upgrade --install istio-base istio/base \
  -n istio-system --version "${ISTIO_VERSION}" --wait

"${HELM_BIN}" upgrade --install istiod istio/istiod \
  -n istio-system --version "${ISTIO_VERSION}" \
  --set profile=ambient \
  --set global.platform=k3s \
  --set meshConfig.accessLogFile=/dev/stdout \
  --set-string 'meshConfig.defaultConfig.proxyMetadata.ISTIO_META_DNS_CAPTURE=true' \
  --set pilot.env.PILOT_ENABLE_IP_AUTOALLOCATE=true \
  --set pilot.env.PILOT_ENABLE_AMBIENT=true \
  --set pilot.autoscaleEnabled=false \
  --set pilot.replicaCount=1 \
  --set pilot.resources.requests.cpu=50m \
  --set pilot.resources.requests.memory=192Mi \
  --set pilot.resources.limits.cpu=500m \
  --set pilot.resources.limits.memory=768Mi \
  --set global.proxy.resources.requests.cpu=15m \
  --set global.proxy.resources.requests.memory=48Mi \
  --set global.proxy.resources.limits.cpu=300m \
  --set global.proxy.resources.limits.memory=256Mi \
  --wait

"${HELM_BIN}" upgrade --install istio-cni istio/cni \
  -n istio-system --version "${ISTIO_VERSION}" \
  --set profile=ambient \
  --set global.platform=k3s \
  --set cni.resources.requests.cpu=25m \
  --set cni.resources.requests.memory=64Mi \
  --set cni.resources.limits.cpu=300m \
  --set cni.resources.limits.memory=256Mi \
  --wait

"${HELM_BIN}" upgrade --install ztunnel istio/ztunnel \
  -n istio-system --version "${ISTIO_VERSION}" \
  --set profile=ambient \
  --set global.platform=k3s \
  --set resources.requests.cpu=25m \
  --set resources.requests.memory=64Mi \
  --set resources.limits.cpu=300m \
  --set resources.limits.memory=256Mi \
  --wait

"${HELM_BIN}" upgrade --install istio-ingressgateway istio/gateway \
  -n istio-ingress --version "${ISTIO_VERSION}" \
  --set name=istio-ingressgateway \
  --set autoscaling.enabled=false \
  --set replicaCount=1 \
  --set labels.app=istio-ingress \
  --set labels.istio=ingressgateway \
  --set 'labels.istio\.io/dataplane-mode=none' \
  --set service.type=LoadBalancer \
  --set service.ports[0].name=status-port \
  --set service.ports[0].port=15021 \
  --set service.ports[0].targetPort=15021 \
  --set service.ports[0].protocol=TCP \
  --set service.ports[1].name=http2 \
  --set service.ports[1].port=8080 \
  --set service.ports[1].targetPort=8080 \
  --set service.ports[1].protocol=TCP \
  --set service.ports[2].name=https \
  --set service.ports[2].port=8443 \
  --set service.ports[2].targetPort=8443 \
  --set service.ports[2].protocol=TCP \
  --set service.ports[3].name=http-kiali \
  --set service.ports[3].port=20001 \
  --set service.ports[3].targetPort=20001 \
  --set service.ports[3].protocol=TCP \
  --set resources.requests.cpu=25m \
  --set resources.requests.memory=64Mi \
  --set resources.limits.cpu=400m \
  --set resources.limits.memory=256Mi \
  --wait

echo "==> [5/6] Deploying Standalone Prometheus (NO ztunnel PodMonitor / ztunnel explicitly dropped)..."
"${KUBECTL_BIN}" apply -f "${SCRIPT_DIR}/prometheus-no-ztunnel.yaml"
"${KUBECTL_BIN}" -n istio-system rollout status deployment/prometheus --timeout=180s

echo "==> [6/6] Applying istio-ingress Edge Routes & Deploying Drop-in Kiali Server into 'support-tools'..."
"${KUBECTL_BIN}" apply -f "${SCRIPT_DIR}/edge-gateway-routes.yaml"
"${SCRIPT_DIR}/../kiali-dropin/deploy-dropin.sh"

echo "✔ Istio ${ISTIO_VERSION} Hybrid Mesh, Prometheus (L7-only, no ztunnel PodMonitor), and Drop-in Kiali (support-tools) are online!"

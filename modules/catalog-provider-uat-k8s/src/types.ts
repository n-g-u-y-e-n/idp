export interface UatDeploymentSnapshot {
  name: string;
  namespace: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  image: string;
  replicas: number;
  readyReplicas: number;
  hasReadinessProbe: boolean;
  hasResourceLimits: boolean;
  envConfigMapRefs: string[];
}

export interface UatServiceSnapshot {
  name: string;
  namespace: string;
  selector: Record<string, string>;
  ports: number[];
}

export interface UatConfigMapSnapshot {
  name: string;
  namespace: string;
  data: Record<string, string>;
}

export interface UatArgoCdAppSnapshot {
  name: string;
  namespace: string;
  destinationNamespace: string;
  repoUrl: string;
  targetRevision: string;
  path: string;
  syncStatus: string;
  healthStatus: string;
  project?: string;
}

export interface UatIstioVirtualServiceSnapshot {
  name: string;
  namespace: string;
  hosts: string[];
  destinationHosts: string[];
}

export interface UatIstioServiceEntrySnapshot {
  name: string;
  namespace: string;
  hosts: string[];
}

export interface UatIstioPolicySnapshot {
  kind: 'AuthorizationPolicy' | 'RequestAuthentication' | 'PeerAuthentication';
  name: string;
  namespace: string;
  selectorLabels?: Record<string, string>;
}

export interface UatClusterSnapshot {
  clusterName: string;
  collectedAt: string;
  deployments: UatDeploymentSnapshot[];
  services: UatServiceSnapshot[];
  configMaps: UatConfigMapSnapshot[];
  argoApplications: UatArgoCdAppSnapshot[];
  virtualServices: UatIstioVirtualServiceSnapshot[];
  serviceEntries: UatIstioServiceEntrySnapshot[];
  istioPolicies: UatIstioPolicySnapshot[];
}

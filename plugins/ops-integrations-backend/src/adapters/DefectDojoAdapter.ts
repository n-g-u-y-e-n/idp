import {
  AdapterHealthStatus,
  AdapterMode,
  IntegrationAdapter,
  ResilientExecutor,
} from '@internal/integration-core';
import { DefectDojoFinding, DefectDojoSummary } from '../types';

export interface DefectDojoAdapterOptions {
  mode: AdapterMode;
  baseUrl?: string;
  apiToken?: string;
}

const FIXTURE_FINDINGS: DefectDojoFinding[] = [
  {
    id: 4101,
    title: 'Spring Framework CVE-2025-22235 transitive dependency',
    product: 'payment-process-api',
    severity: 'High',
    cve: 'CVE-2025-22235',
    status: 'Active',
    ageDays: 9,
    overdue: false,
  },
  {
    id: 4102,
    title: 'Missing Content-Security-Policy header on actuator endpoint',
    product: 'current-account',
    severity: 'Medium',
    status: 'Verified',
    ageDays: 18,
    overdue: true,
  },
  {
    id: 4103,
    title: 'Outdated Jackson databind minor version',
    product: 't24-adapter',
    severity: 'Low',
    status: 'Active',
    ageDays: 4,
    overdue: false,
  },
];

export class DefectDojoAdapter implements IntegrationAdapter {
  readonly name = 'defectdojo';
  readonly mode: AdapterMode;
  private readonly executor: ResilientExecutor;

  constructor(private readonly options: DefectDojoAdapterOptions) {
    this.mode = options.mode;
    this.executor = new ResilientExecutor({
      upstream: 'defectdojo',
      timeoutMs: 5_000,
      maxRetries: 1,
    });
  }

  async healthCheck(): Promise<AdapterHealthStatus> {
    const start = Date.now();
    if (this.mode === 'fixture') {
      return {
        adapter: this.name,
        mode: this.mode,
        ok: true,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    }
    if (!this.options.baseUrl || !this.options.apiToken) {
      return {
        adapter: this.name,
        mode: this.mode,
        ok: false,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
        message: 'DefectDojo URL or API token not configured',
      };
    }
    try {
      await this.executor.executeRead(async signal => {
        const res = await fetch(
          `${this.options.baseUrl!.replace(/\/+$/, '')}/api/v2/products/?limit=1`,
          {
            headers: { Authorization: `Token ${this.options.apiToken}` },
            signal,
          },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      });
      return {
        adapter: this.name,
        mode: this.mode,
        ok: true,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        adapter: this.name,
        mode: this.mode,
        ok: false,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getFindings(product?: string): Promise<DefectDojoSummary> {
    let findings: DefectDojoFinding[];

    if (this.mode === 'fixture' || !this.options.baseUrl || !this.options.apiToken) {
      findings = product
        ? FIXTURE_FINDINGS.filter(
            f => f.product.toLowerCase() === product.toLowerCase(),
          )
        : FIXTURE_FINDINGS;
    } else {
      findings = await this.executor.executeRead(async signal => {
        const url = new URL(
          `${this.options.baseUrl!.replace(/\/+$/, '')}/api/v2/findings/`,
        );
        url.searchParams.set('active', 'true');
        url.searchParams.set('duplicate', 'false');
        url.searchParams.set('limit', '50');
        if (product) {
          url.searchParams.set('test__engagement__product__name', product);
        }
        const res = await fetch(url.toString(), {
          headers: { Authorization: `Token ${this.options.apiToken}` },
          signal,
        });
        if (!res.ok) {
          throw new Error(`DefectDojo API failed with HTTP ${res.status}`);
        }
        const body = (await res.json()) as {
          results?: Array<Record<string, any>>;
        };
        return (body.results ?? []).map(row => ({
          id: Number(row.id),
          title: String(row.title ?? 'Untitled finding'),
          product: product ?? String(row.related_fields?.test?.engagement?.product?.name ?? 'unmapped'),
          severity: (row.severity ?? 'Medium') as DefectDojoFinding['severity'],
          cve: row.cve ? String(row.cve) : undefined,
          status: row.verified ? 'Verified' : 'Active',
          ageDays: Number(row.age ?? 0),
          overdue: Boolean(row.sla_expiration_date && new Date(row.sla_expiration_date) < new Date()),
          url: `${this.options.baseUrl!.replace(/\/+$/, '')}/finding/${row.id}`,
        }));
      });
    }

    const counts = { critical: 0, high: 0, medium: 0, low: 0 };
    let overdueCount = 0;
    for (const f of findings) {
      if (f.severity === 'Critical') counts.critical += 1;
      else if (f.severity === 'High') counts.high += 1;
      else if (f.severity === 'Medium') counts.medium += 1;
      else if (f.severity === 'Low') counts.low += 1;
      if (f.overdue) overdueCount += 1;
    }

    return { product, counts, overdueCount, findings };
  }
}

import type { Knex } from 'knex';

export interface WorkloadClaimRecord {
  workloadName: string;
  owner: string;
  system?: string;
  domain?: string;
  architectureLayer?: string;
  criticality?: string;
  dataClassification?: string;
  claimedBy: string;
  claimedAt: string;
}

const TABLE_NAME = 'catalog_claims';

export class CatalogClaimsStore {
  private initialized = false;

  constructor(private readonly db: Knex) {}

  private async ensureTable(): Promise<void> {
    if (this.initialized) {
      return;
    }
    const exists = await this.db.schema.hasTable(TABLE_NAME);
    if (!exists) {
      await this.db.schema.createTable(TABLE_NAME, table => {
        table.string('workload_name', 128).primary();
        table.string('owner', 256).notNullable();
        table.string('system', 256).nullable();
        table.string('domain', 256).nullable();
        table.string('architecture_layer', 64).nullable();
        table.string('criticality', 32).nullable();
        table.string('data_classification', 64).nullable();
        table.string('claimed_by', 256).notNullable();
        table.timestamp('claimed_at').notNullable();
      });
    }
    this.initialized = true;
  }

  async listClaims(): Promise<WorkloadClaimRecord[]> {
    await this.ensureTable();
    const rows = await this.db(TABLE_NAME).select('*').orderBy('workload_name');
    return rows.map(row => ({
      workloadName: row.workload_name,
      owner: row.owner,
      system: row.system ?? undefined,
      domain: row.domain ?? undefined,
      architectureLayer: row.architecture_layer ?? undefined,
      criticality: row.criticality ?? undefined,
      dataClassification: row.data_classification ?? undefined,
      claimedBy: row.claimed_by,
      claimedAt:
        row.claimed_at instanceof Date
          ? row.claimed_at.toISOString()
          : String(row.claimed_at),
    }));
  }

  async upsertClaim(claim: WorkloadClaimRecord): Promise<WorkloadClaimRecord> {
    await this.ensureTable();
    const key = claim.workloadName.trim().toLowerCase();
    const payload = {
      workload_name: key,
      owner: claim.owner,
      system: claim.system ?? null,
      domain: claim.domain ?? null,
      architecture_layer: claim.architectureLayer ?? null,
      criticality: claim.criticality ?? null,
      data_classification: claim.dataClassification ?? null,
      claimed_by: claim.claimedBy,
      claimed_at: new Date(claim.claimedAt),
    };

    const existing = await this.db(TABLE_NAME)
      .where({ workload_name: key })
      .first();
    if (existing) {
      await this.db(TABLE_NAME).where({ workload_name: key }).update(payload);
    } else {
      await this.db(TABLE_NAME).insert(payload);
    }

    return {
      ...claim,
      workloadName: key,
    };
  }

  async deleteClaim(workloadName: string): Promise<void> {
    await this.ensureTable();
    await this.db(TABLE_NAME)
      .where({ workload_name: workloadName.trim().toLowerCase() })
      .delete();
  }
}

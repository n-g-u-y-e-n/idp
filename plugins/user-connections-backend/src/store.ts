import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { ConnectionStatus } from '@internal/shared-types';

export type ConnectionProviderId = 'gitlab' | 'jira' | 'argocd' | 'jenkins';

export interface StoredConnectionRow {
  user_entity_ref: string;
  provider: ConnectionProviderId;
  base_url: string | null;
  username: string | null;
  encrypted_token: string;
  token_hint: string;
  status: ConnectionStatus;
  last_error: string | null;
  last_verified_at: Date | string | null;
  updated_at: Date | string;
}

export interface UserConnectionSummary {
  provider: ConnectionProviderId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  requiresUsername: boolean;
  configured: boolean;
  status: ConnectionStatus;
  baseUrl: string;
  username?: string;
  maskedToken?: string;
  lastError?: string;
  lastVerifiedAt?: string;
  updatedAt?: string;
}

export interface DecryptedUserConnection {
  provider: ConnectionProviderId;
  baseUrl: string;
  username?: string;
  token: string;
  status: ConnectionStatus;
}

const TABLE_NAME = 'user_connections';

export function maskSecretToken(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 6) {
    return '••••••';
  }
  const prefix = trimmed.slice(0, Math.min(4, trimmed.length - 4));
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••${suffix}`;
}

export class TokenCipher {
  private readonly key: Buffer;

  constructor(secretMaterial: string) {
    this.key = crypto.scryptSync(
      secretMaterial,
      'idp-user-connections-v1',
      32,
    );
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 3) {
      throw new Error('Malformed encrypted credential payload');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  }
}

export class UserConnectionsStore {
  private initialized = false;

  constructor(
    private readonly db: Knex,
    private readonly cipher: TokenCipher,
  ) {}

  private async ensureTable(): Promise<void> {
    if (this.initialized) {
      return;
    }
    const exists = await this.db.schema.hasTable(TABLE_NAME);
    if (!exists) {
      await this.db.schema.createTable(TABLE_NAME, table => {
        table.string('user_entity_ref', 256).notNullable();
        table.string('provider', 64).notNullable();
        table.string('base_url', 512).nullable();
        table.string('username', 256).nullable();
        table.text('encrypted_token').notNullable();
        table.string('token_hint', 64).notNullable();
        table.string('status', 64).notNullable();
        table.text('last_error').nullable();
        table.timestamp('last_verified_at').nullable();
        table.timestamp('updated_at').notNullable();
        table.primary(['user_entity_ref', 'provider']);
      });
    }
    this.initialized = true;
  }

  async listForUser(userEntityRef: string): Promise<StoredConnectionRow[]> {
    await this.ensureTable();
    return this.db<StoredConnectionRow>(TABLE_NAME)
      .where({ user_entity_ref: userEntityRef.toLowerCase() })
      .select('*');
  }

  async getDecrypted(
    userEntityRef: string,
    provider: ConnectionProviderId,
    defaultBaseUrl: string,
  ): Promise<DecryptedUserConnection | null> {
    await this.ensureTable();
    const row = await this.db<StoredConnectionRow>(TABLE_NAME)
      .where({
        user_entity_ref: userEntityRef.toLowerCase(),
        provider,
      })
      .first();
    if (!row) {
      return null;
    }
    return {
      provider,
      baseUrl: row.base_url || defaultBaseUrl,
      username: row.username ?? undefined,
      token: this.cipher.decrypt(row.encrypted_token),
      status: row.status,
    };
  }

  async upsert(params: {
    userEntityRef: string;
    provider: ConnectionProviderId;
    baseUrl?: string;
    username?: string;
    token: string;
    status?: ConnectionStatus;
    lastError?: string | null;
    lastVerifiedAt?: Date | null;
  }): Promise<StoredConnectionRow> {
    await this.ensureTable();
    const userKey = params.userEntityRef.toLowerCase();
    const now = new Date();
    const record: StoredConnectionRow = {
      user_entity_ref: userKey,
      provider: params.provider,
      base_url: params.baseUrl?.trim() || null,
      username: params.username?.trim() || null,
      encrypted_token: this.cipher.encrypt(params.token.trim()),
      token_hint: maskSecretToken(params.token),
      status: params.status ?? 'CONNECTED',
      last_error: params.lastError ?? null,
      last_verified_at: params.lastVerifiedAt ?? null,
      updated_at: now,
    };

    const existing = await this.db(TABLE_NAME)
      .where({ user_entity_ref: userKey, provider: params.provider })
      .first();
    if (existing) {
      await this.db(TABLE_NAME)
        .where({ user_entity_ref: userKey, provider: params.provider })
        .update(record);
    } else {
      await this.db(TABLE_NAME).insert(record);
    }
    return record;
  }

  async updateStatus(params: {
    userEntityRef: string;
    provider: ConnectionProviderId;
    status: ConnectionStatus;
    lastError?: string | null;
  }): Promise<void> {
    await this.ensureTable();
    await this.db(TABLE_NAME)
      .where({
        user_entity_ref: params.userEntityRef.toLowerCase(),
        provider: params.provider,
      })
      .update({
        status: params.status,
        last_error: params.lastError ?? null,
        last_verified_at: new Date(),
        updated_at: new Date(),
      });
  }

  async delete(
    userEntityRef: string,
    provider: ConnectionProviderId,
  ): Promise<void> {
    await this.ensureTable();
    await this.db(TABLE_NAME)
      .where({
        user_entity_ref: userEntityRef.toLowerCase(),
        provider,
      })
      .delete();
  }
}

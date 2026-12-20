/**
 * Initial schema for Stage 1 Observed Lineage & Provenance Store.
 * Runs in the isolated `lineage` database schema via Backstage coreServices.database.
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('observed_nodes', table => {
    table.string('entity_ref', 255).primary();
    table.string('kind', 64).notNullable();
    table.string('type', 64).notNullable();
    table.string('name', 128).notNullable();
    table.string('title', 255).nullable();
    table.string('gitlab_group', 128).nullable();
    table.string('provenance', 32).notNullable().defaultTo('observed');
    table.boolean('excluded').notNullable().defaultTo(false);
    table.text('metadata_json').notNullable().defaultTo('{}');
    table.timestamp('first_seen_at').notNullable();
    table.timestamp('last_seen_at').notNullable();
    table.boolean('active').notNullable().defaultTo(true);

    table.index(['kind', 'type'], 'idx_observed_nodes_kind_type');
    table.index(['gitlab_group'], 'idx_observed_nodes_group');
  });

  await knex.schema.createTable('observed_edges', table => {
    table.string('edge_key', 512).primary();
    table.string('source_entity_ref', 255).notNullable();
    table.string('target_entity_ref', 255).notNullable();
    table.string('relation_type', 64).notNullable();
    table.string('provenance', 32).notNullable().defaultTo('observed');
    table.string('confidence', 16).notNullable().defaultTo('medium');
    table.text('sources_json').notNullable().defaultTo('[]');
    table.text('evidence_json').notNullable().defaultTo('[]');
    table.timestamp('first_seen_at').notNullable();
    table.timestamp('last_seen_at').notNullable();
    table.boolean('active').notNullable().defaultTo(true);

    table.index(['source_entity_ref'], 'idx_observed_edges_source');
    table.index(['target_entity_ref'], 'idx_observed_edges_target');
    table.index(['relation_type', 'confidence'], 'idx_observed_edges_rel_conf');
  });

  await knex.schema.createTable('observed_ingestion_runs', table => {
    table.string('run_id', 64).primary();
    table.string('provider_name', 128).notNullable();
    table.timestamp('started_at').notNullable();
    table.timestamp('finished_at').nullable();
    table.string('status', 32).notNullable();
    table.integer('nodes_upserted').notNullable().defaultTo(0);
    table.integer('edges_upserted').notNullable().defaultTo(0);
    table.text('error_summary').nullable();

    table.index(['provider_name', 'started_at'], 'idx_ingestion_runs_provider');
  });
};

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('observed_ingestion_runs');
  await knex.schema.dropTableIfExists('observed_edges');
  await knex.schema.dropTableIfExists('observed_nodes');
};

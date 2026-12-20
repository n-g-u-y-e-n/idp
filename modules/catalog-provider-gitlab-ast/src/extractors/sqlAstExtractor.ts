import { Parser } from 'node-sql-parser';
import { XMLParser } from 'fast-xml-parser';

export interface ExtractedSqlAccess {
  objectName: string;
  objectType: 'db-table' | 'db-view' | 'db-procedure';
  operation: 'readsFrom' | 'writesTo';
  engine: 'oracle' | 'postgresql' | 'unknown';
  extractor: 'sql-ast' | 'plsql-call' | 'mybatis-xml';
  detail: string;
  filePath: string;
}

const sqlParser = new Parser();

function normalizeTableIdentifier(raw: string): string {
  return raw
    .replace(/["`[\]]/g, '')
    .trim()
    .replace(/^null\./i, '');
}

function classifyObjectType(name: string): 'db-table' | 'db-view' {
  const upper = name.toUpperCase();
  if (upper.includes('OCBV_') || upper.startsWith('V_') || upper.endsWith('_VIEW')) {
    return 'db-view';
  }
  return 'db-table';
}

/**
 * Extracts directional DB table/view/procedure accesses from raw SQL strings using
 * node-sql-parser AST (with Oracle/PostgreSQL PL-SQL stored-procedure recognition).
 */
export function extractSqlLineage(
  rawSql: string,
  filePath: string,
  engine: 'oracle' | 'postgresql' | 'unknown' = 'unknown',
  extractorOverride?: 'sql-ast' | 'mybatis-xml',
): ExtractedSqlAccess[] {
  const results: ExtractedSqlAccess[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: ExtractedSqlAccess) => {
    const key = `${item.operation}|${item.objectType}|${item.objectName.toUpperCase()}`;
    if (!seen.has(key) && item.objectName && !item.objectName.startsWith('$')) {
      seen.add(key);
      results.push(item);
    }
  };

  // Strip SQL comments and normalize MyBatis/Spring bind params (`#{id}`, `:id`) for clean AST parsing
  const cleaned = rawSql
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/#\{[^}]+\}/g, "'param'")
    .replace(/\$\{[^}]+\}/g, 'param_placeholder')
    .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, "'$1'")
    .trim();

  if (!cleaned) {
    return [];
  }

  // 1. Oracle / Postgres stored procedure calls: {call SCHEMA.PKG.PROC(...)}, CALL PROC(...), BEGIN PKG.PROC(...); END;
  const procRegex =
    /(?:\{\s*call|\bcall\b|\bexec(?:ute)?\b|\bbegin\s+)[\s]+([a-zA-Z_][a-zA-Z0-9_$#]*(?:\.[a-zA-Z_][a-zA-Z0-9_$#]*){0,2})\s*\(/gi;
  let procMatch: RegExpExecArray | null;
  while ((procMatch = procRegex.exec(cleaned)) !== null) {
    const procName = normalizeTableIdentifier(procMatch[1]);
    const isWriteProc = /(insert|update|delete|save|create|upsert|write|post|debit|credit|revert)/i.test(
      procName,
    );
    pushUnique({
      objectName: procName,
      objectType: 'db-procedure',
      operation: isWriteProc ? 'writesTo' : 'readsFrom',
      engine,
      extractor: 'plsql-call',
      detail: `Stored procedure call ${procName}`,
      filePath,
    });
  }

  // 2. AST table-list extraction via node-sql-parser
  const dialect = engine === 'postgresql' ? 'PostgresQL' : 'MySQL';
  const statements = cleaned
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 5 && !/^(begin|declare|end|\{?\s*call)\b/i.test(s));

  for (const stmt of statements) {
    let parsedViaAst = false;
    try {
      const tableList = sqlParser.tableList(stmt, { database: dialect });
      for (const entry of tableList) {
        // node-sql-parser format: "<op>::<schema|null>::<table>"
        const [op, schema, table] = entry.split('::');
        if (!table || table === 'dual' || table === 'DUAL') {
          continue;
        }
        const fullName =
          schema && schema !== 'null'
            ? normalizeTableIdentifier(`${schema}.${table}`)
            : normalizeTableIdentifier(table);
        const upperOp = op.toUpperCase();
        const operation: 'readsFrom' | 'writesTo' =
          upperOp === 'SELECT' ? 'readsFrom' : 'writesTo';
        pushUnique({
          objectName: fullName,
          objectType: classifyObjectType(fullName),
          operation,
          engine,
          extractor: extractorOverride ?? 'sql-ast',
          detail: `${upperOp} ${fullName}`,
          filePath,
        });
        parsedViaAst = true;
      }
    } catch {
      // Fallback for Oracle-specific SQL (MERGE INTO, ROWNUM, etc.) that non-Oracle grammar rejects
    }

    if (!parsedViaAst) {
      // Oracle MERGE INTO / INSERT INTO / UPDATE / DELETE FROM / SELECT ... FROM
      const writeRegex =
        /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\s+([a-zA-Z_][a-zA-Z0-9_$#]*(?:\.[a-zA-Z_][a-zA-Z0-9_$#]*)?)/gi;
      let m: RegExpExecArray | null;
      while ((m = writeRegex.exec(stmt)) !== null) {
        const tbl = normalizeTableIdentifier(m[1]);
        if (tbl.toUpperCase() !== 'DUAL') {
          pushUnique({
            objectName: tbl,
            objectType: classifyObjectType(tbl),
            operation: 'writesTo',
            engine,
            extractor: extractorOverride ?? 'sql-ast',
            detail: `Write SQL targeting ${tbl}`,
            filePath,
          });
        }
      }

      const readRegex =
        /\b(?:FROM|JOIN)\s+([a-zA-Z_][a-zA-Z0-9_$#]*(?:\.[a-zA-Z_][a-zA-Z0-9_$#]*)?)/gi;
      while ((m = readRegex.exec(stmt)) !== null) {
        const tbl = normalizeTableIdentifier(m[1]);
        if (
          tbl.toUpperCase() !== 'DUAL' &&
          !/^(SELECT|WHERE|SET|VALUES|INNER|LEFT|RIGHT|OUTER|ON)$/i.test(tbl)
        ) {
          pushUnique({
            objectName: tbl,
            objectType: classifyObjectType(tbl),
            operation: 'readsFrom',
            engine,
            extractor: extractorOverride ?? 'sql-ast',
            detail: `Read SQL targeting ${tbl}`,
            filePath,
          });
        }
      }
    }
  }

  return results;
}

/**
 * Extracts directional SQL accesses from MyBatis XML mapper files.
 */
export function extractMyBatisXmlLineage(
  xmlContent: string,
  filePath: string,
  engine: 'oracle' | 'postgresql' | 'unknown' = 'unknown',
): ExtractedSqlAccess[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    textNodeName: '#text',
    preserveOrder: false,
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(xmlContent) as Record<string, unknown>;
  } catch {
    return [];
  }

  const mapper = parsed.mapper as Record<string, unknown> | undefined;
  if (!mapper || typeof mapper !== 'object') {
    return [];
  }

  const results: ExtractedSqlAccess[] = [];
  const tags = ['select', 'insert', 'update', 'delete'];

  const flattenText = (node: unknown): string => {
    if (typeof node === 'string') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(flattenText).join(' ');
    }
    if (node && typeof node === 'object') {
      return Object.entries(node as Record<string, unknown>)
        .filter(([k]) => !k.startsWith('@_'))
        .map(([, v]) => flattenText(v))
        .join(' ');
    }
    return '';
  };

  for (const tag of tags) {
    const rawEntries = mapper[tag];
    if (!rawEntries) {
      continue;
    }
    const entries = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
    for (const entry of entries) {
      const sql = flattenText(entry);
      results.push(
        ...extractSqlLineage(sql, filePath, engine, 'mybatis-xml'),
      );
    }
  }

  return results;
}

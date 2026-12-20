import { resolveSpringPlaceholder } from './springConfigExtractor';
import { ExtractedSqlAccess, extractSqlLineage } from './sqlAstExtractor';

export interface JavaKafkaAccess {
  topic: string;
  direction: 'producesTo' | 'consumesFrom';
  confidence: 'high' | 'medium';
  detail: string;
  filePath: string;
  line?: number;
}

export interface JavaHttpAccess {
  target: string;
  isUrl: boolean;
  detail: string;
  filePath: string;
  line?: number;
}

export interface JavaAstExtractionResult {
  kafka: JavaKafkaAccess[];
  sql: ExtractedSqlAccess[];
  http: JavaHttpAccess[];
}

type TokenKind = 'IDENT' | 'STRING' | 'SYMBOL';

interface JavaToken {
  kind: TokenKind;
  value: string;
  line: number;
}

/**
 * Fault-tolerant Java 21 Lexer.
 * Accurately discards // and /* ... *\/ comments, parses standard string literals & Java 15+ text blocks ("""),
 * and tracks exact 1-based line numbers for provenance evidence.
 */
function tokenizeJava(source: string): JavaToken[] {
  const tokens: JavaToken[] = [];
  const len = source.length;
  let i = 0;
  let line = 1;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Newlines
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Multi-line comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') {
          line += 1;
        }
        i += 1;
      }
      i += 2;
      continue;
    }

    // Java 15+ text block """..."""
    if (ch === '"' && next === '"' && source[i + 2] === '"') {
      const startLine = line;
      i += 3;
      let val = '';
      while (
        i < len &&
        !(source[i] === '"' && source[i + 1] === '"' && source[i + 2] === '"')
      ) {
        if (source[i] === '\n') {
          line += 1;
        }
        val += source[i];
        i += 1;
      }
      i += 3;
      tokens.push({ kind: 'STRING', value: val.trim(), line: startLine });
      continue;
    }

    // Regular string literal "..."
    if (ch === '"') {
      const startLine = line;
      i += 1;
      let val = '';
      while (i < len && source[i] !== '"') {
        if (source[i] === '\\' && i + 1 < len) {
          const esc = source[i + 1];
          if (esc === 'n') val += '\n';
          else if (esc === 't') val += '\t';
          else val += esc;
          i += 2;
          continue;
        }
        if (source[i] === '\n') {
          line += 1;
        }
        val += source[i];
        i += 1;
      }
      i += 1;
      tokens.push({ kind: 'STRING', value: val, line: startLine });
      continue;
    }

    // Character literal '...'
    if (ch === "'") {
      i += 1;
      while (i < len && source[i] !== "'") {
        if (source[i] === '\\') i += 2;
        else i += 1;
      }
      i += 1;
      continue;
    }

    // Identifier
    if (/[a-zA-Z_$]/.test(ch)) {
      const startLine = line;
      let val = '';
      while (i < len && /[a-zA-Z0-9_$]/.test(source[i])) {
        val += source[i];
        i += 1;
      }
      tokens.push({ kind: 'IDENT', value: val, line: startLine });
      continue;
    }

    // Symbols
    tokens.push({ kind: 'SYMBOL', value: ch, line });
    i += 1;
  }

  return tokens;
}

function collectBalancedGroup(
  tokens: JavaToken[],
  openIdx: number,
  openSym: string,
  closeSym: string,
): { inner: JavaToken[]; endIdx: number } {
  let depth = 0;
  const inner: JavaToken[] = [];
  for (let i = openIdx; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'SYMBOL' && tok.value === openSym) {
      depth += 1;
      if (depth > 1) {
        inner.push(tok);
      }
    } else if (tok.kind === 'SYMBOL' && tok.value === closeSym) {
      depth -= 1;
      if (depth === 0) {
        return { inner, endIdx: i };
      }
      inner.push(tok);
    } else if (depth >= 1) {
      inner.push(tok);
    }
  }
  return { inner, endIdx: tokens.length - 1 };
}

function splitTopLevelCommas(tokens: JavaToken[]): JavaToken[][] {
  const args: JavaToken[][] = [];
  let current: JavaToken[] = [];
  let parenDepth = 0;
  let braceDepth = 0;
  for (const tok of tokens) {
    if (tok.kind === 'SYMBOL') {
      if (tok.value === '(') parenDepth += 1;
      else if (tok.value === ')') parenDepth -= 1;
      else if (tok.value === '{') braceDepth += 1;
      else if (tok.value === '}') braceDepth -= 1;
      else if (tok.value === ',' && parenDepth === 0 && braceDepth === 0) {
        if (current.length > 0) {
          args.push(current);
          current = [];
        }
        continue;
      }
    }
    current.push(tok);
  }
  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

/**
 * Pure-TypeScript Java 21 Lexer & Structural AST Extractor.
 * Parses annotations, string concatenations, constants, Spring placeholders, and fluent calls:
 * - Kafka: @KafkaListener, kafkaTemplate.send, ProducerRecord, Vert.x KafkaProducer/KafkaConsumer
 * - DB: @Table, @Query, JdbcTemplate, NamedParameterJdbcTemplate, SimpleJdbcCall, CallableStatement
 * - HTTP: @FeignClient
 */
export function extractJavaLineage(
  sourceCode: string,
  filePath: string,
  properties: Record<string, string> = {},
  dbEngine: 'oracle' | 'postgresql' | 'unknown' = 'unknown',
): JavaAstExtractionResult {
  const kafka: JavaKafkaAccess[] = [];
  const sql: ExtractedSqlAccess[] = [];
  const http: JavaHttpAccess[] = [];

  const tokens = tokenizeJava(sourceCode);

  // Pass 1: Collect String constants (`String TOPIC = "..."` or concatenated strings)
  const constants = new Map<string, string>();
  for (let i = 0; i < tokens.length - 3; i += 1) {
    if (
      tokens[i].kind === 'IDENT' &&
      tokens[i].value === 'String' &&
      tokens[i + 1].kind === 'IDENT' &&
      tokens[i + 2].kind === 'SYMBOL' &&
      tokens[i + 2].value === '='
    ) {
      const varName = tokens[i + 1].value;
      const parts: string[] = [];
      let j = i + 3;
      while (j < tokens.length && !(tokens[j].kind === 'SYMBOL' && tokens[j].value === ';')) {
        if (tokens[j].kind === 'STRING') {
          parts.push(tokens[j].value);
        }
        j += 1;
      }
      if (parts.length > 0) {
        constants.set(varName, parts.join(''));
      }
    }
  }

  const evalStringExpr = (
    exprTokens: JavaToken[],
  ): Array<{ value: string; resolved: boolean }> => {
    // Handle array initializer `{ "a", "b" }`
    if (
      exprTokens.length >= 2 &&
      exprTokens[0].kind === 'SYMBOL' &&
      exprTokens[0].value === '{'
    ) {
      const inner = exprTokens.slice(1, exprTokens.length - 1);
      return splitTopLevelCommas(inner).flatMap(part => evalStringExpr(part));
    }

    const parts: string[] = [];
    for (const tok of exprTokens) {
      if (tok.kind === 'STRING') {
        parts.push(tok.value);
      } else if (tok.kind === 'IDENT' && constants.has(tok.value)) {
        parts.push(constants.get(tok.value)!);
      }
    }
    if (parts.length === 0) {
      return [];
    }
    const combined = parts.join('');
    const resolved = resolveSpringPlaceholder(combined, properties);
    return [{ value: resolved.value, resolved: !resolved.value.startsWith('${') }];
  };

  const parseNamedParams = (innerTokens: JavaToken[]): Map<string, JavaToken[]> => {
    const map = new Map<string, JavaToken[]>();
    const args = splitTopLevelCommas(innerTokens);
    for (const arg of args) {
      if (
        arg.length >= 3 &&
        arg[0].kind === 'IDENT' &&
        arg[1].kind === 'SYMBOL' &&
        arg[1].value === '='
      ) {
        map.set(arg[0].value, arg.slice(2));
      } else {
        map.set('value', arg);
      }
    }
    return map;
  };

  // Pass 2: Walk annotations and method invocations
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];

    // 1. Annotations: @KafkaListener(...), @Table(...), @Query(...), @FeignClient(...)
    if (
      tok.kind === 'SYMBOL' &&
      tok.value === '@' &&
      tokens[i + 1]?.kind === 'IDENT'
    ) {
      const annName = tokens[i + 1].value;
      const line = tok.line;
      if (
        tokens[i + 2]?.kind === 'SYMBOL' &&
        tokens[i + 2].value === '('
      ) {
        const { inner, endIdx } = collectBalancedGroup(tokens, i + 2, '(', ')');
        const params = parseNamedParams(inner);

        if (annName === 'KafkaListener') {
          const topicsTokens = params.get('topics') ?? params.get('value') ?? [];
          for (const topicRes of evalStringExpr(topicsTokens)) {
            if (topicRes.value && !topicRes.value.startsWith('${')) {
              kafka.push({
                topic: topicRes.value,
                direction: 'consumesFrom',
                confidence: topicRes.resolved ? 'high' : 'medium',
                detail: `@KafkaListener(topics="${topicRes.value}")`,
                filePath,
                line,
              });
            }
          }
        } else if (annName === 'Table') {
          const tableVal = evalStringExpr(params.get('name') ?? [])[0]?.value ?? '';
          const schemaVal = evalStringExpr(params.get('schema') ?? [])[0]?.value ?? '';
          if (tableVal) {
            const fullName = schemaVal ? `${schemaVal}.${tableVal}` : tableVal;
            const objectType = fullName.toUpperCase().includes('OCBV_')
              ? 'db-view'
              : 'db-table';
            sql.push({
              objectName: fullName,
              objectType,
              operation: 'readsFrom',
              engine: dbEngine,
              extractor: 'sql-ast',
              detail: `JPA @Table(${fullName})`,
              filePath,
            });
            if (objectType === 'db-table') {
              sql.push({
                objectName: fullName,
                objectType,
                operation: 'writesTo',
                engine: dbEngine,
                extractor: 'sql-ast',
                detail: `JPA @Table(${fullName})`,
                filePath,
              });
            }
          }
        } else if (annName === 'Query') {
          const sqlExpr = params.get('value') ?? inner;
          const sqlStr = evalStringExpr(sqlExpr)[0]?.value ?? '';
          if (sqlStr.trim()) {
            sql.push(...extractSqlLineage(sqlStr, filePath, dbEngine));
          }
        } else if (annName === 'FeignClient') {
          const urlVal = evalStringExpr(params.get('url') ?? [])[0]?.value ?? '';
          const nameVal =
            evalStringExpr(params.get('name') ?? params.get('value') ?? [])[0]
              ?.value ?? '';
          if (urlVal && !urlVal.startsWith('${')) {
            http.push({
              target: urlVal,
              isUrl: /^https?:\/\//i.test(urlVal),
              detail: `@FeignClient(url="${urlVal}")`,
              filePath,
              line,
            });
          } else if (nameVal && !nameVal.startsWith('${')) {
            http.push({
              target: nameVal,
              isUrl: false,
              detail: `@FeignClient(name="${nameVal}")`,
              filePath,
              line,
            });
          }
        }

        i = endIdx;
        continue;
      }
    }

    // 2. Method calls: receiver.method(...)
    if (
      tok.kind === 'IDENT' &&
      tokens[i + 1]?.kind === 'SYMBOL' &&
      tokens[i + 1].value === '.' &&
      tokens[i + 2]?.kind === 'IDENT' &&
      tokens[i + 3]?.kind === 'SYMBOL' &&
      tokens[i + 3].value === '('
    ) {
      const receiver = tok.value;
      const method = tokens[i + 2].value;
      const line = tok.line;
      const { inner } = collectBalancedGroup(tokens, i + 3, '(', ')');
      const args = splitTopLevelCommas(inner);

      // Kafka producer calls
      if (
        /(kafkaTemplate|kafkaProducer|streamBridge)/i.test(receiver) &&
        method === 'send' &&
        args.length > 0
      ) {
        for (const topicRes of evalStringExpr(args[0])) {
          if (topicRes.value && !topicRes.value.startsWith('${')) {
            kafka.push({
              topic: topicRes.value,
              direction: 'producesTo',
              confidence: topicRes.resolved ? 'high' : 'medium',
              detail: `${receiver}.send("${topicRes.value}")`,
              filePath,
              line,
            });
          }
        }
      }

      // Vert.x KafkaConsumer.subscribe("topic")
      if (
        /kafkaConsumer/i.test(receiver) &&
        method === 'subscribe' &&
        args.length > 0
      ) {
        for (const topicRes of evalStringExpr(args[0])) {
          if (topicRes.value && !topicRes.value.startsWith('${')) {
            kafka.push({
              topic: topicRes.value,
              direction: 'consumesFrom',
              confidence: topicRes.resolved ? 'high' : 'medium',
              detail: `${receiver}.subscribe("${topicRes.value}")`,
              filePath,
              line,
            });
          }
        }
      }

      // JdbcTemplate / CallableStatement SQL queries & updates
      if (
        (/(jdbcTemplate|namedParameterJdbcTemplate)/i.test(receiver) &&
          /^(query|queryForObject|queryForList|update|batchUpdate|execute)$/i.test(
            method,
          )) ||
        method === 'prepareCall' ||
        method === 'prepareStatement'
      ) {
        if (args.length > 0) {
          const sqlStr = evalStringExpr(args[0])[0]?.value ?? '';
          if (sqlStr.trim()) {
            sql.push(...extractSqlLineage(sqlStr, filePath, dbEngine));
          }
        }
      }
    }

    // 3. Constructor calls: new ProducerRecord<>("topic", ...) & new SimpleJdbcCall(...)
    if (
      tok.kind === 'IDENT' &&
      tok.value === 'new' &&
      tokens[i + 1]?.kind === 'IDENT'
    ) {
      const className = tokens[i + 1].value;
      const line = tok.line;

      if (className === 'ProducerRecord') {
        let parenIdx = i + 2;
        while (
          parenIdx < tokens.length &&
          !(tokens[parenIdx].kind === 'SYMBOL' && tokens[parenIdx].value === '(')
        ) {
          parenIdx += 1;
        }
        if (parenIdx < tokens.length) {
          const { inner } = collectBalancedGroup(tokens, parenIdx, '(', ')');
          const args = splitTopLevelCommas(inner);
          if (args.length > 0) {
            for (const topicRes of evalStringExpr(args[0])) {
              if (topicRes.value && !topicRes.value.startsWith('${')) {
                kafka.push({
                  topic: topicRes.value,
                  direction: 'producesTo',
                  confidence: topicRes.resolved ? 'high' : 'medium',
                  detail: `new ProducerRecord("${topicRes.value}")`,
                  filePath,
                  line,
                });
              }
            }
          }
        }
      } else if (className === 'SimpleJdbcCall') {
        // Walk fluent chain until ';'
        let schema = '';
        let catalog = '';
        let proc = '';
        let j = i + 2;
        while (j < tokens.length && !(tokens[j].kind === 'SYMBOL' && tokens[j].value === ';')) {
          if (
            tokens[j].kind === 'IDENT' &&
            tokens[j + 1]?.kind === 'SYMBOL' &&
            tokens[j + 1].value === '('
          ) {
            const mName = tokens[j].value;
            const { inner, endIdx } = collectBalancedGroup(tokens, j + 1, '(', ')');
            const val = evalStringExpr(inner)[0]?.value ?? '';
            if (mName === 'withSchemaName') schema = val;
            else if (mName === 'withCatalogName') catalog = val;
            else if (mName === 'withProcedureName') proc = val;
            j = endIdx + 1;
            continue;
          }
          j += 1;
        }
        if (proc) {
          const fullProc = [schema, catalog, proc].filter(Boolean).join('.');
          const isWrite = /(insert|update|delete|save|create|upsert|write|post|debit|credit)/i.test(
            proc,
          );
          sql.push({
            objectName: fullProc,
            objectType: 'db-procedure',
            operation: isWrite ? 'writesTo' : 'readsFrom',
            engine: dbEngine,
            extractor: 'plsql-call',
            detail: `SimpleJdbcCall(${fullProc})`,
            filePath,
          });
        }
      }
    }
  }

  return { kafka, sql, http };
}

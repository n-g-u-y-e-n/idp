import {
  decodeBase64Utf8,
  decodeJwtUnsafe,
  encodeBase64Utf8,
  formatJson,
  parseUnixTimestamp,
} from './utils';

describe('dev-toolbox pure client-side utilities', () => {
  it('formats and minifies JSON', () => {
    expect(formatJson('{"a":1,"b":2}', true)).toBe('{"a":1,"b":2}');
    expect(formatJson('{"a":1}', false)).toContain('\n  "a": 1\n');
  });

  it('encodes and decodes UTF-8 Base64', () => {
    const encoded = encodeBase64Utf8('Internal Developer Portal');
    expect(decodeBase64Utf8(encoded)).toBe('Internal Developer Portal');
  });

  it('decodes JWT header and payload without network calls', () => {
    const header = encodeBase64Utf8(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = encodeBase64Utf8(JSON.stringify({ sub: 'alice@example.com' }));
    const decoded = decodeJwtUnsafe(`${header}.${payload}.sig`);
    expect(decoded.header.alg).toBe('RS256');
    expect(decoded.payload.sub).toBe('alice@example.com');
    expect(decoded.signaturePresent).toBe(true);
  });

  it('converts unix seconds and milliseconds timestamps', () => {
    const res = parseUnixTimestamp('1700000000');
    expect(res.epochSeconds).toBe(1700000000);
    expect(res.isoUtc).toBe('2023-11-14T22:13:20.000Z');
  });
});

import { useState } from 'react';
import {
  Button,
  Callout,
  FormGroup,
  Section,
  SectionCard,
  Tab,
  Tabs,
  Tag,
  TextArea,
} from '@blueprintjs/core';
import {
  decodeBase64Utf8,
  decodeJwtUnsafe,
  encodeBase64Utf8,
  formatJson,
  parseUnixTimestamp,
} from './utils';

type ToolTabId = 'json' | 'base64' | 'jwt' | 'timestamp';

export const DevToolboxPage = () => {
  const [tab, setTab] = useState<ToolTabId>('json');
  const [input, setInput] = useState(
    '{"service":"payment-process-api","replicas":3}',
  );
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => string) => {
    setError(null);
    try {
      setOutput(fn());
    } catch (err) {
      setOutput('');
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">Dev Toolbox</h1>
          <Tag minimal>Client-Side Only · Zero Network Egress</Tag>
        </div>
      </div>

      <Section compact title="Developer Utilities">
        <SectionCard padded>
          <div style={{ marginBottom: 12 }}>
            <Tabs
              id="idp-toolbox-tabs"
              selectedTabId={tab}
              onChange={id => {
                setTab(id as ToolTabId);
                setError(null);
                setOutput('');
              }}
            >
              <Tab id="json" title="JSON Format" icon="code" />
              <Tab id="base64" title="Base64 / URL" icon="exchange" />
              <Tab id="jwt" title="JWT Decoder" icon="key" />
              <Tab id="timestamp" title="Timestamp & UUID" icon="time" />
            </Tabs>
          </div>

          <FormGroup label="Input">
            <TextArea
              fill
              rows={5}
              className="idp-mono"
              value={input}
              onChange={e => setInput(e.target.value)}
            />
          </FormGroup>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 6,
              marginBottom: 12,
            }}
          >
            {tab === 'json' && (
              <>
                <Button
                  size="small"
                  intent="primary"
                  onClick={() => run(() => formatJson(input, false))}
                >
                  Format
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => run(() => formatJson(input, true))}
                >
                  Minify
                </Button>
              </>
            )}
            {tab === 'base64' && (
              <>
                <Button
                  size="small"
                  intent="primary"
                  onClick={() => run(() => encodeBase64Utf8(input))}
                >
                  Base64 Encode
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => run(() => decodeBase64Utf8(input))}
                >
                  Base64 Decode
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => run(() => encodeURIComponent(input))}
                >
                  URL Encode
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => run(() => decodeURIComponent(input))}
                >
                  URL Decode
                </Button>
              </>
            )}
            {tab === 'jwt' && (
              <>
                <Button
                  size="small"
                  intent="primary"
                  onClick={() =>
                    run(() => JSON.stringify(decodeJwtUnsafe(input), null, 2))
                  }
                >
                  Decode JWT
                </Button>
                <span style={{ fontSize: 11.5, color: 'var(--idp-fg-muted)' }}>
                  Does not verify signatures.
                </span>
              </>
            )}
            {tab === 'timestamp' && (
              <>
                <Button
                  size="small"
                  intent="primary"
                  onClick={() =>
                    run(() =>
                      JSON.stringify(parseUnixTimestamp(input), null, 2),
                    )
                  }
                >
                  Convert
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() =>
                    run(() =>
                      typeof crypto !== 'undefined' && crypto.randomUUID
                        ? crypto.randomUUID()
                        : 'UUID unavailable',
                    )
                  }
                >
                  Generate UUID
                </Button>
              </>
            )}
            <Button
              size="small"
              variant="minimal"
              onClick={() => {
                setInput('');
                setOutput('');
                setError(null);
              }}
            >
              Clear
            </Button>
          </div>

          {error && (
            <Callout intent="danger" style={{ marginBottom: 12 }}>
              {error}
            </Callout>
          )}

          <FormGroup label="Output">
            <TextArea
              fill
              readOnly
              rows={7}
              className="idp-mono"
              value={output}
            />
          </FormGroup>
        </SectionCard>
      </Section>
    </div>
  );
};

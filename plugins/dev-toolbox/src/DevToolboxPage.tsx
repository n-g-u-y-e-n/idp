import { useState } from 'react';
import {
  Box,
  Button,
  Paper,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@material-ui/core';
import { Content, Header, HeaderLabel, Page } from '@backstage/core-components';
import {
  decodeBase64Utf8,
  decodeJwtUnsafe,
  encodeBase64Utf8,
  formatJson,
  parseUnixTimestamp,
} from './utils';

export const DevToolboxPage = () => {
  const [tab, setTab] = useState(0);
  const [input, setInput] = useState('{"service":"payment-process-api","replicas":3}');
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
    <Page themeId="tool">
      <Header
        title="Developer Toolbox"
        subtitle="100% Client-Side Utilities (SRS M10 — No input ever leaves your browser)"
      >
        <HeaderLabel label="Privacy" value="Browser-Only Execution" />
      </Header>

      <Content>
        <Paper variant="outlined" style={{ padding: 16 }}>
          <Tabs
            value={tab}
            onChange={(_e, v) => {
              setTab(v);
              setError(null);
              setOutput('');
            }}
            indicatorColor="primary"
            textColor="primary"
            style={{ marginBottom: 16 }}
          >
            <Tab label="JSON Format" />
            <Tab label="Base64 / URL" />
            <Tab label="JWT Decoder" />
            <Tab label="Timestamp & UUID" />
          </Tabs>

          <TextField
            fullWidth
            multiline
            minRows={4}
            variant="outlined"
            label="Input"
            value={input}
            onChange={e => setInput(e.target.value)}
            style={{ marginBottom: 12 }}
          />

          <Box display="flex" flexWrap="wrap" style={{ gap: 8 }} mb={2}>
            {tab === 0 && (
              <>
                <Button
                  variant="contained"
                  color="primary"
                  onClick={() => run(() => formatJson(input, false))}
                >
                  Pretty Print JSON
                </Button>
                <Button
                  variant="outlined"
                  onClick={() => run(() => formatJson(input, true))}
                >
                  Minify JSON
                </Button>
              </>
            )}
            {tab === 1 && (
              <>
                <Button
                  variant="contained"
                  color="primary"
                  onClick={() => run(() => encodeBase64Utf8(input))}
                >
                  Base64 Encode
                </Button>
                <Button
                  variant="outlined"
                  onClick={() => run(() => decodeBase64Utf8(input))}
                >
                  Base64 Decode
                </Button>
                <Button
                  variant="outlined"
                  onClick={() => run(() => encodeURIComponent(input))}
                >
                  URL Encode
                </Button>
                <Button
                  variant="outlined"
                  onClick={() => run(() => decodeURIComponent(input))}
                >
                  URL Decode
                </Button>
              </>
            )}
            {tab === 2 && (
              <>
                <Button
                  variant="contained"
                  color="primary"
                  onClick={() =>
                    run(() => JSON.stringify(decodeJwtUnsafe(input), null, 2))
                  }
                >
                  Decode JWT (Inspect Only)
                </Button>
                <Typography variant="caption" color="textSecondary" style={{ alignSelf: 'center' }}>
                  Note: Decoding inspects claims only and does NOT verify signatures.
                </Typography>
              </>
            )}
            {tab === 3 && (
              <>
                <Button
                  variant="contained"
                  color="primary"
                  onClick={() =>
                    run(() => JSON.stringify(parseUnixTimestamp(input), null, 2))
                  }
                >
                  Convert Timestamp / ISO
                </Button>
                <Button
                  variant="outlined"
                  onClick={() =>
                    run(() =>
                      typeof crypto !== 'undefined' && crypto.randomUUID
                        ? crypto.randomUUID()
                        : 'UUID unavailable',
                    )
                  }
                >
                  Generate UUID v4
                </Button>
              </>
            )}
            <Button
              variant="text"
              onClick={() => {
                setInput('');
                setOutput('');
                setError(null);
              }}
            >
              Clear
            </Button>
          </Box>

          {error && (
            <Typography color="error" variant="body2" style={{ marginBottom: 8 }}>
              {error}
            </Typography>
          )}

          <TextField
            fullWidth
            multiline
            minRows={4}
            variant="outlined"
            label="Output"
            value={output}
            InputProps={{ readOnly: true }}
          />
        </Paper>
      </Content>
    </Page>
  );
};

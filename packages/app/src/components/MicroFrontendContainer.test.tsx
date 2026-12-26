import { act, fireEvent, screen } from '@testing-library/react';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import { LOADING_DEADLINE_MS } from '@internal/shared-types';
import { MicroFrontendContainer } from './MicroFrontendContainer';

describe('MicroFrontendContainer', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders an embedded micro-frontend iframe with toolbar controls', () => {
    const onReset = jest.fn();

    renderInTestApp(
      <MicroFrontendContainer
        title="HashiCorp Vault UI"
        src="http://localhost:8200/ui/vault"
        onReset={onReset}
        helpText={<span>Allow portal origin in frame-ancestors</span>}
      />,
    );

    const iframe = screen.getByTitle('HashiCorp Vault UI') as HTMLIFrameElement;
    expect(iframe).toBeInTheDocument();
    expect(iframe.src).toBe('http://localhost:8200/ui/vault');
    expect(screen.getByTestId('micro-frontend-url')).toHaveTextContent(
      'http://localhost:8200/ui/vault',
    );

    fireEvent.click(screen.getByLabelText('Reset HashiCorp Vault UI'));
    expect(onReset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Fullscreen HashiCorp Vault UI'));
    expect(
      screen.getByLabelText('Exit fullscreen HashiCorp Vault UI'),
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.getByLabelText('Fullscreen HashiCorp Vault UI'),
    ).toBeInTheDocument();
  });

  it('cancels the loading deadline timeout once the iframe finishes loading', () => {
    jest.useFakeTimers();

    renderInTestApp(
      <MicroFrontendContainer
        title="Kiali Service Mesh"
        src="http://localhost:20001/kiali/console/graph/namespaces?kiosk=true"
      />,
    );

    const iframe = screen.getByTitle('Kiali Service Mesh');
    fireEvent.load(iframe);

    act(() => {
      jest.advanceTimersByTime(LOADING_DEADLINE_MS + 1000);
    });

    expect(
      screen.queryByText(/exceeded .* loading deadline/i),
    ).not.toBeInTheDocument();
  });
});

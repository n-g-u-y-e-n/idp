import { fireEvent, screen } from '@testing-library/react';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import { MicroFrontendContainer } from './MicroFrontendContainer';

describe('MicroFrontendContainer', () => {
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
});

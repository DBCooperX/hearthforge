// A crash inside one part of the screen stays in that part. Before this, any error while drawing blanked the whole app
// (the hero creator in PR 120 was one case): now the window or pane shows a short note with a way out instead.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useT } from '../i18n';

interface GuardProps {
  /** Where it happened, for the console. */
  where: string;
  /** Offered as a button when the part can be closed (a window). */
  onClose?: () => void;
  /** The whole screen: the note fills the page. */
  page?: boolean;
  children: ReactNode;
}

export class Guard extends Component<GuardProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[guard] ${this.props.where}:`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <Snag page={this.props.page} onClose={this.props.onClose} onRetry={() => this.setState({ error: null })} />;
  }
}

function Snag({ page, onClose, onRetry }: { page?: boolean; onClose?: () => void; onRetry: () => void }) {
  const t = useT();
  return (
    <div className={page ? 'snag snag-page' : 'snag'} role="alert">
      <p>{t('Something went wrong here. The rest of the game is fine.')}</p>
      <div className="snag-buttons">
        <button type="button" onClick={onRetry}>{t('Try again')}</button>
        {onClose && <button type="button" onClick={onClose}>{t('Close')}</button>}
        <button type="button" className="link" onClick={() => window.location.reload()}>{t('Reload')}</button>
      </div>
    </div>
  );
}

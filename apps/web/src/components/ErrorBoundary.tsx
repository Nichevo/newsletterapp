import { Component, type ReactNode } from 'react';

/**
 * A page that breaks while drawing would otherwise leave the whole app blank, with no way out
 * but closing it. Moving to another page starts afresh.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; path: string }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidUpdate(before: { path: string }) {
    if (this.state.failed && before.path !== this.props.path) this.setState({ failed: false });
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="setup">
        <h1>This page couldn't be shown</h1>
        <p className="muted">Something on it broke. The rest of the app still works.</p>
        <p>
          <button className="btn btn--small btn--primary" onClick={() => window.location.reload()}>
            Load it again
          </button>{' '}
          <a href="/">Back to the inbox</a>
        </p>
      </div>
    );
  }
}

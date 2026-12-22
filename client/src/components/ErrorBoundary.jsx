import { Component } from "react";

// Last-resort UI safety net: a render error in one screen should not leave a
// blank page. Keeps the recovery local (retry or reload) and reports the
// error to the console for diagnostics.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("Unhandled UI error", error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="grid h-full place-items-center bg-app p-5" role="alert">
        <section className="surface w-full max-w-sm p-6">
          <p className="font-display text-lg font-semibold text-ink">Something went wrong</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Catch Up hit an unexpected error while drawing this screen. Your conversations are safe.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => this.setState({ error: null })}
            >
              Try again
            </button>
            <button type="button" className="btn-ghost" onClick={() => window.location.reload()}>
              Reload page
            </button>
          </div>
        </section>
      </main>
    );
  }
}

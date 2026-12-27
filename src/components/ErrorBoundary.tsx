import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'An unexpected interface error occurred.';
    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed?.error) {
        readable = `Security or database check (${parsed.operationType || 'operation'} on ${parsed.path || 'record'}): ${parsed.error}`;
      }
    } catch {
      // plain string error
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#07142b] p-6 text-[#f8f5ee]">
          <div className="obsidian-surface max-w-lg rounded-2xl p-6 shadow-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-rose-400">
              Office Recovery Guard
            </p>
            <h1 className="mt-2 font-editorial text-xl font-semibold text-[#fffaf0]">
              Something interrupted this workspace view
            </h1>
            <p className="mt-2.5 text-[13.5px] leading-relaxed text-[#d4dce9]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="gold-cta-btn mt-5 rounded-xl px-4 py-2 text-[13px] font-semibold hover:opacity-95"
            >
              Restore Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

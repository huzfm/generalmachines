"use client";

import { Component, type ReactNode } from "react";

/**
 * Contains a rendering failure to one region (map or a panel), so the rest of
 * the workspace keeps working and nothing half-rendered is shown as a result.
 */
export class ErrorBoundary extends Component<{ label: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[${this.props.label}]`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="m-3 space-y-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
        <p className="font-medium">The {this.props.label} hit an error and was stopped.</p>
        <p className="text-rose-700">{this.state.error.message}</p>
        <p className="text-rose-700">Other panels are unaffected. Try again, or reset the workspace if the problem persists.</p>
        <button type="button" onClick={() => this.setState({ error: null })} className="rounded border border-rose-300 bg-background px-2 py-1 hover:bg-rose-100">
          Try again
        </button>
      </div>
    );
  }
}

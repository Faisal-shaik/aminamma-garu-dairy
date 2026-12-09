import { Component } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

/**
 * Catches uncaught rendering/lifecycle errors across routes and offers recovery actions
 * without exposing raw stack traces.
 */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('Uncaught UI error:', error?.message || error, info?.componentStack || '');
  }

  handleReset = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[70vh] flex items-center justify-center px-4 py-10 bg-[#F8F5EC]">
          <div className="w-full max-w-md rounded-3xl bg-[#FFFFFF] border border-red-200 p-5 sm:p-8 text-center shadow-sm space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#102B24]">
              Something went wrong
            </h1>
            <p className="text-sm text-[#4A554E] leading-relaxed">
              An unexpected display issue occurred. Your dairy records and orders are safe—please reload the page or return to the home screen.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  this.handleReset();
                  if (typeof window !== 'undefined') {
                    window.location.reload();
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#173D32] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#102B24] cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" />
                Reload Page
              </button>
              <a
                href="/"
                onClick={this.handleReset}
                className="inline-flex items-center gap-2 rounded-xl border border-[#173D32]/20 bg-white px-5 py-2.5 text-sm font-semibold text-[#102B24] hover:bg-[#DCE7D9]/40"
              >
                <Home className="h-4 w-4" />
                Return Home
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

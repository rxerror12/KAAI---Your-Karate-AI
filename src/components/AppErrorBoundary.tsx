import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { KaaiEmblem } from './KaaiLogo';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[KAAI ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-[18px] bg-[#14161B] border border-[#262A33] p-7 text-center space-y-5 shadow-2xl">
          <div className="flex flex-col items-center gap-3">
            <KaaiEmblem className="w-12 h-12 rounded-[12px] ring-1 ring-[#D4AF37]/30" />
            <div className="w-11 h-11 rounded-[12px] bg-[#C83E35]/15 border border-[#C83E35]/35 flex items-center justify-center text-[#F26B61]">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-lg font-bold tracking-tight text-[#F5F2EB]">
              Something went wrong
            </h1>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Your tournament data is safely stored. Reload the page to recover your session.
            </p>
            {this.state.message && (
              <p className="text-[11px] font-mono-tabular text-[#6B7280] bg-[#0C0D10] border border-[#262A33] rounded-[8px] px-3 py-2 mt-2 break-words">
                {this.state.message.slice(0, 180)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full py-2.5 px-4 rounded-[10px] bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            Reload KAAI
          </button>
        </div>
      </div>
    );
  }
}

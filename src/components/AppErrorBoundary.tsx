import React from 'react';
import { AlertTriangle, RotateCw, Home } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  scopeLabel?: string;
  onResetToHome?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع أثناء عرض الصفحة',
    };
  }

  componentDidCatch(error: Error) {
    // Keep error contained inside the boundary so the browser never exits unexpectedly
    console.error('[Alaghalab ErrorBoundary]', this.props.scopeLabel || 'app', error);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="w-full h-full min-h-[240px] flex items-center justify-center p-6 bg-white dark:bg-[#090d16] text-[#111111] dark:text-slate-100"
        >
          <div className="max-w-md w-full rounded-2xl border border-[#e8eaed] dark:border-slate-800 bg-[#f8f9fa] dark:bg-[#0f172a] p-5 space-y-3 text-right shadow-sm">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-sm font-bold">
                {this.props.scopeLabel
                  ? `تعذر عرض ${this.props.scopeLabel}`
                  : 'تم احتواء خطأ داخل الصفحة'}
              </h2>
            </div>
            <p className="text-xs text-[#5f6368] dark:text-slate-400 leading-relaxed break-words">
              {this.state.errorMessage}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1a73e8] hover:bg-[#1765cc] text-white text-xs font-bold transition"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
              {this.props.onResetToHome && (
                <button
                  type="button"
                  onClick={() => {
                    this.handleRetry();
                    this.props.onResetToHome?.();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#dadce0] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#111111] dark:text-slate-100 text-xs font-semibold hover:bg-[#f1f3f4] dark:hover:bg-slate-700 transition"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>العودة للبحث</span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

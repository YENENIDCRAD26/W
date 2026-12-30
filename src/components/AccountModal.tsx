import React from 'react';
import {
  X,
  CheckCircle2,
  LogOut,
  RefreshCw,
  Loader2,
  AlertCircle,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from './AuthProvider';

export const AccountModal: React.FC = () => {
  const {
    user,
    isSigningIn,
    authError,
    signInWithGoogle,
    switchGoogleAccount,
    signOutUser,
    clearAuthError,
    showAccountModal,
    closeAccountModal,
  } = useAuth();

  if (!showAccountModal) return null;

  const isLight =
    typeof document !== 'undefined' && document.documentElement.classList.contains('light');
  const initials = (user?.displayName || user?.email || 'G').trim().charAt(0).toUpperCase();

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      dir="rtl"
      onClick={closeAccountModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden ${
          isLight
            ? 'bg-white border-slate-200 text-[#111111]'
            : 'bg-[#0f172a] border-slate-700 text-slate-100'
        }`}
      >
        {/* Header */}
        <div
          className={`px-5 py-3.5 border-b flex items-center justify-between ${
            isLight ? 'bg-[#f8f9fa] border-slate-200' : 'bg-slate-900/80 border-slate-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#1a73e8]" />
            <h2 className="text-sm font-bold">
              {user ? 'حساب Google / Gmail المسجّل' : 'تسجيل الدخول بحساب Gmail'}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeAccountModal}
            aria-label="إغلاق"
            className={`p-1.5 rounded-full transition ${
              isLight ? 'text-slate-600 hover:bg-slate-200/70' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {authError && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                isLight
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-rose-950/50 border-rose-800/60 text-rose-300'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="leading-relaxed">{authError}</p>
              </div>
              <button
                type="button"
                onClick={clearAuthError}
                className="opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {user ? (
            <>
              <div
                className={`p-4 rounded-2xl border flex items-center gap-3.5 ${
                  isLight ? 'bg-[#f8f9fa] border-slate-200' : 'bg-slate-900/70 border-slate-800'
                }`}
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || user.email || 'Google'}
                    className="w-14 h-14 rounded-full object-cover border-2 border-[#1a73e8]/30 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-[#4285F4] via-[#34A853] to-[#FBBC05] text-white font-bold text-xl flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm font-bold truncate">
                      {user.displayName || 'مستخدم Google'}
                    </p>
                    {user.emailVerified && (
                      <CheckCircle2
                        className="w-4 h-4 text-emerald-500 shrink-0"
                        aria-label="حساب موثّق"
                      />
                    )}
                  </div>
                  <p
                    dir="ltr"
                    className={`text-xs font-mono truncate text-end ${
                      isLight ? 'text-[#1a73e8]' : 'text-sky-400'
                    }`}
                  >
                    {user.email}
                  </p>
                  <p
                    className={`text-[11px] flex items-center gap-1 ${
                      isLight ? 'text-emerald-700' : 'text-emerald-400'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>تم التحقق والموافقة عبر حساب Google</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void switchGoogleAccount()}
                  disabled={isSigningIn}
                  className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition ${
                    isLight
                      ? 'bg-white border-slate-300 text-[#111111] hover:bg-slate-50'
                      : 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
                  } disabled:opacity-60`}
                >
                  {isSigningIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-[#1a73e8]" />
                  )}
                  <span>تبديل الحساب أو اختيار جيميل آخر من الهاتف</span>
                </button>

                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition ${
                    isLight
                      ? 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                      : 'bg-rose-950/40 border-rose-800/60 text-rose-300 hover:bg-rose-950/70'
                  }`}
                >
                  <LogOut className="w-4 h-4" />
                  <span>تسجيل الخروج</span>
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-4 text-center">
              <div className="w-16 h-16 mx-auto rounded-full bg-gradient-to-tr from-[#4285F4]/15 via-[#34A853]/15 to-[#FBBC05]/15 border border-[#4285F4]/30 flex items-center justify-center">
                <Mail className="w-7 h-7 text-[#1a73e8]" />
              </div>

              <div className="space-y-1.5">
                <h3 className="text-base font-bold">اختر حساب Gmail المسجّل على هاتفك</h3>
                <p className={`text-xs leading-relaxed ${isLight ? 'text-[#5f6368]' : 'text-slate-400'}`}>
                  عند الضغط أدناه ستظهر نافذة Google الرسمية لعرض جميع حسابات Gmail المسجّلة على
                  هاتفك حتى تختار حسابك وتوافق على تسجيل الدخول بأمان.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={isSigningIn}
                className="w-full py-3 px-4 rounded-xl bg-[#1a73e8] hover:bg-blue-600 text-white text-sm font-bold flex items-center justify-center gap-2.5 shadow-sm transition disabled:opacity-70"
              >
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-white text-[#4285F4] font-black text-xs flex items-center justify-center">
                    G
                  </span>
                )}
                <span>الموافقة وتسجيل الدخول بحساب Gmail</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

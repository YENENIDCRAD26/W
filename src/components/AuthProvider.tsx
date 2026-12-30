import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  GoogleAuthProvider,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { AccountModal } from './AccountModal';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  signInWithGoogle: (loginHint?: string) => Promise<void>;
  switchGoogleAccount: () => Promise<void>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
  showAccountModal: boolean;
  openAccountModal: () => void;
  closeAccountModal: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatAuthErrorAr(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'تم إغلاق نافذة اختيار حساب Google قبل إتمام الموافقة. يمكنك المحاولة مرة أخرى.';
  }
  if (code === 'auth/popup-blocked') {
    return 'قام المتصفح بحظر نافذة تسجيل الدخول المنبثقة. يرجى السماح بالنوافذ المنبثقة ثم إعادة المحاولة.';
  }
  if (code === 'auth/network-request-failed') {
    return 'تعذر الاتصال بخوادم Google. تحقق من اتصال الإنترنت وأعد المحاولة.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'هذا النطاق غير مضاف بعد إلى النطاقات المصرح بها في إعدادات Firebase Auth.';
  }
  return 'تعذر إتمام تسجيل الدخول بحساب Google. يرجى المحاولة مرة أخرى.';
}

async function syncUserProfileToFirestore(currentUser: User) {
  if (!currentUser.email || !currentUser.emailVerified) return;
  const userPath = `users/${currentUser.uid}`;
  const ref = doc(db, 'users', currentUser.uid);
  try {
    const snap = await getDoc(ref);
    const displayName = (currentUser.displayName || '').slice(0, 120);
    const photoURL = (currentUser.photoURL || '').slice(0, 1024);
    const savedLang = (() => {
      try {
        return localStorage.getItem('alaghalab_web_lang_v1') === 'en' ? 'en' : 'ar';
      } catch {
        return 'ar';
      }
    })();

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: currentUser.uid,
        email: currentUser.email.slice(0, 254),
        displayName,
        photoURL,
        provider: 'google.com',
        emailVerified: true,
        preferredLanguage: savedLang,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email: currentUser.email.slice(0, 254),
        displayName,
        photoURL,
        emailVerified: true,
        preferredLanguage: savedLang,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    } catch {
      // Logged in handleFirestoreError; keep auth session alive smoothly
    }
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void syncUserProfileToFirestore(nextUser);
      }
    });
    return unsubscribe;
  }, []);

  const signInWithGoogle = useCallback(async (loginHint?: string) => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      const params: Record<string, string> = {
        prompt: 'select_account',
      };
      if (loginHint && loginHint.includes('@')) {
        params.login_hint = loginHint.trim();
      }
      provider.setCustomParameters(params);
      const cred = await signInWithPopup(auth, provider);
      if (cred.user) {
        await syncUserProfileToFirestore(cred.user);
      }
    } catch (error) {
      setAuthError(formatAuthErrorAr(error));
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const switchGoogleAccount = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user) {
        await syncUserProfileToFirestore(cred.user);
      }
    } catch (error) {
      setAuthError(formatAuthErrorAr(error));
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      await signOut(auth);
    } catch (error) {
      setAuthError(formatAuthErrorAr(error));
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const openAccountModal = useCallback(() => {
    setAuthError(null);
    setShowAccountModal(true);
  }, []);
  const closeAccountModal = useCallback(() => setShowAccountModal(false), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isSigningIn,
        authError,
        signInWithGoogle,
        switchGoogleAccount,
        signOutUser,
        clearAuthError,
        showAccountModal,
        openAccountModal,
        closeAccountModal,
      }}
    >
      {children}
      <AccountModal />
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

import { useState } from 'react';
import i18n from '../i18n';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'firebase/auth';

export const useAuth = (auth) => {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    if (!auth) return;

    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
      }
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        setAuthError(i18n.t('auth.errNotFound'));
      } else if (error.code === 'auth/wrong-password') {
        setAuthError(i18n.t('auth.errWrongPassword'));
      } else if (error.code === 'auth/email-already-in-use') {
        setAuthError(i18n.t('auth.errExists'));
      } else if (error.code === 'auth/weak-password') {
        setAuthError(i18n.t('auth.errWeak'));
      } else if (error.code === 'auth/invalid-email') {
        setAuthError(i18n.t('auth.errInvalidEmail'));
      } else if (error.code === 'auth/invalid-credential') {
        setAuthError(i18n.t('auth.errCredential'));
      } else {
        setAuthError('Erro: ' + error.message);
      }
    }
  };

  const handleLogout = () => {
    if (!auth) {
      // Demo mode — clear flag and reload to normal login
      localStorage.removeItem('nep_demo');
      window.location.reload();
      return;
    }
    signOut(auth);
  };

  return {
    isLogin,
    setIsLogin,
    email,
    setEmail,
    password,
    setPassword,
    authError,
    handleAuth,
    handleLogout,
  };
};

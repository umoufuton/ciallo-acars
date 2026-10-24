import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  DatabaseZap,
  ExternalLink,
  KeyRound,
  LogIn,
  Mail,
  Minus,
  ShieldCheck,
  UserPlus2,
  UserCircle2,
  X,
} from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '@/i18n';
import type { AppLocaleMessages } from '@/i18n/locales/types';
import { launchAuthorization } from '@/lib/authorization';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';

type LoginStep = 'username' | 'external_authorize' | 'external_profile';
type AuthFlowMode = 'login' | 'register_choice' | 'register_direct' | 'register_import';
const SEND_CODE_COOLDOWN_SECONDS = 60;

function normalizeUsername(input: string) {
  return input.trim().toUpperCase();
}

function normalizeCallsignNumber(input: string) {
  return input.replace(/\D/g, '').slice(0, 8);
}

function buildImportCallsign(prefix: string, numericPart: string) {
  const normalizedPrefix = prefix.trim().toUpperCase();
  const normalizedNumber = normalizeCallsignNumber(numericPart);
  if (!normalizedPrefix || !normalizedNumber) return '';
  return `${normalizedPrefix}${normalizedNumber}`;
}

type ErrorContext = 'default' | 'precheck' | 'register_direct_email';
type LoginCopy = AppLocaleMessages['login'];

function formatError(error: unknown, copy: LoginCopy, context: ErrorContext = 'default') {
  if (error instanceof ApiError) {
    if (error.status === 401) return copy.errors.authenticationFailed;
    if (error.status === 404) {
      if (context === 'precheck') return copy.errors.pilotNotFound;
      if (context === 'register_direct_email') {
        return copy.errors.directRegisterEmailUnavailable;
      }
      return copy.errors.resourceNotFound;
    }
    if (error.status === 409) return copy.errors.initializationConflict;
    if (error.status === 410) return copy.errors.codeExpired;
    if (error.status === 429) return copy.errors.tooManyRequests;
    if (error.status === 503) {
      if (context === 'register_direct_email') return copy.errors.directRegisterVerificationUnavailable;
      return copy.errors.externalPlatformUnavailable;
    }
    return error.message;
  }

  if (error instanceof Error) return error.message;
  return copy.errors.requestFailed;
}

export function LoginPage() {
  const { copy, format } = useI18n();
  const navigate = useNavigate();
  const precheck = useAuthStore((state) => state.precheck);
  const loginWithPassword = useAuthStore((state) => state.loginWithPassword);
  const registerLocal = useAuthStore((state) => state.registerLocal);
  const sendRegisterVerificationCode = useAuthStore((state) => state.sendRegisterVerificationCode);
  const verifyRegisterVerificationCode = useAuthStore((state) => state.verifyRegisterVerificationCode);
  const startExternalOauth = useAuthStore((state) => state.startExternalOauth);
  const pollExternalOauth = useAuthStore((state) => state.pollExternalOauth);
  const bootstrapAndSetPassword = useAuthStore((state) => state.bootstrapAndSetPassword);
  const sendEmailVerificationCode = useAuthStore((state) => state.sendEmailVerificationCode);
  const verifyEmailCode = useAuthStore((state) => state.verifyEmailCode);

  const [mode, setMode] = useState<AuthFlowMode>('login');
  const [step, setStep] = useState<LoginStep>('username');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [importPrefix] = useState<'CCA'>('CCA');
  const [resolvedUsername, setResolvedUsername] = useState('');
  const [pilotName, setPilotName] = useState<string | null>(null);

  const [loginPassword, setLoginPassword] = useState('');
  const [registerUsername, setRegisterUsername] = useState('');
  const [registerEmail, setRegisterEmail] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerConfirmPassword, setRegisterConfirmPassword] = useState('');
  const [registerCodeDigits, setRegisterCodeDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [registerCodeSent, setRegisterCodeSent] = useState(false);
  const [registerEmailVerified, setRegisterEmailVerified] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [emailCodeDigits, setEmailCodeDigits] = useState<string[]>(['', '', '', '', '', '']);

  const [oauthState, setOauthState] = useState<string | null>(null);
  const [bootstrapToken, setBootstrapToken] = useState<string | null>(null);
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [sendingRegisterCode, setSendingRegisterCode] = useState(false);
  const [verifyingRegisterCode, setVerifyingRegisterCode] = useState(false);
  const [registerSendCodeResendAt, setRegisterSendCodeResendAt] = useState<number>(0);
  const [importSendCodeResendAt, setImportSendCodeResendAt] = useState<number>(0);
  const [tickNow, setTickNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string>(copy.login.hints.enterPilotUsername);
  const emailCodeRefs = useRef<Array<HTMLInputElement | null>>([]);
  const registerCodeRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoVerifyCodeRef = useRef('');
  const autoVerifyRegisterCodeRef = useRef('');

  const emailCode = useMemo(() => emailCodeDigits.join(''), [emailCodeDigits]);
  const registerCode = useMemo(() => registerCodeDigits.join(''), [registerCodeDigits]);
  const registerSendCodeCooldown = useMemo(
    () => Math.max(0, Math.ceil((registerSendCodeResendAt - tickNow) / 1000)),
    [registerSendCodeResendAt, tickNow],
  );
  const importSendCodeCooldown = useMemo(
    () => Math.max(0, Math.ceil((importSendCodeResendAt - tickNow) / 1000)),
    [importSendCodeResendAt, tickNow],
  );
  const flowStep = step === 'external_profile' ? 2 : 1;
  const flowViewKey = `${mode}:${step}`;
  const pageHint = useMemo(() => {
    if (mode === 'login') return copy.login.hints.signInCredentials;
    if (mode === 'register_choice') return copy.login.hints.chooseRegistrationPath;
    if (mode === 'register_direct') return copy.login.hints.directRegister;
    return hint;
  }, [copy.login.hints.chooseRegistrationPath, copy.login.hints.directRegister, copy.login.hints.signInCredentials, hint, mode]);
  const pageTitle = useMemo(() => {
    if (mode === 'login') return copy.login.pageTitles.welcomeBack;
    if (mode === 'register_choice') return copy.login.pageTitles.createAccount;
    if (mode === 'register_direct') return copy.login.pageTitles.directRegistration;
    if (step === 'external_authorize') return copy.login.pageTitles.connectVaProfile;
    if (step === 'external_profile') return copy.login.pageTitles.completeSetup;
    return copy.login.pageTitles.importPilotProfile;
  }, [copy.login.pageTitles, mode, step]);
  const pageCaption = useMemo(() => {
    if (mode === 'login') return copy.login.pageCaptions.login;
    return pageHint;
  }, [copy.login.pageCaptions.login, mode, pageHint]);

  const canSubmitBootstrap = useMemo(() => {
    return Boolean(
      bootstrapToken &&
        emailVerified &&
        newPassword.length >= 8 &&
        newPassword === confirmPassword,
    );
  }, [bootstrapToken, emailVerified, newPassword, confirmPassword]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTickNow(Date.now());
    }, 500);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!oauthState || !resolvedUsername) return;
    if (step !== 'external_authorize' && step !== 'external_profile') return;

    let stopped = false;
    setAuthorizing(true);
    setHint(copy.login.hints.browserAuthorizationOpened);

    const poll = async () => {
      if (stopped) return;

      try {
        const result = await pollExternalOauth(resolvedUsername, oauthState);
        if (stopped) return;

        if (result.status === 'verified') {
          setBootstrapToken(result.bootstrapToken);
          setAuthorizing(false);
          setStep('external_profile');
          setHint(copy.login.hints.authorizationCompleted);
          return;
        }

        if (result.status === 'failed' || result.status === 'expired') {
          setAuthorizing(false);
          setOauthState(null);
          setBootstrapToken(null);
          setError(result.error ?? copy.login.errors.authorizationFailed);
          return;
        }
      } catch (err) {
        if (!stopped) {
          setAuthorizing(false);
          setOauthState(null);
          setBootstrapToken(null);
          setError(formatError(err, copy.login));
        }
        return;
      }

      window.setTimeout(poll, 1500);
    };

    void poll();
    return () => {
      stopped = true;
    };
  }, [
    copy.login.errors.authorizationFailed,
    copy.login.hints.authorizationCompleted,
    copy.login.hints.browserAuthorizationOpened,
    oauthState,
    pollExternalOauth,
    resolvedUsername,
    step,
  ]);

  const handlePrecheck = async () => {
    const username =
      mode === 'register_import'
        ? buildImportCallsign(importPrefix, usernameInput)
        : normalizeUsername(usernameInput);
    if (!username) {
      setError(mode === 'register_import' ? copy.login.errors.enterCallsignNumber : copy.login.errors.enterUsername);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await precheck(username);
      setResolvedUsername(username);
      setPilotName(result.pilot?.name ?? null);
      setEmailInput(result.pilot?.email ?? '');
      setEmailVerified(Boolean(result.hasVerifiedEmail || result.pilot?.email_verified_at));

      if (result.hasPassword) {
        setError(copy.login.errors.existingPassword);
      } else {
        setStep('external_authorize');
        setHint(copy.login.hints.firstLoginSetup);
      }
    } catch (err) {
      setError(formatError(err, copy.login, 'precheck'));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordLogin = async () => {
    const email = loginIdentifier.trim().toLowerCase();
    if (!email) {
      setError(copy.login.errors.enterEmail);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError(copy.login.errors.invalidEmail);
      return;
    }
    if (!loginPassword) {
      setError(copy.login.errors.enterPassword);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await loginWithPassword(email, loginPassword);
      navigate('/', { replace: true });
    } catch (err) {
      setError(formatError(err, copy.login));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDirectRegister = async () => {
    const username = normalizeUsername(registerUsername);
    const email = registerEmail.trim();
    if (!username) {
      setError(copy.login.errors.enterUsername);
      return;
    }
    if (!email) {
      setError(copy.login.errors.enterEmailAddress);
      return;
    }
    if (!registerEmailVerified) {
      setError(copy.login.errors.verifyEmailBeforeCreate);
      return;
    }
    if (registerPassword.length < 8) {
      setError(copy.login.errors.passwordTooShort);
      return;
    }
    if (registerPassword !== registerConfirmPassword) {
      setError(copy.login.errors.passwordsMismatch);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await registerLocal({ username, email, password: registerPassword });
      navigate('/', { replace: true });
    } catch (err) {
      setError(formatError(err, copy.login));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartAuthorization = async () => {
    setError(null);
    setBootstrapToken(null);
    setOauthState(null);
    setAuthorizing(true);

    try {
      const started = await startExternalOauth(resolvedUsername);
      setOauthState(started.state);
      await launchAuthorization(started.authorizeUrl);
    } catch (err) {
      setAuthorizing(false);
      setError(formatError(err, copy.login));
    }
  };

  const handleSendEmailCode = async () => {
    if (!bootstrapToken) {
      setError(copy.login.errors.finishBrowserAuthorization);
      return;
    }

    if (!emailInput.trim()) {
      setError(copy.login.errors.enterEmailAddress);
      return;
    }

    setSendingCode(true);
    setError(null);
    try {
      const sent = await sendEmailVerificationCode({
        username: resolvedUsername,
        bootstrapToken,
        email: emailInput.trim(),
      });
      setImportSendCodeResendAt(Date.now() + SEND_CODE_COOLDOWN_SECONDS * 1000);
      setEmailCodeSent(true);
      setEmailVerified(false);
      setEmailCodeDigits(['', '', '', '', '', '']);
      autoVerifyCodeRef.current = '';
      window.setTimeout(() => {
        emailCodeRefs.current[0]?.focus();
      }, 20);
      setHint(
        sent.delivered
          ? copy.login.hints.codeSent
          : copy.login.hints.codeGenerated,
      );
    } catch (err) {
      setError(formatError(err, copy.login));
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyEmailCode = async (providedCode?: string) => {
    if (!bootstrapToken) {
      setError(copy.login.errors.finishBrowserAuthorization);
      return;
    }

    const codeToVerify = (providedCode ?? emailCode).trim();
    if (!/^\d{6}$/.test(codeToVerify)) {
      setError(copy.login.errors.codeMustBeSixDigits);
      return;
    }

    setVerifyingCode(true);
    setError(null);
    try {
      await verifyEmailCode({
        username: resolvedUsername,
        bootstrapToken,
        email: emailInput.trim(),
        code: codeToVerify,
      });
      setEmailVerified(true);
      autoVerifyCodeRef.current = codeToVerify;
      setHint(copy.login.hints.emailVerifiedPassword);
    } catch (err) {
      setError(formatError(err, copy.login));
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleEmailCodeDigitChange = (index: number, rawValue: string) => {
    const nextDigit = rawValue.replace(/\D/g, '').slice(-1);
    setEmailVerified(false);
    setEmailCodeDigits((current) => {
      const next = [...current];
      next[index] = nextDigit;
      return next;
    });
    if (nextDigit && index < 5) {
      emailCodeRefs.current[index + 1]?.focus();
    }
  };

  const handleEmailCodeKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !emailCodeDigits[index] && index > 0) {
      emailCodeRefs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      emailCodeRefs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault();
      emailCodeRefs.current[index + 1]?.focus();
    }
  };

  const handleEmailCodePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    event.preventDefault();
    setEmailVerified(false);
    setEmailCodeDigits([
      pasted[0] ?? '',
      pasted[1] ?? '',
      pasted[2] ?? '',
      pasted[3] ?? '',
      pasted[4] ?? '',
      pasted[5] ?? '',
    ]);
    const focusIndex = Math.min(5, pasted.length);
    emailCodeRefs.current[focusIndex === 6 ? 5 : focusIndex]?.focus();
  };

  const handleSendRegisterCode = async () => {
    const username = normalizeUsername(registerUsername);
    const email = registerEmail.trim();
    if (!username) {
      setError(copy.login.errors.enterUsername);
      return;
    }
    if (!email) {
      setError(copy.login.errors.enterEmailAddress);
      return;
    }
    setSendingRegisterCode(true);
    setError(null);
    try {
      const sent = await sendRegisterVerificationCode({ username, email });
      setRegisterSendCodeResendAt(Date.now() + SEND_CODE_COOLDOWN_SECONDS * 1000);
      setRegisterCodeSent(true);
      setRegisterEmailVerified(false);
      setRegisterCodeDigits(['', '', '', '', '', '']);
      autoVerifyRegisterCodeRef.current = '';
      window.setTimeout(() => {
        registerCodeRefs.current[0]?.focus();
      }, 20);
      setHint(
        sent.delivered
          ? copy.login.hints.codeSent
          : copy.login.hints.codeGenerated,
      );
    } catch (err) {
      setError(formatError(err, copy.login, 'register_direct_email'));
    } finally {
      setSendingRegisterCode(false);
    }
  };

  const handleVerifyRegisterCode = async (providedCode?: string) => {
    const username = normalizeUsername(registerUsername);
    const email = registerEmail.trim();
    const code = (providedCode ?? registerCode).trim();
    if (!username) {
      setError(copy.login.errors.enterUsername);
      return;
    }
    if (!email) {
      setError(copy.login.errors.enterEmailAddress);
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError(copy.login.errors.codeMustBeSixDigits);
      return;
    }
    setVerifyingRegisterCode(true);
    setError(null);
    try {
      await verifyRegisterVerificationCode({ username, email, code });
      setRegisterEmailVerified(true);
      autoVerifyRegisterCodeRef.current = code;
      setHint(copy.login.hints.emailVerifiedRegister);
    } catch (err) {
      setError(formatError(err, copy.login, 'register_direct_email'));
    } finally {
      setVerifyingRegisterCode(false);
    }
  };

  const handleRegisterCodeDigitChange = (index: number, rawValue: string) => {
    const nextDigit = rawValue.replace(/\D/g, '').slice(-1);
    setRegisterEmailVerified(false);
    setRegisterCodeDigits((current) => {
      const next = [...current];
      next[index] = nextDigit;
      return next;
    });
    if (nextDigit && index < 5) {
      registerCodeRefs.current[index + 1]?.focus();
    }
  };

  const handleRegisterCodeKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !registerCodeDigits[index] && index > 0) {
      registerCodeRefs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      registerCodeRefs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault();
      registerCodeRefs.current[index + 1]?.focus();
    }
  };

  const handleRegisterCodePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    event.preventDefault();
    setRegisterEmailVerified(false);
    setRegisterCodeDigits([
      pasted[0] ?? '',
      pasted[1] ?? '',
      pasted[2] ?? '',
      pasted[3] ?? '',
      pasted[4] ?? '',
      pasted[5] ?? '',
    ]);
    const focusIndex = Math.min(5, pasted.length);
    registerCodeRefs.current[focusIndex === 6 ? 5 : focusIndex]?.focus();
  };

  useEffect(() => {
    if (!bootstrapToken || !emailCodeSent || emailVerified || verifyingCode) return;
    if (!/^\d{6}$/.test(emailCode)) {
      autoVerifyCodeRef.current = '';
      return;
    }
    if (autoVerifyCodeRef.current === emailCode) return;
    autoVerifyCodeRef.current = emailCode;
    void handleVerifyEmailCode(emailCode);
  }, [bootstrapToken, emailCode, emailCodeSent, emailVerified, verifyingCode]);

  useEffect(() => {
    if (!registerCodeSent || registerEmailVerified || verifyingRegisterCode) return;
    if (!/^\d{6}$/.test(registerCode)) {
      autoVerifyRegisterCodeRef.current = '';
      return;
    }
    if (autoVerifyRegisterCodeRef.current === registerCode) return;
    autoVerifyRegisterCodeRef.current = registerCode;
    void handleVerifyRegisterCode(registerCode);
  }, [registerCode, registerCodeSent, registerEmailVerified, verifyingRegisterCode]);

  const handleFinalize = async () => {
    if (!bootstrapToken) {
      setError(copy.login.errors.completeBrowserAuthorization);
      return;
    }

    if (!emailVerified) {
      setError(copy.login.errors.verifyEmailBeforePassword);
      return;
    }

    if (newPassword.length < 8) {
      setError(copy.login.errors.newPasswordTooShort);
      return;
    }

    if (newPassword !== confirmPassword) {
      setError(copy.login.errors.passwordsMismatch);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await bootstrapAndSetPassword({
        username: resolvedUsername,
        bootstrapToken,
        newPassword,
      });
      navigate('/', { replace: true });
    } catch (err) {
      setError(formatError(err, copy.login));
    } finally {
      setSubmitting(false);
    }
  };

  const handleWindowDrag = async (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    try {
      await getCurrentWindow().startDragging();
    } catch {
      // Browser preview does not expose Tauri's window API.
    }
  };

  const handleWindowMinimize = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    try {
      await getCurrentWindow().minimize();
    } catch {
      // Browser preview does not expose Tauri's window API.
    }
  };

  const handleWindowClose = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    try {
      await getCurrentWindow().close();
    } catch {
      window.close();
    }
  };

  return (
    <div className="login-page-shell">
      <div className="login-window-drag-strip" onMouseDown={handleWindowDrag} />
      <div className="login-window-controls">
        <button type="button" onClick={handleWindowMinimize} aria-label={copy.titleBar.minimize}>
          <Minus className="h-4 w-4" />
        </button>
        <button type="button" onClick={handleWindowClose} aria-label={copy.titleBar.close}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <section className="login-form-column">
        <div className="login-brand-row" aria-label={copy.common.appName}>
          <span className="login-brand-mark">{copy.common.appShortName}</span>
          <span className="login-brand-copy">{copy.common.appName}</span>
        </div>

        <div className="login-form-frame">
            <h1 className="login-title">{pageTitle}</h1>
            <p className="login-caption">{pageCaption}</p>

            {mode === 'register_import' && (step === 'external_authorize' || step === 'external_profile') ? (
              <div className="mt-4 rounded-[10px] border border-white/[0.06] bg-[#121212] px-3 py-2.5">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.12em] text-[#7f8794]">
                  <span>{copy.login.initializationFlow}</span>
                  <span>{format(copy.login.stepCounter, { current: flowStep })}</span>
                </div>
                <div className="mt-2 flex items-center gap-2.5">
                  <div
                    className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-mono transition-colors duration-400 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] ${
                      flowStep >= 1
                        ? 'border-[#d9dee7]/80 bg-[#d9dee7]/12 text-[#e5e7eb]'
                        : 'border-white/[0.12] bg-transparent text-[#7f8794]'
                    }`}
                  >
                    1
                  </div>
                  <div className="relative h-px flex-1 overflow-hidden rounded-full bg-white/[0.12]">
                    <div
                      className="absolute inset-y-0 left-0 bg-[#d9dee7]/70 transition-all duration-500 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)]"
                      style={{ width: flowStep >= 2 ? '100%' : '0%' }}
                    />
                  </div>
                  <div
                    className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-mono transition-colors duration-400 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] ${
                      flowStep >= 2
                        ? 'border-[#d9dee7]/80 bg-[#d9dee7]/12 text-[#e5e7eb]'
                        : 'border-white/[0.12] bg-transparent text-[#7f8794]'
                    }`}
                  >
                    2
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] text-[#8f97a4]">
                  <span className={flowStep >= 1 ? 'text-[#d4dae5]' : ''}>{copy.login.browserAuthorization}</span>
                  <span className={flowStep >= 2 ? 'text-[#d4dae5]' : ''}>{copy.login.emailAndPassword}</span>
                </div>
              </div>
            ) : null}

            <div className="mt-6 space-y-3">
              <div key={flowViewKey} className="codex-step-swap space-y-3">
              {mode === 'login' ? (
                <>
                  <form
                    className="login-primary-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handlePasswordLogin();
                    }}
                  >
                    <label className="login-field">
                      <span className="sr-only">{copy.login.email}</span>
                      <UserCircle2 className="h-4 w-4" />
                      <input
                        value={loginIdentifier}
                        onChange={(event) => setLoginIdentifier(event.target.value)}
                        placeholder={copy.login.emailPlaceholder}
                        className="login-field-input"
                      />
                    </label>
                    <label className="login-field">
                      <span className="sr-only">{copy.login.password}</span>
                      <KeyRound className="h-4 w-4" />
                      <input
                        type="password"
                        value={loginPassword}
                        onChange={(event) => setLoginPassword(event.target.value)}
                        placeholder={copy.login.passwordPlaceholder}
                        className="login-field-input"
                      />
                    </label>
                    <button type="submit" disabled={submitting} className="login-submit-button">
                      <LogIn className="h-4 w-4" />
                      {submitting ? copy.login.actions.signingIn : copy.login.actions.signIn}
                    </button>
                  </form>

                  <p className="login-register-copy">
                    {copy.login.newToApp}{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register_direct');
                        setError(null);
                      }}
                    >
                      {copy.login.createAccount}
                    </button>
                  </p>
                </>
              ) : null}

              {mode === 'register_choice' ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      onClick={() => {
                        setMode('register_direct');
                        setError(null);
                      }}
                      className="group relative overflow-hidden rounded-[12px] border border-white/[0.08] bg-[linear-gradient(160deg,rgba(255,255,255,0.05),rgba(255,255,255,0.015)_52%,rgba(255,255,255,0.01))] p-4 text-left transition-all duration-300 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-[1px] hover:border-white/[0.16] hover:bg-[linear-gradient(160deg,rgba(255,255,255,0.085),rgba(255,255,255,0.02)_55%,rgba(255,255,255,0.01))]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[14px] font-medium tracking-[0.01em] text-[#e5e7eb]">{copy.login.directRegister}</p>
                          <p className="mt-1 text-[11px] leading-5 text-[#8f97a4]">
                            {copy.login.directRegisterDescription}
                          </p>
                        </div>
                        <UserPlus2 className="mt-0.5 h-4 w-4 shrink-0 text-[#a3adba] transition-colors duration-200 group-hover:text-[#dce2ec]" />
                      </div>
                      <div className="mt-3 text-[10px] uppercase tracking-[0.14em] text-[#6b7280]">
                        {copy.login.emailVerificationRequired}
                      </div>
                    </button>
                    <button
                      onClick={() => {
                        setMode('register_import');
                        setStep('username');
                        setError(null);
                        setHint(copy.login.hints.beginImport);
                      }}
                      className="group relative overflow-hidden rounded-[12px] border border-white/[0.08] bg-[linear-gradient(160deg,rgba(255,255,255,0.05),rgba(255,255,255,0.015)_52%,rgba(255,255,255,0.01))] p-4 text-left transition-all duration-300 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-[1px] hover:border-white/[0.16] hover:bg-[linear-gradient(160deg,rgba(255,255,255,0.085),rgba(255,255,255,0.02)_55%,rgba(255,255,255,0.01))]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[14px] font-medium tracking-[0.01em] text-[#e5e7eb]">{copy.login.importFromVirtualAirline}</p>
                          <p className="mt-1 text-[11px] leading-5 text-[#8f97a4]">
                            {copy.login.importFromVirtualAirlineDescription}
                          </p>
                        </div>
                        <DatabaseZap className="mt-0.5 h-4 w-4 shrink-0 text-[#a3adba] transition-colors duration-200 group-hover:text-[#dce2ec]" />
                      </div>
                      <div className="mt-3 text-[10px] uppercase tracking-[0.14em] text-[#6b7280]">
                        {copy.login.recommendedForExistingVaUsers}
                      </div>
                    </button>
                  </div>
                  <div className="flex items-center justify-end">
                    <button
                      onClick={() => {
                        setMode('login');
                        setError(null);
                      }}
                      className="h-9 rounded-[9px] border border-white/[0.06] px-3 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                    >
                      {copy.login.backToLogin}
                    </button>
                  </div>
                </>
              ) : null}

              {mode === 'register_direct' ? (
                <>
                  <label className="login-field">
                    <span className="sr-only">{copy.login.username}</span>
                    <UserCircle2 className="h-4 w-4" />
                    <input
                      value={registerUsername}
                      onChange={(event) => {
                        setRegisterUsername(event.target.value);
                        setRegisterCodeSent(false);
                        setRegisterEmailVerified(false);
                        setRegisterCodeDigits(['', '', '', '', '', '']);
                        autoVerifyRegisterCodeRef.current = '';
                      }}
                      placeholder={copy.login.usernamePlaceholder}
                      className="login-field-input"
                    />
                  </label>
                  <label className="login-field">
                    <span className="sr-only">{copy.login.email}</span>
                    <Mail className="h-4 w-4" />
                    <input
                      value={registerEmail}
                      onChange={(event) => {
                        setRegisterEmail(event.target.value);
                        setRegisterCodeSent(false);
                        setRegisterEmailVerified(false);
                        setRegisterCodeDigits(['', '', '', '', '', '']);
                        autoVerifyRegisterCodeRef.current = '';
                      }}
                      placeholder={copy.login.emailPlaceholder}
                      className="login-field-input"
                    />
                  </label>
                  <div className="login-verification-panel">
                    <p className="login-section-label">{copy.login.emailVerification}</p>
                    <div className="login-verification-send">
                      <div className="login-verification-note">
                        {copy.login.verifyEmailBeforeAccountCreation}
                      </div>
                      <button
                        disabled={sendingRegisterCode || submitting || registerSendCodeCooldown > 0}
                        onClick={handleSendRegisterCode}
                        className="login-secondary-button"
                      >
                        {sendingRegisterCode
                          ? copy.login.actions.sending
                          : registerSendCodeCooldown > 0
                            ? `${registerSendCodeCooldown}s`
                            : registerCodeSent
                              ? copy.login.actions.resendCode
                              : copy.login.actions.sendCode}
                      </button>
                    </div>

                    <div className="login-code-section">
                      <span className="login-section-label">{copy.login.digitCode}</span>
                      <div className="login-code-row">
                        {registerCodeDigits.map((digit, index) => (
                          <input
                            key={`register-code-${index}`}
                            ref={(node) => {
                              registerCodeRefs.current[index] = node;
                            }}
                            value={digit}
                            inputMode="numeric"
                            maxLength={1}
                            onChange={(event) => handleRegisterCodeDigitChange(index, event.target.value)}
                            onKeyDown={(event) => handleRegisterCodeKeyDown(index, event)}
                            onPaste={handleRegisterCodePaste}
                            className="login-code-input"
                          />
                        ))}
                        <div className="login-code-status">
                          {verifyingRegisterCode ? (
                            <span>{copy.login.verifying}</span>
                          ) : registerEmailVerified ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-300" />
                          ) : null}
                        </div>
                      </div>
                      {!registerCodeSent ? (
                        <p className="login-helper-text">{copy.login.sendCodeFirst}</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="login-split-fields">
                    <label className="login-field">
                      <span className="sr-only">{copy.login.password}</span>
                      <KeyRound className="h-4 w-4" />
                      <input
                        type="password"
                        value={registerPassword}
                        onChange={(event) => setRegisterPassword(event.target.value)}
                        placeholder={copy.login.password}
                        className="login-field-input"
                      />
                    </label>
                    <label className="login-field">
                      <span className="sr-only">{copy.login.confirmPassword}</span>
                      <ShieldCheck className="h-4 w-4" />
                      <input
                        type="password"
                        value={registerConfirmPassword}
                        onChange={(event) => setRegisterConfirmPassword(event.target.value)}
                        placeholder={copy.login.confirmPassword}
                        className="login-field-input"
                      />
                    </label>
                  </div>
                  <div className="login-action-row">
                    <button
                      disabled={submitting || !registerEmailVerified}
                      onClick={handleDirectRegister}
                      className="login-submit-button"
                    >
                      <UserPlus2 className="h-4 w-4" />
                      {submitting ? copy.login.actions.registering : copy.login.actions.createAccount}
                    </button>
                    <button
                      onClick={() => {
                        setMode('login');
                        setError(null);
                      }}
                      className="login-outline-button"
                    >
                      {copy.common.actions.back}
                    </button>
                  </div>
                </>
              ) : null}

              {mode === 'register_import' && step === 'username' ? (
                <>
                  <label className="block">
                    <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.callsign}</span>
                    <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-2">
                      <div className="rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 py-2">
                        <span className="block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.prefix}</span>
                        <span className="mt-1 block font-mono text-[14px] uppercase tracking-[0.08em] text-[#e5e7eb]">
                          {importPrefix}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                        <UserCircle2 className="h-4 w-4 text-[#6b7280]" />
                        <input
                          value={usernameInput}
                          onChange={(event) => setUsernameInput(normalizeCallsignNumber(event.target.value))}
                          placeholder="0002"
                          className="h-11 w-full border-0 bg-transparent font-mono text-[14px] tracking-[0.08em] text-[#e5e7eb] outline-none placeholder:text-[#4b5563]"
                        />
                      </div>
                    </div>
                  </label>
                  <div className="rounded-[10px] border border-white/[0.06] bg-[#0f0f0f] px-3 py-2 text-[11px] text-[#9ca3af]">
                    {format(copy.login.callsignLine, {
                      callsign: buildImportCallsign(importPrefix, usernameInput) || copy.common.unavailable,
                    })}
                  </div>
                  <button
                    disabled={submitting}
                    onClick={handlePrecheck}
                    className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-4 text-[12px] text-[#d1d5db] hover:bg-[#1f1f1f] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                    {submitting ? copy.common.checking : copy.login.actions.continue}
                  </button>
                  <button
                    onClick={() => {
                      setMode('register_choice');
                      setError(null);
                    }}
                    className="h-10 rounded-[10px] border border-white/[0.06] px-3 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                  >
                    {copy.common.actions.back}
                  </button>
                </>
              ) : null}

              {mode === 'register_import' && step === 'external_authorize' ? (
                <div className="rounded-[12px] border border-white/[0.06] bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.06),transparent_42%),#111111] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.stepOne}</div>
                      <div className="mt-1 text-[16px] font-medium text-[#e5e7eb]">{copy.login.browserAuthorization}</div>
                      <div className="mt-1 text-[12px] leading-5 text-[#8f97a4]">
                        {copy.login.authorizeDescription}
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-white/[0.07] bg-[#181818] p-2">
                      <ShieldCheck className="h-4 w-4 text-[#d7dce6]" />
                    </div>
                  </div>

                  <div className="mt-4 rounded-[10px] border border-white/[0.06] bg-[#0f0f0f] px-3 py-2 text-[11px] text-[#9ca3af]">
                    {format(copy.login.usernameLine, { username: resolvedUsername })}
                    {pilotName ? <span className="ml-2 text-[#6b7280]">({pilotName})</span> : null}
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      disabled={authorizing || submitting}
                      onClick={handleStartAuthorization}
                      className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.1] bg-[#1b1b1b] px-4 text-[12px] text-[#d9dde5] hover:bg-[#232323] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {authorizing ? copy.login.waitingAuthorization : copy.login.openBrowserAuthorization}
                    </button>
                    <span className="text-[11px] text-[#6b7280]">
                      {bootstrapToken ? copy.login.authorizationDone : copy.login.authorizationPending}
                    </span>
                  </div>

                  <div className="mt-4 flex items-center gap-2">
                    <button
                      onClick={() => {
                        setStep('username');
                        setError(null);
                        setOauthState(null);
                        setBootstrapToken(null);
                        setEmailCodeSent(false);
                        setEmailVerified(false);
                        setEmailCodeDigits(['', '', '', '', '', '']);
                        setNewPassword('');
                        setConfirmPassword('');
                      }}
                      className="h-10 rounded-[10px] border border-white/[0.06] px-3 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                    >
                      {copy.common.actions.back}
                    </button>
                  </div>
                </div>
              ) : null}

              {mode === 'register_import' && step === 'external_profile' ? (
                <div className="space-y-3 rounded-[12px] border border-white/[0.06] bg-[#111111] p-4">
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.stepTwo}</div>
                    <div className="mt-1 text-[16px] font-medium text-[#e5e7eb]">{copy.login.verifyEmailAndSetPassword}</div>
                  </div>

                  <div className="rounded-[10px] border border-white/[0.06] bg-[#0f0f0f] p-3">
                    <p className="mb-2 text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.emailVerification}</p>
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <label className="block">
                        <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.email}</span>
                        <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                          <Mail className="h-4 w-4 text-[#6b7280]" />
                          <input
                            value={emailInput}
                            onChange={(event) => setEmailInput(event.target.value)}
                            placeholder={copy.login.emailPlaceholder}
                            className="h-10 w-full border-0 bg-transparent text-[13px] text-[#e5e7eb] outline-none placeholder:text-[#4b5563]"
                          />
                        </div>
                      </label>
                      <button
                        disabled={!bootstrapToken || sendingCode || submitting || importSendCodeCooldown > 0}
                        onClick={handleSendEmailCode}
                        className="mt-[22px] h-10 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-3 text-[12px] text-[#d1d5db] hover:bg-[#232323] disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        {sendingCode
                          ? copy.login.actions.sending
                          : importSendCodeCooldown > 0
                            ? `${importSendCodeCooldown}s`
                            : emailCodeSent
                              ? copy.login.actions.resendCode
                              : copy.login.actions.sendCode}
                      </button>
                    </div>

                    <div className="mt-3">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.digitCode}</span>
                      <div className="flex w-full items-center justify-between gap-3">
                        {emailCodeDigits.map((digit, index) => (
                          <input
                            key={`email-code-${index}`}
                            ref={(node) => {
                              emailCodeRefs.current[index] = node;
                            }}
                            value={digit}
                            inputMode="numeric"
                            maxLength={1}
                            onChange={(event) => handleEmailCodeDigitChange(index, event.target.value)}
                            onKeyDown={(event) => handleEmailCodeKeyDown(index, event)}
                            onPaste={handleEmailCodePaste}
                            className="h-10 w-10 rounded-[9px] border border-white/[0.08] bg-[#111111] text-center font-mono text-[15px] text-[#e5e7eb] outline-none focus:border-white/[0.2]"
                          />
                        ))}
                        <div className="ml-2 flex h-10 items-center">
                          {verifyingCode ? (
                            <span className="text-[11px] text-[#8f97a4]">{copy.login.verifying}</span>
                          ) : emailVerified ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-300" />
                          ) : null}
                        </div>
                      </div>
                      {!emailCodeSent ? (
                        <p className="mt-1 text-[11px] text-[#6b7280]">{copy.login.sendCodeFirst}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.newPassword}</span>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 text-[13px] text-[#e5e7eb] outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">{copy.login.confirmPassword}</span>
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 text-[13px] text-[#e5e7eb] outline-none"
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      disabled={!canSubmitBootstrap || submitting}
                      onClick={handleFinalize}
                      className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-4 text-[12px] text-[#d1d5db] hover:bg-[#232323] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {submitting ? copy.login.initializing : copy.login.finishInitialization}
                    </button>
                    <button
                      onClick={() => {
                        setStep('external_authorize');
                        setError(null);
                        setEmailCodeSent(false);
                        setEmailVerified(false);
                        setEmailCodeDigits(['', '', '', '', '', '']);
                        setNewPassword('');
                        setConfirmPassword('');
                      }}
                      className="h-10 rounded-[10px] border border-white/[0.06] px-3 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                    >
                      {copy.common.actions.back}
                    </button>
                  </div>
                </div>
              ) : null}

              </div>

              {error ? (
                <div className="flex items-start gap-2 rounded-[10px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}
            </div>
        </div>
      </section>

      <aside className="login-visual-column" aria-hidden="true">
        <img className="login-visual-image" src="/profile-background.png" alt="" />
        <div className="login-visual-shade" />
      </aside>
    </div>
  );
}

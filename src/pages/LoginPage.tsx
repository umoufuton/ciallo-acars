import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  DatabaseZap,
  ExternalLink,
  KeyRound,
  LogIn,
  Mail,
  ShieldCheck,
  UserPlus2,
  UserCircle2,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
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

function formatError(error: unknown, context: ErrorContext = 'default') {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Authentication failed, please verify credentials and retry.';
    if (error.status === 404) {
      if (context === 'precheck') return 'Pilot not found, please check username.';
      if (context === 'register_direct_email') {
        return 'Direct register email verification service is unavailable. Please contact admin to enable register send-code / verify-code APIs.';
      }
      return 'Requested resource was not found.';
    }
    if (error.status === 409) return 'Initialization state conflict, please restart login flow.';
    if (error.status === 410) return 'Verification code expired, please request a new code.';
    if (error.status === 429) return 'Too many requests, please wait and retry.';
    if (error.status === 503) {
      if (context === 'register_direct_email') return 'Direct register verification service is temporarily unavailable.';
      return 'External platform is temporarily unavailable.';
    }
    return error.message;
  }

  if (error instanceof Error) return error.message;
  return 'Request failed, please retry.';
}

async function launchAuthorization(url: string) {
  try {
    await invoke('plugin:opener|open_url', { url });
    return;
  } catch {
    // Fallback below.
  }

  try {
    const opener = await import('@tauri-apps/plugin-opener');
    await opener.openUrl(url);
    return;
  } catch {
    // Fallback below.
  }

  const popup = window.open(url, '_blank', 'noopener,noreferrer');
  if (!popup) {
    window.location.href = url;
  }
}

export function LoginPage() {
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
  const [hint, setHint] = useState<string>('Enter your pilot username to begin login.');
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
    if (mode === 'login') return 'Sign in with your local account credentials.';
    if (mode === 'register_choice') return 'Choose a registration path to continue.';
    if (mode === 'register_direct') return 'Create a local account without external platform verification.';
    return hint;
  }, [hint, mode]);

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
    setHint('Browser authorization opened. Complete authorization and return to client.');

    const poll = async () => {
      if (stopped) return;

      try {
        const result = await pollExternalOauth(resolvedUsername, oauthState);
        if (stopped) return;

        if (result.status === 'verified') {
          setBootstrapToken(result.bootstrapToken);
          setAuthorizing(false);
          setStep('external_profile');
          setHint('Authorization completed. Verify email, then set password to finish initialization.');
          return;
        }

        if (result.status === 'failed' || result.status === 'expired') {
          setAuthorizing(false);
          setOauthState(null);
          setBootstrapToken(null);
          setError(result.error ?? 'Authorization failed, please retry.');
          return;
        }
      } catch (err) {
        if (!stopped) {
          setAuthorizing(false);
          setOauthState(null);
          setBootstrapToken(null);
          setError(formatError(err));
        }
        return;
      }

      window.setTimeout(poll, 1500);
    };

    void poll();
    return () => {
      stopped = true;
    };
  }, [oauthState, pollExternalOauth, resolvedUsername, step]);

  const handlePrecheck = async () => {
    const username =
      mode === 'register_import'
        ? buildImportCallsign(importPrefix, usernameInput)
        : normalizeUsername(usernameInput);
    if (!username) {
      setError(mode === 'register_import' ? 'Please enter callsign number.' : 'Please enter username.');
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
        setError('This account already has a local password. Please go back and sign in directly.');
      } else {
        setStep('external_authorize');
        setHint('First login requires browser auth, email verification, and password setup.');
      }
    } catch (err) {
      setError(formatError(err, 'precheck'));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordLogin = async () => {
    const email = loginIdentifier.trim().toLowerCase();
    if (!email) {
      setError('Please enter email.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!loginPassword) {
      setError('Please enter password.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await loginWithPassword(email, loginPassword);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDirectRegister = async () => {
    const username = normalizeUsername(registerUsername);
    const email = registerEmail.trim();
    if (!username) {
      setError('Please enter username.');
      return;
    }
    if (!email) {
      setError('Please enter email address.');
      return;
    }
    if (!registerEmailVerified) {
      setError('Please verify email before creating account.');
      return;
    }
    if (registerPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (registerPassword !== registerConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await registerLocal({ username, email, password: registerPassword });
    } catch (err) {
      setError(formatError(err));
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
      setError(formatError(err));
    }
  };

  const handleSendEmailCode = async () => {
    if (!bootstrapToken) {
      setError('Finish browser authorization first.');
      return;
    }

    if (!emailInput.trim()) {
      setError('Please enter email address.');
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
          ? 'Verification code sent. Check your inbox and enter the 6-digit code.'
          : 'Verification code generated. Email provider is not configured, check server logs for test code.',
      );
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyEmailCode = async (providedCode?: string) => {
    if (!bootstrapToken) {
      setError('Finish browser authorization first.');
      return;
    }

    const codeToVerify = (providedCode ?? emailCode).trim();
    if (!/^\d{6}$/.test(codeToVerify)) {
      setError('Verification code must be 6 digits.');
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
      setHint('Email verified. You can now complete password setup.');
    } catch (err) {
      setError(formatError(err));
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
      setError('Please enter username.');
      return;
    }
    if (!email) {
      setError('Please enter email address.');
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
          ? 'Verification code sent. Check your inbox and enter the 6-digit code.'
          : 'Verification code generated. Email provider is not configured, check server logs for test code.',
      );
    } catch (err) {
      setError(formatError(err, 'register_direct_email'));
    } finally {
      setSendingRegisterCode(false);
    }
  };

  const handleVerifyRegisterCode = async (providedCode?: string) => {
    const username = normalizeUsername(registerUsername);
    const email = registerEmail.trim();
    const code = (providedCode ?? registerCode).trim();
    if (!username) {
      setError('Please enter username.');
      return;
    }
    if (!email) {
      setError('Please enter email address.');
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError('Verification code must be 6 digits.');
      return;
    }
    setVerifyingRegisterCode(true);
    setError(null);
    try {
      await verifyRegisterVerificationCode({ username, email, code });
      setRegisterEmailVerified(true);
      autoVerifyRegisterCodeRef.current = code;
      setHint('Email verified. You can now complete direct registration.');
    } catch (err) {
      setError(formatError(err, 'register_direct_email'));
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
      setError('Please complete browser authorization first.');
      return;
    }

    if (!emailVerified) {
      setError('Please verify email before setting password.');
      return;
    }

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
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
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-40px)] bg-[var(--app-bg)]">
      <div className="m-auto w-full max-w-[980px] px-6">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_360px]">
          <section className="rounded-[12px] border border-white/[0.05] bg-[#151515] p-6 shadow-[0_16px_36px_rgba(0,0,0,0.32),inset_0_1px_0_rgba(255,255,255,0.03)]">
            <p className="text-[10px] uppercase tracking-[0.26em] text-[#6b7280]">Authentication</p>
            <h1 className="mt-2 text-[23px] font-medium tracking-[-0.02em] text-[#f3f4f6]">Pilot Login</h1>
            <p className="mt-2 text-[12px] leading-5 text-[#9ca3af]">{pageHint}</p>

            {mode === 'register_import' && (step === 'external_authorize' || step === 'external_profile') ? (
              <div className="mt-4 rounded-[10px] border border-white/[0.06] bg-[#121212] px-3 py-2.5">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.12em] text-[#7f8794]">
                  <span>Initialization Flow</span>
                  <span>Step {flowStep}/2</span>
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
                  <span className={flowStep >= 1 ? 'text-[#d4dae5]' : ''}>Browser Authorization</span>
                  <span className={flowStep >= 2 ? 'text-[#d4dae5]' : ''}>Email & Password</span>
                </div>
              </div>
            ) : null}

            <div className="mt-6 space-y-3">
              <div key={flowViewKey} className="codex-step-swap space-y-3">
              {mode === 'login' ? (
                <>
                  <label className="block">
                    <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Email</span>
                    <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                      <UserCircle2 className="h-4 w-4 text-[#6b7280]" />
                      <input
                        value={loginIdentifier}
                        onChange={(event) => setLoginIdentifier(event.target.value)}
                        placeholder="pilot@example.com"
                        className="h-11 w-full border-0 bg-transparent font-mono text-[14px] tracking-[0.04em] text-[#e5e7eb] outline-none placeholder:text-[#4b5563]"
                      />
                    </div>
                  </label>
                  <label className="block">
                    <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Password</span>
                    <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                      <KeyRound className="h-4 w-4 text-[#6b7280]" />
                      <input
                        type="password"
                        value={loginPassword}
                        onChange={(event) => setLoginPassword(event.target.value)}
                        placeholder="Enter password"
                        className="h-11 w-full border-0 bg-transparent text-[14px] text-[#e5e7eb] outline-none placeholder:text-[#4b5563]"
                      />
                    </div>
                  </label>
                  <button
                    disabled={submitting}
                    onClick={handlePasswordLogin}
                    className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-4 text-[12px] text-[#d1d5db] hover:bg-[#1f1f1f] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    {submitting ? 'Signing in...' : 'Sign In'}
                  </button>
                  <button
                    onClick={() => {
                      setMode('register_choice');
                      setError(null);
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.06] px-4 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                  >
                    <UserPlus2 className="h-3.5 w-3.5" />
                    Register
                  </button>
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
                          <p className="text-[14px] font-medium tracking-[0.01em] text-[#e5e7eb]">Direct Register</p>
                          <p className="mt-1 text-[11px] leading-5 text-[#8f97a4]">
                            Create a local account with username, email and password.
                          </p>
                        </div>
                        <UserPlus2 className="mt-0.5 h-4 w-4 shrink-0 text-[#a3adba] transition-colors duration-200 group-hover:text-[#dce2ec]" />
                      </div>
                      <div className="mt-3 text-[10px] uppercase tracking-[0.14em] text-[#6b7280]">
                        Email verification required
                      </div>
                    </button>
                    <button
                      onClick={() => {
                        setMode('register_import');
                        setStep('username');
                        setError(null);
                        setHint('Enter your pilot username to begin import.');
                      }}
                      className="group relative overflow-hidden rounded-[12px] border border-white/[0.08] bg-[linear-gradient(160deg,rgba(255,255,255,0.05),rgba(255,255,255,0.015)_52%,rgba(255,255,255,0.01))] p-4 text-left transition-all duration-300 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-[1px] hover:border-white/[0.16] hover:bg-[linear-gradient(160deg,rgba(255,255,255,0.085),rgba(255,255,255,0.02)_55%,rgba(255,255,255,0.01))]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[14px] font-medium tracking-[0.01em] text-[#e5e7eb]">Import From Virtual Airline</p>
                          <p className="mt-1 text-[11px] leading-5 text-[#8f97a4]">
                            Authorize in browser, then complete email verification and password setup.
                          </p>
                        </div>
                        <DatabaseZap className="mt-0.5 h-4 w-4 shrink-0 text-[#a3adba] transition-colors duration-200 group-hover:text-[#dce2ec]" />
                      </div>
                      <div className="mt-3 text-[10px] uppercase tracking-[0.14em] text-[#6b7280]">
                        Recommended for existing VA users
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
                      Back To Login
                    </button>
                  </div>
                </>
              ) : null}

              {mode === 'register_direct' ? (
                <>
                  <label className="block">
                    <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Username</span>
                    <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                      <UserCircle2 className="h-4 w-4 text-[#6b7280]" />
                      <input
                        value={registerUsername}
                        onChange={(event) => {
                          setRegisterUsername(event.target.value);
                          setRegisterCodeSent(false);
                          setRegisterEmailVerified(false);
                          setRegisterCodeDigits(['', '', '', '', '', '']);
                          autoVerifyRegisterCodeRef.current = '';
                        }}
                        placeholder="Username"
                        className="h-11 w-full border-0 bg-transparent font-mono text-[14px] text-[#e5e7eb] outline-none placeholder:text-[#4b5563]"
                      />
                    </div>
                  </label>
                  <label className="block">
                    <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Email</span>
                    <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                      <Mail className="h-4 w-4 text-[#6b7280]" />
                      <input
                        value={registerEmail}
                        onChange={(event) => {
                          setRegisterEmail(event.target.value);
                          setRegisterCodeSent(false);
                          setRegisterEmailVerified(false);
                          setRegisterCodeDigits(['', '', '', '', '', '']);
                          autoVerifyRegisterCodeRef.current = '';
                        }}
                        placeholder="pilot@example.com"
                        className="h-11 w-full border-0 bg-transparent text-[14px] text-[#e5e7eb] outline-none placeholder:text-[#4b5563]"
                      />
                    </div>
                  </label>
                  <div className="rounded-[10px] border border-white/[0.06] bg-[#0f0f0f] p-3">
                    <p className="mb-2 text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Email Verification</p>
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <div className="rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 text-[11px] text-[#8f97a4]">
                        <div className="flex h-10 items-center">
                          Verify email before account creation.
                        </div>
                      </div>
                      <button
                        disabled={sendingRegisterCode || submitting || registerSendCodeCooldown > 0}
                        onClick={handleSendRegisterCode}
                        className="h-10 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-3 text-[12px] text-[#d1d5db] hover:bg-[#232323] disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        {sendingRegisterCode
                          ? 'Sending...'
                          : registerSendCodeCooldown > 0
                            ? `${registerSendCodeCooldown}s`
                            : registerCodeSent
                              ? 'Resend Code'
                              : 'Send Code'}
                      </button>
                    </div>

                    <div className="mt-3">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">6-digit Code</span>
                      <div className="flex w-full items-center justify-between gap-3">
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
                            className="h-10 w-10 rounded-[9px] border border-white/[0.08] bg-[#111111] text-center font-mono text-[15px] text-[#e5e7eb] outline-none focus:border-white/[0.2]"
                          />
                        ))}
                        <div className="ml-2 flex h-10 items-center">
                          {verifyingRegisterCode ? (
                            <span className="text-[11px] text-[#8f97a4]">Verifying...</span>
                          ) : registerEmailVerified ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-300" />
                          ) : null}
                        </div>
                      </div>
                      {!registerCodeSent ? (
                        <p className="mt-1 text-[11px] text-[#6b7280]">Send a code first to start verification.</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Password</span>
                      <input
                        type="password"
                        value={registerPassword}
                        onChange={(event) => setRegisterPassword(event.target.value)}
                        className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 text-[13px] text-[#e5e7eb] outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Confirm</span>
                      <input
                        type="password"
                        value={registerConfirmPassword}
                        onChange={(event) => setRegisterConfirmPassword(event.target.value)}
                        className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 text-[13px] text-[#e5e7eb] outline-none"
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={submitting || !registerEmailVerified}
                      onClick={handleDirectRegister}
                      className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-4 text-[12px] text-[#d1d5db] hover:bg-[#1f1f1f] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <UserPlus2 className="h-3.5 w-3.5" />
                      {submitting ? 'Registering...' : 'Create Account'}
                    </button>
                    <button
                      onClick={() => {
                        setMode('register_choice');
                        setError(null);
                      }}
                      className="h-10 rounded-[10px] border border-white/[0.06] px-3 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                    >
                      Back
                    </button>
                  </div>
                </>
              ) : null}

              {mode === 'register_import' && step === 'username' ? (
                <>
                  <label className="block">
                    <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Callsign</span>
                    <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-2">
                      <div className="rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 py-2">
                        <span className="block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Prefix</span>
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
                    Callsign: <span className="font-mono text-[#e5e7eb]">{buildImportCallsign(importPrefix, usernameInput) || '--'}</span>
                  </div>
                  <button
                    disabled={submitting}
                    onClick={handlePrecheck}
                    className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#1b1b1b] px-4 text-[12px] text-[#d1d5db] hover:bg-[#1f1f1f] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                    {submitting ? 'Checking...' : 'Continue'}
                  </button>
                  <button
                    onClick={() => {
                      setMode('register_choice');
                      setError(null);
                    }}
                    className="h-10 rounded-[10px] border border-white/[0.06] px-3 text-[12px] text-[#9ca3af] hover:bg-white/[0.03]"
                  >
                    Back
                  </button>
                </>
              ) : null}

              {mode === 'register_import' && step === 'external_authorize' ? (
                <div className="rounded-[12px] border border-white/[0.06] bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.06),transparent_42%),#111111] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Step 1</div>
                      <div className="mt-1 text-[16px] font-medium text-[#e5e7eb]">Browser Authorization</div>
                      <div className="mt-1 text-[12px] leading-5 text-[#8f97a4]">
                        Authenticate with your browser and return to continue account initialization.
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-white/[0.07] bg-[#181818] p-2">
                      <ShieldCheck className="h-4 w-4 text-[#d7dce6]" />
                    </div>
                  </div>

                  <div className="mt-4 rounded-[10px] border border-white/[0.06] bg-[#0f0f0f] px-3 py-2 text-[11px] text-[#9ca3af]">
                    Username: <span className="font-mono text-[#e5e7eb]">{resolvedUsername}</span>
                    {pilotName ? <span className="ml-2 text-[#6b7280]">({pilotName})</span> : null}
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      disabled={authorizing || submitting}
                      onClick={handleStartAuthorization}
                      className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/[0.1] bg-[#1b1b1b] px-4 text-[12px] text-[#d9dde5] hover:bg-[#232323] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {authorizing ? 'Waiting authorization...' : 'Open Browser Authorization'}
                    </button>
                    <span className="text-[11px] text-[#6b7280]">
                      {bootstrapToken ? 'Authorized, moving to step 2...' : 'Client will continue automatically after auth'}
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
                      Back
                    </button>
                  </div>
                </div>
              ) : null}

              {mode === 'register_import' && step === 'external_profile' ? (
                <div className="space-y-3 rounded-[12px] border border-white/[0.06] bg-[#111111] p-4">
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Step 2</div>
                    <div className="mt-1 text-[16px] font-medium text-[#e5e7eb]">Verify Email & Set Password</div>
                  </div>

                  <div className="rounded-[10px] border border-white/[0.06] bg-[#0f0f0f] p-3">
                    <p className="mb-2 text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Email Verification</p>
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <label className="block">
                        <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Email</span>
                        <div className="flex items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#111111] px-3">
                          <Mail className="h-4 w-4 text-[#6b7280]" />
                          <input
                            value={emailInput}
                            onChange={(event) => setEmailInput(event.target.value)}
                            placeholder="pilot@example.com"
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
                          ? 'Sending...'
                          : importSendCodeCooldown > 0
                            ? `${importSendCodeCooldown}s`
                            : emailCodeSent
                              ? 'Resend Code'
                              : 'Send Code'}
                      </button>
                    </div>

                    <div className="mt-3">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">6-digit Code</span>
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
                            <span className="text-[11px] text-[#8f97a4]">Verifying...</span>
                          ) : emailVerified ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-300" />
                          ) : null}
                        </div>
                      </div>
                      {!emailCodeSent ? (
                        <p className="mt-1 text-[11px] text-[#6b7280]">Send a code first to start verification.</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">New Password</span>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#111111] px-3 text-[13px] text-[#e5e7eb] outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-2 block text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Confirm</span>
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
                      {submitting ? 'Initializing...' : 'Finish Initialization'}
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
                      Back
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
          </section>

          <aside className="rounded-[12px] border border-white/[0.05] bg-[#131313] p-5 shadow-[0_14px_30px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.03)]">
            <p className="text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">Migration</p>
            <div className="mt-2 text-[12px] text-[#9ca3af]">
              <div className="text-[#d1d5db]">First Login Flow</div>
              <div className="mt-1 text-[11px] text-[#6b7280]">
                Two-step onboarding with browser authorization and secure account setup.
              </div>
            </div>

            <div className="mt-5 rounded-[10px] border border-white/[0.06] bg-[#101010] p-3 text-[11px] leading-6 text-[#8b93a1]">
              1. Enter username and run precheck.
              <br />
              2. Step 1: Complete browser authorization.
              <br />
              3. Step 2: Verify email code.
              <br />
              4. Set password and finish initialization.
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

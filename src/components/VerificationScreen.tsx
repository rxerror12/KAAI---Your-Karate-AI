import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  linkWithPhoneNumber,
  RecaptchaVerifier,
  sendEmailVerification,
  signOut,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  auth,
  firebaseProjectId,
  maskPhoneNumber,
  toE164Phone,
  writePendingVerification,
} from '../lib/firebase';
import { KaaiEmblem } from './KaaiLogo';

const RESEND_COOLDOWN_SECONDS = 30;
const OTP_LENGTH = 6;
const SMS_UNAVAILABLE_CODES = new Set([
  'auth/billing-not-enabled',
  'auth/operation-not-allowed',
  'auth/captcha-check-failed',
  'auth/invalid-app-credential',
]);

interface VerificationScreenProps {
  user: User;
  method: 'email' | 'phone';
  destination: string;
  displayLabel: string;
  initialEmailSent?: boolean;
  initialError?: string | null;
  onVerified: (user: User, displayLabel: string) => void;
  onCancel: () => void;
}

function formatVerificationError(err: unknown, method: 'email' | 'phone'): {
  message: string;
  smsUnavailable: boolean;
} {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/too-many-requests') {
    return {
      message: 'Too many verification attempts. Please wait a moment before trying again.',
      smsUnavailable: false,
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      message: 'Network error while reaching Firebase Authentication. Check your connection and try again.',
      smsUnavailable: false,
    };
  }

  if (method === 'phone') {
    if (code === 'auth/billing-not-enabled') {
      return {
        message: 'SMS OTP requires Firebase Blaze billing on this project. Enable billing in the Firebase Console or continue with password sign-in.',
        smsUnavailable: true,
      };
    }
    if (code === 'auth/operation-not-allowed') {
      return {
        message: 'Phone authentication is not enabled yet. Enable Phone sign-in in Firebase Console → Authentication → Sign-in method.',
        smsUnavailable: true,
      };
    }
    if (code === 'auth/captcha-check-failed' || code === 'auth/invalid-app-credential') {
      return {
        message: 'Security verification failed for this domain. Add this domain to Firebase Console → Authentication → Settings → Authorized domains.',
        smsUnavailable: true,
      };
    }
    if (code === 'auth/invalid-verification-code') {
      return {
        message: 'That 6-digit code is incorrect. Double-check the SMS and try again.',
        smsUnavailable: false,
      };
    }
    if (code === 'auth/code-expired') {
      return {
        message: 'This verification code has expired. Tap Resend code to request a new one.',
        smsUnavailable: false,
      };
    }
    if (code === 'auth/invalid-phone-number') {
      return {
        message: 'Enter a valid phone number including country code (for example, +919876543210).',
        smsUnavailable: false,
      };
    }
    if (code === 'auth/credential-already-in-use') {
      return {
        message: 'This phone number is already linked to another Firebase account.',
        smsUnavailable: false,
      };
    }
    if (code === 'auth/provider-already-linked') {
      return {
        message: 'This phone number is already verified on your account.',
        smsUnavailable: false,
      };
    }
    if (code === 'auth/quota-exceeded') {
      return {
        message: 'Daily SMS quota exceeded. Please try again later.',
        smsUnavailable: false,
      };
    }
  }

  const message =
    err instanceof Error && err.message
      ? err.message
      : method === 'email'
        ? 'Could not complete email verification. Please try again.'
        : 'Could not complete phone verification. Please try again.';

  return {
    message,
    smsUnavailable: method === 'phone' && SMS_UNAVAILABLE_CODES.has(code),
  };
}

export function VerificationScreen({
  user,
  method,
  destination,
  displayLabel,
  initialEmailSent = false,
  initialError = null,
  onVerified,
  onCancel,
}: VerificationScreenProps) {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [cooldown, setCooldown] = useState(initialEmailSent ? RESEND_COOLDOWN_SECONDS : 0);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const [statusMsg, setStatusMsg] = useState<string | null>(
    method === 'email' && initialEmailSent
      ? `Verification link sent to ${destination}.`
      : null,
  );
  const [smsUnavailable, setSmsUnavailable] = useState(false);
  const [otpSentOnce, setOtpSentOnce] = useState(false);

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);
  const initialPhoneSendTriggeredRef = useRef(false);

  const otpCode = digits.join('');
  const maskedDestination = method === 'phone' ? maskPhoneNumber(destination) : destination;

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  function clearRecaptcha() {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // ignore cleanup errors
      }
      recaptchaVerifierRef.current = null;
    }
    if (recaptchaContainerRef.current) {
      recaptchaContainerRef.current.innerHTML = '';
    }
  }

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, []);

  async function sendPhoneOtp() {
    const e164 = toE164Phone(destination);
    if (!e164) {
      setErrorMsg('Enter a valid phone number including country code.');
      return;
    }
    const container = recaptchaContainerRef.current;
    if (!container) return;

    setSending(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setSmsUnavailable(false);

    try {
      clearRecaptcha();
      const verifier = new RecaptchaVerifier(auth, container, {
        size: 'invisible',
      });
      recaptchaVerifierRef.current = verifier;
      const result = await linkWithPhoneNumber(user, e164, verifier);
      confirmationResultRef.current = result;
      setOtpSentOnce(true);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setStatusMsg(`6-digit verification code sent to ${maskedDestination}.`);
      otpInputRefs.current[0]?.focus();
    } catch (err) {
      const formatted = formatVerificationError(err, 'phone');
      setErrorMsg(formatted.message);
      setSmsUnavailable(formatted.smsUnavailable);
      clearRecaptcha();
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (method !== 'phone') return;
    if (initialPhoneSendTriggeredRef.current) return;
    initialPhoneSendTriggeredRef.current = true;
    void sendPhoneOtp();
  }, [method]);

  async function handleResendEmail() {
    if (sending || cooldown > 0) return;
    setSending(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await sendEmailVerification(user);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setStatusMsg(`Verification link re-sent to ${destination}.`);
    } catch (err) {
      const formatted = formatVerificationError(err, 'email');
      setErrorMsg(formatted.message);
      if ((err as { code?: string })?.code === 'auth/too-many-requests') {
        setCooldown(RESEND_COOLDOWN_SECONDS);
      }
    } finally {
      setSending(false);
    }
  }

  async function handleCheckEmailVerified() {
    if (verifying) return;
    setVerifying(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await user.reload();
      const refreshed = auth.currentUser ?? user;
      if (refreshed.emailVerified) {
        writePendingVerification(null);
        onVerified(refreshed, displayLabel);
        return;
      }
      setErrorMsg(
        'Your email is not verified yet. Open the verification link in your inbox (or spam folder), then try again.',
      );
    } catch (err) {
      const formatted = formatVerificationError(err, 'email');
      setErrorMsg(formatted.message);
    } finally {
      setVerifying(false);
    }
  }

  async function handleVerifyOtp(e?: FormEvent) {
    if (e) e.preventDefault();
    if (verifying || sending) return;
    if (otpCode.length !== OTP_LENGTH) {
      setErrorMsg('Enter the complete 6-digit verification code.');
      return;
    }
    const confirmation = confirmationResultRef.current;
    if (!confirmation) {
      setErrorMsg('Request a verification code first by tapping Resend code.');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const cred = await confirmation.confirm(otpCode);
      writePendingVerification(null);
      onVerified(cred.user, displayLabel);
    } catch (err) {
      const formatted = formatVerificationError(err, 'phone');
      setErrorMsg(formatted.message);
    } finally {
      setVerifying(false);
    }
  }

  function handleDigitChange(index: number, rawValue: string) {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (cleaned.length > 1) {
      const pasted = cleaned.slice(0, OTP_LENGTH).split('');
      setDigits((prev) => {
        const next = [...prev];
        for (let i = 0; i < OTP_LENGTH; i++) {
          if (i >= index && pasted[i - index] !== undefined) {
            next[i] = pasted[i - index];
          }
        }
        return next;
      });
      const focusIdx = Math.min(OTP_LENGTH - 1, index + pasted.length);
      otpInputRefs.current[focusIdx]?.focus();
      setErrorMsg(null);
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    setErrorMsg(null);
    if (index < OTP_LENGTH - 1) {
      otpInputRefs.current[index + 1]?.focus();
    }
  }

  function handleDigitKeyDown(index: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      e.preventDefault();
      otpInputRefs.current[index + 1]?.focus();
    }
  }

  function handleDigitPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!text) return;
    e.preventDefault();
    const next = Array(OTP_LENGTH).fill('');
    text.split('').forEach((ch, idx) => {
      next[idx] = ch;
    });
    setDigits(next);
    setErrorMsg(null);
    otpInputRefs.current[Math.min(OTP_LENGTH - 1, text.length - 1)]?.focus();
  }

  function handleSkipWhenSmsUnavailable() {
    writePendingVerification(null);
    onVerified(user, displayLabel);
  }

  async function handleBackToSignIn() {
    if (canceling) return;
    setCanceling(true);
    clearRecaptcha();
    writePendingVerification(null);
    try {
      await signOut(auth);
    } catch {
      // ignore sign-out errors
    } finally {
      setCanceling(false);
      onCancel();
    }
  }

  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center gap-3">
          <KaaiEmblem className="w-14 h-14 rounded-[14px] ring-1 ring-[#D4AF37]/30 shadow-lg" />
          <div>
            <h1 className="text-xl font-bold tracking-tight font-display text-[#F5F2EB]">
              KAAI Tournament Manager
            </h1>
            <p className="text-xs text-[#9CA3AF] mt-1">
              Complete verification to finish setting up your account.
            </p>
          </div>
        </div>

        <div className="rounded-[18px] bg-[#14161B] border border-[#262A33] p-6 sm:p-7 shadow-2xl space-y-5">
          {/* Header */}
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-12 h-12 rounded-[14px] bg-[#0C0D10] border border-[#D4AF37]/40 flex items-center justify-center text-[#D4AF37]">
              {method === 'email' ? (
                <MailCheck className="w-6 h-6" aria-hidden="true" />
              ) : (
                <Smartphone className="w-6 h-6" aria-hidden="true" />
              )}
            </div>

            <div className="space-y-1.5">
              <h2 className="text-lg font-bold tracking-tight text-[#F5F2EB]">
                {method === 'email' ? 'Verify your email' : 'Verify your phone number'}
              </h2>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                {method === 'email'
                  ? 'Open the verification link we sent to your inbox, then tap the button below.'
                  : otpSentOnce
                    ? 'Enter the 6-digit verification code sent by SMS to your phone number.'
                    : sending
                      ? 'Sending a 6-digit verification code to your phone number…'
                      : 'Enter the 6-digit verification code sent to your phone number.'}
              </p>
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#0C0D10] border border-[#262A33] text-xs font-mono-tabular text-[#D4AF37] max-w-full">
              <span className="truncate">{maskedDestination}</span>
            </div>
          </div>

          {method === 'email' ? (
            <div className="space-y-4">
              <div className="rounded-[12px] bg-[#0C0D10] border border-[#262A33] px-4 py-3 text-xs text-[#9CA3AF] leading-relaxed space-y-1.5">
                <p>
                  1. Check your inbox for an email from KAAI / Firebase Auth.
                </p>
                <p>
                  2. Click the verification link inside (check your Spam or Junk folder if you do not see it).
                </p>
                <p>
                  3. Return here and tap <span className="text-[#F5F2EB] font-semibold">I&apos;ve verified my email</span>.
                </p>
              </div>

              {statusMsg && (
                <div
                  role="status"
                  className="rounded-[10px] bg-[#0E2118] border border-[#32835C]/40 px-3.5 py-2.5 text-xs text-[#5AD197] flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{statusMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/35 px-3.5 py-2.5 text-xs text-[#F26B61] leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={verifying || canceling}
                  onClick={() => void handleCheckEmailVerified()}
                  className="w-full py-2.5 px-4 rounded-[10px] text-xs font-bold tracking-wide bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-60 text-[#0C0D10] inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {verifying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Checking verification…
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      I&apos;ve verified my email
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={sending || cooldown > 0 || canceling}
                  onClick={() => void handleResendEmail()}
                  className="w-full py-2.5 px-4 rounded-[10px] text-xs font-semibold bg-[#0C0D10] hover:bg-[#1B1E26] border border-[#262A33] hover:border-[#D4AF37]/50 disabled:opacity-50 text-[#F5F2EB] inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Sending link…
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      {cooldown > 0 ? `Resend email in ${cooldown}s` : 'Resend verification email'}
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-center text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                  6-Digit Verification Code
                </label>
                <div className="grid grid-cols-6 gap-2" role="group" aria-label="6-digit OTP code">
                  {digits.map((digit, index) => (
                    <input
                      key={index}
                      ref={(el) => {
                        otpInputRefs.current[index] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      autoComplete={index === 0 ? 'one-time-code' : 'off'}
                      maxLength={OTP_LENGTH}
                      value={digit}
                      disabled={verifying || canceling}
                      aria-label={`Digit ${index + 1}`}
                      onChange={(e) => handleDigitChange(index, e.target.value)}
                      onKeyDown={(e) => handleDigitKeyDown(index, e)}
                      onPaste={handleDigitPaste}
                      className="w-full h-12 text-center text-lg font-bold font-mono-tabular rounded-[10px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37] transition-colors disabled:opacity-50"
                    />
                  ))}
                </div>
              </div>

              {statusMsg && (
                <div
                  role="status"
                  className="rounded-[10px] bg-[#0E2118] border border-[#32835C]/40 px-3.5 py-2.5 text-xs text-[#5AD197] flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{statusMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/35 px-3.5 py-2.5 text-xs text-[#F26B61] leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="submit"
                  disabled={verifying || sending || otpCode.length !== OTP_LENGTH || canceling}
                  className="w-full py-2.5 px-4 rounded-[10px] text-xs font-bold tracking-wide bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-50 text-[#0C0D10] inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {verifying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Verifying code…
                    </>
                  ) : (
                    'Verify code'
                  )}
                </button>

                <button
                  type="button"
                  disabled={sending || cooldown > 0 || verifying || canceling}
                  onClick={() => {
                    setDigits(Array(OTP_LENGTH).fill(''));
                    void sendPhoneOtp();
                  }}
                  className="w-full py-2.5 px-4 rounded-[10px] text-xs font-semibold bg-[#0C0D10] hover:bg-[#1B1E26] border border-[#262A33] hover:border-[#D4AF37]/50 disabled:opacity-50 text-[#F5F2EB] inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Sending OTP…
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
                    </>
                  )}
                </button>

                {smsUnavailable && (
                  <button
                    type="button"
                    disabled={canceling}
                    onClick={handleSkipWhenSmsUnavailable}
                    className="w-full py-2 px-4 rounded-[10px] text-[11px] font-semibold bg-[#1C1810] hover:bg-[#272115] border border-[#D4AF37]/35 text-[#D4AF37] transition-colors"
                  >
                    Continue with password sign-in instead
                  </button>
                )}
              </div>

              <div ref={recaptchaContainerRef} id="kaai-phone-recaptcha" />
            </form>
          )}

          <div className="pt-3 border-t border-[#262A33] flex flex-col items-center gap-3">
            <button
              type="button"
              disabled={canceling}
              onClick={() => void handleBackToSignIn()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9CA3AF] hover:text-[#F5F2EB] transition-colors disabled:opacity-50"
            >
              {canceling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Back to Sign In
            </button>

            <div className="flex items-center justify-center gap-2 text-[11px] text-[#9CA3AF]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" aria-hidden="true" />
              <span>Connected to MySQL</span>
              {firebaseProjectId ? (
                <span className="text-[#6B7280] font-mono-tabular truncate max-w-[140px]">
                  · {firebaseProjectId}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

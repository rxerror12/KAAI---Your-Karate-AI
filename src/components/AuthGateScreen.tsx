import { useEffect, useState, type FormEvent } from 'react';
import {
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  type User,
} from 'firebase/auth';
import { Eye, EyeOff, Lock, ShieldCheck, UserRound } from 'lucide-react';
import {
  auth,
  firebaseProjectId,
  isEmailIdentifier,
  toAuthEmail,
  writePendingVerification,
  type PendingVerificationState,
} from '../lib/firebase';
import { saveUserDisplayIdentifier } from '../lib/firestoreSync';
import { KaaiEmblem } from './KaaiLogo';
import { VerificationScreen } from './VerificationScreen';

interface AuthGateScreenProps {
  existingUser?: User | null;
  initialPendingVerification?: PendingVerificationState | null;
  onVerificationStateChange?: (pending: PendingVerificationState | null) => void;
  onSignupGateChange?: (active: boolean) => void;
  onAuthenticated: (user: User, displayLabel: string) => void;
}

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet. Enable it in Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'Invalid email/phone number or password.';
  }
  if (code === 'auth/user-not-found') {
    return 'No account found for this email or phone number.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already exists with this email or phone number. Try signing in instead.';
  }
  if (code === 'auth/weak-password') {
    return 'Password should be at least 6 characters.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address or phone number.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while reaching Firebase Authentication. Check your internet connection.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
}

export function AuthGateScreen({
  existingUser = null,
  initialPendingVerification = null,
  onVerificationStateChange,
  onSignupGateChange,
  onAuthenticated,
}: AuthGateScreenProps) {
  const [identifierInput, setIdentifierInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [pendingUser, setPendingUser] = useState<User | null>(() =>
    initialPendingVerification && existingUser && existingUser.uid === initialPendingVerification.uid
      ? existingUser
      : null,
  );
  const [pendingState, setPendingState] = useState<PendingVerificationState | null>(
    initialPendingVerification,
  );
  const [initialEmailSent, setInitialEmailSent] = useState(false);
  const [initialVerifyError, setInitialVerifyError] = useState<string | null>(null);

  useEffect(() => {
    if (
      initialPendingVerification &&
      existingUser &&
      existingUser.uid === initialPendingVerification.uid &&
      !pendingUser
    ) {
      setPendingUser(existingUser);
      setPendingState(initialPendingVerification);
    }
  }, [initialPendingVerification, existingUser, pendingUser]);

  async function submitSignIn() {
    setErrorMsg(null);
    const rawIdentifier = identifierInput.trim();
    const isEmail = isEmailIdentifier(rawIdentifier);
    const normalizedEmail = toAuthEmail(rawIdentifier);

    if (!normalizedEmail) {
      setErrorMsg('Enter a valid email address or phone number.');
      return;
    }
    if (!isEmail) {
      const digits = rawIdentifier.replace(/\D/g, '');
      if (digits.length < 7) {
        setErrorMsg('Enter a valid phone number.');
        return;
      }
    }
    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      onSignupGateChange?.(false);
      writePendingVerification(null);
      onVerificationStateChange?.(null);
      const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      const displayLabel = await saveUserDisplayIdentifier(cred.user, rawIdentifier).catch(
        () => rawIdentifier,
      );
      onAuthenticated(cred.user, displayLabel);
    } catch (err) {
      onSignupGateChange?.(false);
      writePendingVerification(null);
      onVerificationStateChange?.(null);
      setErrorMsg(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setInfoMsg(null);
    void submitSignIn();
  }

  async function handlePasswordReset() {
    setErrorMsg(null);
    setInfoMsg(null);
    const rawIdentifier = identifierInput.trim();
    if (!rawIdentifier) {
      setErrorMsg('Enter your email address above, then click Forgot password.');
      return;
    }
    if (!isEmailIdentifier(rawIdentifier)) {
      setErrorMsg(
        'Password reset links can only be sent to email accounts. Phone-number accounts must contact an organizer to update access.',
      );
      return;
    }
    setResetBusy(true);
    try {
      await sendPasswordResetEmail(auth, rawIdentifier.toLowerCase());
      setInfoMsg(`Password reset email sent to ${rawIdentifier.toLowerCase()}. Check your inbox and spam folder.`);
    } catch (err) {
      setErrorMsg(formatAuthError(err));
    } finally {
      setResetBusy(false);
    }
  }

  if (pendingUser && pendingState) {
    return (
      <VerificationScreen
        user={pendingUser}
        method={pendingState.method}
        destination={pendingState.destination}
        displayLabel={pendingState.displayLabel}
        initialEmailSent={initialEmailSent}
        initialError={initialVerifyError}
        onVerified={(verifiedUser, displayLabel) => {
          setPendingUser(null);
          setPendingState(null);
          setInitialEmailSent(false);
          setInitialVerifyError(null);
          writePendingVerification(null);
          onVerificationStateChange?.(null);
          onSignupGateChange?.(false);
          onAuthenticated(verifiedUser, displayLabel);
        }}
        onCancel={() => {
          setPendingUser(null);
          setPendingState(null);
          setInitialEmailSent(false);
          setInitialVerifyError(null);
          writePendingVerification(null);
          onVerificationStateChange?.(null);
          onSignupGateChange?.(false);
          setPassword('');
          setErrorMsg(null);
        }}
      />
    );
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
              Sign in to access your private cloud workspace across any device.
            </p>
          </div>
        </div>

        <div className="rounded-[18px] bg-[#14161B] border border-[#262A33] p-6 sm:p-7 shadow-2xl space-y-5">
          <div className="text-center space-y-1 pb-1">
            <h2 className="text-sm font-bold text-[#F5F2EB]">Sign In</h2>
            <p className="text-[11px] text-[#9CA3AF]">
              Accounts are issued by KAAI or your Organizer. No public signup.
            </p>
          </div>

          <form onSubmit={handleFormSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="kaai-auth-identifier"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
              >
                Email or Phone Number
              </label>
              <div className="relative">
                <UserRound
                  className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="kaai-auth-identifier"
                  type="text"
                  autoComplete="username"
                  value={identifierInput}
                  onChange={(e) => setIdentifierInput(e.target.value)}
                  placeholder="name@example.com or 9876543210"
                  disabled={busy}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-[10px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37] transition-colors"
                />
              </div>
              <p className="text-[11px] text-[#6B7280]">
                Sign in with your assigned email or phone number and password.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="kaai-auth-password"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
                >
                  Password
                </label>
                <button
                  type="button"
                  disabled={busy || resetBusy}
                  onClick={() => void handlePasswordReset()}
                  className="text-[11px] font-semibold text-[#D4AF37] hover:text-[#E5C65C] disabled:opacity-50 transition-colors"
                >
                  {resetBusy ? 'Sending...' : 'Forgot password?'}
                </button>
              </div>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="kaai-auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  disabled={busy}
                  className="w-full pl-10 pr-10 py-2.5 text-sm rounded-[10px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F5F2EB] transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {infoMsg && (
              <div
                role="status"
                className="rounded-[10px] bg-[#D4AF37]/10 border border-[#D4AF37]/35 px-3.5 py-2.5 text-xs text-[#F5DE8C] leading-relaxed"
              >
                {infoMsg}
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

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-[10px] text-xs font-bold tracking-wide bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-60 text-[#0C0D10] transition-colors"
              >
                {busy ? 'Signing In...' : 'Sign In'}
              </button>
            </div>
          </form>

          <div className="pt-3 border-t border-[#262A33] flex items-center justify-center gap-2 text-[11px] text-[#9CA3AF]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" aria-hidden="true" />
            <span>Connected to MySQL</span>
            {firebaseProjectId ? (
              <span className="text-[#6B7280] font-mono-tabular truncate max-w-[140px]">
                · {firebaseProjectId}
              </span>
            ) : null}
          </div>
        </div>

        <div className="text-center space-y-1.5 text-[11px] text-[#6B7280]">
          <p>
            Public results links (<span className="font-mono-tabular text-[#9CA3AF]">?publicResults=1</span>)
            open directly without signing in.
          </p>
          <p>
            <a
              href={`${import.meta.env.BASE_URL}?operator=1`}
              className="text-[#9CA3AF] hover:text-[#D4AF37] underline underline-offset-4 transition-colors"
            >
              Owner Login
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

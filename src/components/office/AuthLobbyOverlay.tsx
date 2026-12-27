import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type FormEvent } from 'react';
import { auth } from '../../lib/firebase';

export function AuthLobbyOverlay({
  unverifiedUser,
  onVerifiedRefresh,
}: {
  unverifiedUser: User | null;
  onVerifiedRefresh: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleGoogleSignIn() {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(msg.replace(/^Firebase:\s*/i, ''));
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!email.trim() || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'register') {
        if (!fullName.trim()) {
          setError('Please enter your full name for your corporate badge.');
          setBusy(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: fullName.trim().slice(0, 80) });
        await sendEmailVerification(cred.user);
        setNotice(
          `Verification link sent to ${email.trim()}. Check your inbox, verify, then click "Confirm Access" below.`,
        );
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Authentication failed.';
      if (raw.includes('auth/operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not enabled in this Firebase project yet. Use Google Sign-In above, or enable Email/Password under Firebase Console → Authentication → Sign-in method.',
        );
      } else {
        setError(raw.replace(/^Firebase:\s*/i, ''));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckVerification() {
    if (!unverifiedUser) return;
    setBusy(true);
    setError('');
    try {
      await reload(unverifiedUser);
      await onVerifiedRefresh();
      if (!auth.currentUser?.emailVerified) {
        setNotice('Email is not verified yet. Check your inbox or use Google Sign-In.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification check failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendVerification() {
    if (!unverifiedUser) return;
    setBusy(true);
    setError('');
    try {
      await sendEmailVerification(unverifiedUser);
      setNotice(`Verification link re-sent to ${unverifiedUser.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center p-4 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        className="obsidian-surface grid w-full max-w-5xl overflow-hidden rounded-3xl lg:grid-cols-[1.05fr_0.95fr]"
      >
        {/* Left: Corporate HQ Atmosphere & Reference Video Showcase */}
        <div className="relative flex flex-col justify-between border-b border-[#f5c768]/20 p-7 sm:p-10 lg:border-b-0 lg:border-r">
          <div>
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-[#f8cb64] to-[#b57418] text-[#1a1204] shadow-md">
                <Building2 className="h-5 w-5" />
              </div>
              <div>
                <p className="font-heading text-[14.5px] font-semibold tracking-tight text-[#fffaf0]">
                  DocuMind Corporate HQ
                </p>
                <p className="font-editorial text-[12px] italic text-[#fbd47c]">
                  Document Intelligence Wing
                </p>
              </div>
            </div>

            <h1 className="mt-7 font-editorial text-2xl font-semibold leading-tight tracking-tight text-[#fffaf0] sm:text-[30px]">
              Step inside the AI Document Intelligence Office.
            </h1>
            <p className="mt-3 text-[13.5px] leading-relaxed text-[#d4dce9]">
              Submit reports, contracts, spreadsheets, and technical briefs through three
              specialized glass departments—Upload Intake, Visual Sentence-Level Mistake
              Analysis, and Human-in-the-Loop Improvement.
            </p>

            {/* Atmospheric Reference Office Loop */}
            <div className="mt-6 overflow-hidden rounded-2xl border border-[#f5c768]/40 bg-[#07142b] shadow-lg">
              <video
                src="/assets/aistudio/PixVerse_V6_Image_Text_540P_I_want_the_office__be246d82.mp4"
                autoPlay
                loop
                muted
                playsInline
                className="h-44 w-full object-cover opacity-90"
              />
              <div className="flex items-center justify-between border-t border-[#f5c768]/25 bg-[#091836] px-4 py-2.5 text-[11.5px] text-[#e7e1d4]">
                <span>Main Glass Corridor · Floor 14</span>
                <span className="font-mono-tabular text-[#fbd47c]">3D Walkthrough Ready</span>
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-3 border-t border-[#f5c768]/20 pt-5 text-[11.5px] text-[#c8d3e3]">
            <div>
              <p className="font-semibold text-[#5eead4]">Room 01</p>
              <p className="mt-0.5">Document Upload</p>
            </div>
            <div>
              <p className="font-semibold text-[#fda4af]">Room 02</p>
              <p className="mt-0.5">Visual Diagnostics</p>
            </div>
            <div>
              <p className="font-semibold text-[#93c5fd]">Room 03</p>
              <p className="mt-0.5">4-Tier Enhancement</p>
            </div>
          </div>
        </div>

        {/* Right: Reception Access Portal */}
        <div className="flex flex-col justify-center p-7 sm:p-10">
          {unverifiedUser ? (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5 text-[#fbd47c]">
                <ShieldCheck className="h-5 w-5" />
                <h2 className="font-editorial text-xl font-semibold text-[#fffaf0]">
                  Verify Your Corporate Email
                </h2>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#d4dce9]">
                Your account <span className="font-medium text-[#fffaf0]">{unverifiedUser.email}</span> needs
                email verification before entering the secure document vaults.
              </p>

              {notice && (
                <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-4 py-3 text-[12.5px] text-emerald-100">
                  {notice}
                </div>
              )}
              {error && (
                <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 py-3 text-[12.5px] text-rose-100">
                  {error}
                </div>
              )}

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCheckVerification}
                  className="gold-cta-btn inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13.5px] font-semibold hover:opacity-95 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>Confirm Access &amp; Enter Office</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleResendVerification}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#f5c768]/30 bg-[#0b1d3e] px-4 py-2.5 text-[13px] font-medium text-[#fffaf0] hover:border-[#f5c768]/60"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[#fbd47c]" />
                  <span>Resend Verification Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => signOut(auth)}
                  className="text-center text-[12.5px] text-[#c8d3e3] hover:text-[#fffaf0]"
                >
                  Sign in with a different account
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#fbd47c]">
                    ✦ Reception Security Desk
                  </p>
                  <h2 className="mt-1 font-editorial text-2xl font-semibold text-[#fffaf0]">
                    {mode === 'login' ? 'Sign In to Enter Office' : 'Create Corporate Account'}
                  </h2>
                </div>
              </div>

              {/* Login / Register Toggle */}
              <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-[#f5c768]/25 bg-[#081630] p-1 text-[12.5px]">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`rounded-lg py-2 font-semibold transition-colors ${
                    mode === 'login'
                      ? 'gold-cta-btn'
                      : 'text-[#d4dce9] hover:text-[#fffaf0]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                  }}
                  className={`rounded-lg py-2 font-semibold transition-colors ${
                    mode === 'register'
                      ? 'gold-cta-btn'
                      : 'text-[#d4dce9] hover:text-[#fffaf0]'
                  }`}
                >
                  Register
                </button>
              </div>

              {/* Primary Google SSO */}
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="mt-5 flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#e6b24c]/60 bg-[#faf7f0] px-4 py-2.5 text-[13.5px] font-semibold text-[#111d36] shadow-sm transition-colors hover:bg-[#f2ece0] disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#b57418]" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-[#b57418]" />
                )}
                <span>Continue with Google Corporate SSO</span>
              </button>

              <div className="my-5 flex items-center gap-3 text-[11.5px] text-[#9fb1ca]">
                <span className="h-px flex-1 bg-[#f5c768]/20" />
                <span>or use corporate credentials</span>
                <span className="h-px flex-1 bg-[#f5c768]/20" />
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <label className="block">
                    <span className="text-[12px] text-[#d4dce9]">Full Name</span>
                    <div className="mt-1 flex items-center gap-2 rounded-xl border border-[#f5c768]/25 bg-[#07142b] px-3.5 py-2.5 focus-within:border-[#f5c768]">
                      <UserIcon className="h-4 w-4 text-[#fbd47c]" />
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Mercer"
                        className="w-full bg-transparent text-[13.5px] text-[#fffaf0] placeholder:text-[#697d9c] focus:outline-none"
                      />
                    </div>
                  </label>
                )}

                <label className="block">
                  <span className="text-[12px] text-[#d4dce9]">Work Email</span>
                  <div className="mt-1 flex items-center gap-2 rounded-xl border border-[#f5c768]/25 bg-[#07142b] px-3.5 py-2.5 focus-within:border-[#f5c768]">
                    <Mail className="h-4 w-4 text-[#fbd47c]" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full bg-transparent text-[13.5px] text-[#fffaf0] placeholder:text-[#697d9c] focus:outline-none"
                    />
                  </div>
                </label>

                <label className="block">
                  <span className="text-[12px] text-[#d4dce9]">Password</span>
                  <div className="mt-1 flex items-center gap-2 rounded-xl border border-[#f5c768]/25 bg-[#07142b] px-3.5 py-2.5 focus-within:border-[#f5c768]">
                    <Lock className="h-4 w-4 text-[#fbd47c]" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full bg-transparent text-[13.5px] text-[#fffaf0] placeholder:text-[#697d9c] focus:outline-none"
                    />
                  </div>
                </label>

                {error && (
                  <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-rose-100">
                    {error}
                  </div>
                )}
                {notice && (
                  <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-emerald-100">
                    {notice}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="gold-cta-btn flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13.5px] font-semibold transition-opacity hover:opacity-95 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <span>
                        {mode === 'login' ? 'Unlock Sliding Doors' : 'Register & Send Verification'}
                      </span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

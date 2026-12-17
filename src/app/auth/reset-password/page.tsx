"use client";

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { supabase } from '../../../lib/supabaseClient';
import { Eye, EyeOff } from 'lucide-react';

// Messages shown when the reset link can't be used. Each one points to a new link.
const LINK_EXPIRED =
  'This reset link has expired or has already been used. Each link works once and only for a limited time — request a new one below.';
const LINK_NOT_VERIFIED =
  "We couldn't verify this reset link. Open it in the same browser you used to request it, or request a new link below.";
const NO_LINK = 'Open the password reset link from your email to set a new password.';

type LinkState = 'checking' | 'ready' | 'invalid';

function ResetPasswordForm() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [linkState, setLinkState] = useState<LinkState>('checking');
  const [accountEmail, setAccountEmail] = useState('');
  const hasCheckedLink = useRef(false); // Check the link once per mount (React dev runs effects twice)
  const router = useRouter();

  const sessionEstablished = linkState === 'ready';

  useEffect(() => {
    if (hasCheckedLink.current) return;
    hasCheckedLink.current = true;

    // Supabase can send people here in three shapes, depending on the email
    // template and the client's auth flow:
    //   ?token_hash=…&type=recovery  — recommended template; works in any browser
    //   ?code=…                      — PKCE (our client's default); supabase-js swaps
    //                                  it for a session on load, but only in the
    //                                  browser that requested the reset
    //   #access_token=…&type=recovery — legacy implicit-flow links
    // or with ?error=…/#error=… when the link has expired or was already used.
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const read = (key: string) => query.get(key) ?? hash.get(key);
    const cleanUrl = () => window.history.replaceState(null, '', window.location.pathname);

    const fail = (message: string) => {
      setError(message);
      setLinkState('invalid');
    };
    const ready = (email?: string | null) => {
      setAccountEmail(email ?? '');
      setError('');
      setLinkState('ready');
    };

    const checkLink = async () => {
      // 1. Supabase reported a problem with the link
      const linkError = read('error_description') || read('error');
      const errorCode = read('error_code');
      if (linkError || errorCode) {
        console.warn('Password reset link error:', { errorCode, linkError });
        cleanUrl();
        fail(errorCode === 'otp_expired' || !linkError ? LINK_EXPIRED : `${LINK_EXPIRED} (${linkError})`);
        return;
      }

      // 2. Token-hash link: verify it here, independent of the browser
      // The page remounts when sign-in state changes (the layout only adds the
      // credits provider for signed-in users), so drop the one-time token from
      // the URL before using it — a remount must not try it a second time.
      const tokenHash = query.get('token_hash');
      if (tokenHash) {
        cleanUrl();
        const { data, error: verifyError } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: 'recovery',
        });
        if (verifyError || !data.session) {
          console.warn('Password reset token verification failed:', verifyError);
          fail(LINK_EXPIRED);
          return;
        }
        ready(data.session.user.email);
        return;
      }

      // 3. Legacy link with the session tokens in the hash
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token');
      if (accessToken && refreshToken) {
        cleanUrl();
        const { data, error: sessionError } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (sessionError || !data.session) {
          console.warn('Password reset session error:', sessionError);
          fail(LINK_EXPIRED);
          return;
        }
        ready(data.session.user.email);
        return;
      }

      // 4. PKCE link (?code=…). getSession() waits for supabase-js to finish
      // starting up, which includes exchanging the code. A failed exchange
      // clears the session, so a session here means the link worked — or the
      // person was already signed in, in which case the form names the account
      // it will change. (The URL can't be used to tell: Next.js restores the
      // original ?code= while hydrating, after supabase-js has removed it.)
      const hadCode = query.has('code');
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session) {
        if (hadCode) cleanUrl();
        ready(session.user.email);
        return;
      }
      if (hadCode) {
        cleanUrl();
        fail(LINK_NOT_VERIFIED);
        return;
      }
      fail(NO_LINK);
    };

    checkLink().catch((err) => {
      console.error('Error checking password reset link:', err);
      fail(LINK_NOT_VERIFIED);
    });
  }, []);

  // Password validation
  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const isPasswordValid = hasUppercase && hasLowercase && hasNumber && password.length >= 6;
  const passwordsMatch = password === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    if (!sessionEstablished) {
      setError('Please wait for the reset link to be verified.');
      setLoading(false);
      return;
    }

    if (!isPasswordValid) {
      setError('Password must be at least 6 characters and contain uppercase, lowercase, and a number');
      setLoading(false);
      return;
    }

    if (!passwordsMatch) {
      setError('Passwords do not match');
      setLoading(false);
      return;
    }

    // Now update the password - session should already be established
    const { error: updateError } = await supabase.auth.updateUser({
      password: password
    });
    
    if (updateError) {
      setError(updateError.message || 'Failed to update password. Please try again.');
      setLoading(false);
    } else {
      setSuccess(true);
      // Sign out to clear the recovery session. Signing out remounts this page
      // (see above), so the login page shows the confirmation instead.
      await supabase.auth.signOut();
      router.push('/auth/login?reset=success');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">Set New Password</CardTitle>
          <CardDescription>
            {sessionEstablished && accountEmail
              ? `Choose a new password for ${accountEmail}`
              : 'Enter your new password below'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {success ? (
            <div className="space-y-4">
              <div className="text-sm text-green-600 bg-green-50 p-3 rounded-md">
                Password updated. Taking you to sign in...
              </div>
            </div>
          ) : linkState === 'checking' ? (
            <div className="text-sm text-muted-foreground text-center py-4">
              Checking your reset link...
            </div>
          ) : linkState === 'invalid' ? (
            <div className="space-y-4">
              <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
                {error}
              </div>
              <Button asChild className="w-full">
                <Link href="/auth/forgot-password">Request a new reset link</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="password" className="text-sm font-medium">
                  New Password
                </label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="Enter new password"
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-500 hover:text-gray-700 focus:outline-none"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {password && (
                  <div className="text-xs space-y-1">
                    <div className={hasUppercase ? 'text-green-600' : 'text-gray-500'}>
                      • Uppercase letter
                    </div>
                    <div className={hasLowercase ? 'text-green-600' : 'text-gray-500'}>
                      • Lowercase letter
                    </div>
                    <div className={hasNumber ? 'text-green-600' : 'text-gray-500'}>
                      • Number
                    </div>
                    <div className={password.length >= 6 ? 'text-green-600' : 'text-gray-500'}>
                      • At least 6 characters
                    </div>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <label htmlFor="confirmPassword" className="text-sm font-medium">
                  Confirm Password
                </label>
                <div className="relative">
                  <Input
                    id="confirmPassword"
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    placeholder="Confirm new password"
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-500 hover:text-gray-700 focus:outline-none"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {confirmPassword && passwordsMatch && (
                  <div className="text-xs text-green-600">
                    ✓ Passwords match
                  </div>
                )}
              </div>
              {error && (
                <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
                  {error}
                </div>
              )}
              <Button 
                type="submit" 
                className="w-full" 
                disabled={loading || !isPasswordValid || !passwordsMatch || !sessionEstablished}
              >
                {loading ? 'Updating...' : 'Update Password'}
              </Button>
            </form>
          )}
          <div className="mt-6 text-center text-sm">
            <Link href="/auth/login" className="text-primary hover:underline">
              Back to Sign In
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl font-bold">Set New Password</CardTitle>
            <CardDescription>Loading...</CardDescription>
          </CardHeader>
        </Card>
      </div>
    }>
      <ResetPasswordForm />
    </Suspense>
  );
}


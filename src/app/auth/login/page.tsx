"use client";

import { useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { useAuth } from '../../../contexts/AuthContext';
import { safeReturnPath } from '../../../lib/returnPath';
import { Eye, EyeOff } from 'lucide-react';

function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const { signIn, getAccessToken } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const priceId = searchParams?.get('priceId') || '';
  const passwordWasReset = searchParams?.get('reset') === 'success';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    console.log('📝 Login form submitted');
    
    const { error } = await signIn(email, password);
    
    if (error) {
      console.error('❌ Login failed in form handler:', error);
      setError(error.message || 'An error occurred during login');
      setLoading(false);
    } else {
      console.log('✅ Login successful in form handler, redirecting...');
      
      // If priceId is present, start checkout automatically
      if (priceId) {
        try {
          const accessToken = getAccessToken();
          if (!accessToken) {
            throw new Error('No access token available');
          }

          const response = await fetch('/api/stripe/checkout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ priceId }),
          });

          const data = await response.json();

          if (!response.ok) {
            throw new Error(data.error || 'Failed to create checkout session');
          }

          // Redirect to Stripe Checkout
          if (data.url) {
            window.location.href = data.url;
            return;
          }
        } catch (checkoutError) {
          console.error('Checkout error:', checkoutError);
          setError('Login successful, but failed to start checkout. Please try again from the pricing page.');
          setLoading(false);
          return;
        }
      }
      
      // No priceId, redirect normally
      const redirectTo = safeReturnPath(searchParams?.get('redirectTo') || searchParams?.get('redirect')) || '/dashboard';
      router.push(redirectTo);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">Welcome Back</CardTitle>
          <CardDescription>
            Sign in to your Content Manager account
          </CardDescription>
        </CardHeader>
        <CardContent>
          {passwordWasReset && (
            <div className="mb-4 text-sm text-green-600 bg-green-50 p-3 rounded-md">
              Your password has been updated. Sign in with your new password.
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium">
                Email
              </label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="Enter your email"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="password" className="text-sm font-medium">
                Password
              </label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="Enter your password"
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
            </div>
            {error && (
              <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
                {error}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>
          <div className="mt-6 text-center text-sm">
            <span className="text-muted-foreground">Don&apos;t have an account? </span>
            <Link 
              href={priceId ? `/auth/signup?priceId=${encodeURIComponent(priceId)}&redirectTo=${encodeURIComponent(searchParams?.get('redirectTo') || searchParams?.get('redirect') || '/pricing')}` : '/auth/signup'} 
              className="text-primary hover:underline"
            >
              Sign up
            </Link>
          </div>
          <div className="mt-4 text-center">
            <Link href="/auth/forgot-password" className="text-sm text-primary hover:underline">
              Forgot your password?
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl font-bold">Welcome Back</CardTitle>
            <CardDescription>Loading...</CardDescription>
          </CardHeader>
        </Card>
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}

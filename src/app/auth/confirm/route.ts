import { NextRequest, NextResponse } from 'next/server'

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const token = searchParams.get('token')
  const type = searchParams.get('type')

  if (!token || !type) {
    return NextResponse.redirect(new URL('/auth/login?error=missing_token', request.url))
  }

  // Hand the token to Supabase to verify; it then redirects back to us.
  // Password resets must land on the page that lets the user set a new
  // password — anything else (signup confirmation etc.) goes to the home page.
  const redirectTo =
    type === 'recovery'
      ? new URL('/auth/reset-password', request.url).toString()
      : 'https://content-manager.io/'

  const verifyUrl = new URL(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/verify`)
  verifyUrl.searchParams.set('token', token)
  verifyUrl.searchParams.set('type', type)
  verifyUrl.searchParams.set('redirect_to', redirectTo)

  return NextResponse.redirect(verifyUrl.toString())
}

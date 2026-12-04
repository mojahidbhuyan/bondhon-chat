import { NextResponse } from 'next/server';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

// Capacitor APK (capacitor://localhost / https://localhost origin) থেকে
// Vercel API-তে cross-origin fetch যাতে ব্রাউজার ব্লক না করে।
export function middleware(req) {
  if (req.nextUrl.pathname.startsWith('/api/')) {
    if (req.method === 'OPTIONS') {
      return new NextResponse(null, { status: 204, headers: CORS });
    }
    const res = NextResponse.next();
    for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
    return res;
  }
  return NextResponse.next();
}

export const config = { matcher: '/api/:path*' };

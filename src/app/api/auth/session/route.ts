import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionFromCookies } from '@/lib/session';
import { signSessionToken } from '@/lib/auth-token';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function getTimeoutMinutes(): Promise<number> {
  const settings = await prisma.pengaturan.findFirst({
    where: { id: 1 },
    select: { sessionTimeoutMinutes: true },
  });
  return Math.min(10080, Math.max(1, Number(settings?.sessionTimeoutMinutes || 30)));
}

export async function GET() {
  const session = getSessionFromCookies();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  const sessionTimeoutMinutes = await getTimeoutMinutes();
  return NextResponse.json({
    authenticated: true,
    sessionTimeoutMinutes,
    expiresAt: session.expiresAt ?? null,
    user: {
      id: session.id,
      username: session.username,
      namaLengkap: session.namaLengkap,
      level: session.level,
      idTahunAjaran: session.idTahunAjaran,
    },
  });
}

export async function POST() {
  const session = getSessionFromCookies();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const sessionTimeoutMinutes = await getTimeoutMinutes();
  const now = Date.now();
  const expiresAt = now + sessionTimeoutMinutes * 60 * 1000;

  const refreshedToken = await signSessionToken({
    id: session.id,
    username: session.username,
    namaLengkap: session.namaLengkap,
    level: session.level,
    idTahunAjaran: session.idTahunAjaran,
    createdAt: session.createdAt || now,
    expiresAt,
  });

  const response = NextResponse.json({
    authenticated: true,
    sessionTimeoutMinutes,
    expiresAt,
  });

  response.cookies.set('sisma_session', refreshedToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: sessionTimeoutMinutes * 60,
  });

  return response;
}

import { getAuth } from '@/lib/auth';
import { getAccessMode } from '@/lib/settings';

/** Sign-in, GitHub's callback and sign-out, all handled by Better Auth. */
async function handle(request: Request): Promise<Response> {
  if (getAccessMode() !== 'login') return Response.json({ error: 'Sign-in is not set up.' }, { status: 404 });
  return (await getAuth()).handler(request);
}

export { handle as GET, handle as POST };

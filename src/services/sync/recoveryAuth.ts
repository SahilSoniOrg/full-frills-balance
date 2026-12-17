import { clearRecoverySessionLocally, getRecoverySupabaseClient } from './supabaseClient';

export type VerifiedRecovery = { accessToken: string; userId: string; email: string };

// React can mount twice while a one-use code is being exchanged.
let pending: { link: string; result: Promise<VerifiedRecovery> } | null = null;

export function verifyRecoveryLink(link: string): Promise<VerifiedRecovery> {
  if (pending?.link === link) return pending.result;
  const result = exchangeRecoveryLink(link);
  pending = { link, result };
  return result;
}

export function forgetRecoveryLink(): void {
  pending = null;
}

async function exchangeRecoveryLink(link: string): Promise<VerifiedRecovery> {
  const url = new URL(link);
  const code = url.searchParams.get('code');
  if (!code || url.searchParams.has('error')) throw new Error('Invalid recovery link');

  const client = getRecoverySupabaseClient();
  let recoveryToken: string | null = null;
  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') recoveryToken = session?.access_token ?? null;
  });
  try {
    const flowId = url.searchParams.get('sb_flow_id');
    const { data, error } = await client.auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined,
    );
    if (error || !data.session || recoveryToken !== data.session.access_token) {
      throw new Error('Invalid recovery link');
    }
    const { data: verified, error: userError } = await client.auth.getUser(
      data.session.access_token,
    );
    if (userError || !verified.user?.email || verified.user.id !== data.session.user.id) {
      throw new Error('Invalid recovery link');
    }
    return {
      accessToken: data.session.access_token,
      userId: verified.user.id,
      email: verified.user.email,
    };
  } finally {
    subscription.unsubscribe();
    clearRecoverySessionLocally();
  }
}

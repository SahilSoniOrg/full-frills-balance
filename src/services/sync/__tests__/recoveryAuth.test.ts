import { forgetRecoveryLink, verifyRecoveryLink } from '../recoveryAuth';

let mockListener: (event: string, session: { access_token: string } | null) => void;
const mockUnsubscribe = jest.fn();
const mockExchangeCodeForSession = jest.fn();
const mockGetUser = jest.fn();
const mockClearRecoverySessionLocally = jest.fn();

jest.mock('../supabaseClient', () => ({
  getRecoverySupabaseClient: () => ({
    auth: {
      onAuthStateChange: (callback: typeof mockListener) => {
        mockListener = callback;
        return { data: { subscription: { unsubscribe: mockUnsubscribe } } };
      },
      exchangeCodeForSession: mockExchangeCodeForSession,
      getUser: mockGetUser,
    },
  }),
  clearRecoverySessionLocally: () => mockClearRecoverySessionLocally(),
}));

const session = { access_token: 'verified-token', user: { id: 'account-1' } };

beforeEach(() => {
  jest.clearAllMocks();
  forgetRecoveryLink();
  mockGetUser.mockResolvedValue({
    data: { user: { id: 'account-1', email: 'user@example.com' } },
    error: null,
  });
});

test('requires the recovery event from a successful PKCE exchange and verifies the identity', async () => {
  mockExchangeCodeForSession.mockImplementation(async () => {
    mockListener('PASSWORD_RECOVERY', session);
    return { data: { session }, error: null };
  });
  const link = 'app://reset-password?code=abc&sb_flow_id=flow';
  const first = verifyRecoveryLink(link);
  expect(verifyRecoveryLink(link)).toBe(first);
  await expect(first).resolves.toEqual({
    accessToken: 'verified-token',
    userId: 'account-1',
    email: 'user@example.com',
  });
  expect(mockExchangeCodeForSession).toHaveBeenCalledWith('abc', { flowId: 'flow' });
  expect(mockGetUser).toHaveBeenCalledWith('verified-token');
  expect(mockUnsubscribe).toHaveBeenCalled();
  expect(mockClearRecoverySessionLocally).toHaveBeenCalled();
});

test('rejects ordinary sign-in and forged implicit recovery fragments', async () => {
  mockExchangeCodeForSession.mockImplementation(async () => {
    mockListener('SIGNED_IN', session);
    return { data: { session }, error: null };
  });
  await expect(verifyRecoveryLink('app://reset-password?code=other')).rejects.toThrow();
  forgetRecoveryLink();
  await expect(
    verifyRecoveryLink('app://reset-password#type=recovery&access_token=token'),
  ).rejects.toThrow();
  expect(mockGetUser).not.toHaveBeenCalled();
});

test('rejects an identity that differs from the exchanged session', async () => {
  mockExchangeCodeForSession.mockImplementation(async () => {
    mockListener('PASSWORD_RECOVERY', session);
    return { data: { session }, error: null };
  });
  mockGetUser.mockResolvedValue({
    data: { user: { id: 'other', email: 'other@example.com' } },
    error: null,
  });
  await expect(verifyRecoveryLink('app://reset-password?code=abc')).rejects.toThrow();
});

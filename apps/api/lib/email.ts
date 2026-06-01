import { env } from '@payrollinc/config';
import { Resend } from 'resend';

// The Resend SDK throws when constructed without an API key, but the app must
// be able to boot with email disabled (RESEND_API_KEY unset). Construct the
// client lazily via a proxy: it's only created when an email is actually sent,
// and a missing key then fails with a clear, actionable error.
let client: Resend | undefined;

function getClient(): Resend {
  if (!client) {
    if (!env.RESEND_API_KEY) {
      throw new Error('RESEND_API_KEY is not configured — set it to send transactional emails.');
    }
    client = new Resend(env.RESEND_API_KEY);
  }
  return client;
}

export const resend = new Proxy({} as Resend, {
  get(_target, prop, receiver) {
    return Reflect.get(getClient(), prop, receiver);
  },
});

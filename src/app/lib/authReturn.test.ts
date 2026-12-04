import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  captureInvitationReturn,
  loginPathForProtectedRoute,
  postLoginDestination,
} from './authReturn';

class MemoryStorage {
  private values = new Map<string, string>();

  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

test('preserves an invitation destination through the login URL', () => {
  assert.equal(
    loginPathForProtectedRoute('/invitations/invite-worker'),
    '/?login=true&returnTo=%2Finvitations%2Finvite-worker',
  );
  assert.equal(
    postLoginDestination('?login=true&returnTo=%2Finvitations%2Finvite-worker', '/client'),
    '/invitations/invite-worker',
  );
});

test('preserves the authenticated booking handoff route through login', () => {
  assert.equal(
    loginPathForProtectedRoute('/book'),
    '/?login=true&returnTo=%2Fbook',
  );
  assert.equal(
    postLoginDestination('?returnTo=%2Fbook', '/client'),
    '/book',
  );
});

test('preserves the freelancer workspace route through login', () => {
  assert.equal(
    loginPathForProtectedRoute('/freelancer'),
    '/?login=true&returnTo=%2Ffreelancer',
  );
  assert.equal(
    postLoginDestination('?returnTo=%2Ffreelancer', '/client'),
    '/freelancer',
  );
});

test('recovers a safe invitation destination after the login query is cleared', () => {
  const storage = new MemoryStorage();
  captureInvitationReturn('?login=true&returnTo=%2Finvitations%2Finvite-worker', storage);

  assert.equal(postLoginDestination('', '/client', storage), '/invitations/invite-worker');
  assert.equal(postLoginDestination('', '/client', storage), '/client');
});

test('returns a freelancer to the requested workspace tab after signing in', () => {
  assert.equal(
    loginPathForProtectedRoute('/freelancer/overview'),
    '/?login=true&returnTo=%2Ffreelancer%2Foverview',
  );
  const storage = new MemoryStorage();
  captureInvitationReturn('?returnTo=%2Ffreelancer%2Fsettings', storage);
  assert.equal(postLoginDestination('', '/client', storage), '/freelancer/settings');
  assert.equal(postLoginDestination('', '/client', storage), '/client');
  for (const view of ['calendar', 'bookings', 'services', 'marketing', 'analytics']) {
    assert.equal(postLoginDestination(`?returnTo=%2Ffreelancer%2F${view}`, '/client'), `/freelancer/${view}`);
  }
});

test('does not allow a freelancer prefix to bypass the return-path allowlist', () => {
  for (const path of [
    '//evil.example/freelancer/overview',
    '/freelancer/../superadmin',
    '/freelancer/%2e%2e/superadmin',
    '/freelancer/unknown',
    '/freelancer/overview/extra',
    '/freelancer/overview?returnTo=https://evil.example',
    '/freelancer\\evil.example',
  ]) {
    assert.equal(postLoginDestination(`?returnTo=${encodeURIComponent(path)}`, '/client'), '/client');
  }
});

test('never persists an external login destination', () => {
  const storage = new MemoryStorage();
  captureInvitationReturn('?returnTo=https%3A%2F%2Fevil.example', storage);

  assert.equal(postLoginDestination('', '/client', storage), '/client');
});

test('rejects external and non-invitation login return destinations', () => {
  assert.equal(
    postLoginDestination('?returnTo=https%3A%2F%2Fevil.example', '/client'),
    '/client',
  );
  assert.equal(
    postLoginDestination('?returnTo=%2Fsuperadmin', '/client'),
    '/client',
  );
});

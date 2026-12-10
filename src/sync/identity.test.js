import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidUserId } from './identity.js';

test('rejects a missing authenticated user ID before it can reach Supabase', () => {
  assert.equal(isValidUserId(undefined), false);
  assert.equal(isValidUserId(null), false);
  assert.equal(isValidUserId('undefined'), false);
  assert.equal(isValidUserId(''), false);
});

test('accepts a valid Supabase auth user UUID', () => {
  assert.equal(isValidUserId('a4d5c0b1-96aa-4a60-95ec-d2e7d9282014'), true);
});

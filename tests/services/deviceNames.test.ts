import { test, expect } from 'vitest';
import { DEVICE_NAMES, deviceName } from '../../src/services/device/deviceNames.js';

test('a machine identifier is turned into the name people know it by', () => {
  expect(deviceName('Watch7,5')).toBe('Apple Watch Ultra 2');
  expect(deviceName('Watch7,9')).toBe('Apple Watch Series 10 46mm (GPS)');
  expect(deviceName('iPhone17,3')).toBe('iPhone 16');
});

test('an identifier that is not in the table, or none, has no name (never a made-up one, and never a property of Object)', () => {
  expect(deviceName('Watch99,1')).toBeUndefined();
  expect(deviceName('')).toBeUndefined();
  expect(deviceName(undefined)).toBeUndefined();
  expect(deviceName(null)).toBeUndefined();
  expect(deviceName('constructor')).toBeUndefined();
  expect(deviceName('__proto__')).toBeUndefined();
});

test('every name is plain text of a sensible length', () => {
  for (const [code, name] of Object.entries(DEVICE_NAMES)) {
    expect(name.trim(), code).toBe(name);
    expect(name.length, code).toBeGreaterThan(0);
    expect(name.length, code).toBeLessThan(80);
    expect(name.split('(').length, code).toBe(name.split(')').length);
  }
});

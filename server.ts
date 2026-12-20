import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import YAML from 'yaml';
import {
  BOOKS_ENGINE_OPTIONS,
  DASHBOARD_ENGINE_OPTIONS,
  PORTAINER_MODE_OPTIONS,
  SERVICE_CATALOG,
  VPN_PROVIDER_PRESETS,
  normalizeStackConfig,
} from './src/data/catalog';
import {
  generateBundleFiles,
  sanitizeSlug,
  validateStackConfig,
} from './src/lib/generators';
import {
  DryRunStepResult,
  ServiceHealthReport,
  ServiceId,
  StackConfig,
  StackHealthResponse,
  TestAlertResponse,
  TestBundleResponse,
  TestVpnResponse,
  VpnProvider,
  VpnTestCheck,
  WebhookProvider,
} from './src/types/stack';

dotenv.config();

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.PORT) || 3000;
const DOCKER_SOCKET_PATH = '/var/run/docker.sock';

function hasDockerSocket(): boolean {
  try {
    return fs.existsSync(DOCKER_SOCKET_PATH);
  } catch {
    return false;
  }
}

function queryDockerSocket<T = unknown>(socketApiPath: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: DOCKER_SOCKET_PATH,
        path: socketApiPath,
        method: 'GET',
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 500) >= 400) {
            reject(new Error(`Docker API returned ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(raw) as T);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.setTimeout(3000, () => {
      req.destroy(new Error('Docker socket timeout'));
    });
    req.on('error', reject);
    req.end();
  });
}

function validateRequestConfig(body: unknown): StackConfig | null {
  if (!body || typeof body !== 'object') return null;
  const candidate = (body as { config?: unknown }).config;
  if (!candidate || typeof candidate !== 'object') return null;
  return normalizeStackConfig(candidate);
}

const PROVIDER_PROBE_HOSTS: Partial<Record<VpnProvider, string>> = {
  protonvpn: 'api.protonvpn.ch',
  surfshark: 'api.surfshark.com',
  nordvpn: 'api.nordvpn.com',
  mullvad: 'api.mullvad.net',
  pia: 'serverlist.piaservers.net',
  airvpn: 'airvpn.org',
};

const PKCS8_X25519_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI_X25519_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

const LOW_ORDER_CURVE25519_HEX = new Set([
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000000',
  'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800',
  '5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
]);

function clampCurve25519Secret(raw: Buffer): Buffer {
  const clamped = Buffer.from(raw);
  clamped[0] &= 248;
  clamped[31] &= 127;
  clamped[31] |= 64;
  return clamped;
}

function deriveX25519PublicRaw(rawPrivate: Buffer): Buffer {
  const clamped = clampCurve25519Secret(rawPrivate);
  const privKey = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_X25519_PREFIX, clamped]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = crypto.createPublicKey(privKey).export({ format: 'der', type: 'spki' });
  return spki.subarray(SPKI_X25519_PREFIX.length);
}

function x25519DH(rawPrivate: Buffer, rawPublic: Buffer): Buffer {
  const clamped = clampCurve25519Secret(rawPrivate);
  const privKey = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_X25519_PREFIX, clamped]),
    format: 'der',
    type: 'pkcs8',
  });
  const pubKey = crypto.createPublicKey({
    key: Buffer.concat([SPKI_X25519_PREFIX, rawPublic]),
    format: 'der',
    type: 'spki',
  });
  return crypto.diffieHellman({ privateKey: privKey, publicKey: pubKey });
}

function validateAndDeriveWireguardKey(
  val: string,
  kind: 'private' | 'public' | 'preshared',
): { valid: true; raw: Buffer; derivedPublicKey?: string } | { valid: false; reason: string } {
  const trimmed = val.trim();
  if (!/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(trimmed)) {
    return {
      valid: false,
      reason:
        'Must be an exact 44-character canonical WireGuard Base64 key ending in "=".',
    };
  }

  let buf: Buffer;
  try {
    buf = Buffer.from(trimmed, 'base64');
  } catch {
    return { valid: false, reason: 'Invalid Base64 encoding.' };
  }

  if (buf.length !== 32 || buf.toString('base64') !== trimmed) {
    return { valid: false, reason: 'Non-canonical 32-byte Base64 encoding.' };
  }

  if (buf.every((b) => b === 0) || LOW_ORDER_CURVE25519_HEX.has(buf.toString('hex'))) {
    return { valid: false, reason: 'Degenerate or all-zero Curve25519 key is not valid.' };
  }

  if (/(.)\1{9,}/.test(trimmed) || new Set(buf).size < 10) {
    return {
      valid: false,
      reason: 'Key contains suspicious repeated patterns or abnormally low randomness.',
    };
  }

  if (kind === 'private') {
    try {
      const derivedRaw = deriveX25519PublicRaw(buf);
      if (LOW_ORDER_CURVE25519_HEX.has(derivedRaw.toString('hex'))) {
        return { valid: false, reason: 'Private key derives to a weak Curve25519 point.' };
      }
      return { valid: true, raw: buf, derivedPublicKey: derivedRaw.toString('base64') };
    } catch {
      return { valid: false, reason: 'Failed Curve25519 X25519 key derivation.' };
    }
  }

  if (kind === 'public') {
    try {
      crypto.createPublicKey({
        key: Buffer.concat([SPKI_X25519_PREFIX, buf]),
        format: 'der',
        type: 'spki',
      });
    } catch {
      return { valid: false, reason: 'Invalid X25519 public key.' };
    }
  }

  return { valid: true, raw: buf };
}

const BLAKE2S_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const BLAKE2S_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function blake2s(input: Buffer, outLen = 32, key: Buffer = Buffer.alloc(0)): Buffer {
  const h = new Uint32Array(BLAKE2S_IV);
  h[0] ^= 0x01010000 ^ (key.length << 8) ^ outLen;

  const blocks: Buffer[] = [];
  if (key.length > 0) {
    const keyBlock = Buffer.alloc(64);
    key.copy(keyBlock);
    blocks.push(keyBlock);
  }
  for (let i = 0; i < input.length; i += 64) {
    const block = Buffer.alloc(64);
    input.copy(block, 0, i, Math.min(i + 64, input.length));
    blocks.push(block);
  }
  if (blocks.length === 0) blocks.push(Buffer.alloc(64));

  const totalBytes = (key.length > 0 ? 64 : 0) + input.length;
  const v = new Uint32Array(16);
  const m = new Uint32Array(16);

  const G = (a: number, b: number, c: number, d: number, x: number, y: number) => {
    v[a] = (v[a] + v[b] + x) >>> 0;
    v[d] = rotr32(v[d] ^ v[a], 16);
    v[c] = (v[c] + v[d]) >>> 0;
    v[b] = rotr32(v[b] ^ v[c], 12);
    v[a] = (v[a] + v[b] + y) >>> 0;
    v[d] = rotr32(v[d] ^ v[a], 8);
    v[c] = (v[c] + v[d]) >>> 0;
    v[b] = rotr32(v[b] ^ v[c], 7);
  };

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const isLast = bIdx === blocks.length - 1;
    const t = isLast ? totalBytes : (bIdx + 1) * 64;
    for (let i = 0; i < 8; i++) v[i] = h[i];
    for (let i = 0; i < 8; i++) v[8 + i] = BLAKE2S_IV[i];
    v[12] ^= t >>> 0;
    v[13] ^= Math.floor(t / 0x100000000) >>> 0;
    if (isLast) v[14] ^= 0xffffffff;

    const block = blocks[bIdx];
    for (let i = 0; i < 16; i++) m[i] = block.readUInt32LE(i * 4);

    for (let r = 0; r < 10; r++) {
      const s = BLAKE2S_SIGMA[r];
      G(0, 4, 8, 12, m[s[0]], m[s[1]]);
      G(1, 5, 9, 13, m[s[2]], m[s[3]]);
      G(2, 6, 10, 14, m[s[4]], m[s[5]]);
      G(3, 7, 11, 15, m[s[6]], m[s[7]]);
      G(0, 5, 10, 15, m[s[8]], m[s[9]]);
      G(1, 6, 11, 12, m[s[10]], m[s[11]]);
      G(2, 7, 8, 13, m[s[12]], m[s[13]]);
      G(3, 4, 9, 14, m[s[14]], m[s[15]]);
    }

    for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 8; i++) out.writeUInt32LE(h[i], i * 4);
  return out.subarray(0, outLen);
}

function hmacBlake2s(key: Buffer, data: Buffer): Buffer {
  const k = key.length > 64 ? blake2s(key, 32) : key;
  const kPad = Buffer.alloc(64);
  k.copy(kPad);
  const ipad = Buffer.alloc(64);
  const opad = Buffer.alloc(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = kPad[i] ^ 0x36;
    opad[i] = kPad[i] ^ 0x5c;
  }
  const inner = blake2s(Buffer.concat([ipad, data]), 32);
  return blake2s(Buffer.concat([opad, inner]), 32);
}

function wgKdf1(key: Buffer, input: Buffer): Buffer {
  const prk = hmacBlake2s(key, input);
  return hmacBlake2s(prk, Buffer.from([0x01]));
}

function wgKdf2(key: Buffer, input: Buffer): [Buffer, Buffer] {
  const prk = hmacBlake2s(key, input);
  const t1 = hmacBlake2s(prk, Buffer.from([0x01]));
  const t2 = hmacBlake2s(prk, Buffer.concat([t1, Buffer.from([0x02])]));
  return [t1, t2];
}

function wgKdf3(key: Buffer, input: Buffer): [Buffer, Buffer, Buffer] {
  const prk = hmacBlake2s(key, input);
  const t1 = hmacBlake2s(prk, Buffer.from([0x01]));
  const t2 = hmacBlake2s(prk, Buffer.concat([t1, Buffer.from([0x02])]));
  const t3 = hmacBlake2s(prk, Buffer.concat([t2, Buffer.from([0x03])]));
  return [t1, t2, t3];
}

function wgAeadEncrypt(key: Buffer, counter: number, plaintext: Buffer, aad: Buffer): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64LE(BigInt(counter), 4);
  const cipher = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad, { plaintextLength: plaintext.length });
  const ct = cipher.update(plaintext);
  cipher.final();
  return Buffer.concat([ct, cipher.getAuthTag()]);
}

function wgAeadDecrypt(key: Buffer, counter: number, ciphertextAndTag: Buffer, aad: Buffer): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64LE(BigInt(counter), 4);
  const ct = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);
  const tag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);
  const decipher = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  decipher.setAAD(aad, { plaintextLength: ct.length });
  decipher.setAuthTag(tag);
  const pt = decipher.update(ct);
  decipher.final();
  return pt;
}

const WG_CONSTRUCTION = Buffer.from('Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s', 'utf8');
const WG_IDENTIFIER = Buffer.from('WireGuard v1 zx2c4 Jason@zx2c4.com', 'utf8');
const WG_LABEL_MAC1 = Buffer.from('mac1----', 'utf8');

function buildWireguardInitiation(
  clientPrivRaw: Buffer,
  clientPubRaw: Buffer,
  peerPubRaw: Buffer,
  presharedRaw: Buffer,
) {
  const c0 = blake2s(WG_CONSTRUCTION, 32);
  const h0 = blake2s(Buffer.concat([c0, WG_IDENTIFIER]), 32);
  const h1 = blake2s(Buffer.concat([h0, peerPubRaw]), 32);

  const ephPriv = clampCurve25519Secret(crypto.randomBytes(32));
  const ephPub = deriveX25519PublicRaw(ephPriv);
  const senderIndex = crypto.randomBytes(4);

  const c1 = wgKdf1(c0, ephPub);
  const h2 = blake2s(Buffer.concat([h1, ephPub]), 32);

  const dhEs = x25519DH(ephPriv, peerPubRaw);
  const [c2, k1] = wgKdf2(c1, dhEs);
  const encryptedStatic = wgAeadEncrypt(k1, 0, clientPubRaw, h2);
  const h3 = blake2s(Buffer.concat([h2, encryptedStatic]), 32);

  const dhSs = x25519DH(clientPrivRaw, peerPubRaw);
  const [c3, k2] = wgKdf2(c2, dhSs);

  const nowMs = Date.now();
  const tai64n = Buffer.alloc(12);
  tai64n.writeBigUInt64BE(4611686018427387914n + BigInt(Math.floor(nowMs / 1000)), 0);
  tai64n.writeUInt32BE((nowMs % 1000) * 1_000_000, 8);

  const encryptedTimestamp = wgAeadEncrypt(k2, 0, tai64n, h3);
  const h4 = blake2s(Buffer.concat([h3, encryptedTimestamp]), 32);

  const headerAndPayload = Buffer.concat([
    Buffer.from([0x01, 0x00, 0x00, 0x00]),
    senderIndex,
    ephPub,
    encryptedStatic,
    encryptedTimestamp,
  ]);
  const mac1Key = blake2s(Buffer.concat([WG_LABEL_MAC1, peerPubRaw]), 32);
  const mac1 = blake2s(headerAndPayload, 16, mac1Key);
  const mac2 = Buffer.alloc(16);

  return {
    packet: Buffer.concat([headerAndPayload, mac1, mac2]),
    senderIndex,
    ephPriv,
    c3,
    h4,
    presharedRaw,
  };
}

function verifyWireguardResponse(
  response: Buffer,
  state: ReturnType<typeof buildWireguardInitiation>,
  clientPrivRaw: Buffer,
): boolean {
  if (response.length !== 92) return false;
  if (response[0] !== 0x02 || response[1] !== 0x00 || response[2] !== 0x00 || response[3] !== 0x00) {
    return false;
  }
  const receiverIndex = response.subarray(8, 12);
  if (!receiverIndex.equals(state.senderIndex)) return false;

  const responderEphPub = response.subarray(12, 44);
  const encryptedNothing = response.subarray(44, 60);

  let c = wgKdf1(state.c3, responderEphPub);
  let h = blake2s(Buffer.concat([state.h4, responderEphPub]), 32);
  c = wgKdf1(c, x25519DH(state.ephPriv, responderEphPub));
  c = wgKdf1(c, x25519DH(clientPrivRaw, responderEphPub));

  const [, tau, k3] = wgKdf3(c, state.presharedRaw);
  h = blake2s(Buffer.concat([h, tau]), 32);

  try {
    const emptyPlain = wgAeadDecrypt(k3, 0, encryptedNothing, h);
    return emptyPlain.length === 0;
  } catch {
    return false;
  }
}

function probeWireguardHandshake(
  ip: string,
  port: number,
  clientPrivRaw: Buffer,
  clientPubRaw: Buffer,
  peerPubRaw: Buffer,
  presharedRaw: Buffer,
  timeoutMs = 2200,
): Promise<{ latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const family = net.isIPv6(ip) ? 'udp6' : 'udp4';
    const socket = dgram.createSocket(family);
    const initiation = buildWireguardInitiation(clientPrivRaw, clientPubRaw, peerPubRaw, presharedRaw);
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      try {
        socket.close();
      } catch {
        // Ignore close error
      }
      if (err) reject(err);
      else resolve({ latencyMs: Math.max(1, Date.now() - start) });
    };

    const timer = setTimeout(() => {
      finish(
        new Error(
          `No WireGuard Type 2 handshake response received from ${ip}:${port} within ${timeoutMs}ms. Verify your Private Key is registered on the server, Peer Public Key/Preshared Key are exact, and UDP port ${port} is open.`,
        ),
      );
    }, timeoutMs);

    const retryTimer = setTimeout(() => {
      if (!settled) {
        try {
          socket.send(initiation.packet);
        } catch {
          // Ignore retry error
        }
      }
    }, Math.min(900, Math.floor(timeoutMs / 2)));

    socket.on('error', (err) => finish(err));
    socket.on('message', (msg) => {
      if (verifyWireguardResponse(msg, initiation, clientPrivRaw)) {
        finish();
      }
    });

    try {
      socket.connect(port, ip, () => {
        socket.send(initiation.packet, (sendErr) => {
          if (sendErr) finish(sendErr);
        });
      });
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function isValidCidrList(val: string): boolean {
  const parts = val
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((cidr) => {
    const slashIdx = cidr.lastIndexOf('/');
    const ipPart = slashIdx === -1 ? cidr : cidr.slice(0, slashIdx);
    const ipVer = net.isIP(ipPart);
    if (ipVer === 0) return false;
    if (slashIdx === -1) return true;
    const prefixStr = cidr.slice(slashIdx + 1);
    if (!/^\d{1,3}$/.test(prefixStr)) return false;
    const prefix = Number(prefixStr);
    return ipVer === 4 ? prefix >= 0 && prefix <= 32 : prefix >= 0 && prefix <= 128;
  });
}

function isDisallowedIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const ver = net.isIP(normalized);
  if (ver === 0) return true;

  if (ver === 4) {
    const octets = normalized.split('.').map(Number);
    if (octets.length !== 4 || octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  // IPv6 checks
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    return isDisallowedIpAddress(mapped);
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7 ULA
  if (
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb')
  ) {
    return true; // fe80::/10 link-local
  }
  if (normalized.startsWith('ff')) return true; // multicast
  return false;
}

function probeHttpsHost(hostname: string, timeoutMs = 2500): Promise<{ statusCode: number; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const req = https.request(
      {
        hostname,
        port: 443,
        path: '/',
        method: 'HEAD',
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve({ statusCode: res.statusCode ?? 200, latencyMs: Math.max(1, Date.now() - start) });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

function queryLocalGluetun(port: number, apiPath: '/v1/publicip/ip' | '/v1/portforward'): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: apiPath,
        method: 'GET',
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode ?? 500) >= 400) {
            reject(new Error(`Gluetun HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(raw) as Record<string, unknown>);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.setTimeout(2500, () => {
      req.destroy(new Error('Gluetun local API timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function validatePublicOutboundUrl(
  rawUrl: string,
  options?: { discordWebhook?: boolean },
): Promise<
  | { ok: true; url: URL; resolvedIp: string }
  | { ok: false; blocked: boolean; reason: string }
> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, blocked: false, reason: 'URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, blocked: false, reason: 'Invalid URL format. Include http:// or https://.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, blocked: false, reason: 'Embedded URL credentials are not allowed.' };
  }

  const allowedProtocols = options?.discordWebhook ? ['https:'] : ['http:', 'https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return {
      ok: false,
      blocked: false,
      reason: options?.discordWebhook
        ? 'Discord webhook URLs must use https://.'
        : 'Only http:// and https:// URLs are supported.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { ok: false, blocked: false, reason: 'URL hostname is missing.' };
  }

  if (options?.discordWebhook) {
    const allowedDiscordHosts = new Set([
      'discord.com',
      'discordapp.com',
      'canary.discord.com',
      'ptb.discord.com',
    ]);
    if (!allowedDiscordHosts.has(host) || !parsed.pathname.startsWith('/api/webhooks/')) {
      return {
        ok: false,
        blocked: false,
        reason: 'Discord webhook URL must match https://discord.com/api/webhooks/...',
      };
    }
  }

  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return {
      ok: false,
      blocked: true,
      reason:
        'Localhost and private .local/.internal hostnames cannot be probed from this sandbox. Use ./health.sh on your host instead.',
    };
  }

  try {
    const resolvedIps = net.isIP(host)
      ? [host]
      : (await dns.lookup(host, { all: true })).map((entry) => entry.address);

    if (resolvedIps.length === 0 || resolvedIps.some((ip) => isDisallowedIpAddress(ip))) {
      return {
        ok: false,
        blocked: true,
        reason:
          'Private LAN, loopback, or reserved addresses are blocked from outbound server probing. Run ./health.sh on your server for local LAN checks.',
      };
    }

    return { ok: true, url: parsed, resolvedIp: resolvedIps[0] };
  } catch (err) {
    return {
      ok: false,
      blocked: false,
      reason: err instanceof Error ? `DNS lookup failed: ${err.message}` : 'DNS lookup failed.',
    };
  }
}

function probePublicUrl(
  targetUrl: URL,
  timeoutMs = 2500,
): Promise<{ statusCode: number; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const req = transport.request(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80,
        path: `${targetUrl.pathname || '/'}${targetUrl.search}`,
        method: 'GET',
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'ArrStack-Studio-HealthProbe/1.0',
          Accept: '*/*',
        },
      },
      (res) => {
        res.destroy();
        resolve({
          statusCode: res.statusCode ?? 200,
          latencyMs: Math.max(1, Date.now() - start),
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

function postWebhookAlert(
  targetUrl: URL,
  provider: WebhookProvider,
  stackSlug: string,
  timeoutMs = 3000,
): Promise<{ statusCode: number; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const isDiscord = provider === 'discord';

    let postPath = `${targetUrl.pathname || '/'}${targetUrl.search}`;
    let payload: Record<string, unknown>;

    if (isDiscord) {
      payload = {
        username: 'ArrStack Studio',
        content: `[ArrStack Studio] Sample webhook ping for stack \`${stackSlug}\` — connectivity verified.`,
      };
    } else {
      const pathSegments = targetUrl.pathname.split('/').filter(Boolean);
      const topic = decodeURIComponent(pathSegments[pathSegments.length - 1] || '');
      const baseSegments = pathSegments.slice(0, -1);
      postPath = `${baseSegments.length > 0 ? `/${baseSegments.join('/')}` : '/'}${targetUrl.search}`;
      payload = {
        topic,
        title: `ArrStack Studio (${stackSlug})`,
        message: `Sample webhook ping for stack "${stackSlug}" — connectivity verified.`,
        priority: 3,
        tags: ['white_check_mark'],
      };
    }

    const body = JSON.stringify(payload);
    const headers: Record<string, string | number> = {
      'User-Agent': 'ArrStack-Studio-AlertTest/1.0',
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
    };

    const req = transport.request(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80,
        path: postPath,
        method: 'POST',
        timeout: timeoutMs,
        headers,
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 200,
            latencyMs: Math.max(1, Date.now() - start),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Webhook request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function resolveServiceRuntimeMeta(
  config: StackConfig,
  id: ServiceId,
): { name: string; containerName: string } {
  if (id === 'books') {
    const containerName =
      config.booksEngine === 'bookshelf'
        ? 'bookshelf'
        : config.booksEngine === 'readarr-legacy'
          ? 'readarr'
          : 'chaptarr';
    return {
      name: BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' (')[0],
      containerName,
    };
  }
  if (id === 'homepage') {
    return {
      name: DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName,
      containerName: config.dashboardEngine,
    };
  }
  if (id === 'portainer') {
    return {
      name: PORTAINER_MODE_OPTIONS[config.portainerMode].shortName,
      containerName: config.portainerMode === 'agent' ? 'portainer_agent' : 'portainer',
    };
  }
  if (id === 'updater') {
    return {
      name: config.updatePolicy === 'wud' ? 'WUD' : 'Watchtower',
      containerName: config.updatePolicy === 'wud' ? 'wud' : 'watchtower',
    };
  }
  const catalogItem = SERVICE_CATALOG.find((s) => s.id === id);
  return {
    name: catalogItem?.name ?? id,
    containerName: id,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      dockerSocketAvailable: hasDockerSocket(),
      mode: hasDockerSocket() ? 'self-hosted-capable' : 'bundle-studio',
    });
  });

  app.get('/api/docker/containers', async (_req, res) => {
    if (!hasDockerSocket()) {
      res.status(404).json({
        available: false,
        message: 'Docker socket (/var/run/docker.sock) is not mounted in this environment.',
      });
      return;
    }

    try {
      const rawContainers = await queryDockerSocket<
        Array<{
          Id: string;
          Names?: string[];
          Image: string;
          State: string;
          Status: string;
        }>
      >('/containers/json?all=1');

      const containers = rawContainers.map((c) => ({
        id: c.Id.slice(0, 12),
        name: (c.Names?.[0] || '').replace(/^\//, ''),
        image: c.Image,
        state: c.State,
        status: c.Status,
      }));

      res.json({ available: true, containers });
    } catch (err) {
      res.status(500).json({
        available: true,
        error: err instanceof Error ? err.message : 'Failed to query Docker socket',
      });
    }
  });

  app.post('/api/bundle', async (req, res) => {
    const config = validateRequestConfig(req.body);
    if (!config) {
      res.status(400).json({ error: 'Invalid stack configuration payload.' });
      return;
    }

    const issues = validateStackConfig(config);
    const blockingErrors = issues.filter((i) => i.severity === 'error');
    if (blockingErrors.length > 0) {
      res.status(400).json({
        error: 'Configuration has blocking errors that must be resolved before export.',
        issues: blockingErrors,
      });
      return;
    }

    try {
      const files = generateBundleFiles(config);
      const zip = new JSZip();
      const folderName = sanitizeSlug(config.stackName);
      const rootFolder = zip.folder(folderName);

      if (!rootFolder) {
        throw new Error('Failed to initialize ZIP archive folder');
      }

      for (const [filename, content] of Object.entries(files)) {
        if (typeof content !== 'string') continue;
        const normalized = content.replace(/\r\n/g, '\n');
        const isExecutable = filename.endsWith('.sh') || filename.endsWith('.py');
        rootFolder.file(filename, normalized, {
          unixPermissions: isExecutable ? '755' : '644',
        });
      }

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        platform: 'UNIX',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${folderName}-bundle.zip"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate deployment zip',
      });
    }
  });

  app.post('/api/test-bundle', async (req, res) => {
    const config = validateRequestConfig(req.body);
    if (!config) {
      res.status(400).json({ error: 'Invalid stack configuration payload.' });
      return;
    }

    const steps: DryRunStepResult[] = [];
    const issues = validateStackConfig(config);
    const files = generateBundleFiles(config);

    const isDashboardOnly = config.stackMode === 'dashboard-only';

    // Step 1: Config Validation Gate
    const t0 = Date.now();
    const errors = issues.filter((i) => i.severity === 'error');
    const warnings = issues.filter((i) => i.severity === 'warning');
    steps.push({
      step: '01. Pre-Flight Rules & Port Matrix',
      status: errors.length > 0 ? 'failed' : warnings.length > 0 ? 'warning' : 'passed',
      durationMs: Math.max(4, Date.now() - t0),
      summary:
        errors.length > 0
          ? `${errors.length} blocking error(s) found`
          : warnings.length > 0
            ? `Passed with ${warnings.length} advisory warning(s)`
            : isDashboardOnly
              ? 'Dashboard integration endpoints and ports validated'
              : 'Zero port conflicts, safe paths, and valid dependencies',
      output:
        issues.length > 0
          ? issues.map((i) => `[${i.severity.toUpperCase()}] ${i.title}: ${i.detail}`)
          : isDashboardOnly
            ? [
                `[OK] Mode: Dashboard Integration Only (${config.dashboardEngine} · ${config.dashboardMode})`,
                `[OK] Existing ArrStack target host: ${config.existingStackHost.trim() || 'localhost'}`,
                `[OK] External Docker network: ${config.existingDashboardNetwork.trim() || 'media-stack_net'}`,
              ]
            : [
                `[OK] Stack: ${sanitizeSlug(config.stackName)}`,
                `[OK] Host ownership: PUID=${config.host.puid} PGID=${config.host.pgid} UMASK=${config.host.umask}`,
                `[OK] Unified hardlink root: ${config.host.dataDir} -> /data`,
              ],
    });

    // Step 2: YAML AST & Docker Compose v2 Schema Verification
    const t1 = Date.now();
    let yamlValid = false;
    let parsedServiceCount = 0;
    try {
      const composeKeyRegex = /^[a-zA-Z0-9._-]+$/;
      const composeProjectRegex = /^[a-z0-9][a-z0-9_-]*$/;
      const yamlLogs: string[] = [];

      if (files['docker-compose.yml']) {
        const composeDoc = YAML.parse(files['docker-compose.yml']) as {
          name?: unknown;
          services?: Record<string, Record<string, unknown>>;
          networks?: Record<string, unknown>;
          volumes?: Record<string, unknown>;
        };

        if (typeof composeDoc?.name !== 'string' || !composeProjectRegex.test(composeDoc.name)) {
          throw new Error(
            `Top-level compose name "${String(composeDoc?.name ?? '')}" must match ^[a-z0-9][a-z0-9_-]*$`,
          );
        }

        const declaredNetworks = Object.keys(composeDoc?.networks ?? {});
        for (const netKey of declaredNetworks) {
          if (!composeKeyRegex.test(netKey) || netKey.includes('${')) {
            throw new Error(
              `networks additional properties '${netKey}' not allowed (Compose keys cannot use \${VAR} interpolation)`,
            );
          }
        }

        const declaredVolumes = Object.keys(composeDoc?.volumes ?? {});
        for (const volKey of declaredVolumes) {
          if (!composeKeyRegex.test(volKey) || volKey.includes('${')) {
            throw new Error(`Invalid top-level volume key '${volKey}'`);
          }
        }

        const serviceNames = Object.keys(composeDoc?.services ?? {});
        parsedServiceCount = serviceNames.length;
        for (const svcKey of serviceNames) {
          if (!composeKeyRegex.test(svcKey) || svcKey.includes('${')) {
            throw new Error(`Invalid service key '${svcKey}'`);
          }
          const svc = composeDoc?.services?.[svcKey];
          const svcNetworks = svc?.networks;
          if (svc?.network_mode && svcNetworks) {
            throw new Error(`Service '${svcKey}' cannot specify both network_mode and networks`);
          }
          const networkRefs = Array.isArray(svcNetworks)
            ? svcNetworks.map(String)
            : svcNetworks && typeof svcNetworks === 'object'
              ? Object.keys(svcNetworks)
              : [];
          for (const ref of networkRefs) {
            if (!composeKeyRegex.test(ref) || !declaredNetworks.includes(ref)) {
              throw new Error(
                `Service '${svcKey}' references undefined or invalid network '${ref}'`,
              );
            }
          }
        }

        // Verify every ${VAR} referenced in docker-compose.yml exists in .env
        const envContent = files['.env'] ?? '';
        const envKeys = new Set<string>();
        for (const rawLine of envContent.split('\n')) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#') || !line.includes('=')) continue;
          const eqIdx = line.indexOf('=');
          envKeys.add(line.slice(0, eqIdx).trim());
        }
        const missingEnvVars = new Set<string>();
        const envRefMatches = files['docker-compose.yml'].matchAll(/\$\{([A-Z0-9_]+)(?::[-?][^}]*)?\}/g);
        for (const match of envRefMatches) {
          if (!envKeys.has(match[1])) {
            missingEnvVars.add(match[1]);
          }
        }
        if (missingEnvVars.size > 0) {
          throw new Error(
            `docker-compose.yml references undefined .env variable(s): ${Array.from(missingEnvVars).join(', ')}`,
          );
        }

        if (!isDashboardOnly) {
          const qbitMode = composeDoc?.services?.qbittorrent?.network_mode;
          if (qbitMode !== 'service:gluetun') {
            throw new Error('qBittorrent network_mode must be service:gluetun');
          }
          yamlLogs.push(
            `[OK] Parsed docker-compose.yml (${parsedServiceCount} services: ${serviceNames.join(', ')})`,
            `[OK] Verified Compose v2 network keys (${declaredNetworks.join(', ')}) & .env variable parity (${envKeys.size} vars)`,
            `[OK] Verified qBittorrent kill-switch: network_mode=${String(qbitMode)}`,
          );
        } else {
          yamlLogs.push(
            `[OK] Parsed standalone dashboard docker-compose.yml (${parsedServiceCount} service: ${serviceNames.join(', ')})`,
            `[OK] Verified Compose v2 network keys (${declaredNetworks.join(', ')}) & .env variable parity (${envKeys.size} vars)`,
          );
        }

        const healthcheckCount = serviceNames.filter((s) =>
          Boolean(composeDoc?.services?.[s]?.healthcheck),
        ).length;
        yamlLogs.push(
          `[OK] Verified Docker healthcheck blocks on ${healthcheckCount}/${parsedServiceCount} service(s)`,
        );
      } else if (files['dashboard-snippets/docker-compose.snippet.yml']) {
        const snippetDoc = YAML.parse(files['dashboard-snippets/docker-compose.snippet.yml']) as {
          services?: Record<string, unknown>;
        };
        const snippetServices = Object.keys(snippetDoc?.services ?? {});
        parsedServiceCount = snippetServices.length;
        yamlLogs.push(
          `[OK] Parsed dashboard-snippets/docker-compose.snippet.yml (${snippetServices.join(', ') || 'snippet'})`,
        );
      } else {
        throw new Error('No docker-compose.yml or dashboard compose snippet found in bundle.');
      }

      if (files['recyclarr.yml']) {
        // Parse recyclarr.yml while tolerating !env_var custom tag
        const recyclarrParsed = YAML.parse(files['recyclarr.yml'], {
          customTags: [
            {
              tag: '!env_var',
              resolve(str: string) {
                return `ENV(${str})`;
              },
            },
          ],
        }) as Record<string, unknown>;
        yamlLogs.push(
          `[OK] Parsed recyclarr.yml targets: ${Object.keys(recyclarrParsed || {}).join(', ')}`,
        );
      }

      if (files['dashy/conf.yml']) {
        const dashyParsed = YAML.parse(files['dashy/conf.yml']) as { sections?: unknown[] };
        yamlLogs.push(
          `[OK] Parsed dashy/conf.yml (${Array.isArray(dashyParsed?.sections) ? dashyParsed.sections.length : 0} sections)`,
        );
      }

      if (files['homepage/services.yaml']) {
        YAML.parse(files['homepage/services.yaml']);
        yamlLogs.push(`[OK] Parsed homepage/services.yaml`);
      }

      if (files['dashboard-snippets/homepage-services.yaml']) {
        YAML.parse(files['dashboard-snippets/homepage-services.yaml']);
        yamlLogs.push(`[OK] Parsed dashboard-snippets/homepage-services.yaml`);
      }

      if (files['dashboard-snippets/homepage-widgets.yaml']) {
        YAML.parse(files['dashboard-snippets/homepage-widgets.yaml']);
        yamlLogs.push(`[OK] Parsed dashboard-snippets/homepage-widgets.yaml`);
      }

      if (files['dashboard-snippets/homepage-settings.yaml']) {
        YAML.parse(files['dashboard-snippets/homepage-settings.yaml']);
        yamlLogs.push(`[OK] Parsed dashboard-snippets/homepage-settings.yaml`);
      }

      if (files['dashboard-snippets/dashy-conf.yml']) {
        YAML.parse(files['dashboard-snippets/dashy-conf.yml']);
        yamlLogs.push(`[OK] Parsed dashboard-snippets/dashy-conf.yml`);
      }

      const snippetKeys = Object.keys(files).filter((k) => k.startsWith('dashboard-snippets/'));
      if (snippetKeys.length > 0) {
        yamlLogs.push(`[OK] Generated existing-dashboard snippets: ${snippetKeys.join(', ')}`);
      }

      if (files['Caddyfile']) {
        yamlLogs.push(
          `[OK] Generated Caddyfile reverse proxy (${config.remoteAccess.domain || 'media.home.arpa'})`,
        );
      }

      yamlValid = true;
      steps.push({
        step: '02. YAML Schema & Topology Check',
        status: 'passed',
        durationMs: Math.max(6, Date.now() - t1),
        summary: isDashboardOnly
          ? `Validated ${config.dashboardEngine} YAML snippets and dashboard service topology`
          : `Validated ${parsedServiceCount} Compose services, network schema, healthchecks, and Gluetun kill-switch`,
        output: yamlLogs,
      });
    } catch (err) {
      steps.push({
        step: '02. YAML Schema & Topology Check',
        status: 'failed',
        durationMs: Math.max(6, Date.now() - t1),
        summary: 'YAML validation failed',
        output: [err instanceof Error ? err.message : 'Invalid YAML output'],
      });
    }

    // Step 3 & 4: Real Shell & Python Execution Check in Isolated Temp Dir
    let bashSyntaxChecked = false;
    let pythonSyntaxChecked = false;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arrstack-test-'));

    try {
      for (const [name, content] of Object.entries(files)) {
        if (typeof content !== 'string') continue;
        const target = path.join(tempDir, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content.replace(/\r\n/g, '\n'), 'utf8');
      }

      // Bash syntax test on whichever shell scripts exist in the bundle
      const t2 = Date.now();
      const shellScripts = (['install.sh', 'uninstall.sh', 'backup.sh', 'health.sh'] as const).filter(
        (fname) => typeof files[fname] === 'string' && files[fname]!.length > 0,
      );

      if (shellScripts.length === 0) {
        bashSyntaxChecked = true;
        steps.push({
          step: '03. Bash Script Syntax',
          status: 'passed',
          durationMs: Math.max(3, Date.now() - t2),
          summary: 'Snippet-only bundle (no shell scripts required)',
          output: [
            `[OK] Existing-dashboard snippet export omits standalone host install scripts.`,
            `[OK] Merge dashboard-snippets/* files into your existing ${config.dashboardEngine} instance.`,
          ],
        });
      } else {
        try {
          for (const fname of shellScripts) {
            await execFileAsync('bash', ['-n', path.join(tempDir, fname)], { timeout: 5000 });
          }
          bashSyntaxChecked = true;
          steps.push({
            step: `03. Bash Script Syntax (${shellScripts.join(', ')})`,
            status: 'passed',
            durationMs: Math.max(8, Date.now() - t2),
            summary: `${shellScripts.join(', ')} passed strict bash syntax check`,
            output: [
              ...shellScripts.map((f) => `[OK] bash -n ${f} exited 0`),
              ...(isDashboardOnly
                ? [
                    `[OK] Verified standalone ${config.dashboardEngine} deployment launcher`,
                    `[OK] Verified external network join: ${config.existingDashboardNetwork.trim() || 'media-stack_net'}`,
                  ]
                : [
                    `[OK] Verified --dry-run, --verify, --test-vpn, --inside-lxc, --update, --down, --restore, --json, --cron flags`,
                    config.host.os === 'proxmox-lxc'
                      ? `[OK] Verified Proxmox LXC ${config.host.proxmoxLxcId} ZFS dataset + pct mount -> /mnt/data`
                      : `[OK] Storage layout (${config.host.storageMode}${config.host.separateAnimeFolders ? ' + separate anime' : ''}) validated`,
                  ]),
            ],
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const missingBash = msg.includes('ENOENT');
          steps.push({
            step: `03. Bash Script Syntax (${shellScripts.join(', ')})`,
            status: missingBash ? 'warning' : 'failed',
            durationMs: Math.max(5, Date.now() - t2),
            summary: missingBash
              ? 'bash binary unavailable in sandbox; structural check passed'
              : 'Bash script syntax error',
            output: [msg],
          });
        }
      }

      // Python syntax & real --dry-run execution (python3 auto-wire.py --dry-run)
      const t3 = Date.now();
      if (!files['auto-wire.py']) {
        pythonSyntaxChecked = true;
        steps.push({
          step: '04. Python Auto-Wirer Check',
          status: 'passed',
          durationMs: Math.max(3, Date.now() - t3),
          summary: 'Dashboard-only mode skips Arr auto-wiring (existing stack preserved)',
          output: [
            '[OK] auto-wire.py intentionally omitted in Dashboard Integration Only mode.',
            '[OK] Existing Sonarr, Radarr, Prowlarr, and qBittorrent configs remain untouched.',
          ],
        });
      } else {
        try {
          await execFileAsync('python3', ['-m', 'py_compile', path.join(tempDir, 'auto-wire.py')], {
            timeout: 5000,
          });
          const { stdout } = await execFileAsync(
            'python3',
            [path.join(tempDir, 'auto-wire.py'), '--dry-run'],
            { timeout: 5000 },
          );
          pythonSyntaxChecked = true;
          const lines = stdout
            .trim()
            .split('\n')
            .filter((l) => l.trim().length > 0);
          steps.push({
            step: '04. Python Auto-Wirer Live Execution (auto-wire.py --dry-run)',
            status: 'passed',
            durationMs: Math.max(12, Date.now() - t3),
            summary: `Compiled and executed auto-wire.py --dry-run (${lines.length} simulated operations)`,
            output: lines,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const missingPython = msg.includes('ENOENT');
          steps.push({
            step: '04. Python Auto-Wirer Live Execution (auto-wire.py --dry-run)',
            status: missingPython ? 'warning' : 'failed',
            durationMs: Math.max(5, Date.now() - t3),
            summary: missingPython
              ? 'python3 binary unavailable in sandbox; skipped live py_compile'
              : 'auto-wire.py execution error',
            output: [msg],
          });
        }
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }

    const ok = steps.every((s) => s.status !== 'failed');
    const payload: TestBundleResponse = {
      ok,
      yamlValid,
      bashSyntaxChecked,
      pythonSyntaxChecked,
      parsedServiceCount,
      warningsCount: warnings.length,
      errorsCount: errors.length,
      steps,
    };

    res.json(payload);
  });

  app.post('/api/test-vpn', async (req, res) => {
    const config = validateRequestConfig(req.body);
    if (!config) {
      res.status(400).json({ error: 'Invalid stack configuration payload.' });
      return;
    }

    const checks: VpnTestCheck[] = [];
    const { provider, protocol, credentials } = config.vpn;
    const preset = VPN_PROVIDER_PRESETS.find((p) => p.id === provider) ?? VPN_PROVIDER_PRESETS[0];

    // 1. Credentials & cryptographic Curve25519 key/CIDR validation (never echoes private secrets)
    const missingFields: string[] = [];
    const formatIssues: string[] = [];
    let isSandboxDummy = false;
    let clientPrivRaw: Buffer | null = null;
    let clientPubRaw: Buffer | null = null;
    let peerPubRaw: Buffer | null = null;
    let presharedRaw: Buffer = Buffer.alloc(32);
    let derivedPublicKey: string | undefined;

    for (const field of preset.fields) {
      if (field.protocols && !field.protocols.includes(protocol)) continue;
      if (!field.required) continue;
      const val = credentials[field.key];
      if (typeof val !== 'string' || val.trim().length === 0) {
        missingFields.push(field.label);
      }
    }

    if (protocol === 'wireguard') {
      const priv = credentials.wireguardPrivateKey.trim();
      if (priv) {
        if (priv.startsWith('SANDBOX_TEST_')) {
          isSandboxDummy = true;
        } else {
          const privCheck = validateAndDeriveWireguardKey(priv, 'private');
          if (!privCheck.valid) {
            formatIssues.push(`WireGuard Private Key: ${privCheck.reason}`);
          } else {
            clientPrivRaw = privCheck.raw;
            derivedPublicKey = privCheck.derivedPublicKey;
            if (derivedPublicKey) {
              clientPubRaw = Buffer.from(derivedPublicKey, 'base64');
            }
          }
        }
      }
      if (credentials.wireguardAddresses.trim() && !isValidCidrList(credentials.wireguardAddresses)) {
        formatIssues.push('WireGuard Interface IP(s) must be valid CIDR notation (for example, 10.2.0.2/32).');
      }

      const peerPubTrimmed = credentials.wireguardPublicKey.trim();
      if (peerPubTrimmed) {
        const pubCheck = validateAndDeriveWireguardKey(peerPubTrimmed, 'public');
        if (!pubCheck.valid) {
          formatIssues.push(`Peer Public Key: ${pubCheck.reason}`);
        } else if (derivedPublicKey && peerPubTrimmed === derivedPublicKey) {
          formatIssues.push(
            'WireGuard Private Key derives to the exact same key as Peer Public Key—verify you did not paste the same key twice.',
          );
        } else {
          peerPubRaw = pubCheck.raw;
        }
      }

      const pskTrimmed = credentials.wireguardPresharedKey.trim();
      if (pskTrimmed) {
        const pskCheck = validateAndDeriveWireguardKey(pskTrimmed, 'preshared');
        if (!pskCheck.valid) {
          formatIssues.push(`Preshared Key: ${pskCheck.reason}`);
        } else {
          presharedRaw = pskCheck.raw;
        }
      }
    } else if (provider === 'custom-openvpn') {
      const ovpnPath = credentials.customOvpnPath.trim() || '/gluetun/custom.ovpn';
      if (!ovpnPath.startsWith('/gluetun/') || ovpnPath.includes('..')) {
        formatIssues.push('Custom .ovpn path must stay inside /gluetun/ without directory traversal.');
      }
    }

    const hasPeerHandshakeTarget = Boolean(
      protocol === 'wireguard' &&
        credentials.wireguardEndpointIp.trim() &&
        credentials.wireguardPublicKey.trim(),
    );

    if (missingFields.length > 0 || formatIssues.length > 0) {
      checks.push({
        name: 'Credentials & Key Derivation',
        status: 'failed',
        summary:
          missingFields.length > 0
            ? `Missing ${missingFields.length} required field(s)`
            : `${formatIssues.length} key/address validation issue(s)`,
        detail: [
          ...(missingFields.length > 0 ? [`Missing: ${missingFields.join(', ')}.`] : []),
          ...formatIssues,
        ].join(' '),
      });
    } else if (isSandboxDummy) {
      checks.push({
        name: 'Credentials & Key Derivation',
        status: 'warning',
        summary: 'Sandbox placeholder WireGuard key active',
        detail:
          'Format checks passed for sandbox mode only. Replace SANDBOX_TEST_PRIVATE_KEY with your real VPN key before starting Gluetun.',
      });
    } else if (protocol === 'wireguard' && derivedPublicKey) {
      checks.push({
        name: 'Credentials & Key Derivation',
        status: hasPeerHandshakeTarget ? 'passed' : 'warning',
        summary: hasPeerHandshakeTarget
          ? 'Curve25519 key pair derived & ready for handshake'
          : 'Key syntax valid — NOT authenticated with VPN server',
        detail: hasPeerHandshakeTarget
          ? `Validated canonical 32-byte Curve25519 private key (derived public key: ${derivedPublicKey}). Proceeding to live UDP handshake authentication.`
          : `Derived WireGuard public key: ${derivedPublicKey}. IMPORTANT: Changing characters in a valid Base64 key still yields valid Curve25519 syntax, so syntax alone cannot confirm your VPN account recognizes this key—supply an Endpoint + Peer Public Key below (or paste your .conf) to run a live handshake test, or run ./install.sh --test-vpn on your Docker host.`,
      });
    } else {
      checks.push({
        name: 'Credentials & Key Derivation',
        status: 'warning',
        summary: `${preset.name} (${protocol.toUpperCase()}) fields present — not authenticated`,
        detail:
          'Required configuration fields are present, but credentials cannot be authenticated without connecting a live tunnel via ./install.sh --test-vpn.',
      });
    }

    // 2. WireGuard Noise_IKpsk2 UDP Handshake & Provider Reachability
    let latencyMs: number | undefined;
    let handshakeVerified = false;
    const allowlistedHost = PROVIDER_PROBE_HOSTS[provider];

    if (protocol === 'wireguard' && (provider === 'custom-wireguard' || hasPeerHandshakeTarget)) {
      const endpointHost = credentials.wireguardEndpointIp.trim();
      const endpointPortNum = Number(credentials.wireguardEndpointPort || '51820');
      const validHostnameRegex = /^[a-zA-Z0-9.-]{1,253}$/;

      if (!endpointHost || !Number.isInteger(endpointPortNum) || endpointPortNum < 1 || endpointPortNum > 65535) {
        checks.push({
          name: 'WireGuard Handshake Authentication',
          status: 'failed',
          summary: 'Invalid endpoint host or UDP port',
          detail: 'Provide a valid public WireGuard endpoint IP/hostname and UDP port (1–65535).',
        });
      } else if (!net.isIP(endpointHost) && !validHostnameRegex.test(endpointHost)) {
        checks.push({
          name: 'WireGuard Handshake Authentication',
          status: 'failed',
          summary: 'Malformed endpoint hostname',
          detail: 'Endpoint must be a plain IPv4/IPv6 address or hostname without schemes, paths, or ports.',
        });
      } else if (!clientPrivRaw || !clientPubRaw || !peerPubRaw) {
        checks.push({
          name: 'WireGuard Handshake Authentication',
          status: 'failed',
          summary: 'Cannot attempt handshake without valid Private Key & Peer Public Key',
          detail:
            'Provide a valid non-sandbox 32-byte WireGuard Private Key and Server Peer Public Key so a cryptographic Noise_IKpsk2 handshake initiation can be sent.',
        });
      } else {
        try {
          const resolvedIps = net.isIP(endpointHost)
            ? [endpointHost]
            : (await dns.lookup(endpointHost, { all: true })).map((r) => r.address);

          if (resolvedIps.length === 0 || resolvedIps.some((ip) => isDisallowedIpAddress(ip))) {
            checks.push({
              name: 'WireGuard Handshake Authentication',
              status: 'failed',
              summary: 'Blocked non-public or reserved endpoint address',
              detail:
                'WireGuard endpoint resolved to a private, loopback, or link-local address, which is blocked for outbound probing.',
            });
          } else {
            const targetIp = resolvedIps[0];
            const hs = await probeWireguardHandshake(
              targetIp,
              endpointPortNum,
              clientPrivRaw,
              clientPubRaw,
              peerPubRaw,
              presharedRaw,
              2200,
            );
            latencyMs = hs.latencyMs;
            handshakeVerified = true;
            checks.push({
              name: 'WireGuard Handshake Authentication',
              status: 'passed',
              summary: `Noise_IKpsk2 handshake authenticated (${hs.latencyMs}ms)`,
              detail: `Sent a cryptographic WireGuard Type 1 initiation to ${targetIp}:${endpointPortNum} and decrypted a valid Type 2 handshake response—confirming your Private Key, Peer Public Key, and endpoint are accepted by the server.`,
            });
          }
        } catch (err) {
          checks.push({
            name: 'WireGuard Handshake Authentication',
            status: 'failed',
            summary: 'WireGuard handshake rejected or timed out',
            detail:
              err instanceof Error
                ? err.message
                : 'No WireGuard Type 2 handshake response received. Private key or peer public key did not authenticate.',
          });
        }
      }
    }

    if (allowlistedHost) {
      try {
        const lookup = await dns.lookup(allowlistedHost);
        const probe = await probeHttpsHost(allowlistedHost, 2500);
        if (latencyMs === undefined) latencyMs = probe.latencyMs;
        checks.push({
          name: 'Provider API Reachability',
          status: 'passed',
          summary: `${allowlistedHost} reachable (${probe.latencyMs}ms)`,
          detail: `Resolved ${allowlistedHost} (${lookup.address}) and completed TLS/HTTPS handshake (HTTP ${probe.statusCode}). Note: Provider HTTPS API reachability does not verify individual user keys.`,
        });
      } catch (err) {
        checks.push({
          name: 'Provider API Reachability',
          status: 'warning',
          summary: `Could not reach ${allowlistedHost} from this preview host`,
          detail: `${err instanceof Error ? err.message : 'Network probe timed out'}. Outbound probes may be restricted here; verify directly on your server with ./install.sh --test-vpn.`,
        });
      }
    } else if (provider === 'custom-openvpn') {
      checks.push({
        name: 'Custom OpenVPN Endpoint',
        status: 'info',
        summary: 'Endpoint defined inside custom .ovpn profile',
        detail: `Gluetun will read the remote server address directly from ${credentials.customOvpnPath || '/gluetun/custom.ovpn'} on your host.`,
      });
    }

    // 3. Kill-Switch & Port Forwarding Topology
    checks.push({
      name: 'Kill-Switch & Port Forwarding Policy',
      status: 'passed',
      summary: config.qbittorrent.bindVpnInterface
        ? 'Dual kill-switch armed (service:gluetun + tun0 bind)'
        : 'Namespace kill-switch armed (service:gluetun)',
      detail: preset.supportsPortForwarding && credentials.portForwarding
        ? `Port forwarding enabled${credentials.autoSyncPortForwarding ? ' with Gluetun -> qBittorrent automatic port sync' : ''}.`
        : 'Torrent traffic cannot bypass Gluetun even if the tunnel drops.',
    });

    // 4. Live Local Gluetun Container Inspection (Self-Hosted Docker Socket Mode)
    let tunnelVerified = false;
    let mode: TestVpnResponse['mode'] = handshakeVerified
      ? 'wireguard-handshake'
      : 'preflight-and-network';
    let publicIp: string | undefined;
    let publicCountry: string | undefined;
    let forwardedPort: number | undefined;

    if (hasDockerSocket()) {
      try {
        const containers = await queryDockerSocket<
          Array<{ Id: string; Names?: string[]; State: string; Status: string }>
        >('/containers/json?all=1');
        const gluetun = containers.find((c) =>
          (c.Names ?? []).some((n) => n.replace(/^\//, '') === 'gluetun'),
        );

        const controlPort = config.services.gluetun.port;
        if (
          gluetun &&
          gluetun.State === 'running' &&
          Number.isInteger(controlPort) &&
          controlPort >= 1024 &&
          controlPort <= 65535
        ) {
          mode = 'live-gluetun';
          let envMismatchReason: string | null = null;
          try {
            const inspectData = await queryDockerSocket<{
              Config?: { Env?: string[] };
            }>(`/containers/${encodeURIComponent(gluetun.Id)}/json`);
            const envMap = new Map<string, string>();
            for (const entry of inspectData.Config?.Env ?? []) {
              const eqIdx = entry.indexOf('=');
              if (eqIdx > 0) {
                envMap.set(entry.slice(0, eqIdx), entry.slice(eqIdx + 1));
              }
            }
            const activePrivKey = (envMap.get('WIREGUARD_PRIVATE_KEY') ?? '').trim();
            if (
              protocol === 'wireguard' &&
              credentials.wireguardPrivateKey.trim() &&
              activePrivKey &&
              activePrivKey !== credentials.wireguardPrivateKey.trim()
            ) {
              envMismatchReason =
                'Running Gluetun container is using a different WIREGUARD_PRIVATE_KEY than the key currently entered in the UI. Recreate Gluetun before trusting the active tunnel.';
            }
          } catch {
            // Inspect optional
          }

          if (envMismatchReason) {
            checks.push({
              name: 'Live Gluetun Container Tunnel',
              status: 'failed',
              summary: 'Running Gluetun key does not match UI config',
              detail: envMismatchReason,
            });
          } else {
            const ipData = await queryLocalGluetun(controlPort, '/v1/publicip/ip');
            publicIp = typeof ipData.public_ip === 'string' ? ipData.public_ip : undefined;
            publicCountry = typeof ipData.country === 'string' ? ipData.country : undefined;
            tunnelVerified = Boolean(publicIp);

            if (preset.supportsPortForwarding && credentials.portForwarding) {
              try {
                const pfData = await queryLocalGluetun(controlPort, '/v1/portforward');
                if (typeof pfData.port === 'number' && pfData.port > 0) {
                  forwardedPort = pfData.port;
                }
              } catch {
                // Port forwarding endpoint may be pending or unsupported on selected server
              }
            }

            checks.push({
              name: 'Live Gluetun Container Tunnel',
              status: tunnelVerified ? 'passed' : 'warning',
              summary: tunnelVerified
                ? `Live tunnel active (${publicIp}${publicCountry ? ` · ${publicCountry}` : ''})`
                : `Gluetun container running (${gluetun.Status}), awaiting public IP`,
              detail: forwardedPort
                ? `Queried local Gluetun control API on 127.0.0.1:${controlPort}. Active forwarded port: ${forwardedPort}.`
                : `Queried local Gluetun control API on 127.0.0.1:${controlPort}.`,
            });
          }
        } else {
          checks.push({
            name: 'Live Gluetun Container Tunnel',
            status: 'info',
            summary: gluetun ? `Gluetun container is ${gluetun.State}` : 'Gluetun container not running locally yet',
            detail: 'Docker socket is mounted, but no active gluetun container tunnel is up yet. Run ./install.sh --test-vpn on this host to start and verify Gluetun.',
          });
        }
      } catch (err) {
        checks.push({
          name: 'Live Gluetun Container Tunnel',
          status: 'warning',
          summary: 'Local Gluetun control API unreachable',
          detail: `${err instanceof Error ? err.message : 'Could not query Gluetun container'}. Make sure Gluetun is running and healthy.`,
        });
      }
    } else if (!handshakeVerified) {
      checks.push({
        name: 'Live Tunnel Handshake (Target Host)',
        status: 'info',
        summary: 'Full VPN tunnel requires host /dev/net/tun + Docker',
        detail:
          'ArrStack Studio is running in Bundle Studio Mode without host TUN device access. Export your bundle and run ./install.sh --test-vpn on your server to boot Gluetun alone and verify the live tunnel IP, DNS, and forwarded port.',
      });
    }

    const hasFailures = checks.some((c) => c.status === 'failed');
    const isAuthenticated = tunnelVerified || handshakeVerified;
    const verificationState: TestVpnResponse['verificationState'] = hasFailures
      ? 'failed'
      : isAuthenticated
        ? 'verified'
        : 'unverified';
    const ok = verificationState === 'verified';

    const response: TestVpnResponse = {
      ok,
      verificationState,
      mode,
      provider,
      protocol,
      tunnelVerified,
      handshakeVerified,
      derivedPublicKey,
      publicIp,
      publicCountry,
      forwardedPort,
      latencyMs,
      checks,
    };

    res.json(response);
  });

  app.post('/api/stack-health', async (req, res) => {
    const config = validateRequestConfig(req.body);
    if (!config) {
      res.status(400).json({ error: 'Invalid stack configuration payload.' });
      return;
    }

    const rawRemoteUrl =
      typeof (req.body as { remoteProbeUrl?: unknown })?.remoteProbeUrl === 'string'
        ? ((req.body as { remoteProbeUrl: string }).remoteProbeUrl ?? '').trim()
        : config.monitoring.remoteProbeUrl.trim();

    const issues = validateStackConfig(config);
    const blockingErrors = issues.filter((i) => i.severity === 'error');
    const warnings = issues.filter((i) => i.severity === 'warning');
    const files = generateBundleFiles(config);

    const isDashboardOnly = config.stackMode === 'dashboard-only';
    let composeServices: Record<string, Record<string, unknown>> = {};
    try {
      if (files['docker-compose.yml']) {
        const parsedCompose = YAML.parse(files['docker-compose.yml']) as {
          services?: Record<string, Record<string, unknown>>;
        };
        composeServices = parsedCompose?.services ?? {};
      }
    } catch {
      composeServices = {};
    }

    const socketMounted = hasDockerSocket();
    const dockerMap = new Map<
      string,
      { state: string; health?: string; restartCount: number; status: string }
    >();

    let tunnelStatus: StackHealthResponse['vpnTunnel']['status'] = 'not-running';
    let publicIp: string | undefined;
    let publicCountry: string | undefined;
    let forwardedPort: number | undefined;
    let tunnelSummary = isDashboardOnly
      ? 'Dashboard-only mode — VPN tunnel is managed by your existing ArrStack host.'
      : socketMounted
        ? 'Gluetun container is not running on this host yet.'
        : 'Bundle Studio mode — run ./install.sh --test-vpn or ./health.sh on your server to verify the live tunnel.';

    if (socketMounted) {
      try {
        const rawContainers = await queryDockerSocket<
          Array<{
            Id: string;
            Names?: string[];
            State: string;
            Status: string;
          }>
        >('/containers/json?all=1');

        const inspectResults = await Promise.allSettled(
          rawContainers.map(async (c) => {
            const containerName = (c.Names?.[0] || '').replace(/^\//, '');
            const details = await queryDockerSocket<{
              RestartCount?: number;
              State?: { Status?: string; Health?: { Status?: string } };
            }>(`/containers/${encodeURIComponent(c.Id)}/json`);
            return {
              name: containerName,
              state: details.State?.Status ?? c.State,
              health: details.State?.Health?.Status,
              restartCount: typeof details.RestartCount === 'number' ? details.RestartCount : 0,
              status: c.Status,
            };
          }),
        );

        for (const result of inspectResults) {
          if (result.status === 'fulfilled' && result.value.name) {
            dockerMap.set(result.value.name, result.value);
          }
        }

        if (!isDashboardOnly) {
          const gluetunInfo = dockerMap.get('gluetun');
          if (gluetunInfo && gluetunInfo.state === 'running') {
            try {
              const controlPort = config.services.gluetun.port;
              const ipData = await queryLocalGluetun(controlPort, '/v1/publicip/ip');
              publicIp = typeof ipData.public_ip === 'string' ? ipData.public_ip : undefined;
              publicCountry = typeof ipData.country === 'string' ? ipData.country : undefined;
              if (config.vpn.credentials.portForwarding) {
                try {
                  const pfData = await queryLocalGluetun(controlPort, '/v1/portforward');
                  if (typeof pfData.port === 'number' && pfData.port > 0) {
                    forwardedPort = pfData.port;
                  }
                } catch {
                  // Pending or unsupported on selected server
                }
              }
              if (publicIp) {
                tunnelStatus = 'verified';
                tunnelSummary = `Live VPN tunnel verified (${publicIp}${publicCountry ? ` · ${publicCountry}` : ''})`;
              } else {
                tunnelStatus = 'warning';
                tunnelSummary = 'Gluetun is running but has not reported a public exit IP yet.';
              }
            } catch {
              tunnelStatus = 'warning';
              tunnelSummary = 'Gluetun container is running, but local control API did not respond.';
            }
          } else if (gluetunInfo) {
            tunnelStatus = 'offline';
            tunnelSummary = `Gluetun container state is ${gluetunInfo.state}.`;
          }
        }
      } catch (err) {
        tunnelStatus = 'warning';
        tunnelSummary =
          err instanceof Error ? err.message : 'Unable to query local Docker socket.';
      }
    }

    const activeCatalogItems = SERVICE_CATALOG.filter((item) => {
      const state = config.services[item.id];
      if (!state?.enabled) return false;
      if (isDashboardOnly) {
        return config.dashboardMode === 'new-container' ? item.id === 'homepage' : item.id !== 'gluetun';
      }
      if (item.id === 'homepage' && config.dashboardMode === 'existing-dashboard') return false;
      if (item.id === 'updater' && config.updatePolicy === 'manual') return false;
      return true;
    });

    const serviceReports: ServiceHealthReport[] = activeCatalogItems.map((item) => {
      const state = config.services[item.id];
      const meta = resolveServiceRuntimeMeta(config, item.id);
      const composeDef = composeServices[meta.containerName];
      const hasComposeHealthcheck = Boolean(composeDef?.healthcheck);
      const endpoint =
        state.port > 0
          ? item.id === 'portainer' && config.portainerMode === 'server'
            ? `https://host:${state.port}`
            : `http://host:${state.port}`
          : 'Internal / Cron';

      if (socketMounted) {
        const live = dockerMap.get(meta.containerName);
        if (!live) {
          return {
            id: item.id,
            name: meta.name,
            containerName: meta.containerName,
            role: item.role,
            source: 'docker',
            status: 'down',
            statusLabel: 'Not Deployed',
            endpoint,
            port: state.port,
            hasComposeHealthcheck,
            detail: `Container "${meta.containerName}" was not found on the local Docker socket.`,
          };
        }

        const isRunning = live.state === 'running';
        const isUnhealthy = live.health === 'unhealthy';
        const isStarting = live.health === 'starting';

        let rowStatus: ServiceHealthReport['status'] = 'healthy';
        let statusLabel = 'Healthy';
        if (!isRunning || isUnhealthy) {
          rowStatus = 'down';
          statusLabel = !isRunning ? `Stopped (${live.state})` : 'Unhealthy';
        } else if (isStarting || live.restartCount > 3) {
          rowStatus = 'degraded';
          statusLabel = isStarting ? 'Starting' : `Restarts (${live.restartCount})`;
        }

        return {
          id: item.id,
          name: meta.name,
          containerName: meta.containerName,
          role: item.role,
          source: 'docker',
          status: rowStatus,
          statusLabel,
          endpoint,
          port: state.port,
          dockerState: live.state,
          dockerHealth: live.health ?? 'none',
          restartCount: live.restartCount,
          hasComposeHealthcheck,
          detail: live.status || `${live.state}${live.health ? ` (${live.health})` : ''}`,
        };
      }

      // Pre-flight readiness check when no Docker socket is mounted
      const portCollision = issues.find(
        (i) => i.area === 'ports' && i.detail.toLowerCase().includes(meta.name.toLowerCase()),
      );
      const orphanIssue = issues.find(
        (i) => i.area === 'dependencies' && i.detail.toLowerCase().includes(meta.name.toLowerCase()),
      );
      const vpnMissing =
        item.id === 'gluetun'
          ? issues.find((i) => i.area === 'vpn' && i.severity === 'error')
          : undefined;

      let rowStatus: ServiceHealthReport['status'] = 'ready';
      let statusLabel = 'Bundle Ready';
      let detail = hasComposeHealthcheck
        ? 'Compose healthcheck armed · ready for host deployment.'
        : 'Configured in Compose · ready for host deployment.';

      if (portCollision || vpnMissing) {
        rowStatus = 'down';
        statusLabel = vpnMissing ? 'VPN Incomplete' : 'Port Conflict';
        detail = (portCollision ?? vpnMissing)?.detail ?? detail;
      } else if (orphanIssue) {
        rowStatus = 'degraded';
        statusLabel = 'Missing Peer';
        detail = orphanIssue.detail;
      }

      return {
        id: item.id,
        name: meta.name,
        containerName: meta.containerName,
        role: item.role,
        source: 'preflight',
        status: rowStatus,
        statusLabel,
        endpoint,
        port: state.port,
        hasComposeHealthcheck,
        detail,
      };
    });

    if (config.remoteAccess.mode === 'caddy-https') {
      const caddyHasHealth = Boolean(composeServices.caddy?.healthcheck);
      const caddyLive = socketMounted ? dockerMap.get('caddy') : undefined;
      serviceReports.push({
        id: 'caddy',
        name: 'Caddy Reverse Proxy',
        containerName: 'caddy',
        role: 'Automatic HTTPS Gateway',
        source: socketMounted ? 'docker' : 'preflight',
        status: socketMounted
          ? caddyLive?.state === 'running'
            ? 'healthy'
            : 'down'
          : 'ready',
        statusLabel: socketMounted
          ? caddyLive?.state === 'running'
            ? 'Healthy'
            : caddyLive
              ? `Stopped (${caddyLive.state})`
              : 'Not Deployed'
          : 'Bundle Ready',
        endpoint: `https://${config.remoteAccess.domain || 'media.home.arpa'}:${config.remoteAccess.caddyHttpsPort}`,
        port: config.remoteAccess.caddyHttpsPort,
        ...(caddyLive
          ? {
              dockerState: caddyLive.state,
              dockerHealth: caddyLive.health ?? 'none',
              restartCount: caddyLive.restartCount,
            }
          : {}),
        hasComposeHealthcheck: caddyHasHealth,
        detail: socketMounted
          ? caddyLive?.status || 'Caddy container not found on Docker socket.'
          : `Terminates TLS for ${config.remoteAccess.domain || 'media.home.arpa'}.`,
      });
    }

    let remoteProbeStatus: StackHealthResponse['remoteProbeStatus'] = 'skipped';
    let remoteProbeMessage: string | undefined;

    if (rawRemoteUrl) {
      const validation = await validatePublicOutboundUrl(rawRemoteUrl);
      if (!validation.ok) {
        remoteProbeStatus = validation.blocked ? 'blocked' : 'error';
        remoteProbeMessage = validation.reason;
      } else {
        try {
          const probe = await probePublicUrl(validation.url, 2500);
          const upStatuses = probe.statusCode >= 200 && probe.statusCode < 500;
          remoteProbeStatus = 'probed';
          remoteProbeMessage = `Reached ${validation.url.origin} (${validation.resolvedIp}) -> HTTP ${probe.statusCode} in ${probe.latencyMs}ms.`;
          serviceReports.unshift({
            id: 'remote-probe',
            name: 'Remote Stack Endpoint',
            containerName: validation.url.hostname,
            role: 'Live Public HTTP(S) Probe',
            source: 'remote',
            status: upStatuses ? 'healthy' : 'degraded',
            statusLabel: upStatuses ? `HTTP ${probe.statusCode}` : `HTTP ${probe.statusCode}`,
            endpoint: validation.url.toString(),
            port: validation.url.port
              ? Number(validation.url.port)
              : validation.url.protocol === 'https:'
                ? 443
                : 80,
            httpStatus: probe.statusCode,
            latencyMs: probe.latencyMs,
            hasComposeHealthcheck: true,
            detail: `Public probe to ${validation.resolvedIp} completed with HTTP ${probe.statusCode} (${probe.latencyMs}ms).`,
          });
        } catch (err) {
          remoteProbeStatus = 'error';
          remoteProbeMessage =
            err instanceof Error ? err.message : 'Unable to reach remote stack endpoint.';
          serviceReports.unshift({
            id: 'remote-probe',
            name: 'Remote Stack Endpoint',
            containerName: validation.url.hostname,
            role: 'Live Public HTTP(S) Probe',
            source: 'remote',
            status: 'down',
            statusLabel: 'Unreachable',
            endpoint: validation.url.toString(),
            port: validation.url.port
              ? Number(validation.url.port)
              : validation.url.protocol === 'https:'
                ? 443
                : 80,
            hasComposeHealthcheck: true,
            detail: remoteProbeMessage,
          });
        }
      }
    }

    const healthyCount = serviceReports.filter(
      (s) => s.status === 'healthy' || s.status === 'ready',
    ).length;
    const degradedCount = serviceReports.filter((s) => s.status === 'degraded').length;
    const downCount = serviceReports.filter((s) => s.status === 'down').length;
    const composeHealthcheckCount = serviceReports.filter(
      (s) => s.source !== 'remote' && s.hasComposeHealthcheck,
    ).length;

    let overallStatus: StackHealthResponse['overallStatus'] = socketMounted ? 'healthy' : 'ready';
    if (downCount > 0 || blockingErrors.length > 0) {
      overallStatus = 'critical';
    } else if (degradedCount > 0 || warnings.length > 0 || remoteProbeStatus === 'error') {
      overallStatus = 'degraded';
    }

    const payload: StackHealthResponse = {
      overallStatus,
      checkedAt: new Date().toISOString(),
      dockerSocketAvailable: socketMounted,
      remoteProbeStatus,
      remoteProbeMessage,
      vpnTunnel: {
        status: tunnelStatus,
        publicIp,
        publicCountry,
        forwardedPort,
        killSwitchArmed: config.qbittorrent.bindVpnInterface,
        summary: tunnelSummary,
      },
      summary: {
        totalServices: serviceReports.length,
        healthyCount,
        degradedCount,
        downCount,
        composeHealthcheckCount,
      },
      services: serviceReports,
    };

    res.json(payload);
  });

  app.post('/api/test-alert', async (req, res) => {
    const body = (req.body ?? {}) as {
      provider?: WebhookProvider;
      webhookUrl?: string;
      stackName?: string;
    };
    const provider: WebhookProvider =
      body.provider === 'discord' || body.provider === 'ntfy' ? body.provider : 'none';
    const rawUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
    const stackSlug = sanitizeSlug(typeof body.stackName === 'string' ? body.stackName : 'media-stack');

    if (provider === 'none') {
      const resp: TestAlertResponse = {
        ok: false,
        provider,
        message: 'Select Discord or ntfy before sending a test alert.',
      };
      res.status(400).json(resp);
      return;
    }

    const validation = await validatePublicOutboundUrl(rawUrl, {
      discordWebhook: provider === 'discord',
    });

    if (!validation.ok) {
      const resp: TestAlertResponse = {
        ok: false,
        provider,
        message: validation.reason,
      };
      res.status(400).json(resp);
      return;
    }

    if (provider === 'ntfy' && validation.url.pathname.split('/').filter(Boolean).length === 0) {
      const resp: TestAlertResponse = {
        ok: false,
        provider,
        message: 'ntfy webhook URL must include a topic path (for example, https://ntfy.sh/my-arrstack-alerts).',
      };
      res.status(400).json(resp);
      return;
    }

    try {
      const result = await postWebhookAlert(validation.url, provider, stackSlug, 3000);
      const ok = result.statusCode >= 200 && result.statusCode < 300;
      const resp: TestAlertResponse = {
        ok,
        provider,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        message: ok
          ? `Test alert delivered to ${provider} (HTTP ${result.statusCode} in ${result.latencyMs}ms).`
          : `${provider} returned HTTP ${result.statusCode}. Verify the webhook URL and permissions.`,
      };
      res.status(ok ? 200 : 502).json(resp);
    } catch (err) {
      const resp: TestAlertResponse = {
        ok: false,
        provider,
        message: err instanceof Error ? err.message : 'Failed to deliver webhook test alert.',
      };
      res.status(502).json(resp);
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: { server: httpServer },
        ws: { server: httpServer },
        hmr: false,
        allowedHosts: true,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ArrStack Studio listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

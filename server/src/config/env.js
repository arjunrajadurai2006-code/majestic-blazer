import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from cwd first, then fallback to server/.env relative to this config file
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const databaseUrl = process.env.DATABASE_URL;
const host = process.env.DB_HOST || process.env.PGHOST;
const user = process.env.DB_USER || process.env.PGUSER;
const database = process.env.DB_NAME || process.env.PGDATABASE;
const jwtSecret = process.env.JWT_SECRET;

const missing = [];
if (!databaseUrl && !host) missing.push('DB_HOST or DATABASE_URL');
if (!databaseUrl && !user) missing.push('DB_USER');
if (!databaseUrl && !database) missing.push('DB_NAME');
if (!jwtSecret) missing.push('JWT_SECRET');

if (missing.length) {
  throw new Error(`Missing environment variables: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
}
if (jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long.');
}

const isSslRequired =
  process.env.DB_SSL === 'true' ||
  process.env.DB_SSL === '1' ||
  process.env.DB_SSL === 'require' ||
  process.env.PGSSLMODE === 'require' ||
  Boolean(host && host.includes('aivencloud.com')) ||
  Boolean(databaseUrl && databaseUrl.includes('aivencloud.com'));

let caCert = process.env.DB_SSL_CA || undefined;

// If DB_SSL_CA is base64 encoded, decode it
if (caCert && !caCert.includes('-----BEGIN CERTIFICATE-----')) {
  try {
    const decoded = Buffer.from(caCert, 'base64').toString('utf8');
    if (decoded.includes('-----BEGIN CERTIFICATE-----')) {
      caCert = decoded;
    }
  } catch {
    // leave as is
  }
}

// Fallback to reading from DB_SSL_CA_PATH
if (!caCert && process.env.DB_SSL_CA_PATH) {
  try {
    const candidates = [
      process.env.DB_SSL_CA_PATH,
      path.resolve(process.cwd(), process.env.DB_SSL_CA_PATH),
      path.resolve(__dirname, '../../', process.env.DB_SSL_CA_PATH),
    ];
    for (const cand of candidates) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        caCert = fs.readFileSync(cand, 'utf8');
        break;
      }
    }
  } catch (err) {
    console.warn('Warning: Failed to read DB_SSL_CA_PATH file:', err.message);
  }
}

// If CA certificate is provided, enforce strict SSL verification (rejectUnauthorized: true)
const ssl = isSslRequired
  ? {
    rejectUnauthorized: caCert ? true : process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true',
    ca: caCert,
  }
  : false;

// Default local development origins permitted in development/testing
export const DEFAULT_LOCAL_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5176',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5175',
  'http://127.0.0.1:5176',
  'http://localhost:3000',
  'http://localhost:5000',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
];

// Additional configurable development origins via environment variable
const rawDevOrigins = [
  ...(process.env.ADDITIONAL_DEV_ORIGINS || process.env.DEV_CORS_ORIGINS || '').split(','),
];
const additionalDevOrigins = Array.from(
  new Set(rawDevOrigins.map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean))
);

const devOrigins = Array.from(
  new Set([...DEFAULT_LOCAL_DEV_ORIGINS, ...additionalDevOrigins])
);

// Gather allowed CORS origins from CORS_ORIGINS, CLIENT_URL, and ADMIN_URL
const rawOrigins = [
  ...(process.env.CORS_ORIGINS || '').split(','),
  process.env.CLIENT_URL || '',
  process.env.ADMIN_URL || '',
];
const corsOrigins = Array.from(
  new Set(rawOrigins.map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean))
);

const previewMode = process.env.PREVIEW_MODE === 'true';
const disablePayments = process.env.DISABLE_PAYMENTS === 'true';
const razorpayEnabled = process.env.RAZORPAY_ENABLED === 'true' && !previewMode && !disablePayments;
const paymentsDisabled = Boolean(previewMode || disablePayments);

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  isDev: (process.env.NODE_ENV || 'development') === 'development',
  previewMode,
  disablePayments,
  paymentsDisabled,
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || '',
  adminUrl: process.env.ADMIN_URL || '',
  corsOrigins,
  devOrigins,
  db: {
    connectionString: databaseUrl || undefined,
    host,
    port: Number(process.env.DB_PORT || process.env.PGPORT) || 5432,
    user,
    password: process.env.DB_PASSWORD || process.env.PGPASSWORD || '',
    database,
    ssl,
  },
  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },
  razorpay: {
    enabled: razorpayEnabled,
    keyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    keySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    isLive: Boolean(process.env.RAZORPAY_LIVE === 'true'),
    mockMode: Boolean(
      razorpayEnabled &&
      !paymentsDisabled &&
      process.env.NODE_ENV !== 'production' &&
      (process.env.ALLOW_PAYMENT_MOCK === 'true' ||
       process.env.RAZORPAY_MOCK_MODE === 'true' ||
       !process.env.RAZORPAY_KEY_SECRET)
    ),
  },
  brevo: {
    apiKey: (process.env.BREVO_API_KEY || '').trim(),
    senderEmail: (process.env.BREVO_SENDER_EMAIL || 'noreply@majesticblazer.com').trim(),
    senderName: (process.env.BREVO_SENDER_NAME || 'MAJESTIC BLAZER').trim(),
    sandboxMode: Boolean(
      previewMode ||
      process.env.BREVO_SANDBOX_MODE === 'true' ||
      (process.env.NODE_ENV !== 'production' && !(process.env.BREVO_API_KEY || '').trim())
    ),
  },
  otp: {
    expiryMinutes: Math.max(1, Number(process.env.OTP_EXPIRY_MINUTES) || 10),
    maxAttempts: Math.max(1, Number(process.env.OTP_MAX_ATTEMPTS) || 5),
    maxResends: Math.max(1, Number(process.env.OTP_MAX_RESENDS) || 3),
    resendCooldownSeconds: Math.max(10, Number(process.env.OTP_RESEND_COOLDOWN_SECONDS) || 60),
  },
};

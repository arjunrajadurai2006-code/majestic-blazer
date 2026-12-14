import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import * as User from '../models/userModel.js';
import { sendRegistrationOtpEmail } from './emailService.js';

const BCRYPT_ROUNDS = 12;
let otpTableInitialized = false;

export async function ensureRegistrationOtpTable() {
  if (otpTableInitialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS registration_otps (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      full_name VARCHAR(120),
      phone VARCHAR(30),
      password_hash TEXT NOT NULL,
      otp_hash VARCHAR(128) NOT NULL,
      expires_at TIMESTAMP NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      resend_count INTEGER NOT NULL DEFAULT 0,
      last_sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      verified_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  otpTableInitialized = true;
}

function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(email, otp) {
  return crypto
    .createHmac('sha256', env.jwt.secret)
    .update(`${email}:${String(otp).trim()}`)
    .digest('hex');
}

function constantTimeHexEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export async function requestRegistrationOtp({ fullName, email, phone, password }) {
  await ensureRegistrationOtpTable();
  const normalizedEmail = (email || '').trim().toLowerCase();

  const existingUser = await User.findByEmail(normalizedEmail);
  if (existingUser) {
    throw new AppError('An account with this email already exists', 409);
  }

  // Check cooldown if an OTP was recently requested for this email
  const { rows: existingOtp } = await pool.query(
    `SELECT resend_count, EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - last_sent_at)) AS elapsed_sec
     FROM registration_otps WHERE email = $1 LIMIT 1`,
    [normalizedEmail]
  );

  if (existingOtp.length) {
    const elapsedSec = Number(existingOtp[0].elapsed_sec || 0);
    if (elapsedSec < env.otp.resendCooldownSeconds) {
      const waitSec = Math.max(1, Math.ceil(env.otp.resendCooldownSeconds - elapsedSec));
      const err = new AppError(`Please wait ${waitSec} seconds before requesting another verification code.`, 429);
      err.retryAfter = waitSec;
      throw err;
    }
  }

  const defaultName = (fullName && fullName.trim()) || (normalizedEmail.split('@')[0] || 'Customer');
  const formattedName = defaultName.charAt(0).toUpperCase() + defaultName.slice(1);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const otp = generateSixDigitOtp();
  const otpHash = hashOtp(normalizedEmail, otp);

  await pool.query(
    `INSERT INTO registration_otps (
       email, full_name, phone, password_hash, otp_hash, expires_at,
       attempts, resend_count, last_sent_at, verified_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP + ($6 * INTERVAL '1 minute'), 0, 0, CURRENT_TIMESTAMP, NULL, CURRENT_TIMESTAMP)
     ON CONFLICT (email) DO UPDATE SET
       full_name = EXCLUDED.full_name,
       phone = EXCLUDED.phone,
       password_hash = EXCLUDED.password_hash,
       otp_hash = EXCLUDED.otp_hash,
       expires_at = CURRENT_TIMESTAMP + ($6 * INTERVAL '1 minute'),
       attempts = 0,
       resend_count = 0,
       last_sent_at = CURRENT_TIMESTAMP,
       verified_at = NULL,
       updated_at = CURRENT_TIMESTAMP`,
    [normalizedEmail, formattedName, (phone || '').trim(), passwordHash, otpHash, env.otp.expiryMinutes]
  );

  const emailResult = await sendRegistrationOtpEmail({
    email: normalizedEmail,
    fullName: formattedName,
    otp,
    expiryMinutes: env.otp.expiryMinutes,
  });

  if (!emailResult.ok) {
    throw new AppError('Unable to send verification email right now. Please try again shortly.', 502);
  }

  return {
    email: normalizedEmail,
    expiresInMinutes: env.otp.expiryMinutes,
    resendCooldownSeconds: env.otp.resendCooldownSeconds,
  };
}

export async function resendRegistrationOtp({ email }) {
  await ensureRegistrationOtpTable();
  const normalizedEmail = (email || '').trim().toLowerCase();

  const existingUser = await User.findByEmail(normalizedEmail);
  if (existingUser) {
    throw new AppError('An account with this email already exists', 409);
  }

  const { rows } = await pool.query(
    `SELECT *, EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - last_sent_at)) AS elapsed_sec
     FROM registration_otps WHERE email = $1 LIMIT 1`,
    [normalizedEmail]
  );
  if (!rows.length) {
    throw new AppError('No pending registration found for this email. Please submit your registration details first.', 400);
  }

  const record = rows[0];
  if (record.resend_count >= env.otp.maxResends) {
    throw new AppError('Maximum OTP resend limit reached. Please start registration again.', 429);
  }

  const elapsedSec = Number(record.elapsed_sec || 0);
  if (elapsedSec < env.otp.resendCooldownSeconds) {
    const waitSec = Math.max(1, Math.ceil(env.otp.resendCooldownSeconds - elapsedSec));
    const err = new AppError(`Please wait ${waitSec} seconds before resending the verification code.`, 429);
    err.retryAfter = waitSec;
    throw err;
  }

  const otp = generateSixDigitOtp();
  const otpHash = hashOtp(normalizedEmail, otp);

  await pool.query(
    `UPDATE registration_otps SET
       otp_hash = $1,
       expires_at = CURRENT_TIMESTAMP + ($2 * INTERVAL '1 minute'),
       attempts = 0,
       resend_count = resend_count + 1,
       last_sent_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP
     WHERE email = $3`,
    [otpHash, env.otp.expiryMinutes, normalizedEmail]
  );

  const emailResult = await sendRegistrationOtpEmail({
    email: normalizedEmail,
    fullName: record.full_name,
    otp,
    expiryMinutes: env.otp.expiryMinutes,
  });

  if (!emailResult.ok) {
    throw new AppError('Unable to resend verification email right now. Please try again shortly.', 502);
  }

  return {
    email: normalizedEmail,
    expiresInMinutes: env.otp.expiryMinutes,
    resendsRemaining: Math.max(0, env.otp.maxResends - (record.resend_count + 1)),
    resendCooldownSeconds: env.otp.resendCooldownSeconds,
  };
}

export async function verifyRegistrationOtp({ email, otp }) {
  await ensureRegistrationOtpTable();
  const normalizedEmail = (email || '').trim().toLowerCase();
  const cleanOtp = String(otp || '').trim();

  const existingUser = await User.findByEmail(normalizedEmail);
  if (existingUser) {
    throw new AppError('An account with this email already exists', 409);
  }

  const { rows } = await pool.query(
    `SELECT *, (expires_at <= CURRENT_TIMESTAMP) AS is_expired
     FROM registration_otps WHERE email = $1 LIMIT 1`,
    [normalizedEmail]
  );
  if (!rows.length) {
    throw new AppError('Verification session not found or expired. Please request a new code.', 400);
  }

  const record = rows[0];
  if (record.attempts >= env.otp.maxAttempts) {
    throw new AppError('Too many incorrect verification attempts. Please request a new verification code.', 429);
  }

  if (record.is_expired) {
    throw new AppError('Verification code has expired. Please request a new code.', 400);
  }

  const expectedHash = record.otp_hash;
  const actualHash = hashOtp(normalizedEmail, cleanOtp);

  if (!constantTimeHexEqual(expectedHash, actualHash)) {
    const newAttempts = record.attempts + 1;
    await pool.query(
      `UPDATE registration_otps SET attempts = $1, updated_at = CURRENT_TIMESTAMP WHERE email = $2`,
      [newAttempts, normalizedEmail]
    );
    const remaining = Math.max(0, env.otp.maxAttempts - newAttempts);
    throw new AppError(
      remaining > 0
        ? `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Too many incorrect verification attempts. Please request a new verification code.',
      remaining > 0 ? 400 : 429
    );
  }

  // Create user account only after OTP verification succeeds
  const userId = await User.create({
    fullName: record.full_name,
    email: normalizedEmail,
    phone: record.phone || '',
    passwordHash: record.password_hash,
    role: 'customer',
  });

  await pool.query(`DELETE FROM registration_otps WHERE email = $1`, [normalizedEmail]);
  return User.findById(userId);
}

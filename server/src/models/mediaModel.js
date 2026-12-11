import { pool } from '../config/db.js';

let tableInitialized = false;

export async function ensureMediaTable() {
  if (tableInitialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS uploaded_media (
      id SERIAL PRIMARY KEY,
      filename VARCHAR(255) UNIQUE NOT NULL,
      mimetype VARCHAR(100) NOT NULL,
      size INTEGER NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  tableInitialized = true;
}

export async function saveMedia({ filename, mimetype, size, data }) {
  await ensureMediaTable();
  const { rows } = await pool.query(
    `INSERT INTO uploaded_media (filename, mimetype, size, data)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (filename) DO UPDATE SET
       mimetype = EXCLUDED.mimetype,
       size = EXCLUDED.size,
       data = EXCLUDED.data
     RETURNING id, filename, mimetype, size, created_at`,
    [filename, mimetype, size, data]
  );
  return rows[0];
}

export async function getMediaByFilename(filename) {
  await ensureMediaTable();
  const { rows } = await pool.query(
    `SELECT filename, mimetype, size, data
     FROM uploaded_media
     WHERE filename = $1
     LIMIT 1`,
    [filename]
  );
  return rows[0] || null;
}

require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const Database = require('better-sqlite3');
const { Pool } = require('pg');
const nodemailer = require('nodemailer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const usePostgres = Boolean(process.env.DATABASE_URL);
let sqlite = null;
let pgPool = null;

async function initDatabase() {
  if (usePostgres) {
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS applications (
        id TEXT PRIMARY KEY,
        fullname TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT NOT NULL,
        personal_data_consent INTEGER NOT NULL CHECK(personal_data_consent = 1),
        marketing_consent INTEGER NOT NULL DEFAULT 0,
        consent_version TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL DEFAULT 'new'
      )
    `);
    await pgPool.query('CREATE INDEX IF NOT EXISTS applications_created_at_idx ON applications(created_at DESC)');
    await pgPool.query(`CREATE TABLE IF NOT EXISTS reviews (
      id BIGSERIAL PRIMARY KEY,
      author_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      review_text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await pgPool.query('CREATE INDEX IF NOT EXISTS reviews_created_at_idx ON reviews(created_at DESC)');
    console.log('MADDOX database: PostgreSQL');
  } else {
    const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    sqlite = new Database(path.join(DATA_DIR, 'maddox.sqlite'));
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.exec(`CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY, fullname TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL,
      personal_data_consent INTEGER NOT NULL CHECK(personal_data_consent = 1),
      marketing_consent INTEGER NOT NULL DEFAULT 0,
      consent_version TEXT NOT NULL, created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new'
    )`);
    sqlite.exec(`CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      review_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    sqlite.exec('CREATE INDEX IF NOT EXISTS reviews_created_at_idx ON reviews(created_at DESC)');
    console.log('MADDOX database: SQLite (local fallback)');
  }
}

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '20kb' }));
app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], dotfiles: 'deny' }));

let mailer = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.NOTIFY_EMAIL) {
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || 'false') === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

function cleanText(value, max) { return String(value || '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max); }
function validPhone(value) { return /^\+7\s?\(?\d{3}\)?\s?\d{3}[- ]?\d{2}[- ]?\d{2}$/.test(value); }
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 254; }
function adminOnly(req, res, next) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const expected = process.env.ADMIN_TOKEN || '';
  const supplied = Buffer.from(token);
  const configured = Buffer.from(expected);
  if (!expected || supplied.length !== configured.length || !crypto.timingSafeEqual(supplied, configured)) return res.status(401).json({ error: 'Нет доступа' });
  next();
}

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'MADDOX registration API', database: usePostgres ? 'postgresql' : 'sqlite' }));
app.post('/api/applications', async (req, res) => {
  const fullname = cleanText(req.body.fullname, 160);
  const phone = cleanText(req.body.phone, 24);
  const email = cleanText(req.body.email, 254).toLowerCase();
  const personalConsent = req.body.personalDataConsent === true;
  const marketingConsent = req.body.marketingConsent === true;
  if (fullname.length < 5 || fullname.split(/\s+/).length < 2) return res.status(400).json({ error: 'Укажите фамилию и имя полностью.' });
  if (!validPhone(phone)) return res.status(400).json({ error: 'Проверьте номер телефона. Нужен российский номер +7.' });
  if (!validEmail(email)) return res.status(400).json({ error: 'Укажите корректный e-mail.' });
  if (!personalConsent) return res.status(400).json({ error: 'Необходимо согласие на обработку персональных данных.' });

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  try {
    if (usePostgres) {
      await pgPool.query(
        'INSERT INTO applications (id, fullname, phone, email, personal_data_consent, marketing_consent, consent_version, created_at) VALUES ($1,$2,$3,$4,1,$5,$6,$7)',
        [id, fullname, phone, email, marketingConsent ? 1 : 0, process.env.CONSENT_VERSION || '2026-11-21', createdAt]
      );
    } else {
      sqlite.prepare(`INSERT INTO applications (id, fullname, phone, email, personal_data_consent, marketing_consent, consent_version, created_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?)`).run(id, fullname, phone, email, marketingConsent ? 1 : 0, process.env.CONSENT_VERSION || '2026-11-21', createdAt);
    }
  } catch (error) {
    console.error('DB insert failed:', error.message);
    return res.status(500).json({ error: 'Не удалось сохранить заявку. Попробуйте позже.' });
  }

  if (mailer) {
    const subject = `Новая заявка MADDOX #${id.slice(0, 8)}`;
    const body = `Новая заявка с сайта MADDOX\n\nФИО: ${fullname}\nТелефон: ${phone}\nE-mail: ${email}\nСогласие на обработку данных: да\nСогласие на рекламную рассылку: ${marketingConsent ? 'да' : 'нет'}\nДата: ${createdAt}\nID: ${id}`;
    try { await mailer.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to: process.env.NOTIFY_EMAIL, subject, text: body }); }
    catch (error) { console.error('Notification email failed:', error.message); }
  }
  return res.status(201).json({ ok: true, applicationId: id, notificationConfigured: Boolean(mailer) });
});

const reviewLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false });
app.get('/api/reviews', async (req, res) => {
  try {
    let rows;
    if (usePostgres) rows = (await pgPool.query('SELECT id, author_name AS name, rating, review_text AS text, created_at FROM reviews ORDER BY created_at DESC LIMIT 100')).rows;
    else rows = sqlite.prepare('SELECT id, author_name AS name, rating, review_text AS text, created_at FROM reviews ORDER BY created_at DESC LIMIT 100').all();
    res.json({ reviews: rows });
  } catch (error) { console.error('Reviews read failed:', error.message); res.status(500).json({ error: 'Не удалось загрузить отзывы' }); }
});
app.post('/api/reviews', reviewLimiter, async (req, res) => {
  const name = cleanText(req.body?.name, 80), reviewText = cleanText(req.body?.text, 1200), rating = Number(req.body?.rating);
  if (name.length < 2) return res.status(400).json({ error: 'Укажите имя (не менее 2 символов).' });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Выберите оценку от 1 до 5.' });
  if (reviewText.length < 10) return res.status(400).json({ error: 'Отзыв должен содержать не менее 10 символов.' });
  try {
    let row;
    if (usePostgres) row = (await pgPool.query('INSERT INTO reviews(author_name,rating,review_text) VALUES($1,$2,$3) RETURNING id,author_name AS name,rating,review_text AS text,created_at', [name,rating,reviewText])).rows[0];
    else { const info=sqlite.prepare('INSERT INTO reviews(author_name,rating,review_text,created_at) VALUES(?,?,?,?)').run(name,rating,reviewText,new Date().toISOString()); row=sqlite.prepare('SELECT id,author_name AS name,rating,review_text AS text,created_at FROM reviews WHERE id=?').get(info.lastInsertRowid); }
    res.status(201).json({ ok: true, review: row });
  } catch (error) { console.error('Review save failed:', error.message); res.status(500).json({ error: 'Не удалось сохранить отзыв. Попробуйте позже.' }); }
});

app.get('/api/admin/applications', adminOnly, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 100), 1), 500);
  try {
    let rows;
    if (usePostgres) {
      const result = await pgPool.query(
        'SELECT id, fullname, phone, email, marketing_consent AS "marketingConsent", consent_version AS "consentVersion", created_at AS "createdAt", status FROM applications ORDER BY created_at DESC LIMIT $1',
        [limit]
      );
      rows = result.rows;
    } else {
      rows = sqlite.prepare('SELECT id, fullname, phone, email, marketing_consent AS marketingConsent, consent_version AS consentVersion, created_at AS createdAt, status FROM applications ORDER BY created_at DESC LIMIT ?').all(limit);
    }
    res.json({ applications: rows });
  } catch (error) {
    console.error('DB read failed:', error.message);
    res.status(500).json({ error: 'Не удалось загрузить заявки' });
  }
});
app.patch('/api/admin/applications/:id', adminOnly, async (req, res) => {
  const allowed = new Set(['new', 'contacted', 'closed']);
  const status = String(req.body.status || '');
  if (!allowed.has(status)) return res.status(400).json({ error: 'Недопустимый статус' });
  try {
    let changed;
    if (usePostgres) {
      const result = await pgPool.query('UPDATE applications SET status = $1 WHERE id = $2', [status, req.params.id]);
      changed = result.rowCount;
    } else {
      changed = sqlite.prepare('UPDATE applications SET status = ? WHERE id = ?').run(status, req.params.id).changes;
    }
    if (!changed) return res.status(404).json({ error: 'Заявка не найдена' });
    res.json({ ok: true });
  } catch (error) {
    console.error('DB update failed:', error.message);
    res.status(500).json({ error: 'Не удалось изменить статус' });
  }
});
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Внутренняя ошибка сервера' }); });

initDatabase()
  .then(() => app.listen(PORT, () => console.log(`MADDOX server listening on port ${PORT}`)))
  .catch(error => {
    console.error('Database initialization failed:', error);
    process.exit(1);
  });

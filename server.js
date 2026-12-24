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
    await pgPool.query(`CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await pgPool.query(`CREATE TABLE IF NOT EXISTS site_items (id TEXT PRIMARY KEY,section TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',price TEXT NOT NULL DEFAULT '',image_url TEXT NOT NULL DEFAULT '',sort_order INTEGER NOT NULL DEFAULT 0,is_active BOOLEAN NOT NULL DEFAULT true,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await pgPool.query('CREATE INDEX IF NOT EXISTS site_items_section_idx ON site_items(section,sort_order)');
    await pgPool.query(`INSERT INTO site_settings(key,value) VALUES
      ('club_name','MADDOX'),('phone','+7 999 123 45-67'),('email','maddox.admin22@gmail.com'),
      ('address','г. Сыктывкар, ул. Оплеснина, д. 65/2'),('opening_hours','Ежедневно: 07:00-23:00'),
      ('hero_title','СИЛА НАЧИНАЕТСЯ С ТЕБЯ'),('hero_description','Пространство, где комфортная атмосфера встречается с серьёзным подходом к тренировкам.')
      ON CONFLICT(key) DO NOTHING`);
    await pgPool.query(`INSERT INTO site_items(id,section,title,description,price,sort_order) VALUES
      ('svc-1','services','ТРЕНАЖЁРНЫЙ ЗАЛ','Силовые и функциональные тренировки, развитие силы и общей физической формы.','',1),
      ('svc-2','services','ПЕРСОНАЛЬНЫЕ ТРЕНИРОВКИ','Индивидуальный план, контроль техники и сопровождение тренера.','',2),
      ('svc-3','services','ГРУППОВЫЕ ПРОГРАММЫ','Тренировки в команде: динамика, мотивация и энергия группы.','',3),
      ('svc-4','services','ФУНКЦИОНАЛЬНЫЙ ТРЕНИНГ','Комплексная работа над мобильностью, координацией и выносливостью.','',4),
      ('plan-1','plans','РАЗОВОЕ ПОСЕЩЕНИЕ','Одна тренировка в клубе.','500 ₽',1),
      ('plan-2','plans','АБОНЕМЕНТ НА 1 МЕСЯЦ','Для регулярных тренировок и уверенного старта.','2 500 ₽',2),
      ('plan-3','plans','АБОНЕМЕНТЫ НА 3 И 6 МЕСЯЦЕВ','3 месяца - 6 500 ₽; 6 месяцев - 11 000 ₽.','6 500 ₽ / 11 000 ₽',3),
      ('plan-4','plans','ПЕРСОНАЛЬНАЯ ТРЕНИРОВКА','Индивидуальное занятие с тренером MADDOX.','1 000 ₽',4)
      ON CONFLICT(id) DO NOTHING`);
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
    sqlite.exec(`CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    sqlite.exec(`CREATE TABLE IF NOT EXISTS site_items (id TEXT PRIMARY KEY,section TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',price TEXT NOT NULL DEFAULT '',image_url TEXT NOT NULL DEFAULT '',sort_order INTEGER NOT NULL DEFAULT 0,is_active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    sqlite.exec('CREATE INDEX IF NOT EXISTS site_items_section_idx ON site_items(section,sort_order)');
    const settingInsert=sqlite.prepare('INSERT OR IGNORE INTO site_settings(key,value) VALUES(?,?)');
    [['club_name','MADDOX'],['phone','+7 999 123 45-67'],['email','maddox.admin22@gmail.com'],['address','г. Сыктывкар, ул. Оплеснина, д. 65/2'],['opening_hours','Ежедневно: 07:00-23:00'],['hero_title','СИЛА НАЧИНАЕТСЯ С ТЕБЯ'],['hero_description','Пространство, где комфортная атмосфера встречается с серьёзным подходом к тренировкам.']].forEach(x=>settingInsert.run(...x));
    const itemInsert=sqlite.prepare('INSERT OR IGNORE INTO site_items(id,section,title,description,price,sort_order) VALUES(?,?,?,?,?,?)');
    [['svc-1','services','ТРЕНАЖЁРНЫЙ ЗАЛ','Силовые и функциональные тренировки, развитие силы и общей физической формы.','',1],['svc-2','services','ПЕРСОНАЛЬНЫЕ ТРЕНИРОВКИ','Индивидуальный план, контроль техники и сопровождение тренера.','',2],['svc-3','services','ГРУППОВЫЕ ПРОГРАММЫ','Тренировки в команде: динамика, мотивация и энергия группы.','',3],['svc-4','services','ФУНКЦИОНАЛЬНЫЙ ТРЕНИНГ','Комплексная работа над мобильностью, координацией и выносливостью.','',4],['plan-1','plans','РАЗОВОЕ ПОСЕЩЕНИЕ','Одна тренировка в клубе.','500 ₽',1],['plan-2','plans','АБОНЕМЕНТ НА 1 МЕСЯЦ','Для регулярных тренировок и уверенного старта.','2 500 ₽',2],['plan-3','plans','АБОНЕМЕНТЫ НА 3 И 6 МЕСЯЦЕВ','3 месяца - 6 500 ₽; 6 месяцев - 11 000 ₽.','6 500 ₽ / 11 000 ₽',3],['plan-4','plans','ПЕРСОНАЛЬНАЯ ТРЕНИРОВКА','Индивидуальное занятие с тренером MADDOX.','1 000 ₽',4]].forEach(x=>itemInsert.run(...x));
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

app.get('/api/site-content',async(req,res)=>{try{if(usePostgres){const settings=Object.fromEntries((await pgPool.query('SELECT key,value FROM site_settings')).rows.map(x=>[x.key,x.value]));const items=(await pgPool.query('SELECT id,section,title,description,price,image_url,sort_order FROM site_items WHERE is_active=true ORDER BY sort_order,id')).rows;res.json({settings,items});}else{const settings=Object.fromEntries(sqlite.prepare('SELECT key,value FROM site_settings').all().map(x=>[x.key,x.value]));const items=sqlite.prepare('SELECT id,section,title,description,price,image_url,sort_order FROM site_items WHERE is_active=1 ORDER BY sort_order,id').all();res.json({settings,items});}}catch(e){console.error('Site content read failed:',e);res.status(500).json({error:'Не удалось загрузить содержимое'});}});
app.get('/api/admin/content',adminOnly,async(req,res)=>{try{if(usePostgres){const settings=Object.fromEntries((await pgPool.query('SELECT key,value FROM site_settings')).rows.map(x=>[x.key,x.value]));const items=(await pgPool.query('SELECT * FROM site_items ORDER BY section,sort_order,id')).rows;res.json({settings,items});}else{const settings=Object.fromEntries(sqlite.prepare('SELECT key,value FROM site_settings').all().map(x=>[x.key,x.value]));const items=sqlite.prepare('SELECT * FROM site_items ORDER BY section,sort_order,id').all();res.json({settings,items});}}catch(e){res.status(500).json({error:'Не удалось загрузить содержимое'});}});
app.put('/api/admin/settings',adminOnly,async(req,res)=>{const entries=Object.entries(req.body||{});if(entries.length>40)return res.status(400).json({error:'Слишком много полей'});try{for(const [key,value] of entries){if(!/^[a-z0-9_]{1,60}$/.test(key)||typeof value!=='string'||value.length>1500)continue;if(usePostgres)await pgPool.query('INSERT INTO site_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()',[key,value]);else sqlite.prepare('INSERT INTO site_settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP').run(key,value);}res.json({ok:true});}catch(e){console.error(e);res.status(500).json({error:'Не удалось сохранить настройки'});}});
app.post('/api/admin/items',adminOnly,async(req,res)=>{const b=req.body||{},id=crypto.randomUUID(),section=['services','plans','trainers'].includes(b.section)?b.section:'services',title=cleanText(b.title,160);if(!title)return res.status(400).json({error:'Укажите название'});try{let row;if(usePostgres)row=(await pgPool.query('INSERT INTO site_items(id,section,title,description,price,image_url,sort_order,is_active) VALUES($1,$2,$3,$4,$5,$6,$7,true) RETURNING *',[id,section,title,cleanText(b.description,1200),cleanText(b.price,100),cleanText(b.image_url,1000),Number(b.sort_order)||0])).rows[0];else{sqlite.prepare('INSERT INTO site_items(id,section,title,description,price,image_url,sort_order,is_active) VALUES(?,?,?,?,?,?,?,1)').run(id,section,title,cleanText(b.description,1200),cleanText(b.price,100),cleanText(b.image_url,1000),Number(b.sort_order)||0);row=sqlite.prepare('SELECT * FROM site_items WHERE id=?').get(id);}res.status(201).json({ok:true,item:row});}catch(e){console.error(e);res.status(500).json({error:'Не удалось добавить элемент'});}});
app.put('/api/admin/items/:id',adminOnly,async(req,res)=>{const b=req.body||{},section=['services','plans','trainers'].includes(b.section)?b.section:'services',title=cleanText(b.title,160);if(!title)return res.status(400).json({error:'Укажите название'});try{let count;if(usePostgres)count=(await pgPool.query('UPDATE site_items SET section=$1,title=$2,description=$3,price=$4,image_url=$5,sort_order=$6,updated_at=now() WHERE id=$7',[section,title,cleanText(b.description,1200),cleanText(b.price,100),cleanText(b.image_url,1000),Number(b.sort_order)||0,req.params.id])).rowCount;else count=sqlite.prepare('UPDATE site_items SET section=?,title=?,description=?,price=?,image_url=?,sort_order=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(section,title,cleanText(b.description,1200),cleanText(b.price,100),cleanText(b.image_url,1000),Number(b.sort_order)||0,req.params.id).changes;if(!count)return res.status(404).json({error:'Элемент не найден'});res.json({ok:true});}catch(e){res.status(500).json({error:'Не удалось изменить элемент'});}});
app.delete('/api/admin/items/:id',adminOnly,async(req,res)=>{try{let count;if(usePostgres)count=(await pgPool.query('DELETE FROM site_items WHERE id=$1',[req.params.id])).rowCount;else count=sqlite.prepare('DELETE FROM site_items WHERE id=?').run(req.params.id).changes;if(!count)return res.status(404).json({error:'Элемент не найден'});res.json({ok:true});}catch(e){res.status(500).json({error:'Не удалось удалить элемент'});}});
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

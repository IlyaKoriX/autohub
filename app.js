const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'data', 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const subscriptions = ['AutoHub Plus', 'AutoHub Premium', 'AutoHub Premium Plus', 'Без подписки'];
const sessions = new Map();

function uid() {
  return crypto.randomUUID();
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt] = stored.split(':');
  return hashPassword(password, salt) === stored;
}

function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    const seed = {
      users: [],
      cars: [
        {
          id: uid(),
          image: 'https://images.unsplash.com/photo-1553440569-bcc63803a83d?auto=format&fit=crop&w=1280&q=80',
          name: 'BMW M4 Competition',
          year: 2022,
          color: 'Brooklyn Grey',
          trim: 'Competition xDrive',
          drive: 'AWD',
          mileage: 18500,
          description: 'Спортивное купе с точным управлением, отличной динамикой и премиальным салоном.',
          subscriptions: ['AutoHub Premium']
        },
        {
          id: uid(),
          image: 'https://images.unsplash.com/photo-1617814076367-b759c7d7e738?auto=format&fit=crop&w=1280&q=80',
          name: 'Toyota Camry',
          year: 2020,
          color: 'Pearl White',
          trim: 'Prestige',
          drive: 'FWD',
          mileage: 43200,
          description: 'Надёжный седан для города и трассы с комфортной подвеской и отличной шумоизоляцией.',
          subscriptions: ['Без подписки']
        }
      ]
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function ensureAdmin() {
  const db = readDb();
  if (!db.users.some((u) => u.role === 'admin')) {
    db.users.push({
      id: uid(),
      nickname: 'admin',
      passwordHash: hashPassword('admin123'),
      role: 'admin',
      subscription: 'AutoHub Premium Plus'
    });
    writeDb(db);
  }
}

function parseCookies(req) {
  const cookies = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((line) => {
    const [k, ...v] = line.trim().split('=');
    if (k) cookies[k] = decodeURIComponent(v.join('='));
  });
  return cookies;
}

function getCurrentUser(req) {
  const sid = parseCookies(req).sid;
  if (!sid || !sessions.has(sid)) return null;
  const db = readDb();
  return db.users.find((u) => u.id === sessions.get(sid)) || null;
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function sendHtml(res, html, code = 200) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function parseBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) req.socket.destroy();
    });
    req.on('end', () => {
      const params = new URLSearchParams(data);
      const obj = {};
      for (const [k, v] of params.entries()) {
        if (obj[k]) obj[k] = Array.isArray(obj[k]) ? [...obj[k], v] : [obj[k], v];
        else obj[k] = v;
      }
      resolve(obj);
    });
  });
}

function layout(title, user, content) {
  return `<!doctype html><html lang="ru"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title><link rel="stylesheet" href="/styles.css"/></head><body>
  <header class="topbar glass"><a class="brand" href="/">AutoHub</a><nav><a href="/">Главная</a>${user ? `${user.role === 'admin' ? '<a href="/admin">Админ-панель</a>' : ''}<span class="user-badge">${user.nickname} · ${user.subscription}</span><form action="/logout" method="POST"><button>Выйти</button></form>` : '<a href="/login">Вход</a><a href="/register">Регистрация</a>'}</nav></header>
  <main>${content}</main></body></html>`;
}

function homePage(user, cars) {
  return layout('AutoHub', user, `
<section class="hero"><div class="hero-circle"></div><div class="hero-content glass"><h1>AutoHub</h1><p>Купить машину — не трудно!</p></div></section>
<section><h2>Подписки AutoHub</h2><div class="tile-grid">${subscriptions
    .map((s) => `<article class="sub-tile glass"><h3>✚ ${s}</h3><p>Различные доступы к информации об аукционах, расширенные услуги, подбор и поддержку персонального менеджера.</p></article>`)
    .join('')}</div></section>
<section><h2>Каталог автомобилей</h2><div class="car-grid">${cars
    .map(
      (car) => `<a href="/cars/${car.id}" class="car-card glass"><img src="${car.image}" alt="${car.name}"/><div class="car-card-body"><h3>${car.name}</h3><p>Год: ${car.year}</p><div class="tag-row">${(car.subscriptions || ['Без подписки']).map((s) => `<span class="tag">${s}</span>`).join('')}</div></div></a>`
    )
    .join('')}</div></section>`);
}

function authPage(user, type, error = '') {
  return layout(type, user, `<section class="auth glass"><h1>${type}</h1>${error ? `<p class="error">${error}</p>` : ''}<form method="POST" action="/${type === 'Вход' ? 'login' : 'register'}"><label>Никнейм <input name="nickname" required/></label><label>Пароль <input type="password" name="password" required/></label><button>${type}</button></form></section>`);
}

function carPage(user, car) {
  return layout(car.name, user, `<section class="car-detail glass"><img class="detail-image" src="${car.image}" alt="${car.name}"/><div class="detail-content"><h1>${car.name} (${car.year})</h1><div class="spec-grid"><div><strong>Цвет кузова:</strong> ${car.color}</div><div><strong>Комплектация:</strong> ${car.trim}</div><div><strong>Тип привода:</strong> ${car.drive}</div><div><strong>Пробег:</strong> ${car.mileage} км</div></div><p>${car.description}</p><div class="tag-row">${(car.subscriptions || ['Без подписки']).map((s) => `<span class="tag">${s}</span>`).join('')}</div></div></section>`);
}

function adminPage(user, db, error = '') {
  return layout('Админ', user, `<section class="admin-wrap"><h1>Админ-панель</h1>${error ? `<p class="error">${error}</p>` : ''}
  <article class="glass panel"><h2>Добавить автомобиль</h2><form method="POST" action="/admin/cars" class="stack-form"><input name="image" placeholder="URL фотографии" required/><input name="name" placeholder="Название" required/><input type="number" name="year" placeholder="Год" required/><button>Добавить</button></form></article>
  <article class="glass panel"><h2>Выдача подписки</h2><form method="POST" action="/admin/subscription" class="stack-form"><input name="nickname" placeholder="Никнейм" required/><select name="subscription">${subscriptions.map((s) => `<option>${s}</option>`).join('')}</select><button>Выдать</button></form></article>
  <h2>Редактирование авто</h2><div class="panel-grid">${db.cars
    .map(
      (car) => `<article class="glass panel"><h3>${car.name} (${car.year})</h3><form method="POST" action="/admin/cars/${car.id}" class="stack-form"><input name="color" value="${car.color}"/><input name="trim" value="${car.trim}"/><select name="drive">${['FWD', 'RWD', 'AWD'].map((d) => `<option value="${d}" ${car.drive === d ? 'selected' : ''}>${d}</option>`).join('')}</select><input type="number" name="mileage" value="${car.mileage}"/><textarea name="description">${car.description}</textarea><fieldset><legend>Подписки</legend>${subscriptions.map((s) => `<label class="checkbox"><input type="checkbox" name="subscriptions" value="${s}" ${(car.subscriptions || []).includes(s) ? 'checked' : ''}/>${s}</label>`).join('')}</fieldset><button>Сохранить</button></form></article>`
    )
    .join('')}</div>
  <article class="glass panel"><h2>Пользователи</h2><ul>${db.users.map((u) => `<li><strong>${u.nickname}</strong> — ${u.role}, ${u.subscription}</li>`).join('')}</ul></article></section>`);
}

function serveStatic(req, res, pathname) {
  const filePath = path.join(PUBLIC_DIR, pathname.replace(/^\//, ''));
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath)) return false;
  if (path.extname(filePath) === '.css') {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
    res.end(fs.readFileSync(filePath));
    return true;
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const user = getCurrentUser(req);

  if (req.method === 'GET' && serveStatic(req, res, pathname)) return;

  const db = readDb();

  if (req.method === 'GET' && pathname === '/') return sendHtml(res, homePage(user, db.cars));

  if (req.method === 'GET' && pathname.startsWith('/cars/')) {
    const car = db.cars.find((c) => c.id === pathname.split('/')[2]);
    return car ? sendHtml(res, carPage(user, car)) : sendHtml(res, layout('Ошибка', user, '<section class="auth glass"><p class="error">Автомобиль не найден.</p></section>'), 404);
  }

  if (req.method === 'GET' && pathname === '/login') return sendHtml(res, authPage(user, 'Вход'));
  if (req.method === 'GET' && pathname === '/register') return sendHtml(res, authPage(user, 'Регистрация'));

  if (req.method === 'POST' && pathname === '/register') {
    const body = await parseBody(req);
    if (!body.nickname || !body.password) return sendHtml(res, authPage(user, 'Регистрация', 'Введите никнейм и пароль.'), 400);
    if (db.users.some((u) => u.nickname.toLowerCase() === String(body.nickname).toLowerCase())) return sendHtml(res, authPage(user, 'Регистрация', 'Никнейм уже занят.'), 400);
    db.users.push({ id: uid(), nickname: body.nickname, passwordHash: hashPassword(body.password), role: 'user', subscription: 'Без подписки' });
    writeDb(db);
    return redirect(res, '/login');
  }

  if (req.method === 'POST' && pathname === '/login') {
    const body = await parseBody(req);
    const found = db.users.find((u) => u.nickname === body.nickname);
    if (!found || !verifyPassword(body.password, found.passwordHash)) return sendHtml(res, authPage(user, 'Вход', 'Неверные данные входа.'), 401);
    const sid = uid();
    sessions.set(sid, found.id);
    res.writeHead(302, { Location: '/', 'Set-Cookie': `sid=${encodeURIComponent(sid)}; HttpOnly; Path=/; Max-Age=43200` });
    return res.end();
  }

  if (req.method === 'POST' && pathname === '/logout') {
    const sid = parseCookies(req).sid;
    if (sid) sessions.delete(sid);
    res.writeHead(302, { Location: '/', 'Set-Cookie': 'sid=; HttpOnly; Path=/; Max-Age=0' });
    return res.end();
  }

  if (pathname.startsWith('/admin')) {
    if (!user) return redirect(res, '/login');
    if (user.role !== 'admin') return sendHtml(res, layout('403', user, '<section class="auth glass"><p class="error">Доступ только для администратора.</p></section>'), 403);

    if (req.method === 'GET' && pathname === '/admin') return sendHtml(res, adminPage(user, db));

    if (req.method === 'POST' && pathname === '/admin/cars') {
      const body = await parseBody(req);
      if (!body.image || !body.name || !body.year) return sendHtml(res, adminPage(user, db, 'Заполните фото, название и год.'), 400);
      db.cars.unshift({ id: uid(), image: body.image, name: body.name, year: Number(body.year), color: 'Не указан', trim: 'Не указана', drive: 'FWD', mileage: 0, description: 'Описание пока не добавлено.', subscriptions: ['Без подписки'] });
      writeDb(db);
      return redirect(res, '/admin');
    }

    if (req.method === 'POST' && pathname.startsWith('/admin/cars/')) {
      const car = db.cars.find((c) => c.id === pathname.split('/')[3]);
      if (!car) return sendHtml(res, adminPage(user, db, 'Автомобиль не найден.'), 404);
      const body = await parseBody(req);
      car.color = body.color || car.color;
      car.trim = body.trim || car.trim;
      car.drive = body.drive || car.drive;
      car.mileage = Number(body.mileage || car.mileage);
      car.description = body.description || car.description;
      const subs = body.subscriptions ? (Array.isArray(body.subscriptions) ? body.subscriptions : [body.subscriptions]) : ['Без подписки'];
      car.subscriptions = subs;
      writeDb(db);
      return redirect(res, '/admin');
    }

    if (req.method === 'POST' && pathname === '/admin/subscription') {
      const body = await parseBody(req);
      const target = db.users.find((u) => u.nickname === body.nickname);
      if (!target) return sendHtml(res, adminPage(user, db, 'Пользователь не найден.'), 404);
      target.subscription = subscriptions.includes(body.subscription) ? body.subscription : 'Без подписки';
      writeDb(db);
      return redirect(res, '/admin');
    }
  }

  return sendHtml(res, layout('404', user, '<section class="auth glass"><p class="error">Страница не найдена.</p></section>'), 404);
});

ensureAdmin();
server.listen(PORT, () => console.log(`AutoHub running at http://localhost:${PORT}`));

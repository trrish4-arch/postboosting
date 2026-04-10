const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const session = require('express-session');
const fs = require('fs-extra');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const cron = require('node-cron');

const app = express();
const db = new sqlite3.Database('./postboosting.db');

// ─── MIDDLEWARE ───────────────────────────────────────────
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));
app.use(session({
    secret: 'postboosting-ultra-2026',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 } // 7 days
}));

// ─── DATABASE SETUP ───────────────────────────────────────
db.serialize(() => {
    // Users table
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        brand_name TEXT,
        tagline TEXT,
        whatsapp TEXT,
        city TEXT,
        keywords TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Platform connections table
    db.run(`CREATE TABLE IF NOT EXISTS connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        platform TEXT NOT NULL,
        status TEXT DEFAULT 'disconnected',
        connected_at DATETIME,
        UNIQUE(username, platform)
    )`);

    // Posts table
    db.run(`CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        platforms TEXT NOT NULL,
        caption TEXT,
        media_path TEXT,
        post_type TEXT DEFAULT 'now',
        scheduled_time DATETIME,
        status TEXT DEFAULT 'pending',
        reach INTEGER DEFAULT 0,
        likes INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Analytics table
    db.run(`CREATE TABLE IF NOT EXISTS analytics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        platform TEXT NOT NULL,
        post_id INTEGER,
        reach INTEGER DEFAULT 0,
        likes INTEGER DEFAULT 0,
        comments INTEGER DEFAULT 0,
        shares INTEGER DEFAULT 0,
        clicks INTEGER DEFAULT 0,
        recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Drafts table
    db.run(`CREATE TABLE IF NOT EXISTS drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        title TEXT,
        content TEXT,
        platforms TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Create Super Admin
    const hash = bcrypt.hashSync('vasu24680', 10);
    db.run(`INSERT OR IGNORE INTO users 
        (username, password, role, brand_name, tagline, whatsapp, city, keywords) 
        VALUES (?, ?, 'super_admin', 'Brass City Hub', 'Your Brand, Everywhere', '9410900956', 'Moradabad', ?)`,
        ['Trrish', hash, 'brass gifts, luxury gifting, wedding return gifts, corporate gifts India, premium brass decor, handmade brass items, bulk gifting supplier, Indian handicrafts exporter']
    );
});

// ─── USER SPACE ───────────────────────────────────────────
const initUserSpace = (username) => {
    fs.ensureDirSync(path.join(__dirname, 'users', username, 'sessions'));
    fs.ensureDirSync(path.join(__dirname, 'users', username, 'uploads'));
    fs.ensureDirSync(path.join(__dirname, 'users', username, 'analytics'));
    fs.ensureDirSync(path.join(__dirname, 'users', username, 'drafts'));
};

// ─── FILE UPLOAD ──────────────────────────────────────────
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, 'users', req.session.username, 'uploads');
        fs.ensureDirSync(dir);
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + path.extname(file.originalname));
    }
});
const upload = multer({ storage });

// ─── AUTH MIDDLEWARE ──────────────────────────────────────
const requireLogin = (req, res, next) => {
    if (!req.session.username) return res.redirect('/');
    next();
};
const requireAdmin = (req, res, next) => {
    if (!req.session.username || req.session.role !== 'super_admin') 
        return res.status(403).json({ error: 'Access Denied' });
    next();
};

// ─── ROUTES ──────────────────────────────────────────────

// Login Page
app.get('/', (req, res) => {
    if (req.session.username) return res.redirect('/dashboard');
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Login POST
app.post('/auth/login', (req, res) => {
    const { username, password } = req.body;
    db.get(`SELECT * FROM users WHERE username = ?`, [username], (err, user) => {
        if (!user) return res.redirect('/?error=1');
        const valid = bcrypt.compareSync(password, user.password);
        if (!valid) return res.redirect('/?error=1');
        req.session.username = user.username;
        req.session.role = user.role;
        req.session.brand = user.brand_name;
        initUserSpace(user.username);
        res.redirect('/dashboard');
    });
});

// Logout
app.get('/auth/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

// Dashboard
app.get('/dashboard', requireLogin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// ─── API: SESSION INFO ────────────────────────────────────
app.get('/api/me', requireLogin, (req, res) => {
    db.get(`SELECT * FROM users WHERE username = ?`, [req.session.username], (err, user) => {
        if (!user) return res.json({});
        res.json({
            username: user.username,
            role: user.role,
            brand_name: user.brand_name,
            tagline: user.tagline,
            whatsapp: user.whatsapp,
            keywords: user.keywords
        });
    });
});

// ─── API: USERS (Admin only) ──────────────────────────────
app.get('/api/users', requireAdmin, (req, res) => {
    db.all(`SELECT id, username, role, brand_name, whatsapp, created_at FROM users`, (err, rows) => {
        res.json(rows || []);
    });
});

app.post('/api/users/add', requireAdmin, (req, res) => {
    const { username, password, brand_name, whatsapp } = req.body;
    const hash = bcrypt.hashSync(password, 10);
    db.run(`INSERT INTO users (username, password, brand_name, whatsapp) VALUES (?, ?, ?, ?)`,
        [username, hash, brand_name, whatsapp],
        (err) => {
            if (err) return res.json({ success: false, msg: 'User already exists' });
            initUserSpace(username);
            res.json({ success: true });
        }
    );
});

app.delete('/api/users/:id', requireAdmin, (req, res) => {
    db.run(`DELETE FROM users WHERE id = ?`, [req.params.id], (err) => {
        res.json({ success: !err });
    });
});

// Admin: View any user's data
app.get('/api/admin/user/:username', requireAdmin, (req, res) => {
    const { username } = req.params;
    db.all(`SELECT * FROM posts WHERE username = ? ORDER BY created_at DESC`, [username], (err, posts) => {
        db.all(`SELECT * FROM analytics WHERE username = ?`, [username], (err2, analytics) => {
            db.all(`SELECT * FROM connections WHERE username = ?`, [username], (err3, connections) => {
                res.json({ posts, analytics, connections });
            });
        });
    });
});

// ─── API: CONNECTIONS ─────────────────────────────────────
app.get('/api/connections', requireLogin, (req, res) => {
    db.all(`SELECT * FROM connections WHERE username = ?`, [req.session.username], (err, rows) => {
        res.json(rows || []);
    });
});

app.post('/api/connections/update', requireLogin, (req, res) => {
    const { platform, status } = req.body;
    db.run(`INSERT OR REPLACE INTO connections (username, platform, status, connected_at) 
            VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
        [req.session.username, platform, status],
        (err) => res.json({ success: !err })
    );
});

// ─── API: POSTS ───────────────────────────────────────────
app.post('/api/post', requireLogin, upload.single('media'), (req, res) => {
    const { platforms, caption, post_type, scheduled_time } = req.body;
    const media_path = req.file ? req.file.path : null;
    db.run(`INSERT INTO posts (username, platforms, caption, media_path, post_type, scheduled_time, status) 
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [req.session.username, platforms, caption, media_path, post_type,
         post_type === 'schedule' ? scheduled_time : null,
         post_type === 'now' ? 'posted' : 'scheduled'],
        (err) => res.json({ success: !err })
    );
});

app.get('/api/posts', requireLogin, (req, res) => {
    db.all(`SELECT * FROM posts WHERE username = ? ORDER BY created_at DESC`, 
        [req.session.username], (err, rows) => res.json(rows || []));
});

// ─── API: DRAFTS ──────────────────────────────────────────
app.post('/api/drafts/save', requireLogin, (req, res) => {
    const { title, content, platforms } = req.body;
    db.run(`INSERT INTO drafts (username, title, content, platforms) VALUES (?, ?, ?, ?)`,
        [req.session.username, title, content, platforms],
        (err) => res.json({ success: !err })
    );
});

app.get('/api/drafts', requireLogin, (req, res) => {
    db.all(`SELECT * FROM drafts WHERE username = ? ORDER BY created_at DESC`,
        [req.session.username], (err, rows) => res.json(rows || []));
});

// ─── API: ANALYTICS ───────────────────────────────────────
app.get('/api/analytics', requireLogin, (req, res) => {
    db.all(`SELECT * FROM posts WHERE username = ? ORDER BY created_at DESC LIMIT 50`,
        [req.session.username], (err, posts) => {
        db.all(`SELECT platform, SUM(reach) as total_reach, SUM(likes) as total_likes 
                FROM analytics WHERE username = ? GROUP BY platform`,
            [req.session.username], (err2, platformStats) => {
            res.json({ posts: posts || [], platformStats: platformStats || [] });
        });
    });
});

// ─── SCHEDULER ────────────────────────────────────────────
cron.schedule('* * * * *', () => {
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
    db.all(`SELECT * FROM posts WHERE post_type = 'schedule' AND status = 'scheduled' 
            AND scheduled_time <= ?`, [now], (err, posts) => {
        if (posts && posts.length > 0) {
            posts.forEach(post => {
                db.run(`UPDATE posts SET status = 'posted' WHERE id = ?`, [post.id]);
                console.log(`✅ Scheduled post ${post.id} executed for ${post.username}`);
            });
        }
    });
});

// ─── START SERVER ─────────────────────────────────────────
const PORT = 3000;
app.listen(PORT, () => {
    console.log(`\n🚀 POST BOOSTING ENGINE LIVE!`);
    console.log(`🌐 Open: http://localhost:${PORT}`);
    console.log(`👤 Login: Trrish / vasu24680\n`);
});
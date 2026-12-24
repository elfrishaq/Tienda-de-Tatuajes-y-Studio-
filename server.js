const path = require('path');
const dotenv = require('dotenv');
// Carga ambas ubicaciones para que el backend funcione al iniciarse desde la raíz
// del proyecto o desde la carpeta backend. No sobrescribe variables del proceso.
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '.env') });
const dns = require('dns');
const dnsServers = (process.env.MONGODB_DNS_SERVERS || '1.1.1.1,8.8.8.8')
    .split(',').map(server => server.trim()).filter(Boolean);
if (dnsServers.length) dns.setServers(dnsServers);
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const nodemailer = require('nodemailer');
const multer = require('multer');
const mongoose = require('mongoose');
const cors = require('cors');
const crypto = require('crypto');
const { promisify } = require('util');
const Booking = require('./models/Booking');
const Client = require('./models/Client');

const app = express();
const PORT = process.env.PORT || 5000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean);
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
const scrypt = promisify(crypto.scrypt);
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
const ARTIST_INVITE_CODE = process.env.ARTIST_INVITE_CODE || '';
const studioAdminEmails = new Set((process.env.STUDIO_ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
const smtpPort = Number(process.env.SMTP_PORT || 587);
const publicAppUrl = process.env.PUBLIC_APP_URL || '';
const publicAppUrlIsValid = (() => {
    try {
        const url = new URL(publicAppUrl);
        return url.protocol === 'https:' || (!IS_PRODUCTION && url.protocol === 'http:');
    } catch { return false; }
})();
const mailIsConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.SMTP_FROM && publicAppUrlIsValid && Number.isInteger(smtpPort) && smtpPort > 0 && smtpPort < 65536);
const whatsappPhoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const whatsappAccessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
const whatsappGraphVersion = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';
const whatsappTemplateName = process.env.WHATSAPP_TEMPLATE_APPOINTMENT_UPDATE || '';
const whatsappLanguageCode = process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'es';
const whatsappIsConfigured = Boolean(whatsappPhoneNumberId && whatsappAccessToken && whatsappTemplateName && /^v\d+\.\d+$/.test(whatsappGraphVersion));
const mailTransporter = mailIsConfigured ? nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: smtpPort,
    secure: smtpPort === 465,
    requireTLS: smtpPort !== 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
}) : null;
if (!process.env.AUTH_SECRET) console.warn('AUTH_SECRET no está configurado; las sesiones durarán hasta reiniciar el backend.');
if (IS_PRODUCTION && !process.env.AUTH_SECRET) throw new Error('Configura AUTH_SECRET antes de iniciar el servidor en producción.');
if (IS_PRODUCTION && !allowedOrigins.length) throw new Error('Configura CORS_ORIGINS con el dominio público de la web antes de iniciar en producción.');
if (IS_PRODUCTION && !mailIsConfigured) throw new Error('Configura SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM y PUBLIC_APP_URL para habilitar recuperación de contraseñas.');
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) throw new Error('TRUST_PROXY_HOPS debe ser un número entero igual o mayor que cero.');
if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
app.disable('x-powered-by');
app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (IS_PRODUCTION && req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    return next();
});

app.use(cors({
    origin(origin, callback) {
        const localDevelopmentOrigin = !IS_PRODUCTION && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}):\d+$/.test(origin || '');
        if (!origin || allowedOrigins.includes(origin) || localDevelopmentOrigin) return callback(null, true);
        return callback(null, false);
    }
}));
app.use(express.json({ limit: '20kb' }));

app.get('/api/health', (req, res) => {
    const databaseReady = mongoose.connection.readyState === 1;
    return res.status(databaseReady ? 200 : 503).json({ status: databaseReady ? 'ok' : 'degraded' });
});

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Demasiados intentos de inicio de sesión. Espera 15 minutos e inténtalo de nuevo.' }
});
const registrationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Se alcanzó el límite de registros desde esta conexión. Inténtalo más tarde.' }
});
const artistApprovalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Demasiados intentos de autorización. Espera 15 minutos.' }
});
const publicClientLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Se alcanzó el límite de registros desde esta conexión. Inténtalo más tarde.' }
});
const passwordRecoveryLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Se alcanzó el límite de solicitudes de recuperación. Inténtalo más tarde.' }
});
const bookingCreationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Ya enviaste varias solicitudes desde esta conexión. Inténtalo más tarde.' }
});
const availabilityLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Se hicieron demasiadas consultas de horarios. Espera un momento e inténtalo de nuevo.' }
});
const artistProfileLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Se hicieron muchos cambios al perfil. Espera unos minutos e inténtalo de nuevo.' }
});
const appointmentChangeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Se hicieron muchos cambios de horario. Espera unos minutos e inténtalo de nuevo.' }
});

const STUDIO_OPEN_MINUTE = 8 * 60;
const STUDIO_CLOSE_MINUTE = 21 * 60;
const CLEANUP_BREAK_MINUTES = 30;
const SLOT_STEP_MINUTES = 30;

function isBookableDate(dateKey) {
    if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
    const utcDate = new Date(`${dateKey}T00:00:00.000Z`);
    if (Number.isNaN(utcDate.getTime()) || utcDate.toISOString().slice(0, 10) !== dateKey || utcDate.getUTCDay() === 0) return false;
    const todayParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const today = `${todayParts.find(part => part.type === 'year').value}-${todayParts.find(part => part.type === 'month').value}-${todayParts.find(part => part.type === 'day').value}`;
    return dateKey >= today;
}

function parseDurationHours(value) {
    if (value === undefined || value === null || value === '') return null;
    const duration = Number(value);
    return Number.isInteger(duration) && duration >= 1 && duration <= 4 ? duration : null;
}

function isPublicHttpsImageUrl(value, optional = false) {
    if (optional && value === '') return true;
    if (typeof value !== 'string' || value.length > 2048) return false;
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        return url.protocol === 'https:' && !url.username && !url.password &&
            host !== 'localhost' && host !== '[::1]' && !host.endsWith('.localhost') && !host.endsWith('.local') &&
            !host.endsWith('.internal') && !/^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\./.test(host);
    } catch { return false; }
}

function normalizeWhatsappRecipient(phone) {
    let digits = typeof phone === 'string' ? phone.replace(/\D/g, '') : '';
    if (digits.length === 10 && /^(809|829|849)/.test(digits)) digits = `1${digits}`;
    return /^\d{11,15}$/.test(digits) ? digits : '';
}

function bookingScheduleText(booking) {
    const proposal = booking.rescheduleStatus === 'Pendiente' && booking.proposedDate;
    const dateValue = proposal ? booking.proposedDate : booking.preferredDate;
    const timeValue = proposal ? booking.proposedTime : booking.preferredTime;
    const dateKey = dateValue ? new Date(dateValue).toISOString().slice(0, 10) : '';
    const dateText = dateKey
        ? new Date(`${dateKey}T12:00:00.000Z`).toLocaleDateString('es-DO', { dateStyle: 'medium', timeZone: 'UTC' })
        : 'Fecha por coordinar';
    return `${dateText} · ${timeValue || 'hora por coordinar'}`;
}

async function sendBookingNotifications(booking, event) {
    try {
        const customer = await Client.findById(booking.clientAccount).select('name email phone');
        if (!customer) return;
        const messages = {
            received: 'Recibimos tu solicitud. El anticipo de RD$1,500 está pendiente; se descuenta del precio final.',
            deposit: 'El estudio registró la recepción de tu anticipo de RD$1,500, que se descontará del precio final.',
            confirmed: 'Tu cita fue confirmada por Ink House.',
            reschedule: 'El tatuador propuso un nuevo horario. Revisa la propuesta desde tu cuenta para aceptarla o rechazarla.',
            rescheduleAccepted: 'El nuevo horario quedó aceptado y guardado en tu cita.',
            cancelled: 'Tu cita fue cancelada. Contacta al estudio si necesitas ayuda.',
            completed: 'El estudio marcó tu cita como completada. Gracias por elegir Ink House.'
        };
        const text = `${messages[event] || 'Tienes una actualización de tu cita.'}\n\n${bookingScheduleText(booking)}.`;
        const tasks = [];
        if (mailTransporter && customer.email) {
            tasks.push(mailTransporter.sendMail({
                from: process.env.SMTP_FROM,
                to: customer.email,
                subject: 'Actualización de tu cita · Ink House',
                text: `Hola ${customer.name || 'cliente'},\n\n${text}\n\nInk House`
            }).catch(() => console.error('No se pudo enviar el aviso por correo.')));
        }
        const recipient = booking.whatsappOptIn ? normalizeWhatsappRecipient(customer.phone) : '';
        if (whatsappIsConfigured && recipient) {
            const endpoint = `https://graph.facebook.com/${whatsappGraphVersion}/${whatsappPhoneNumberId}/messages`;
            tasks.push(fetch(endpoint, {
                method: 'POST',
                headers: { Authorization: `Bearer ${whatsappAccessToken}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    messaging_product: 'whatsapp', to: recipient, type: 'template',
                    template: {
                        name: whatsappTemplateName,
                        language: { code: whatsappLanguageCode },
                        components: [{ type: 'body', parameters: [
                            { type: 'text', text: String(customer.name || 'Cliente').slice(0, 100) },
                            { type: 'text', text: bookingScheduleText(booking).slice(0, 100) },
                            { type: 'text', text: text.slice(0, 900) }
                        ] }]
                    }
                })
            }).then(response => {
                if (!response.ok) console.error('Meta no aceptó el aviso de WhatsApp. Revisa token, destinatario y plantilla aprobada.');
            }).catch(() => console.error('No se pudo enviar el aviso por WhatsApp.')));
        }
        await Promise.allSettled(tasks);
    } catch {
        console.error('No se pudieron preparar los avisos de la cita.');
    }
}

function slotKeysFor(artistId, dateKey, time, durationHours) {
    if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(time)) return null;
    const [hours, minutes] = time.split(':').map(Number);
    const startMinute = hours * 60 + minutes;
    const occupiedMinutes = durationHours * 60 + CLEANUP_BREAK_MINUTES;
    if (startMinute < STUDIO_OPEN_MINUTE || startMinute + occupiedMinutes > STUDIO_CLOSE_MINUTE) return null;
    const keys = [];
    for (let minute = startMinute; minute < startMinute + occupiedMinutes; minute += SLOT_STEP_MINUTES) {
        keys.push(`${artistId}|${dateKey}|${minute}`);
    }
    return keys;
}

function availableStartTimes(artistId, dateKey, durationHours, occupiedKeys) {
    const options = [];
    for (let minute = STUDIO_OPEN_MINUTE; minute + durationHours * 60 + CLEANUP_BREAK_MINUTES <= STUDIO_CLOSE_MINUTE; minute += SLOT_STEP_MINUTES) {
        const keys = slotKeysFor(artistId, dateKey, `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, durationHours);
        if (keys.every(key => !occupiedKeys.has(key))) {
            const hour = Math.floor(minute / 60);
            const minutePart = String(minute % 60).padStart(2, '0');
            const labelDate = new Date(Date.UTC(2000, 0, 1, hour, minute % 60));
            options.push({ value: `${String(hour).padStart(2, '0')}:${minutePart}`, label: labelDate.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) });
        }
    }
    return options;
}

const parseBookingImage = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 12, fieldSize: 20 * 1024 },
    fileFilter(req, file, callback) {
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(file.mimetype)) return callback(new Error('La foto debe ser JPG, PNG o WebP.'));
        return callback(null, true);
    }
}).single('ideaImage');
const parseArtistImage = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 1024 * 1024, files: 1, fields: 10, fieldSize: 20 * 1024 },
    fileFilter(req, file, callback) {
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(file.mimetype)) return callback(new Error('La foto debe ser JPG, PNG o WebP.'));
        return callback(null, true);
    }
}).single('image');

function hasValidImageSignature(buffer, contentType) {
    if (!buffer || buffer.length < 12) return false;
    if (contentType === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (contentType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (contentType === 'image/webp') return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    return false;
}

function readBookingImage(req, res, next) {
    parseBookingImage(req, res, error => {
        if (error) {
            const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
            return res.status(status).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'La foto no puede superar 3 MB.' : error.message });
        }
        if (req.file && !hasValidImageSignature(req.file.buffer, req.file.mimetype)) {
            return res.status(400).json({ error: 'El archivo no parece ser una imagen JPG, PNG o WebP válida.' });
        }
        return next();
    });
}

function readArtistImage(req, res, next) {
    parseArtistImage(req, res, error => {
        if (error) {
            const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
            return res.status(status).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'La foto optimizada no puede superar 1 MB.' : error.message });
        }
        if (req.file && !hasValidImageSignature(req.file.buffer, req.file.mimetype)) {
            return res.status(400).json({ error: 'El archivo no parece ser una imagen JPG, PNG o WebP válida.' });
        }
        return next();
    });
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await scrypt(password, salt, 64);
    return `${salt}:${hash.toString('hex')}`;
}

async function passwordMatches(password, stored) {
    if (typeof stored !== 'string' || !stored.includes(':')) return false;
    const [salt, hexHash] = stored.split(':');
    const expected = Buffer.from(hexHash, 'hex');
    if (!expected.length) return false;
    const actual = await scrypt(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function issueToken(account) {
    const payload = Buffer.from(JSON.stringify({
        id: account.id,
        role: account.role,
        authVersion: account.authVersion || 0,
        exp: Math.floor(Date.now() / 1000) + 43200
    })).toString('base64url');
    const signature = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
    return `${payload}.${signature}`;
}

function inviteCodeMatches(provided) {
    if (typeof provided !== 'string' || !ARTIST_INVITE_CODE) return false;
    const supplied = Buffer.from(provided);
    const expected = Buffer.from(ARTIST_INVITE_CODE);
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

async function requireAccount(req, res, next) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Inicia sesión para solicitar una cita.' });
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra) return res.status(401).json({ error: 'La sesión no es válida.' });
    const expected = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        return res.status(401).json({ error: 'La sesión no es válida.' });
    }
    let session;
    try { session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
    catch {
        return res.status(401).json({ error: 'La sesión no es válida.' });
    }
    if (!session.id || !['cliente', 'tatuador'].includes(session.role) || session.exp <= Math.floor(Date.now() / 1000)) {
        return res.status(401).json({ error: 'Tu sesión venció. Inicia sesión otra vez.' });
    }
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'No hay conexión con la base de datos para validar la sesión.' });
    try {
        const account = await Client.findById(session.id).select('role authVersion email');
        if (!account || account.role !== session.role || (session.authVersion || 0) !== (account.authVersion || 0)) {
            return res.status(401).json({ error: 'La sesión ya no es válida. Inicia sesión otra vez.' });
        }
        req.account = session;
        return next();
    } catch {
        return res.status(503).json({ error: 'No pudimos validar la sesión. Inténtalo de nuevo.' });
    }
}

async function requireArtist(req, res, next) {
    if (req.account.role !== 'tatuador') return res.status(403).json({ error: 'Esta acción es solo para cuentas de tatuador/a.' });
    try {
        const artist = await Client.findById(req.account.id).select('role artistApproved name');
        if (!artist || artist.role !== 'tatuador' || artist.artistApproved !== true) {
            return res.status(403).json({ error: 'La cuenta de tatuador/a todavía no está autorizada por el código de invitación.' });
        }
        req.artist = artist;
        return next();
    } catch {
        return res.status(500).json({ error: 'No pudimos validar los permisos de tatuador/a.' });
    }
}

async function requireStudioAdmin(req, res, next) {
    try {
        const account = await Client.findById(req.account.id).select('email');
        if (!account || !studioAdminEmails.has(String(account.email || '').toLowerCase())) {
            return res.status(403).json({ error: 'Esta acción requiere la cuenta revisora autorizada por el estudio.' });
        }
        req.studioAdmin = account;
        return next();
    } catch {
        return res.status(500).json({ error: 'No pudimos validar los permisos de revisión.' });
    }
}

function requireClient(req, res, next) {
    if (req.account.role !== 'cliente') return res.status(403).json({ error: 'Las solicitudes de cita están disponibles para cuentas de cliente.' });
    return next();
}

function safeAccount(account) {
    return { id: account.id, name: account.name, email: account.email, phone: account.phone, role: account.role, style: account.style, artistApproved: account.artistApproved === true, canReviewPortfolio: studioAdminEmails.has(String(account.email || '').toLowerCase()) };
}

function requireDatabase(req, res, next) {
    if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'El registro está temporalmente fuera de servicio porque no hay conexión con la base de datos. Revisa la conexión a MongoDB Atlas e inténtalo de nuevo.' });
    }
    return next();
}

app.post('/api/auth/register', registrationLimiter, requireDatabase, async (req, res) => {
    try {
        const { name, email, phone, password, role = 'cliente', style = '', consent, artistCode = '' } = req.body || {};
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (typeof name !== 'string' || !name.trim() || !normalizedEmail || typeof phone !== 'string' || !phone.trim()) {
            return res.status(400).json({ error: 'Completa tu nombre, correo y teléfono.' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return res.status(400).json({ error: 'Escribe un correo válido.' });
        if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
        }
        if (!['cliente', 'tatuador'].includes(role)) return res.status(400).json({ error: 'Selecciona un tipo de cuenta válido.' });
        const artistApproved = role === 'tatuador' && inviteCodeMatches(artistCode);
        if (role === 'tatuador' && !artistApproved) {
            return res.status(403).json({ error: 'Para crear una cuenta de tatuador/a necesitas un código de invitación del estudio.' });
        }
        if (consent !== true) return res.status(400).json({ error: 'Debes aceptar el uso de tus datos para crear la cuenta.' });

        let account = await Client.findOne({ email: normalizedEmail }).select('+passwordHash');
        if (account?.passwordHash && !(role === 'tatuador' && account.role === 'tatuador' && account.artistApproved !== true && artistApproved)) {
            return res.status(409).json({ error: 'Ya existe una cuenta con ese correo. Inicia sesión.' });
        }
        if (!account) account = new Client({ email: normalizedEmail });
        account.name = name.trim();
        account.phone = phone.trim();
        account.role = role;
        account.artistApproved = artistApproved;
        account.style = typeof style === 'string' ? style.trim().slice(0, 80) : '';
        account.passwordHash = await hashPassword(password);
        account.consent = true;
        await account.save();
        return res.status(201).json({ token: issueToken(account), user: safeAccount(account) });
    } catch (error) {
        console.error('Error al crear cuenta:', error);
        return res.status(500).json({ error: 'No pudimos crear la cuenta. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/login', loginLimiter, requireDatabase, async (req, res) => {
    try {
        const { email, password } = req.body || {};
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        const account = await Client.findOne({ email: normalizedEmail }).select('+passwordHash');
        if (!account || typeof password !== 'string' || !(await passwordMatches(password, account.passwordHash))) {
            return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
        }
        return res.json({ token: issueToken(account), user: safeAccount(account) });
    } catch (error) {
        console.error('Error al iniciar sesión:', error);
        return res.status(500).json({ error: 'No pudimos iniciar sesión. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/forgot-password', passwordRecoveryLimiter, requireDatabase, async (req, res) => {
    if (!mailTransporter) return res.status(503).json({ error: 'La recuperación por correo aún no está configurada en el servidor.' });
    const genericMessage = 'Si existe una cuenta con ese correo, recibirás un enlace para cambiar la contraseña.';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json({ message: genericMessage });
    try {
        const account = await Client.findOne({ email }).select('+passwordHash +passwordResetTokenHash +passwordResetExpires');
        if (!account || !account.passwordHash) return res.json({ message: genericMessage });
        const token = crypto.randomBytes(32).toString('hex');
        account.passwordResetTokenHash = crypto.createHash('sha256').update(token).digest('hex');
        account.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000);
        await account.save();
        const resetUrl = new URL(publicAppUrl);
        resetUrl.searchParams.set('resetToken', token);
        try {
            await mailTransporter.sendMail({
                from: process.env.SMTP_FROM,
                to: account.email,
                subject: 'Recupera tu contraseña · Ink House',
                text: `Recibimos una solicitud para cambiar tu contraseña de Ink House. Abre este enlace antes de 15 minutos: ${resetUrl.toString()} Si no solicitaste el cambio, ignora este mensaje.`,
                html: `<p>Recibimos una solicitud para cambiar tu contraseña de Ink House.</p><p><a href="${resetUrl.toString()}">Crear una contraseña nueva</a></p><p>El enlace vence en 15 minutos y solo puede usarse una vez. Si no solicitaste el cambio, ignora este mensaje.</p>`
            });
        } catch (error) {
            account.passwordResetTokenHash = '';
            account.passwordResetExpires = null;
            await account.save();
            console.error('No se pudo enviar el correo de recuperación:', error.code || 'error SMTP');
            return res.json({ message: genericMessage });
        }
        return res.json({ message: genericMessage });
    } catch (error) {
        console.error('Error al solicitar recuperación de contraseña:', error.message);
        return res.status(500).json({ error: 'No pudimos procesar la solicitud ahora.' });
    }
});

app.post('/api/auth/reset-password', passwordRecoveryLimiter, requireDatabase, async (req, res) => {
    try {
        const { token, password } = req.body || {};
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token) || typeof password !== 'string' || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: 'El enlace no es válido o la contraseña no cumple los requisitos.' });
        }
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const passwordHash = await hashPassword(password);
        const account = await Client.findOneAndUpdate(
            { passwordResetTokenHash: tokenHash, passwordResetExpires: { $gt: new Date() } },
            { $set: { passwordHash, passwordResetTokenHash: '', passwordResetExpires: null }, $inc: { authVersion: 1 } },
            { runValidators: true }
        );
        if (!account) return res.status(400).json({ error: 'El enlace venció o ya se utilizó. Solicita uno nuevo.' });
        return res.json({ message: 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.' });
    } catch (error) {
        console.error('Error al cambiar la contraseña:', error.message);
        return res.status(500).json({ error: 'No pudimos cambiar la contraseña ahora.' });
    }
});

// Permite que una cuenta de tatuador pendiente complete su autorización sin registrarse otra vez.
app.post('/api/auth/approve-artist', artistApprovalLimiter, requireAccount, requireDatabase, async (req, res) => {
    try {
        if (req.account.role !== 'tatuador') return res.status(403).json({ error: 'Esta autorización es solo para cuentas de tatuador/a.' });
        if (!inviteCodeMatches(req.body?.artistCode)) return res.status(403).json({ error: 'El código de autorización no es válido.' });
        const account = await Client.findById(req.account.id);
        if (!account || account.role !== 'tatuador') return res.status(404).json({ error: 'No encontramos la cuenta de tatuador/a.' });
        account.artistApproved = true;
        await account.save();
        return res.json({ user: safeAccount(account) });
    } catch (error) {
        console.error('Error al autorizar cuenta de tatuador:', error);
        return res.status(500).json({ error: 'No pudimos autorizar la cuenta. Inténtalo de nuevo.' });
    }
});

app.get('/api/auth/me', requireAccount, requireDatabase, async (req, res) => {
    try {
        const account = await Client.findById(req.account.id);
        if (!account) return res.status(401).json({ error: 'La cuenta ya no existe.' });
        return res.json({ user: safeAccount(account) });
    } catch {
        return res.status(500).json({ error: 'No pudimos comprobar la sesión.' });
    }
});

function publicArtistProfile(artist, publicOnly = false) {
    return {
        _id: artist._id,
        name: artist.name,
        style: artist.style || '',
        bio: artist.bio || '',
        profileImageUrl: artist.profileImageUrl || '',
        hasProfileImage: artist.hasProfileImage === true,
        portfolio: (artist.portfolio || []).filter(work => !publicOnly || !work.verificationStatus || work.verificationStatus === 'Verificado').map(work => ({
            _id: work._id,
            title: work.title,
            description: work.description || '',
            style: work.style || '',
            price: work.price,
            imageUrl: work.imageUrl || '',
            hasImage: work.hasImage === true,
            verificationStatus: work.verificationStatus || '',
            ...(!publicOnly ? { verificationNote: work.verificationNote || '' } : {})
        }))
    };
}

app.get('/api/artistas/me', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const artist = await Client.findById(req.account.id).select('name style bio profileImageUrl hasProfileImage portfolio._id portfolio.title portfolio.description portfolio.style portfolio.price portfolio.imageUrl portfolio.hasImage portfolio.verificationStatus portfolio.verificationNote');
        if (!artist) return res.status(404).json({ error: 'No encontramos tu perfil de artista.' });
        return res.json(publicArtistProfile(artist));
    } catch {
        return res.status(500).json({ error: 'No pudimos cargar tu perfil.' });
    }
});

app.put('/api/artistas/me', artistProfileLimiter, requireAccount, requireDatabase, requireArtist, readArtistImage, async (req, res) => {
    try {
        const { style, bio, profileImageUrl } = req.body || {};
        if (typeof style !== 'string' || style.trim().length > 80 || typeof bio !== 'string' || bio.trim().length > 600) {
            return res.status(400).json({ error: 'Revisa tu especialidad (máximo 80 caracteres) y descripción (máximo 600).' });
        }
        const imageUrl = typeof profileImageUrl === 'string' ? profileImageUrl.trim() : '';
        if (!isPublicHttpsImageUrl(imageUrl, true)) return res.status(400).json({ error: 'La foto debe usar un enlace público HTTPS válido.' });
        if (imageUrl && !isPublicHttpsImageUrl(imageUrl)) return res.status(400).json({ error: 'El enlace de foto guardado debe usar HTTPS.' });
        const artist = await Client.findOne({ _id: req.account.id, role: 'tatuador', artistApproved: true });
        if (!artist) return res.status(404).json({ error: 'No encontramos tu perfil autorizado.' });
        artist.style = style.trim();
        artist.bio = bio.trim();
        if (req.file) {
            artist.profileImage = req.file.buffer;
            artist.profileImageContentType = req.file.mimetype;
            artist.hasProfileImage = true;
            artist.profileImageUrl = '';
        } else if (req.body?.removeProfileImage === 'true') {
            artist.profileImage = undefined;
            artist.profileImageContentType = '';
            artist.hasProfileImage = false;
            artist.profileImageUrl = '';
        } else if (imageUrl) {
            artist.profileImage = undefined;
            artist.profileImageContentType = '';
            artist.hasProfileImage = false;
            artist.profileImageUrl = imageUrl;
        }
        await artist.save();
        return res.json(publicArtistProfile(artist));
    } catch {
        return res.status(400).json({ error: 'No pudimos guardar tu perfil.' });
    }
});

app.post('/api/artistas/me/trabajos', artistProfileLimiter, requireAccount, requireDatabase, requireArtist, readArtistImage, async (req, res) => {
    try {
        const { title, description = '', style = '', price = '' } = req.body || {};
        const cleanTitle = typeof title === 'string' ? title.trim() : '';
        const cleanDescription = typeof description === 'string' ? description.trim() : '';
        const cleanStyle = typeof style === 'string' ? style.trim() : '';
        const numericPrice = price === '' || price === null ? null : Number(price);
        if (!cleanTitle || cleanTitle.length > 100 || cleanDescription.length > 500 || cleanStyle.length > 80 || !req.file) {
            return res.status(400).json({ error: 'Completa el título y selecciona una foto JPG, PNG o WebP.' });
        }
        if (numericPrice !== null && (!Number.isFinite(numericPrice) || numericPrice < 0 || numericPrice > 1000000)) {
            return res.status(400).json({ error: 'El precio debe ser un número positivo menor a RD$1,000,000.' });
        }
        const artist = await Client.findOne({ _id: req.account.id, role: 'tatuador', artistApproved: true });
        if (!artist) return res.status(404).json({ error: 'No encontramos tu perfil autorizado.' });
        if (artist.portfolio.length >= 12) return res.status(409).json({ error: 'El perfil admite hasta 12 trabajos. Elimina uno antes de agregar otro.' });
        artist.portfolio.push({ title: cleanTitle, description: cleanDescription, style: cleanStyle, price: numericPrice, image: req.file.buffer, imageContentType: req.file.mimetype, hasImage: true, verificationStatus: 'Pendiente' });
        await artist.save();
        return res.status(201).json({ portfolio: publicArtistProfile(artist).portfolio });
    } catch {
        return res.status(400).json({ error: 'No pudimos agregar este trabajo.' });
    }
});

app.delete('/api/artistas/me/trabajos/:workId', artistProfileLimiter, requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const artist = await Client.findOne({ _id: req.account.id, role: 'tatuador', artistApproved: true });
        if (!artist) return res.status(404).json({ error: 'No encontramos tu perfil autorizado.' });
        const work = artist.portfolio.id(req.params.workId);
        if (!work) return res.status(404).json({ error: 'No encontramos ese trabajo.' });
        work.deleteOne();
        await artist.save();
        return res.json({ portfolio: publicArtistProfile(artist).portfolio });
    } catch {
        return res.status(400).json({ error: 'No pudimos quitar ese trabajo.' });
    }
});

app.get('/api/artistas/me/trabajos/:workId/foto', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.workId)) return res.status(404).end();
    try {
        const artist = await Client.findById(req.account.id).select('+portfolio.image portfolio.imageContentType portfolio.hasImage');
        const work = artist?.portfolio.id(req.params.workId);
        if (!work?.hasImage || !work.image) return res.status(404).end();
        res.set('Cache-Control', 'private, no-store');
        res.type(work.imageContentType || 'image/jpeg');
        return res.send(work.image);
    } catch { return res.status(404).end(); }
});

// Solo las cuentas de tatuador autorizadas se muestran para asignar una cita.
app.get('/api/artistas', requireDatabase, async (req, res) => {
    try {
        const artists = await Client.find({ role: 'tatuador', artistApproved: true })
            .select('name style bio profileImageUrl hasProfileImage portfolio._id portfolio.title portfolio.description portfolio.style portfolio.price portfolio.imageUrl portfolio.hasImage portfolio.verificationStatus')
            .sort({ name: 1 });
        return res.json(artists.map(artist => publicArtistProfile(artist, true)));
    } catch {
        return res.status(500).json({ error: 'No pudimos cargar los artistas disponibles.' });
    }
});

// Solo correos configurados por el estudio pueden aprobar trabajos para el portafolio público.
app.get('/api/estudio/portafolio-pendiente', requireAccount, requireDatabase, requireStudioAdmin, async (req, res) => {
    try {
        const artists = await Client.find({ role: 'tatuador', artistApproved: true, $or: [{ 'portfolio.verificationStatus': 'Pendiente' }, { 'portfolio.verificationStatus': { $exists: false } }] })
            .select('name portfolio._id portfolio.title portfolio.description portfolio.style portfolio.price portfolio.hasImage portfolio.verificationStatus')
            .sort({ name: 1 });
        const pending = artists.flatMap(artist => (artist.portfolio || [])
            .filter(work => work.verificationStatus === 'Pendiente' || !work.verificationStatus)
            .map(work => ({ artistId: artist._id, artistName: artist.name, ...work.toObject() })));
        return res.json(pending);
    } catch { return res.status(500).json({ error: 'No pudimos cargar el portafolio pendiente.' }); }
});

app.get('/api/estudio/portafolio/:artistId/:workId/foto', requireAccount, requireDatabase, requireStudioAdmin, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.artistId) || !mongoose.isValidObjectId(req.params.workId)) return res.status(404).end();
    try {
        const artist = await Client.findOne({ _id: req.params.artistId, role: 'tatuador', artistApproved: true })
            .select('+portfolio.image portfolio.imageContentType portfolio.hasImage portfolio.verificationStatus');
        const work = artist?.portfolio.id(req.params.workId);
        if (!work?.hasImage || (work.verificationStatus && work.verificationStatus !== 'Pendiente') || !work.image) return res.status(404).end();
        res.set('Cache-Control', 'private, no-store');
        res.type(work.imageContentType || 'image/jpeg');
        return res.send(work.image);
    } catch { return res.status(404).end(); }
});

app.put('/api/estudio/portafolio/:artistId/:workId', requireAccount, requireDatabase, requireStudioAdmin, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.artistId) || !mongoose.isValidObjectId(req.params.workId)) return res.status(404).json({ error: 'No encontramos ese trabajo.' });
    const decision = req.body?.decision;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    if (!['Verificado', 'Rechazado'].includes(decision)) return res.status(400).json({ error: 'Elige verificar o rechazar este trabajo.' });
    try {
        const artist = await Client.findOne({ _id: req.params.artistId, role: 'tatuador', artistApproved: true });
        const work = artist?.portfolio.id(req.params.workId);
        if (!work) return res.status(404).json({ error: 'No encontramos ese trabajo.' });
        if (work.verificationStatus && work.verificationStatus !== 'Pendiente') return res.status(409).json({ error: 'Este trabajo ya fue revisado.' });
        work.verificationStatus = decision;
        work.verificationNote = note;
        work.verifiedAt = decision === 'Verificado' ? new Date() : null;
        work.verifiedBy = decision === 'Verificado' ? req.studioAdmin._id : null;
        await artist.save();
        return res.json({ message: decision === 'Verificado' ? 'Trabajo verificado y publicado.' : 'Trabajo rechazado; el artista puede retirarlo y enviar una versión corregida.', verificationStatus: work.verificationStatus });
    } catch { return res.status(400).json({ error: 'No pudimos revisar este trabajo.' }); }
});

// Las imágenes se sirven por separado para no incluir datos binarios en las respuestas JSON.
app.get('/api/artistas/:artistId/foto', requireDatabase, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.artistId)) return res.status(404).end();
    try {
        const artist = await Client.findOne({ _id: req.params.artistId, role: 'tatuador', artistApproved: true })
            .select('+profileImage profileImageContentType hasProfileImage');
        if (!artist?.hasProfileImage || !artist.profileImage) return res.status(404).end();
        res.set('Cache-Control', 'public, max-age=3600');
        res.type(artist.profileImageContentType || 'image/jpeg');
        return res.send(artist.profileImage);
    } catch { return res.status(404).end(); }
});

app.get('/api/artistas/:artistId/trabajos/:workId/foto', requireDatabase, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.artistId) || !mongoose.isValidObjectId(req.params.workId)) return res.status(404).end();
    try {
        const artist = await Client.findOne({ _id: req.params.artistId, role: 'tatuador', artistApproved: true })
            .select('+portfolio.image portfolio.imageContentType portfolio.hasImage');
        const work = artist?.portfolio.id(req.params.workId);
        if (!work?.hasImage || (work.verificationStatus && work.verificationStatus !== 'Verificado') || !work.image) return res.status(404).end();
        res.set('Cache-Control', 'public, max-age=3600');
        res.type(work.imageContentType || 'image/jpeg');
        return res.send(work.image);
    } catch { return res.status(404).end(); }
});

// Devuelve horas libres sin exponer datos de otras citas.
app.get('/api/disponibilidad', availabilityLimiter, requireDatabase, async (req, res) => {
    const { date, artist: artistName, durationHours: rawDuration } = req.query;
    const durationHours = parseDurationHours(rawDuration);
    if (!isBookableDate(date) || !durationHours || typeof artistName !== 'string' || !artistName.trim()) {
        return res.status(400).json({ error: 'Elige una fecha válida, un tatuador y una duración de 1 a 4 horas.' });
    }
    try {
        const artist = await Client.findOne({ name: artistName.trim(), role: 'tatuador', artistApproved: true }).select('_id');
        if (!artist) return res.status(404).json({ error: 'No encontramos ese tatuador disponible.' });
        const start = new Date(`${date}T00:00:00.000Z`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        const bookings = await Booking.find({
            artistAccount: artist._id, preferredDate: { $gte: start, $lt: end },
            status: { $in: ['Pendiente', 'Confirmada'] }, hasTimeSlot: true
        }).select('+slotKeys');
        const occupied = new Set(bookings.flatMap(booking => booking.slotKeys || []));
        return res.json({ date, durationHours, slots: availableStartTimes(String(artist._id), date, durationHours, occupied) });
    } catch (error) {
        console.error('Error al consultar disponibilidad:', error);
        return res.status(500).json({ error: 'No pudimos consultar los horarios. Inténtalo de nuevo.' });
    }
});

// Formulario público accesible desde el QR del estudio.
app.post('/api/clientes', publicClientLimiter, requireDatabase, async (req, res) => {
    try {
        const { name, phone, email = '', style = '', artist = '', consent } = req.body || {};
        if (typeof name !== 'string' || !name.trim() || typeof phone !== 'string' || !phone.trim()) {
            return res.status(400).json({ error: 'El nombre y el teléfono son obligatorios.' });
        }
        if (consent !== true) return res.status(400).json({ error: 'Se requiere autorización para guardar los datos de contacto.' });
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'El correo electrónico no parece válido.' });
        }
        const client = await Client.create({ name: name.trim(), phone: phone.trim(), email: email.trim().toLowerCase(), style, artist, consent });
        return res.status(201).json({ message: 'Registro recibido correctamente.', id: client.id });
    } catch (error) {
        console.error('Error al guardar un cliente:', error);
        return res.status(400).json({ error: 'No pudimos guardar tu registro.' });
    }
});

// El cliente autenticado consulta únicamente sus propias solicitudes.
app.get('/api/mis-citas', requireAccount, requireDatabase, async (req, res) => {
    if (req.account.role !== 'cliente') return res.status(403).json({ error: 'Esta sección es solo para cuentas de cliente.' });
    try {
        const bookings = await Booking.find({ clientAccount: req.account.id }).sort({ createdAt: -1 }).select('name style size idea preferredDate preferredTime durationHours depositAmount depositStatus depositMethod status createdAt rescheduleStatus proposedDate proposedTime proposedDurationHours rescheduleNote');
        return res.json(bookings);
    } catch {
        return res.status(500).json({ error: 'No pudimos cargar tus citas.' });
    }
});

app.put('/api/mis-citas/:id/aceptar-horario', requireAccount, requireDatabase, async (req, res) => {
    if (req.account.role !== 'cliente') return res.status(403).json({ error: 'Solo el cliente puede responder a la propuesta.' });
    try {
        const booking = await Booking.findOne({ _id: req.params.id, clientAccount: req.account.id, rescheduleStatus: 'Pendiente' })
            .select('+proposedSlotKeys +slotKeys');
        if (!booking || !['Pendiente', 'Confirmada'].includes(booking.status)) return res.status(404).json({ error: 'No encontramos una propuesta activa para esta cita.' });
        const dateKey = booking.proposedDate?.toISOString().slice(0, 10);
        const keys = booking.proposedSlotKeys || [];
        if (!dateKey || !booking.artistAccount || !keys.length) return res.status(409).json({ error: 'La propuesta no tiene un horario reservable. Contacta al estudio.' });
        const start = new Date(`${dateKey}T00:00:00.000Z`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        const conflict = await Booking.exists({
            _id: { $ne: booking._id }, artistAccount: booking.artistAccount,
            preferredDate: { $gte: start, $lt: end }, status: { $in: ['Pendiente', 'Confirmada'] },
            hasTimeSlot: true, slotKeys: { $in: keys }
        });
        if (conflict) return res.status(409).json({ error: 'Ese horario ya no está disponible. Rechaza la propuesta para pedir otra.' });
        const updated = await Booking.findOneAndUpdate(
            { _id: booking._id, clientAccount: req.account.id, status: booking.status, rescheduleStatus: 'Pendiente' },
            { $set: { preferredDate: booking.proposedDate, preferredTime: booking.proposedTime, durationHours: booking.proposedDurationHours, hasTimeSlot: true, slotKeys: keys, rescheduleStatus: 'Aceptada' }, $unset: { proposedDate: 1, proposedTime: 1, proposedDurationHours: 1, proposedSlotKeys: 1, rescheduleNote: 1 } },
            { new: true, runValidators: true }
        );
        if (!updated) return res.status(409).json({ error: 'La cita cambió mientras respondías. Actualiza tus citas e inténtalo de nuevo.' });
        void sendBookingNotifications(updated, 'rescheduleAccepted');
        return res.json({ message: 'Aceptaste el nuevo horario.', booking: updated });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ error: 'Ese horario acaba de ocuparse. Contacta al estudio para elegir otro.' });
        return res.status(400).json({ error: 'No pudimos aceptar el nuevo horario.' });
    }
});

app.put('/api/mis-citas/:id/rechazar-horario', requireAccount, requireDatabase, async (req, res) => {
    if (req.account.role !== 'cliente') return res.status(403).json({ error: 'Solo el cliente puede responder a la propuesta.' });
    try {
        const booking = await Booking.findOneAndUpdate(
            { _id: req.params.id, clientAccount: req.account.id, status: { $in: ['Pendiente', 'Confirmada'] }, rescheduleStatus: 'Pendiente' },
            { $set: { rescheduleStatus: 'Rechazada' }, $unset: { proposedDate: 1, proposedTime: 1, proposedDurationHours: 1, proposedSlotKeys: 1, rescheduleNote: 1 } },
            { new: true }
        );
        if (!booking) return res.status(404).json({ error: 'No encontramos una propuesta activa para esta cita.' });
        return res.json({ message: 'Rechazaste el nuevo horario. El horario original sigue vigente; contacta al estudio para coordinar otro.' });
    } catch { return res.status(400).json({ error: 'No pudimos rechazar la propuesta.' }); }
});

app.put('/api/mis-citas/:id/cancelar', requireAccount, requireDatabase, async (req, res) => {
    if (req.account.role !== 'cliente') return res.status(403).json({ error: 'Solo el cliente puede cancelar su solicitud.' });
    try {
        const cita = await Booking.findOneAndUpdate(
            { _id: req.params.id, clientAccount: req.account.id, status: { $in: ['Pendiente', 'Confirmada'] } },
            { $set: { status: 'Cancelada', hasTimeSlot: false, slotKeys: [] } },
            { new: true, runValidators: true }
        );
        if (!cita) return res.status(404).json({ error: 'No encontramos una cita activa que puedas cancelar.' });
        void sendBookingNotifications(cita, 'cancelled');
        return res.json({ message: 'La solicitud de cita fue cancelada.', status: cita.status });
    } catch {
        return res.status(400).json({ error: 'No pudimos cancelar la solicitud. Actualiza la lista e inténtalo de nuevo.' });
    }
});

// Cada tatuador puede registrar y consultar únicamente sus propios clientes.
app.get('/api/mis-clientes', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const clients = await Client.find({ registeredBy: req.account.id, role: 'cliente' })
            .sort({ createdAt: -1 }).select('name phone email style createdAt');
        return res.json(clients);
    } catch {
        return res.status(500).json({ error: 'No pudimos cargar tus clientes.' });
    }
});

app.post('/api/mis-clientes', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const { name, phone, email = '', style = '', consent } = req.body || {};
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (typeof name !== 'string' || !name.trim() || typeof phone !== 'string' || !phone.trim()) {
            return res.status(400).json({ error: 'El nombre y teléfono del cliente son obligatorios.' });
        }
        if (normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            return res.status(400).json({ error: 'Escribe un correo válido.' });
        }
        if (consent !== true) return res.status(400).json({ error: 'Confirma que el cliente autorizó guardar sus datos.' });
        const client = await Client.create({
            name: name.trim(), phone: phone.trim(), email: normalizedEmail,
            style: typeof style === 'string' ? style.trim().slice(0, 80) : '',
            artist: req.account.name || '', registeredBy: req.account.id, role: 'cliente', consent: true
        });
        return res.status(201).json({ client: { id: client.id, name: client.name, phone: client.phone, email: client.email, style: client.style, createdAt: client.createdAt } });
    } catch (error) {
        console.error('Error al guardar el cliente del tatuador:', error);
        return res.status(500).json({ error: 'No pudimos guardar el cliente.' });
    }
});

// Citas: los clientes crean solicitudes; solo un tatuador puede revisar o administrar.
app.post('/api/citas', requireAccount, requireDatabase, requireClient, bookingCreationLimiter, readBookingImage, async (req, res) => {
    try {
        const depositAcknowledged = req.body?.depositAcknowledged === 'true' || req.body?.depositAcknowledged === 'on';
        if (!depositAcknowledged) return res.status(400).json({ error: 'Confirma que conoces el anticipo de RD$1,500 para solicitar la reserva.' });
        const noShowPolicyAcknowledged = req.body?.noShowPolicyAcknowledged === 'true' || req.body?.noShowPolicyAcknowledged === 'on';
        if (!noShowPolicyAcknowledged) return res.status(400).json({ error: 'Lee y acepta la política de inasistencia antes de enviar la solicitud.' });
        const allowedDepositMethods = ['Banco Popular', 'Banreservas', 'PayPal'];
        const depositMethod = typeof req.body?.depositMethod === 'string' ? req.body.depositMethod.trim() : '';
        if (!allowedDepositMethods.includes(depositMethod)) return res.status(400).json({ error: 'Selecciona Banco Popular, Banreservas o PayPal como método para coordinar el anticipo.' });
        const artistName = typeof req.body?.artist === 'string' ? req.body.artist.trim() : '';
        const preferredTime = typeof req.body?.preferredTime === 'string' ? req.body.preferredTime.trim() : '';
        const durationHours = parseDurationHours(req.body?.durationHours);
        const dateKey = typeof req.body?.preferredDate === 'string' ? req.body.preferredDate : '';
        if (dateKey && !isBookableDate(dateKey)) return res.status(400).json({ error: 'Elige una fecha futura o de hoy, de lunes a sábado.' });
        let artistAccount = null;
        if (artistName) {
            const artist = await Client.findOne({ name: artistName, role: 'tatuador', artistApproved: true }).select('_id');
            if (!artist) return res.status(409).json({ error: 'Ese artista todavía no está autorizado para recibir citas. Elige “Recomiéndame alguien” o contacta al estudio.' });
            artistAccount = artist._id;
        }
        let slotKeys = [];
        if (preferredTime) {
            if (!artistAccount || !isBookableDate(dateKey) || !durationHours) {
                return res.status(400).json({ error: 'Para reservar una hora debes elegir fecha, tatuador y duración (1 a 4 horas).' });
            }
            slotKeys = slotKeysFor(String(artistAccount), dateKey, preferredTime, durationHours);
            if (!slotKeys) return res.status(400).json({ error: 'Ese horario queda fuera de la jornada (lunes a sábado, 8:00 a. m. a 9:00 p. m.) o no deja el descanso de 30 minutos.' });
            const start = new Date(`${dateKey}T00:00:00.000Z`);
            const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
            const conflict = await Booking.exists({
                artistAccount, preferredDate: { $gte: start, $lt: end },
                status: { $in: ['Pendiente', 'Confirmada'] }, hasTimeSlot: true,
                slotKeys: { $in: slotKeys }
            });
            if (conflict) return res.status(409).json({ error: 'Ese horario acaba de ocuparse. Elige otra hora disponible.' });
        } else if (req.body?.durationHours && !durationHours) {
            return res.status(400).json({ error: 'La duración debe ser de 1 a 4 horas.' });
        }
        const nuevaCita = new Booking({
            name: req.body.name,
            contact: req.body.contact,
            style: req.body.style,
            size: req.body.size,
            idea: req.body.idea,
            preferredDate: dateKey && isBookableDate(dateKey) ? new Date(`${dateKey}T00:00:00.000Z`) : null,
            preferredTime,
            durationHours,
            hasTimeSlot: Boolean(preferredTime),
            ...(preferredTime ? { slotKeys } : {}),
            artistName,
            artistAccount,
            clientAccount: req.account.id,
            depositAmount: 1500,
            depositStatus: 'Pendiente',
            depositMethod,
            depositAcknowledged: true,
            noShowPolicyAcknowledged: true,
            whatsappOptIn: req.body?.whatsappOptIn === 'true' || req.body?.whatsappOptIn === 'on',
            ...(req.file ? { ideaImage: req.file.buffer, ideaImageContentType: req.file.mimetype, hasIdeaImage: true } : {}),
            status: 'Pendiente'
        });
        const citaGuardada = await nuevaCita.save();
        void sendBookingNotifications(citaGuardada, 'received');
        return res.status(201).json({ mensaje: 'Cita guardada con éxito', cita: citaGuardada });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ error: 'Ese horario acaba de ocuparse. Elige otra hora disponible.' });
        if (error.name === 'ValidationError') return res.status(400).json({ error: 'Revisa la fecha y los datos de la cita.' });
        return res.status(400).json({ error: 'Error al guardar la cita', detalles: error.message });
    }
});

app.get('/api/citas', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const citas = await Booking.find({ $or: [{ artistAccount: req.account.id }, { artistAccount: null }] }).select('-ideaImage').sort({ createdAt: -1 });
        return res.json(citas);
    } catch {
        return res.status(500).json({ error: 'Error al obtener las citas' });
    }
});

app.put('/api/citas/:id/proponer-horario', appointmentChangeLimiter, requireAccount, requireDatabase, requireArtist, async (req, res) => {
    const dateKey = typeof req.body?.date === 'string' ? req.body.date : '';
    const time = typeof req.body?.time === 'string' ? req.body.time : '';
    const durationHours = parseDurationHours(req.body?.durationHours);
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    if (!isBookableDate(dateKey) || !durationHours) return res.status(400).json({ error: 'Elige una fecha válida y una duración de 1 a 4 horas.' });
    const proposedSlotKeys = slotKeysFor(String(req.account.id), dateKey, time, durationHours);
    if (!proposedSlotKeys) return res.status(400).json({ error: 'Ese horario queda fuera del horario del estudio o no incluye los 30 minutos de descanso.' });
    try {
        const current = await Booking.findOne({ _id: req.params.id, $or: [{ artistAccount: req.account.id }, { artistAccount: null }] })
            .select('status artistAccount rescheduleStatus');
        if (!current || !['Pendiente', 'Confirmada'].includes(current.status)) return res.status(404).json({ error: 'No encontramos una cita activa para cambiar.' });
        if (current.rescheduleStatus === 'Pendiente') return res.status(409).json({ error: 'El cliente todavía debe responder a la propuesta de horario anterior.' });
        const start = new Date(`${dateKey}T00:00:00.000Z`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        const conflict = await Booking.exists({
            _id: { $ne: current._id }, artistAccount: req.account.id,
            preferredDate: { $gte: start, $lt: end }, status: { $in: ['Pendiente', 'Confirmada'] },
            hasTimeSlot: true, slotKeys: { $in: proposedSlotKeys }
        });
        if (conflict) return res.status(409).json({ error: 'Ese horario ya está ocupado. Elige otro.' });
        const updated = await Booking.findOneAndUpdate(
            { _id: current._id, status: current.status, rescheduleStatus: { $ne: 'Pendiente' }, $or: [{ artistAccount: req.account.id }, { artistAccount: null }] },
            { $set: { artistAccount: req.account.id, artistName: req.artist.name, proposedDate: start, proposedTime: time, proposedDurationHours: durationHours, proposedSlotKeys, rescheduleStatus: 'Pendiente', rescheduleNote: note } },
            { new: true, runValidators: true }
        );
        if (!updated) return res.status(409).json({ error: 'La cita cambió mientras preparabas la propuesta. Actualiza la lista.' });
        void sendBookingNotifications(updated, 'reschedule');
        return res.json({ message: 'Propuesta enviada al cliente.', rescheduleStatus: updated.rescheduleStatus });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ error: 'Ese horario acaba de ocuparse. Elige otro.' });
        return res.status(400).json({ error: 'No pudimos proponer el horario.' });
    }
});

app.get('/api/citas/:id/idea-image', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const cita = await Booking.findOne({ _id: req.params.id, $or: [{ artistAccount: req.account.id }, { artistAccount: null }] })
            .select('+ideaImage ideaImageContentType hasIdeaImage');
        if (!cita || !cita.hasIdeaImage || !cita.ideaImage) return res.status(404).json({ error: 'Esta cita no tiene una foto disponible.' });
        res.set('Content-Type', cita.ideaImageContentType);
        res.set('Content-Disposition', 'inline; filename="referencia-tatuaje"');
        res.set('Cache-Control', 'private, no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        return res.send(cita.ideaImage);
    } catch {
        return res.status(400).json({ error: 'No pudimos abrir la foto de referencia.' });
    }
});

app.put('/api/citas/:id/anticipo', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const cita = await Booking.findOne({
            _id: req.params.id,
            $or: [{ artistAccount: req.account.id }, { artistAccount: null }],
            status: { $in: ['Pendiente', 'Confirmada'] },
            depositAmount: { $gt: 0 },
            depositStatus: 'Pendiente'
        });
        if (!cita) return res.status(404).json({ error: 'No encontramos una cita activa con anticipo pendiente.' });
        cita.depositStatus = 'Pagado';
        cita.depositPaidAt = new Date();
        cita.depositReceivedBy = req.account.id;
        await cita.save();
        void sendBookingNotifications(cita, 'deposit');
        return res.json({ message: 'Anticipo registrado como recibido.', depositStatus: cita.depositStatus });
    } catch {
        return res.status(400).json({ error: 'No pudimos registrar el anticipo.' });
    }
});

app.put('/api/citas/:id', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const allowedStatuses = ['Confirmada', 'Completada', 'Cancelada'];
        if (!allowedStatuses.includes(req.body.status)) return res.status(400).json({ error: 'El estado solicitado no es válido.' });
        const citaActual = await Booking.findOne({
            _id: req.params.id, $or: [{ artistAccount: req.account.id }, { artistAccount: null }]
        }).select('status depositAmount depositStatus');
        if (!citaActual) return res.status(404).json({ error: 'No encontramos esa cita.' });
        if (req.body.status === 'Confirmada' && citaActual.status !== 'Pendiente') {
            return res.status(409).json({ error: 'Solo puedes confirmar una cita pendiente.' });
        }
        if (req.body.status === 'Cancelada' && !['Pendiente', 'Confirmada'].includes(citaActual.status)) {
            return res.status(409).json({ error: 'Solo puedes cancelar una cita pendiente o confirmada.' });
        }
        if (req.body.status === 'Completada' && citaActual.status !== 'Confirmada') {
            return res.status(409).json({ error: 'Solo puedes completar una cita que ya esté confirmada.' });
        }
        if (req.body.status !== 'Cancelada' && citaActual.depositAmount > 0 && citaActual.depositStatus !== 'Pagado') {
            return res.status(409).json({ error: 'Registra primero que recibiste el anticipo de RD$1,500.' });
        }
        const cita = await Booking.findOneAndUpdate(
            {
                _id: req.params.id,
                status: citaActual.status,
                $or: [{ artistAccount: req.account.id }, { artistAccount: null }]
            },
            { $set: {
                status: req.body.status,
                artistAccount: req.account.id,
                ...(req.body.status === 'Cancelada' || req.body.status === 'Completada' ? { hasTimeSlot: false, slotKeys: [] } : {})
            } },
            { new: true, runValidators: true }
        );
        if (!cita) return res.status(409).json({ error: 'La cita fue actualizada por otra persona. Actualiza la lista antes de intentarlo de nuevo.' });
        if (req.body.status === 'Confirmada') void sendBookingNotifications(cita, 'confirmed');
        if (req.body.status === 'Cancelada') void sendBookingNotifications(cita, 'cancelled');
        if (req.body.status === 'Completada') void sendBookingNotifications(cita, 'completed');
        return res.json(cita);
    } catch {
        return res.status(400).json({ error: 'Error al actualizar la cita' });
    }
});

app.delete('/api/citas/:id', requireAccount, requireDatabase, requireArtist, async (req, res) => {
    try {
        const cita = await Booking.findOneAndDelete({ _id: req.params.id, artistAccount: req.account.id });
        if (!cita) return res.status(404).json({ error: 'No encontramos esa cita.' });
        return res.json({ mensaje: 'Cita eliminada correctamente' });
    } catch {
        return res.status(400).json({ error: 'Error al eliminar la cita' });
    }
});

const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
if (!mongoUri) console.error('❌ Falta MONGO_URI o MONGODB_URI en el archivo .env del proyecto.');
if (IS_PRODUCTION && !mongoUri) throw new Error('Configura MONGO_URI antes de iniciar el servidor en producción.');
async function startServer() {
    if (mongoUri) {
        try {
            await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 6000 });
            await Booking.init(); // crea también el índice único que evita reservas simultáneas.
            console.log('✅ Conectado a MongoDB - Tattoo Studio');
        } catch (error) {
            console.error('❌ Error de conexión o de índices:', error);
            if (IS_PRODUCTION || mongoose.connection.readyState === 1) {
                process.exit(1);
                return;
            }
        }
    }
    app.listen(PORT, () => console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`));
}

startServer();

import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { get, now, run } from '../db.ts';
import { reportIds } from '../team.ts';
import { COOKIE, DUMMY_HASH, hashPassword, issueToken, requireAuth, requireSession, validatePassword, verifyPassword } from '../auth.ts';
import { createApiKey, listApiKeys, revealApiKey, revokeAllApiKeys, revokeApiKey } from '../api-keys.ts';
import { audit } from '../audit.ts';
import { HttpError, userPermissions, visibleSubsystems } from '../permissions.ts';
import { AVATAR_DIR, MAX_AVATAR_BYTES, avatarExtension, avatarMime, avatarUrl, safeAvatarName } from '../avatar.ts';

const r = Router();
const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_AVATAR_BYTES, files: 1 } });

// Chống dò mật khẩu (BẬT mặc định; chỉ tắt khi đặt LOGIN_LOCKOUT=off trong .env):
// sai mật khẩu 5 lần liên tiếp (5 mật khẩu sai khác nhau) → khóa hẳn tài khoản, quản trị viên mở khóa; mỗi địa chỉ IP tối đa 30 lần sai trong 15 phút
const LOCKOUT = process.env.LOGIN_LOCKOUT !== 'off';
const WINDOW = 15 * 60_000;
export const MAX_FAILED_LOGINS = 5;
const IP_LIMIT = 30;
const failures = new Map<string, { count: number; until: number }>();

const blocked = (key: string, limit: number) => {
  const f = failures.get(key);
  return !!f && f.until > Date.now() && f.count >= limit;
};
const fail = (key: string) => {
  const f = failures.get(key);
  const cur = f && f.until > Date.now() ? f : { count: 0, until: 0 };
  failures.set(key, { count: cur.count + 1, until: Date.now() + WINDOW });
};
// Mật khẩu sai gần nhất của từng tài khoản (chỉ giữ dấu băm trong bộ nhớ, kèm muối ngẫu nhiên mỗi lần chạy): gửi lại đúng mật khẩu sai đó
// (bấm Enter giữ lâu / bấm Đăng nhập nhiều lần — nhật ký có lần sai cách nhau 13ms) không tính thêm một lần sai
const SALT = crypto.randomBytes(16);
const lastWrong = new Map<number, { digest: string; until: number }>();
const digestOf = (password: string) => crypto.createHmac('sha256', SALT).update(password).digest('hex');
const repeatedWrong = (userId: number, password: string) => {
  const w = lastWrong.get(userId);
  const digest = digestOf(password);
  const same = !!w && w.until > Date.now() && w.digest === digest;
  lastWrong.set(userId, { digest, until: Date.now() + WINDOW });
  return same;
};
setInterval(() => {
  for (const [k, f] of failures) if (f.until <= Date.now()) failures.delete(k);
  for (const [k, w] of lastWrong) if (w.until <= Date.now()) lastWrong.delete(k);
}, WINDOW).unref();

r.post('/login', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const ipKey = `ip:${req.ip}`;
  if (LOCKOUT && blocked(ipKey, IP_LIMIT)) {
    audit(req, 'login_blocked', { userId: null, username, detail: 'Bị chặn do sai mật khẩu quá nhiều lần' });
    throw new HttpError(429, 'Đăng nhập sai quá nhiều lần, vui lòng thử lại sau 15 phút');
  }
  const user = get('SELECT * FROM users WHERE username = ?', username);
  const okPw = verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !okPw) {
    const repeat = !!user && repeatedWrong(user.id, password);
    if (!repeat) fail(ipKey);
    audit(req, 'login_failed', { userId: user?.id ?? null, username,
      detail: !user ? 'Tên đăng nhập không tồn tại' : repeat ? 'Sai mật khẩu (lặp lại mật khẩu sai vừa thử, không tính thêm)' : 'Sai mật khẩu' });
    if (LOCKOUT && user?.is_active) {
      const { n } = repeat ? get<{ n: number }>('SELECT failed_logins AS n FROM users WHERE id = ?', user.id)!
        : get<{ n: number }>('UPDATE users SET failed_logins = failed_logins + 1 WHERE id = ? RETURNING failed_logins AS n', user.id)!;
      if (n >= MAX_FAILED_LOGINS) {
        run('UPDATE users SET is_active = 0, password_locked = 1, token_version = token_version + 1 WHERE id = ?', user.id);
        audit(req, 'account_locked', { userId: user.id, username, target: username, detail: `Sai mật khẩu ${MAX_FAILED_LOGINS} lần liên tiếp` });
        throw new HttpError(403, `Tài khoản đã bị khóa do nhập sai mật khẩu ${MAX_FAILED_LOGINS} lần, vui lòng liên hệ quản trị viên để mở khóa`);
      }
      // Báo số lần thử còn lại để người dùng dừng lại hỏi quản trị trước khi bị khóa
      throw new HttpError(401, `Sai tên đăng nhập hoặc mật khẩu. Còn ${MAX_FAILED_LOGINS - n} lần thử trước khi tài khoản bị khóa`);
    }
    throw new HttpError(401, 'Sai tên đăng nhập hoặc mật khẩu');
  }
  if (!user.is_active) {
    audit(req, 'login_failed', { userId: user.id, username, detail: 'Tài khoản đã bị khóa' });
    throw new HttpError(403, 'Tài khoản đã bị khóa, vui lòng liên hệ quản trị viên');
  }
  run('UPDATE users SET last_login_at = ?, failed_logins = 0 WHERE id = ?', now(), user.id);
  lastWrong.delete(user.id);
  issueToken(res, user.id);
  audit(req, 'login', { userId: user.id, username: user.username, detail: user.is_admin ? 'Quản trị hệ thống' : null });
  res.json({ ok: true });
});

r.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

r.get('/me', requireAuth, (req, res) => {
  const extra = get<{ preferences: string; phone: string | null; job_title: string | null; created_at: string; last_login_at: string | null; role_name: string | null; role_permissions: string | null; avatar: string | null }>(
    `SELECT u.preferences, u.phone, u.job_title, u.created_at, u.last_login_at, u.avatar, r.name AS role_name, r.permissions AS role_permissions
     FROM users u LEFT JOIN roles r ON r.id = u.default_role_id WHERE u.id = ?`, req.user.id)!;
  let preferences = {};
  try { preferences = JSON.parse(extra.preferences || '{}'); } catch { /* giữ mặc định */ }
  const { role_permissions: _rp, avatar, ...info } = extra;
  // Quyền thực tế của tài khoản (nhóm + quyền riêng) — giao diện dùng để ẩn/hiện chức năng; subsystems = các phân hệ thấy được
  // (có ô Xem của module nào trong phân hệ); project_module = thấy phân hệ Dự án (giữ cho bản giao diện cũ)
  const perms = userPermissions(req.user);
  const subsystems = visibleSubsystems(perms);
  // has_reports = đang là quản lý trực tiếp của ít nhất một người (hiện danh sách Việc của nhân viên)
  res.json({ ...req.user, ...info, avatar_url: avatarUrl(avatar), preferences, permissions: [...perms], subsystems, has_reports: reportIds(req.user.id).length > 0, project_module: subsystems.includes('project') });
});

r.get('/avatars/:filename', requireAuth, (req, res) => {
  const filename = String(req.params.filename);
  if (!safeAvatarName(filename)) throw new HttpError(404, 'Không tìm thấy ảnh đại diện');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(path.join(AVATAR_DIR, filename));
});

r.post('/avatar', requireAuth, avatarUpload.single('avatar'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Vui lòng chọn ảnh đại diện');
  const detected = avatarMime(req.file.buffer);
  if (!detected || detected !== req.file.mimetype) throw new HttpError(400, 'Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP hợp lệ');
  const stored = `${crypto.randomUUID()}.${avatarExtension(detected)}`;
  const target = path.join(AVATAR_DIR, stored);
  const old = get<{ avatar: string | null }>('SELECT avatar FROM users WHERE id = ?', req.user.id)?.avatar ?? null;
  await fs.writeFile(target, req.file.buffer, { flag: 'wx' });
  try { run('UPDATE users SET avatar = ? WHERE id = ?', stored, req.user.id); }
  catch (e) { await fs.unlink(target).catch(() => undefined); throw e; }
  if (old && safeAvatarName(old)) await fs.unlink(path.join(AVATAR_DIR, old)).catch((e) => console.warn('Không xóa được avatar cũ', e));
  res.status(201).json({ avatar_url: avatarUrl(stored) });
});

r.delete('/avatar', requireAuth, async (req, res) => {
  const old = get<{ avatar: string | null }>('SELECT avatar FROM users WHERE id = ?', req.user.id)?.avatar ?? null;
  run('UPDATE users SET avatar = NULL WHERE id = ?', req.user.id);
  if (old && safeAvatarName(old)) await fs.unlink(path.join(AVATAR_DIR, old)).catch((e) => console.warn('Không xóa được avatar cũ', e));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Cài đặt tài khoản cá nhân
// ---------------------------------------------------------------------------
const THEMES = ['light', 'dark', 'system'];
const NOTIFY_TYPES = ['mention', 'assigned', 'comment', 'status', 'flag'];

/** Giao diện và loại thông báo muốn nhận. Chỉ ghi các khóa hợp lệ. */
r.put('/preferences', requireAuth, (req, res) => {
  const cur = JSON.parse(get<{ p: string }>('SELECT preferences p FROM users WHERE id = ?', req.user.id)!.p || '{}');
  const b = req.body || {};
  if (b.theme !== undefined) {
    if (!THEMES.includes(b.theme)) throw new HttpError(400, 'Giao diện không hợp lệ');
    cur.theme = b.theme;
  }
  if (b.notify !== undefined) {
    cur.notify = { ...(cur.notify || {}) };
    for (const t of NOTIFY_TYPES) if (typeof b.notify?.[t] === 'boolean') cur.notify[t] = b.notify[t];
  }
  // Hướng dẫn sử dụng: đã xem tour lần đầu; mục "Có gì mới" mới nhất đã đọc
  if (typeof b.tour_done === 'boolean') cur.tour_done = b.tour_done;
  if (b.help_seen !== undefined) cur.help_seen = String(b.help_seen ?? '').slice(0, 60);
  run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify(cur), req.user.id);
  res.json({ ok: true, preferences: cur });
});

/** Đăng xuất khỏi mọi thiết bị khác (thu hồi mọi phiên cũ, giữ phiên hiện tại). */
r.post('/logout-others', requireAuth, requireSession, (req, res) => {
  run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', req.user.id);
  audit(req, 'logout_others');
  issueToken(res, req.user.id);
  res.json({ ok: true });
});

r.post('/change-password', requireAuth, requireSession, (req, res) => {
  const user = get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(String(req.body?.current_password || ''), user.password_hash)) {
    throw new HttpError(400, 'Mật khẩu hiện tại không đúng');
  }
  const next = validatePassword(req.body?.new_password, req.user.username);
  if (next === req.body?.current_password) throw new HttpError(400, 'Mật khẩu mới phải khác mật khẩu hiện tại');
  run('UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE id = ?', hashPassword(next), req.user.id);
  // Lộ mật khẩu thì key tạo bằng mật khẩu đó cũng không còn an toàn
  revokeAllApiKeys(req.user.id);
  audit(req, 'password_changed');
  issueToken(res, req.user.id);
  res.json({ ok: true });
});

r.patch('/profile', requireAuth, (req, res) => {
  const full_name = String(req.body?.full_name || '').trim();
  if (!full_name) throw new HttpError(400, 'Họ tên không được để trống');
  const email = String(req.body?.email || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email không hợp lệ');
  const phone = String(req.body?.phone || '').trim();
  if (phone && !/^[0-9+().\s-]{8,20}$/.test(phone)) throw new HttpError(400, 'Số điện thoại không hợp lệ');
  run('UPDATE users SET full_name = ?, email = ?, phone = ?, job_title = ? WHERE id = ?',
    full_name.slice(0, 100), email || null, phone || null, String(req.body?.job_title || '').trim().slice(0, 100) || null, req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// API key cá nhân (MCP / script) — chỉ quản lý được khi đăng nhập trên web
// ---------------------------------------------------------------------------
r.get('/api-keys', requireAuth, requireSession, (req, res) => {
  res.json(listApiKeys(req.user.id));
});

r.post('/api-keys', requireAuth, requireSession, (req, res) => {
  const created = createApiKey(req.user.id, req.body?.name, req.body?.expires_days);
  audit(req, 'api_key_created', { target: created.name, detail: created.expires_at ? `Hết hạn ${created.expires_at.slice(0, 10)}` : 'Không hết hạn' });
  res.status(201).json(created);
});

r.get('/api-keys/:id/reveal', requireAuth, requireSession, (req, res) => {
  const k = revealApiKey(req.user.id, Number(req.params.id));
  audit(req, 'api_key_viewed', { target: k.name });
  res.json(k);
});

r.delete('/api-keys/:id', requireAuth, requireSession, (req, res) => {
  const k = revokeApiKey(req.user.id, Number(req.params.id));
  audit(req, 'api_key_revoked', { target: k.name });
  res.json({ ok: true });
});

export default r;

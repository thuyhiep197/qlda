import nodemailer from 'nodemailer';
import { all, get } from './db.ts';
import { noticeProjectId } from './notify.ts';

/**
 * Email báo được giao việc (người dùng chốt 25/12/2026: chỉ loại "được giao", chỉ gửi người dùng nội bộ của hệ thống).
 * Đi cùng thông báo trên chuông: chuông báo được giao thì gửi email, nên theo đúng quyền xem và cài đặt tắt / bật của từng người.
 * Cấu hình bằng biến môi trường (xem .env.example); chưa có SMTP_USER, SMTP_PASS thì không gửi, mọi thứ khác vẫn chạy.
 */
export interface Mail { to: string; subject: string; text: string; html: string }
type Send = (m: Mail) => Promise<unknown>;

/** Gom các lần giao liền nhau (giao hàng loạt, import) thành một email cho mỗi người */
const GATHER_MS = 20_000;
/** Lỗi tạm thời: thử lại sau 1 phút, rồi 5 phút */
const RETRY_MS = [60_000, 300_000];

let send: Send | null = null;
const waiting = new Map<number, number[]>();

/** Đặt cách gửi (test dùng hàm giả); null = tắt */
export function setMailSender(s: Send | null) { send = s; }

export function mailConfig(env: NodeJS.ProcessEnv = process.env) {
  const user = env.SMTP_USER?.trim(), raw = env.SMTP_PASS?.trim();
  if (!user || !raw) return null;
  const host = env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const port = Number(env.SMTP_PORT) || 465;
  // Google hiện mật khẩu ứng dụng thành 4 nhóm có dấu cách
  const pass = host.endsWith('gmail.com') ? raw.replace(/\s+/g, '') : raw;
  return { host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, from: env.MAIL_FROM?.trim() || `"QLDA" <${user}>` };
}

/** Gọi một lần khi khởi động máy chủ */
export function startMailer() {
  const config = mailConfig();
  if (!config) { console.log('[qlda] Email: chưa cấu hình SMTP_USER, SMTP_PASS → không gửi email'); return; }
  const { from, ...smtp } = config;
  const transport = nodemailer.createTransport({ ...smtp, pool: true, maxConnections: 1, connectionTimeout: 20_000, socketTimeout: 60_000 });
  setMailSender((m) => transport.sendMail({ from, ...m, disableFileAccess: true, disableUrlAccess: true }));
  transport.verify().then(() => console.log(`[qlda] Email: sẵn sàng, gửi từ ${smtp.auth.user}`),
    (e) => console.error(`[qlda] Email: không đăng nhập được ${smtp.host} bằng ${smtp.auth.user}: ${e?.message ?? e}`));
}

/** Báo một thông báo "được giao" vừa tạo. Gửi sau, ngoài giao dịch: không làm chậm hay hỏng thao tác giao việc */
export function queueAssignedMail(userId: number, notificationId: number) {
  if (!send) return;
  const ids = waiting.get(userId);
  if (ids) { ids.push(notificationId); return; }
  waiting.set(userId, [notificationId]);
  setTimeout(() => { void flushMail(userId); }, GATHER_MS).unref();
}

export async function flushMail(userId: number) {
  const ids = waiting.get(userId) ?? [];
  waiting.delete(userId);
  const mail = ids.length ? assignedMail(userId, ids) : null;
  if (mail) await deliver(mail);
}

async function deliver(mail: Mail, attempt = 0): Promise<void> {
  try { await send?.(mail); } catch (e: any) {
    console.error(`[qlda] Email: gửi lỗi (lần ${attempt + 1}): ${e?.message ?? e}`);
    // Bị từ chối hẳn (mã 5xx: sai địa chỉ, sai mật khẩu) thì không thử lại
    if (attempt < RETRY_MS.length && !(e?.responseCode >= 500)) setTimeout(() => { void deliver(mail, attempt + 1); }, RETRY_MS[attempt]).unref();
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
export const isEmail = (s: string | null | undefined): s is string => !!s && /^[^\s@<>(),;:"\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s);

function appUrl() {
  const base = process.env.APP_URL?.trim() || (process.env.DOMAIN?.trim() ? `https://${process.env.DOMAIN.trim()}` : '');
  return base.replace(/\/+$/, '');
}
/** Đường dẫn mở đúng phần được giao — khớp cách mở của chuông (NotificationBell) */
function pathOf(n: { issue_key: string | null; customer_id: number | null; link: string | null }) {
  if (n.issue_key) return `/browse/${n.issue_key}`;
  if (n.link?.startsWith('task:')) return `/tasks/${n.link.slice(5)}`;
  const project = noticeProjectId(n.link);
  return `/customers/${n.customer_id}${project ? `/p/${project}` : ''}${n.link?.startsWith('step:') ? `?step=${n.link.slice(5)}` : ''}`;
}

/** Nội dung email cho các thông báo ids; null = không gửi (tài khoản khóa, chưa có email, việc giao đã bị hủy cùng giao dịch) */
export function assignedMail(userId: number, ids: number[]): Mail | null {
  const user = get<{ full_name: string; email: string | null }>('SELECT full_name, email FROM users WHERE id = ? AND is_active = 1', userId);
  const to = user?.email?.trim();
  if (!isEmail(to)) return null;
  const rows = all<any>(`SELECT n.text, n.link, n.customer_id, i.key AS issue_key, a.full_name AS actor FROM notifications n
    LEFT JOIN issues i ON i.id = n.issue_id LEFT JOIN users a ON a.id = n.actor_id
    WHERE n.user_id = ? AND n.id IN (${ids.map(() => '?').join(',')}) ORDER BY n.id`, userId, ...ids);
  if (!rows.length) return null;
  const base = appUrl();
  const items = rows.map((n) => ({ title: oneLine(`${n.issue_key ? `${n.issue_key} ` : ''}${n.text ?? ''}`), actor: n.actor ?? 'Hệ thống', url: base && base + pathOf(n) }));
  const subject = items.length === 1 ? `[QLDA] Bạn được giao: ${items[0].title}` : `[QLDA] Bạn được giao ${items.length} việc`;
  const foot = 'Email tự động từ QLDA. Tắt loại thông báo này ở Cài đặt tài khoản → Thông báo.';
  return {
    to, subject,
    text: [`Chào ${user!.full_name},`, '', 'Bạn vừa được giao:', ...items.map((x) => `- ${x.title} (người giao: ${x.actor})${x.url ? `\n  ${x.url}` : ''}`), '', foot].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#172b4d"><p>Chào ${esc(user!.full_name)},</p><p>Bạn vừa được giao:</p><ul>${items.map((x) =>
      `<li style="margin-bottom:8px">${x.url ? `<a href="${esc(x.url)}"><b>${esc(x.title)}</b></a>` : `<b>${esc(x.title)}</b>`}<br><span style="color:#626f86">Người giao: ${esc(x.actor)}</span></li>`).join('')}</ul><p style="color:#626f86;font-size:12px">${foot}</p></div>`,
  };
}

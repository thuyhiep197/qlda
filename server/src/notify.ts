/**
 * Người theo dõi (watcher) và thông báo trong ứng dụng, theo cách Jira:
 *  - Tự theo dõi: người tạo, người được giao, người bình luận, người được @nhắc.
 *  - Thông báo: được @nhắc; được giao việc; issue đang theo dõi có bình luận mới hoặc đổi trạng thái.
 *  - Issue được đánh dấu quan trọng (⚑): người thực hiện và người theo dõi nhận thông báo.
 *  - Không thông báo cho chính người thực hiện thao tác.
 */
import { all, get, now, run } from './db.ts';
import { queueAssignedMail } from './mailer.ts';
import { canSeeCustomer, canSeeSalesProject, mentionableIds, visibleCustomersSql, visibleSalesProjectsSql } from './customer-access.ts';
import { inIds, managersOf, teamIds } from './team.ts';
import { activeUsersWith, hasSubsystem, userPermissions, type Permission } from './permissions.ts';

export type NotificationType = 'mention' | 'assigned' | 'comment' | 'status' | 'flag' | 'ping';

// ---------------------------------------------------------------------------
// Thông báo chỉ đến / chỉ hiện với người có quyền Xem của chức năng sinh ra thông báo
// ---------------------------------------------------------------------------
/** Link thông báo mở danh sách của phân hệ Công việc (thông báo cũ); thông báo mới mở chi tiết công việc: task:<id> */
export const TASK_SCREEN_LINK = 'work';
const isTaskLink = (link: string | null) => !!link?.startsWith('task:');
/** Mở được chi tiết công việc ở phân hệ Công việc: được giao, mình giao (của mình hoặc nhân viên trực tiếp), hoặc Xem tất cả */
const canOpenTask = (u: { id: number; is_admin: number }, t: { assignee_id: number | null; created_by: number | null }) => {
  const perms = userPermissions(u);
  if (!hasSubsystem(perms, 'task')) return false;
  return perms.has('task_screen.view_all') || teamIds(u.id).some((id) => id === t.assignee_id || id === t.created_by);
};
/**
 * Thông báo của khách hàng theo link (phần cần mở; "x:%" = bắt đầu bằng "x:") → các ô quyền Xem cần có.
 * Mục của dự án (step:<id bước>, call:/tasks:/info:<id dự án>) theo ô quyền của module, không cần Thông tin khách hàng – Xem;
 * mục chung của khách hàng (tasks, info) nằm ở màn khách hàng → thêm Thông tin khách hàng – Xem.
 */
const CUSTOMER_NOTICE_PERMS: [string, Permission[]][] = [
  ['step:%', ['journey.view']], // bước hành trình (thuộc dự án của khách hàng)
  ['call:%', ['ctalk.view']], // lịch gọi khách hàng = Trao đổi
  ['tasks:%', ['ctask.view']], // công việc của dự án
  ['tasks', ['ctask.view', 'customer.view']], // công việc chung của khách hàng
  [TASK_SCREEN_LINK, ['task_screen.view']], // công việc, mở ở phân hệ Công việc
  ['info:%', ['ctalk.view']], // trao đổi của dự án
  ['info', ['ctalk.view', 'customer.view']], // trao đổi chung của khách hàng
];
/** @nhắc trong Trao đổi (kể cả trao đổi của một bước) */
const MENTION_PERMS: Permission[] = ['ctalk.view'];
/** Thông báo issue: Issue – Xem; nội dung bình luận chỉ hiện khi có Bình luận – Xem */
export const ISSUE_NOTICE_PERM = 'issue.view';
export const COMMENT_NOTICE_PERM = 'comment.view';

const linkMatches = (pattern: string, link: string | null) => (pattern.endsWith('%') ? !!link?.startsWith(pattern.slice(0, -1)) : link === pattern);

/** Người có tập quyền perms được nhận / xem thông báo khách hàng (link, type) không */
export function canSeeCustomerNotice(perms: Set<Permission>, link: string | null, type: string) {
  const need = [...(CUSTOMER_NOTICE_PERMS.find(([p]) => linkMatches(p, link))?.[1] ?? []), ...(type === 'mention' && !isTaskLink(link) ? MENTION_PERMS : [])];
  return need.every((p) => perms.has(p));
}

/** Điều kiện SQL (bí danh n = notifications) cho thông báo khách hàng người có tập quyền perms được xem */
export function customerNoticeSql(perms: Set<Permission>) {
  const has = (ps: Permission[]) => ps.every((p) => perms.has(p));
  const hidden = CUSTOMER_NOTICE_PERMS.filter(([, ps]) => !has(ps)).map(([p]) => (p.endsWith('%') ? `n.link LIKE '${p}'` : `n.link = '${p}'`));
  if (!has(MENTION_PERMS)) hidden.push("(n.type = 'mention' AND COALESCE(n.link, '') NOT LIKE 'task:%')");
  return hidden.length ? `NOT (${hidden.map((h) => `COALESCE(${h}, 0)`).join(' OR ')})` : '1=1';
}

/** Link thông báo khách hàng → id dự án chứa phần cần mở (null = mục chung của khách hàng) */
export function noticeProjectId(link: string | null): number | null {
  const m = /^(step|call|tasks|info):(\d+)$/.exec(link ?? '');
  if (!m) return null;
  if (m[1] !== 'step') return Number(m[2]);
  return get<{ sales_project_id: number | null }>('SELECT sales_project_id FROM journey_steps WHERE id = ?', Number(m[2]))?.sales_project_id ?? null;
}

/** Người dùng được xem phần thông báo trỏ tới: mục của dự án → dự án trong phạm vi; mục chung → được xem thông tin khách hàng */
function inNoticeScope(u: { id: number; is_admin: number }, customerId: number | null, link: string | null) {
  if (link === TASK_SCREEN_LINK) return true; // danh sách ở phân hệ Công việc tự lọc việc của mình
  if (isTaskLink(link)) {
    const t = get<{ assignee_id: number | null; created_by: number | null }>('SELECT assignee_id, created_by FROM customer_tasks WHERE id = ?', Number(link!.slice(5)));
    return !!t && canOpenTask(u, t);
  }
  const spId = noticeProjectId(link);
  return spId ? canSeeSalesProject(u, spId) : !!customerId && canSeeCustomer(u, customerId);
}

/** Biểu thức SQL (bí danh n = notifications) như noticeProjectId: id dự án chứa phần thông báo trỏ tới, NULL = mục chung */
export const NOTICE_PROJECT_SQL = `(CASE WHEN n.link LIKE 'step:%' THEN (SELECT j.sales_project_id FROM journey_steps j WHERE j.id = CAST(substr(n.link, 6) AS INTEGER))
    WHEN n.link LIKE 'call:%' OR n.link LIKE 'tasks:%' OR n.link LIKE 'info:%' THEN CAST(substr(n.link, instr(n.link, ':') + 1) AS INTEGER) END)`;

/**
 * Điều kiện SQL (bí danh n = notifications) phạm vi thông báo khách hàng của người dùng — xét lúc đọc vì quyền, phạm vi có thể đã đổi:
 * mục của dự án → dự án trong phạm vi; mục chung → Thông tin khách hàng – Xem và khách hàng trong phạm vi.
 * Điều kiện phạm vi không có tham số (id là số nguyên đã đưa thẳng vào SQL).
 */
export function customerNoticeScopeSql(user: { id: number; is_admin: number }, perms: Set<Permission>) {
  const sp = visibleSalesProjectsSql(user).sql;
  const c = visibleCustomersSql(user).sql;
  const general = perms.has('customer.view') ? `EXISTS (SELECT 1 FROM customers c WHERE c.id = n.customer_id AND ${c})` : '0=1';
  // Chi tiết công việc: xét như canOpenTask
  const team = inIds(teamIds(user.id));
  const task = !hasSubsystem(perms, 'task') ? '0=1' : `EXISTS (SELECT 1 FROM customer_tasks t WHERE t.id = CAST(substr(n.link, 6) AS INTEGER)${
    perms.has('task_screen.view_all') ? '' : ` AND (t.assignee_id IN ${team} OR t.created_by IN ${team})`})`;
  // Bước đã bị bỏ (không còn dự án) → xét như mục chung, khớp lúc gửi
  return `(CASE WHEN n.link = '${TASK_SCREEN_LINK}' THEN 1 WHEN n.link LIKE 'task:%' THEN ${task} WHEN ${NOTICE_PROJECT_SQL} IS NOT NULL THEN EXISTS (SELECT 1 FROM sales_projects sp WHERE sp.id = ${NOTICE_PROJECT_SQL} AND ${sp}) ELSE ${general} END)`;
}

const activeUser = (id: number) => get<{ id: number; is_admin: number }>('SELECT id, is_admin FROM users WHERE id = ? AND on_staff = 1', id);

/** @tên_đăng_nhập đứng đầu dòng hoặc sau khoảng trắng/ngoặc (không bắt nhầm email a@b.com). */
const MENTION_RE = /(^|[\s(>])@([a-z0-9][a-z0-9._-]*[a-z0-9_-]|[a-z0-9])/gi;

/** Người được nhắc (@) trong issue của dự án sản xuất: thành viên dự án, quản lý trực tiếp của họ + người được xem tất cả dự án (có quyền Xem issue) */
export function projectMentionIds(projectId: number): number[] {
  const members = all<{ user_id: number }>('SELECT pm.user_id FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ? AND u.on_staff = 1 AND u.is_admin = 0', projectId).map((x) => x.user_id);
  return [...new Set([...members, ...managersOf(members).filter((m) => userPermissions(m).has('issue.view')).map((m) => m.id),
    ...activeUsersWith(['project.view_all', 'issue.view'])])];
}

/** Người được @nhắc trong nội dung, chỉ tính thành viên dự án đang hoạt động, người xem tất cả dự án (và quản trị hệ thống). */
export function mentionedUsers(text: string | null | undefined, projectId: number): number[] {
  if (!text) return [];
  const allowed = new Set(projectMentionIds(projectId));
  const names = new Set<string>();
  for (const m of text.matchAll(MENTION_RE)) names.add(m[2].toLowerCase());
  const ids: number[] = [];
  for (const username of names) {
    const u = get<{ id: number }>(
      `SELECT u.id FROM users u WHERE u.username = ? AND u.on_staff = 1`, username);
    if (u && allowed.has(u.id)) ids.push(u.id);
  }
  return ids;
}

export function watch(issueId: number, userIds: (number | null | undefined)[]) {
  for (const id of userIds) if (id) run('INSERT OR IGNORE INTO issue_watchers(issue_id, user_id) VALUES (?, ?)', issueId, id);
}

export function unwatch(issueId: number, userId: number) {
  run('DELETE FROM issue_watchers WHERE issue_id = ? AND user_id = ?', issueId, userId);
}

export function watchers(issueId: number): number[] {
  return all<{ user_id: number }>(
    'SELECT w.user_id FROM issue_watchers w JOIN users u ON u.id = w.user_id WHERE w.issue_id = ? AND u.on_staff = 1', issueId,
  ).map((r) => r.user_id);
}

const snippet = (text?: string | null) => {
  const s = (text ?? '').replace(/!\[[^\]]*\]\([^)]*\)/g, '[ảnh]').replace(/\s+/g, ' ').trim();
  return s.length > 160 ? `${s.slice(0, 157)}…` : s;
};

/** Tôn trọng cài đặt cá nhân: người dùng có thể tắt từng loại thông báo */
function wants(userId: number, type: NotificationType) {
  const pref = get<{ p: string }>('SELECT preferences p FROM users WHERE id = ?', userId)?.p;
  try { return !(pref && JSON.parse(pref)?.notify?.[type] === false); } catch { return true; /* cài đặt hỏng → vẫn thông báo */ }
}

/** actorId = null là hệ thống (VD task tự sinh theo kỳ) */
export function notify(userIds: Iterable<number>, actorId: number | null, issueId: number, type: NotificationType, text?: string | null) {
  const ts = now();
  for (const id of new Set(userIds)) {
    if (id === actorId || !wants(id, type)) continue;
    // Không có quyền xem issue thì không nhận thông báo issue
    const u = activeUser(id);
    if (!u || !userPermissions(u).has(ISSUE_NOTICE_PERM)) continue;
    const n = run('INSERT INTO notifications(user_id, actor_id, issue_id, type, text, created_at) VALUES (?,?,?,?,?,?)',
      id, actorId, issueId, type, snippet(text), ts);
    if (type === 'assigned') queueAssignedMail(id, n.id);
  }
}

/** Người được @nhắc trong trao đổi của khách hàng: tài khoản đang hoạt động được xem phần chứa trao đổi (link: bước / dự án / chung) */
export function mentionedCustomerUsers(text: string | null | undefined, customerId: number, link: string | null = 'info'): number[] {
  if (!text) return [];
  const ids: number[] = [];
  // Chỉ người được gợi ý nhắc ở trao đổi đó (Sale / AM của khách hàng; người của dự án)
  const allowed = new Set(mentionableIds(customerId, noticeProjectId(link)));
  for (const username of new Set([...text.matchAll(MENTION_RE)].map((m) => m[2].toLowerCase()))) {
    const u = get<{ id: number; is_admin: number }>('SELECT id, is_admin FROM users WHERE username = ? AND on_staff = 1', username);
    if (u && allowed.has(u.id) && inNoticeScope(u, customerId, link)) ids.push(u.id);
  }
  return ids;
}

/**
 * Thông báo gắn với khách hàng (link = phần cần mở: step:<id bước> | call:/tasks:/info:<id dự án> | tasks | info).
 * Chỉ gửi cho người được xem phần đó (dự án trong phạm vi, hoặc thông tin khách hàng với mục chung);
 * actorId = null là hệ thống (VD nhắc hạn Ping).
 */
export function notifyCustomer(userIds: Iterable<number | null | undefined>, actorId: number | null, customerId: number | null, type: NotificationType,
  link: string, text?: string | null) {
  const ts = now();
  for (const id of new Set(userIds)) {
    if (!id || id === actorId || !wants(id, type)) continue;
    const u = activeUser(id);
    // Được xem phần chứa thông báo và có quyền Xem của chức năng sinh ra thông báo (hành trình, lịch gọi / trao đổi, công việc)
    if (!u || !inNoticeScope(u, customerId, link) || !canSeeCustomerNotice(userPermissions(u), link, type)) continue;
    const n = run('INSERT INTO notifications(user_id, actor_id, customer_id, link, type, text, created_at) VALUES (?,?,?,?,?,?,?)',
      id, actorId, customerId, link, type, snippet(text), ts);
    if (type === 'assigned') queueAssignedMail(id, n.id);
  }
}

/** Báo được giao việc: mở khách hàng / dự án chứa việc (tasks:<id dự án>, tasks); không xem được phần đó thì mở chi tiết ở phân hệ Công việc */
export function notifyTask(assigneeId: number, actorId: number, t: { id: number; customer_id: number | null; sales_project_id: number | null }, text: string) {
  const u = activeUser(assigneeId);
  if (!u) return;
  const link = t.sales_project_id ? `tasks:${t.sales_project_id}` : 'tasks';
  const opens = inNoticeScope(u, t.customer_id, link) && canSeeCustomerNotice(userPermissions(u), link, 'assigned');
  notifyCustomer([assigneeId], actorId, t.customer_id, 'assigned', opens ? link : `task:${t.id}`, text);
}

type TaskRef = { id: number; customer_id: number | null; sales_project_id: number | null; assignee_id: number | null; created_by: number | null };
/** Người được nhắc (@) trong trao đổi của công việc: người thực hiện, người giao, quản lý trực tiếp của họ, người xem tất cả công việc, và người được nhắc ở Trao đổi của khách hàng / dự án chứa việc */
export function taskMentionIds(t: TaskRef): number[] {
  const people = [t.assignee_id, t.created_by].filter((id): id is number => !!id);
  const own = [...people, ...managersOf(people).map((m) => m.id)].filter((id) => { const u = activeUser(id); return !!u && canOpenTask(u, t); });
  return [...new Set([...own, ...activeUsersWith(['task_screen.view_all']), ...(t.customer_id ? mentionableIds(t.customer_id, t.sales_project_id) : [])])];
}
/** Báo người được nhắc trong trao đổi của công việc: mở chi tiết công việc; không mở được thì mở Trao đổi của khách hàng / dự án */
export function notifyTaskMentions(t: TaskRef, actorId: number, content: string) {
  const allowed = new Set(taskMentionIds(t));
  for (const username of new Set([...content.matchAll(MENTION_RE)].map((m) => m[2].toLowerCase()))) {
    const u = get<{ id: number; is_admin: number }>('SELECT id, is_admin FROM users WHERE username = ? AND on_staff = 1', username);
    if (!u || !allowed.has(u.id)) continue;
    notifyCustomer([u.id], actorId, t.customer_id, 'mention', canOpenTask(u, t) ? `task:${t.id}` : t.sales_project_id ? `info:${t.sales_project_id}` : 'info', content);
  }
}

/** Nội dung mới có @nhắc: người được nhắc (chưa có trong nội dung cũ) nhận thông báo và tự theo dõi. */
export function handleMentions(issueId: number, projectId: number, actorId: number, newText?: string | null, oldText?: string | null) {
  const before = new Set(mentionedUsers(oldText, projectId));
  const added = mentionedUsers(newText, projectId).filter((id) => !before.has(id));
  watch(issueId, added);
  notify(added, actorId, issueId, 'mention', newText);
  return added;
}

/** Xóa thông báo đã đọc quá 90 ngày để bảng không phình to. */
export function pruneNotifications() {
  const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString();
  run('DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?', cutoff);
}

import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { upload, utf8Name } from '../upload.ts';
import { all, get, now, run, tx, UPLOAD_DIR } from '../db.ts';
import {
  addHistory, createIssue, deleteIssue, fetchIssue, getIssueRow, listIssues, rankBetween, updateIssue, withoutTimeSpent,
  type IssueFilter,
} from '../issues.ts';
import { handleMentions, notify, unwatch, watch, watchers } from '../notify.ts';
import { canTransition, typeStatuses } from '../workflow.ts';
import { badRequest, canEditIssue, canListIssues, forbidden, notFound, requirePerm, requireProjectAccess, userPermissions } from '../permissions.ts';
import { avatarUrl } from '../avatar.ts';

const r = Router();


/** Danh sách issue phục vụ các màn hình Danh sách issue, Kế hoạch, Sprint đang chạy, Backlog: cần ô Xem của một trong các màn hình đó */
r.get('/', (req, res) => {
  if (!canListIssues(userPermissions(req.user))) throw forbidden('Bạn không có quyền xem danh sách issue');
  res.json(listIssues(req.user, req.query as IssueFilter));
});

/**
 * Tạo issue. Gửi JSON như thường, hoặc multipart khi mô tả có ảnh/tệp dán sẵn: trường data (JSON) + files;
 * trong mô tả, "](pending:0)", "](pending:1)"… là tệp thứ 0, 1… và được thay bằng địa chỉ thật.
 */
r.post('/', upload.array('files'), (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  try {
    let data = req.body;
    if (req.is('multipart/form-data')) {
      try { data = JSON.parse(String(req.body?.data)); } catch { throw badRequest('Dữ liệu gửi lên không hợp lệ'); }
    }
    const key = String(data?.project_key || '').toUpperCase();
    const project = get('SELECT * FROM projects WHERE key = ?', key);
    if (!project) throw badRequest('Dự án không hợp lệ');
    const perms = requireProjectAccess(req.user, project.id);
    if (files.length && !perms.has('attachment.create')) throw forbidden('Bạn không có quyền thêm tệp đính kèm');
    const issue = tx(() => {
      const created = createIssue(req.user, project.id, perms, data);
      if (!files.length) return created;
      const urls = files.map((f) => {
        const { id } = run('INSERT INTO attachments(issue_id, uploader_id, filename, stored_name, mime, size, created_at, inline) VALUES (?,?,?,?,?,?,?,1)',
          created.id, req.user.id, utf8Name(f.originalname), f.filename, f.mimetype, f.size, now());
        return `/api/issues/attachments/${id}${/^image\/(png|jpe?g|gif|webp|bmp)$/.test(f.mimetype) ? '?inline=1' : ''}`;
      });
      const description = String(data.description || '').replace(/\]\(pending:(\d+)\)/g, (all, n) => (urls[Number(n)] ? `](${urls[Number(n)]})` : all));
      run('UPDATE issues SET description = ? WHERE id = ?', description || null, created.id);
      return fetchIssue('id', created.id);
    });
    res.status(201).json(issue);
  } catch (e) {
    files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
    throw e;
  }
});

r.get('/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  const perms = requireProjectAccess(req.user, row.project_id);
  if (!perms.has('issue.view')) throw forbidden('Bạn không có quyền xem issue');
  // Giờ đã ghi chỉ trả về với quyền Ghi thời gian làm việc – Xem
  const issue = perms.has('worklog.view') ? fetchIssue('id', row.id) : withoutTimeSpent(fetchIssue('id', row.id));
  const withAvatar = (rows: any[], field: string, output: string) => rows.map((item) => {
    const { [field]: avatar, ...rest } = item; return { ...rest, [output]: avatarUrl(avatar) };
  });
  const children = withAvatar(all(`SELECT i.id, i.key, i.type, i.subtype, i.summary, i.priority, i.story_points, i.assignee_id,
      u.full_name AS assignee_name, u.avatar AS assignee_avatar, s.name AS status_name, s.category AS status_category
    FROM issues i JOIN statuses s ON s.id = i.status_id LEFT JOIN users u ON u.id = i.assignee_id
    WHERE i.parent_id = ? ORDER BY i.rank, i.id`, row.id), 'assignee_avatar', 'assignee_avatar_url');
  const comments = withAvatar(all(`SELECT c.*, u.full_name AS author_name, u.avatar AS author_avatar FROM comments c JOIN users u ON u.id = c.author_id
    WHERE c.issue_id = ? ORDER BY c.created_at`, row.id), 'author_avatar', 'author_avatar_url').filter(() => perms.has('comment.view'));
  const attachments = withAvatar(all(`SELECT a.id, a.filename, a.mime, a.size, a.created_at, a.uploader_id, u.full_name AS uploader_name, u.avatar AS uploader_avatar
    FROM attachments a JOIN users u ON u.id = a.uploader_id WHERE a.issue_id = ? AND a.inline = 0 ORDER BY a.created_at`, row.id), 'uploader_avatar', 'uploader_avatar_url').filter(() => perms.has('attachment.view'));
  const links = all(`
    SELECT l.id, l.type, 'out' AS direction, i.key, i.summary, i.type AS issue_type, s.name AS status_name, s.category AS status_category
      FROM issue_links l JOIN issues i ON i.id = l.target_id JOIN statuses s ON s.id = i.status_id WHERE l.source_id = ?
    UNION ALL
    SELECT l.id, l.type, 'in' AS direction, i.key, i.summary, i.type AS issue_type, s.name AS status_name, s.category AS status_category
      FROM issue_links l JOIN issues i ON i.id = l.source_id JOIN statuses s ON s.id = i.status_id WHERE l.target_id = ?`, row.id, row.id);
  const history = withAvatar(all(`SELECT h.*, u.full_name AS user_name, u.avatar AS user_avatar FROM issue_history h LEFT JOIN users u ON u.id = h.user_id
    WHERE h.issue_id = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 200`, row.id), 'user_avatar', 'user_avatar_url')
    // Lịch sử ghi giờ / tệp đính kèm chỉ hiện với quyền Xem tương ứng
    .filter((h) => (h.field !== 'worklog' || perms.has('worklog.view')) && (h.field !== 'attachment' || perms.has('attachment.view')));
  // Trạng thái có thể chuyển tới (theo workflow của loại issue và luồng chuyển), gồm cả trạng thái hiện tại
  const next_status_ids = typeStatuses(row.project_id, row.type)
    .filter((s) => canTransition(row.project_id, row.type, row.status_id, s.id)).map((s) => s.id);
  if (!next_status_ids.includes(row.status_id)) next_status_ids.unshift(row.status_id);
  const watcherList = withAvatar(all(`SELECT u.id, u.username, u.full_name, u.avatar FROM issue_watchers w JOIN users u ON u.id = w.user_id
    WHERE w.issue_id = ? AND u.on_staff = 1 ORDER BY u.full_name`, row.id), 'avatar', 'avatar_url');
  res.json({
    ...issue, children, comments, attachments, links, history,
    watchers: watcherList, watching: watcherList.some((w) => w.id === req.user.id),
    can_edit: canEditIssue(req.user, perms, row),
    permissions: [...perms],
    next_status_ids,
  });
});

r.patch('/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  const perms = requireProjectAccess(req.user, row.project_id);
  res.json(updateIssue(req.user, row, perms, req.body || {}));
});

/** Kéo thả: đổi sprint/trạng thái và vị trí trong một thao tác. */
r.post('/:key/move', (req, res) => {
  const row = getIssueRow(req.params.key);
  const perms = requireProjectAccess(req.user, row.project_id);
  const b = req.body || {};
  const data: Record<string, unknown> = {};
  if (b.sprint_id !== undefined) data.sprint_id = b.sprint_id;
  if (b.status_id !== undefined) data.status_id = b.status_id;
  const rank = rankBetween(b.after_id, b.before_id);
  if (rank !== undefined) data.rank = rank;
  res.json(updateIssue(req.user, row, perms, data));
});

r.delete('/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  requirePerm(req.user, row.project_id, 'issue.delete');
  deleteIssue(row);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Bình luận
// ---------------------------------------------------------------------------
r.post('/:key/comments', (req, res) => {
  const row = getIssueRow(req.params.key);
  requirePerm(req.user, row.project_id, 'comment.create');
  const body = String(req.body?.body || '').trim();
  if (!body) throw badRequest('Nội dung bình luận không được để trống');
  const id = tx(() => {
    const { id } = run('INSERT INTO comments(issue_id, author_id, body, created_at) VALUES (?,?,?,?)', row.id, req.user.id, body, now());
    run('UPDATE issues SET updated_at = ? WHERE id = ?', now(), row.id);
    // Người bình luận tự theo dõi; người được @nhắc nhận thông báo "nhắc đến", những người theo dõi khác nhận "bình luận"
    watch(row.id, [req.user.id]);
    const mentioned = new Set(handleMentions(row.id, row.project_id, req.user.id, body));
    notify(watchers(row.id).filter((u) => !mentioned.has(u)), req.user.id, row.id, 'comment', body);
    return id;
  });
  res.status(201).json({ id });
});

function loadComment(user: Express.Request['user'], id: number, perm: 'comment.edit' | 'comment.delete') {
  const c = get('SELECT c.*, i.project_id FROM comments c JOIN issues i ON i.id = c.issue_id WHERE c.id = ?', id);
  if (!c) throw notFound();
  const perms = requireProjectAccess(user, c.project_id);
  if (c.author_id !== user.id && !perms.has(perm)) throw forbidden();
  return c;
}

r.patch('/comments/:id', (req, res) => {
  const c = loadComment(req.user, Number(req.params.id), 'comment.edit');
  const body = String(req.body?.body || '').trim();
  if (!body) throw badRequest('Nội dung bình luận không được để trống');
  tx(() => {
    run('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?', body, now(), c.id);
    handleMentions(c.issue_id, c.project_id, req.user.id, body, c.body);
  });
  res.json({ ok: true });
});

r.delete('/comments/:id', (req, res) => {
  const c = loadComment(req.user, Number(req.params.id), 'comment.delete');
  run('DELETE FROM comments WHERE id = ?', c.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Tệp đính kèm
// ---------------------------------------------------------------------------
r.post('/:key/attachments', upload.array('files'), (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
  try {
    const row = getIssueRow(String(req.params.key));
    requirePerm(req.user, row.project_id, 'attachment.create');
    // inline=1: ảnh/tệp dán hoặc gửi kèm trong bình luận, mô tả — chỉ hiện trong nội dung đó
    const inline = req.query.inline === '1' ? 1 : 0;
    const created: { id: number; filename: string; mime: string }[] = [];
    for (const f of files) {
      const filename = utf8Name(f.originalname);
      const { id } = run('INSERT INTO attachments(issue_id, uploader_id, filename, stored_name, mime, size, created_at, inline) VALUES (?,?,?,?,?,?,?,?)',
        row.id, req.user.id, filename, f.filename, f.mimetype, f.size, now(), inline);
      created.push({ id, filename, mime: f.mimetype });
      if (!inline) addHistory(row.id, req.user.id, 'attachment', null, filename);
    }
    res.status(201).json({ ok: true, attachments: created });
  } catch (e) {
    cleanup();
    throw e;
  }
});

function loadAttachment(user: Express.Request['user'], id: number) {
  const a = get('SELECT a.*, i.project_id FROM attachments a JOIN issues i ON i.id = a.issue_id WHERE a.id = ?', id);
  if (!a) throw notFound();
  return { a, perms: requireProjectAccess(user, a.project_id) };
}

r.get('/attachments/:id', (req, res) => {
  const { a } = loadAttachment(req.user, Number(req.params.id));
  const file = path.join(UPLOAD_DIR, a.stored_name);
  if (!fs.existsSync(file)) throw notFound('Tệp không còn tồn tại trên máy chủ');
  // Chỉ hiển thị trực tiếp ảnh raster; SVG/HTML luôn tải về để tránh chạy mã độc
  const inline = req.query.inline === '1' && /^image\/(png|jpe?g|gif|webp|bmp)$/.test(a.mime || '');
  const ap = requireProjectAccess(req.user, a.project_id);
  if (!ap.has(inline ? 'attachment.view' : 'attachment.export')) throw forbidden(inline ? 'Bạn không có quyền xem tệp đính kèm' : 'Bạn không có quyền tải tệp về máy');
  res.setHeader('Content-Type', a.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  fs.createReadStream(file).pipe(res);
});

r.delete('/attachments/:id', (req, res) => {
  const { a, perms } = loadAttachment(req.user, Number(req.params.id));
  if (a.uploader_id !== req.user.id && !perms.has('attachment.delete_any')) throw forbidden();
  run('DELETE FROM attachments WHERE id = ?', a.id);
  addHistory(a.issue_id, req.user.id, 'attachment', a.filename, null);
  fs.rm(path.join(UPLOAD_DIR, a.stored_name), { force: true }, () => {});
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Liên kết issue
// ---------------------------------------------------------------------------
r.post('/:key/links', (req, res) => {
  const row = getIssueRow(req.params.key);
  const perms = requireProjectAccess(req.user, row.project_id);
  if (!canEditIssue(req.user, perms, row)) throw forbidden();
  const target = getIssueRow(String(req.body?.target_key || ''));
  requireProjectAccess(req.user, target.project_id);
  if (target.id === row.id) throw badRequest('Không thể liên kết issue với chính nó');
  const type = String(req.body?.type || 'relates');
  if (!['blocks', 'relates', 'duplicates'].includes(type)) throw badRequest('Loại liên kết không hợp lệ');
  run('INSERT OR IGNORE INTO issue_links(source_id, target_id, type, created_by) VALUES (?,?,?,?)', row.id, target.id, type, req.user.id);
  addHistory(row.id, req.user.id, 'link', null, target.key);
  res.status(201).json({ ok: true });
});

r.delete('/links/:id', (req, res) => {
  const l = get('SELECT l.*, i.project_id, i.reporter_id, i.assignee_id FROM issue_links l JOIN issues i ON i.id = l.source_id WHERE l.id = ?', Number(req.params.id));
  if (!l) throw notFound();
  const perms = requireProjectAccess(req.user, l.project_id);
  if (!canEditIssue(req.user, perms, l)) throw forbidden();
  run('DELETE FROM issue_links WHERE id = ?', l.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Người theo dõi: ai cũng tự theo dõi/bỏ theo dõi được; thêm/bớt người khác cần quyền sửa issue
// ---------------------------------------------------------------------------
r.post('/:key/watchers', (req, res) => {
  const row = getIssueRow(String(req.params.key));
  const perms = requireProjectAccess(req.user, row.project_id);
  const userId = req.body?.user_id ? Number(req.body.user_id) : req.user.id;
  if (userId !== req.user.id) {
    if (!canEditIssue(req.user, perms, row)) throw forbidden('Bạn không có quyền thêm người theo dõi');
    const ok = get(`SELECT 1 FROM users u WHERE u.id = ? AND u.on_staff = 1 AND (u.is_admin = 1 OR EXISTS
      (SELECT 1 FROM project_members pm WHERE pm.project_id = ? AND pm.user_id = u.id))`, userId, row.project_id);
    if (!ok) throw badRequest('Người dùng không thuộc dự án');
  }
  watch(row.id, [userId]);
  res.json({ ok: true });
});

r.delete('/:key/watchers/:userId', (req, res) => {
  const row = getIssueRow(String(req.params.key));
  const perms = requireProjectAccess(req.user, row.project_id);
  const userId = Number(req.params.userId);
  if (userId !== req.user.id && !canEditIssue(req.user, perms, row)) throw forbidden('Bạn không có quyền bỏ người theo dõi');
  unwatch(row.id, userId);
  res.json({ ok: true });
});

export default r;

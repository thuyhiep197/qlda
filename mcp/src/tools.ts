import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { QldaClient, QldaError } from './client.ts';
import { compact, date, enc, extra, fold, id, issueType, key, nullableId, peopleNote, priority, projectKey, userIds, withExtra, type ToolFn } from './common.ts';
import { registerAdminTools } from './tools-admin.ts';
import { registerCustomerTools } from './tools-customer.ts';

/** Trường issue dùng chung cho tạo / sửa */
const issueFields = {
  summary: z.string().max(255).optional().describe('Tiêu đề'),
  description: z.string().nullable().optional().describe('Mô tả (Markdown, hỗ trợ @username để nhắc)'),
  note: z.string().nullable().optional().describe('Ghi chú'),
  priority: priority.optional(),
  assignee_id: nullableId.optional().describe('ID người thực hiện (xem qlda_get_project → members)'),
  parent_id: nullableId.optional().describe('ID issue cha (Epic cho story/task/bug; issue cha cho subtask)'),
  sprint_id: nullableId.optional().describe('ID sprint; null = backlog'),
  status_id: id.optional().describe('ID trạng thái (xem qlda_get_project → statuses)'),
  story_points: z.number().nullable().optional(),
  labels: z.array(z.string()).optional().describe('Nhãn'),
  start_date: date.nullable().optional(),
  due_date: date.nullable().optional().describe('Hạn hoàn thành'),
  version_id: nullableId.optional(),
  component_id: nullableId.optional().describe('ID mô-đun'),
  ba_id: nullableId.optional().describe('BA phụ trách'),
  dev_id: nullableId.optional().describe('Dev phụ trách'),
  subtype: z.string().nullable().optional().describe('Loại của subtask: story/task/bug'),
  original_estimate: z.string().nullable().optional().describe('Ước lượng, VD "1d 2h", "90m"'),
  remaining_estimate: z.string().nullable().optional().describe('Thời gian còn lại, VD "3h"'),
  flagged: z.boolean().optional().describe('Gắn cờ'),
  phase: z.string().nullable().optional().describe('Giai đoạn (Epic)'),
};

/** Thông tin quản lý dự án dùng chung cho tạo / sửa */
const peopleRole = z.enum(['kd', 'am', 'ba', 'dev', 'tester']);
const projectFields = {
  customer_id: nullableId.optional().describe('ID khách hàng (qlda_list_customer_names); null = bỏ khách hàng'),
  sales_project_id: nullableId.optional().describe('ID dự án của khách hàng để gắn; null = gỡ'),
  priority: z.string().nullable().optional().describe('Độ ưu tiên của dự án'),
  project_status: z.enum(['Chưa bắt đầu', 'Trình chủ trương', 'Lập HSYC', 'Khảo sát, phân tích', 'Xây dựng', 'Kiểm thử', 'Triển khai', 'Nghiệm thu', 'Hỗ trợ vận hành'])
    .nullable().optional().describe('Ghim trạng thái dự án; null = tự động theo Epic'),
  ba_ids: userIds('BA/PM'), dev_ids: userIds('Dev'), tester_ids: userIds('Tester'), am_ids: userIds('AM'), kd_ids: userIds('Sale'),
};

type Status = { id: number; name: string };
/** Tìm trạng thái theo ID hoặc tên (không dấu, không phân biệt hoa thường); tên gần đúng chỉ nhận khi khớp đúng một trạng thái */
export function findStatus(statuses: Status[], wanted: string | number, nextIds: number[]): Status {
  const allowed = statuses.filter((s) => nextIds.includes(s.id)).map((s) => `${s.name} (#${s.id})`).join(', ');
  const q = fold(String(wanted));
  let target = typeof wanted === 'number' ? statuses.find((s) => s.id === wanted) : statuses.find((s) => fold(s.name) === q);
  if (!target && typeof wanted === 'string' && q) {
    const near = statuses.filter((s) => fold(s.name).includes(q));
    if (near.length > 1) throw new Error(`"${wanted}" khớp nhiều trạng thái: ${near.map((s) => s.name).join(', ')}. Ghi rõ tên trạng thái`);
    target = near[0] ?? statuses.find((s) => String(s.id) === q);
  }
  if (!target) throw new Error(`Không thấy trạng thái "${wanted}". Chuyển được tới: ${allowed}`);
  return target;
}

export function registerTools(server: McpServer, api: QldaClient, opts: { readOnly?: boolean } = {}) {
  const tool: ToolFn = (name, kind, description, shape, run) => {
    if (opts.readOnly && kind !== 'read') return;
    server.registerTool(name, {
      description,
      inputSchema: shape,
      annotations: { readOnlyHint: kind === 'read', destructiveHint: kind === 'delete', openWorldHint: false },
    }, (async (args: any) => {
      try {
        const out = await run(args);
        return { content: [{ type: 'text' as const, text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] };
      } catch (e) {
        const msg = e instanceof QldaError ? `QLDA trả lỗi ${e.status}: ${e.message}` : String((e as Error)?.message ?? e);
        return { isError: true, content: [{ type: 'text' as const, text: msg }] };
      }
    }) as any);
  };

  // -------------------------------------------------------------------------
  // Tài khoản, tìm kiếm, thông báo
  // -------------------------------------------------------------------------
  tool('qlda_whoami', 'read', 'Tài khoản đang dùng: thông tin, nhóm quyền, danh sách quyền và phân hệ thấy được.', {},
    async () => {
      const me = await api.get('/auth/me');
      return { ...me, server: api.baseUrl };
    });

  tool('qlda_search', 'read', 'Tìm nhanh toàn hệ thống (khách hàng, dự án, issue, bước hành trình, tài liệu) theo từ khóa — không dấu cũng được.',
    { q: z.string().min(2) }, ({ q }) => api.get('/search', { q }));

  tool('qlda_list_users', 'read', 'Danh sách người dùng (id, username, họ tên) để tra ID khi giao việc, thêm người theo dõi…', {},
    () => api.get('/users/basic'));

  tool('qlda_list_notifications', 'read', 'Thông báo của tôi (50 mới nhất) và số chưa đọc.',
    { important_only: z.boolean().optional() },
    ({ important_only }) => api.get('/notifications', { tab: important_only ? 'important' : undefined }));

  tool('qlda_mark_notifications_read', 'write', 'Đánh dấu đã đọc một thông báo (truyền id) hoặc tất cả (bỏ trống id).',
    { id: id.optional() },
    ({ id }) => (id ? api.post(`/notifications/${id}/read`) : api.post('/notifications/read-all')));

  // -------------------------------------------------------------------------
  // Dự án
  // -------------------------------------------------------------------------
  tool('qlda_list_projects', 'read', 'Danh sách dự án tôi được vào: mã, tên, loại scrum/kanban, trưởng dự án, số issue mở, trạng thái.',
    { archived: z.boolean().optional().describe('true = xem dự án đã lưu trữ') },
    ({ archived }) => api.get('/projects', { archived: archived ? 1 : undefined }));

  tool('qlda_get_project', 'read',
    'Chi tiết một dự án: trạng thái (statuses), thành viên (members), workflow chuyển trạng thái, sprint đang chạy. Dùng để tra status_id, user id.',
    { project_key: projectKey }, ({ project_key }) => api.get(`/projects/${enc(project_key)}`));

  tool('qlda_create_project', 'write', 'Tạo dự án mới.', {
    key: z.string().regex(/^[A-Za-z][A-Za-z0-9]{1,9}$/).describe('Mã 2–10 ký tự, bắt đầu bằng chữ'),
    name: z.string(),
    type: z.enum(['scrum', 'kanban']).optional(),
    description: z.string().optional(),
    ...projectFields,
    extra,
  }, (a) => api.post('/projects', withExtra(a)));

  tool('qlda_update_project', 'write', 'Sửa thông tin dự án: tên, mô tả, loại, khách hàng, trạng thái, người phụ trách (thành viên dự án = người ở các vai trò). Đổi người phụ trách: xem qlda_handover_preview trước.', {
    project_key: projectKey,
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    type: z.enum(['scrum', 'kanban']).optional(),
    ...projectFields,
    people_note: peopleNote,
    handover: z.array(z.object({ user_id: id, role: peopleRole, to: id })).optional()
      .describe('Chuyển issue chưa xong của người thôi phụ trách: user_id + role lấy từ qlda_handover_preview, to = người nhận trong targets'),
    extra,
  }, ({ project_key, ...a }) => api.patch(`/projects/${enc(project_key)}`, withExtra(a)));

  tool('qlda_archive_project', 'write', 'Lưu trữ hoặc khôi phục dự án.', {
    project_key: projectKey, archived: z.boolean().default(true),
  }, ({ project_key, archived }) => api.post(`/projects/${enc(project_key)}/archive`, { archived }));

  tool('qlda_handover_preview', 'read', 'Trước khi đổi người phụ trách dự án: người thôi phụ trách còn bao nhiêu issue chưa xong, chuyển được cho ai. Chỉ xem, không lưu.', {
    project_key: projectKey, ba_ids: userIds('BA/PM'), dev_ids: userIds('Dev'), tester_ids: userIds('Tester'), am_ids: userIds('AM'), kd_ids: userIds('Sale'),
  }, ({ project_key, ...a }) => api.post(`/projects/${enc(project_key)}/handover-preview`, compact(a)));

  // Lịch sử người phụ trách
  const historyScope = {
    scope: z.enum(['project', 'sales_project', 'customer']).describe('Dự án, dự án của khách hàng, hoặc khách hàng'),
    ref_id: id.describe('ID (số) của dự án / dự án của khách hàng / khách hàng'),
  };
  tool('qlda_list_people_history', 'read', 'Lịch sử người phụ trách theo vai trò.', historyScope,
    ({ scope, ref_id }) => api.get(`/people-history/${scope}/${ref_id}`));
  tool('qlda_save_people_history', 'write', 'Thêm người đã phụ trách trước đây (bỏ trống history_id; cần role, user_id, to_date) hoặc sửa ngày, ghi chú một dòng. Đổi người đang phụ trách thì sửa ở dự án / khách hàng.', {
    ...historyScope, history_id: id.optional(), role: peopleRole.optional(), user_id: id.optional(),
    from_date: date.nullable().optional(), to_date: date.optional(), note: z.string().nullable().optional(),
  }, ({ scope, ref_id, history_id, role, user_id, ...a }) => (history_id
    ? api.patch(`/people-history/${scope}/${ref_id}/${history_id}`, compact(a))
    : api.post(`/people-history/${scope}/${ref_id}`, compact({ role, user_id, ...a }))));
  tool('qlda_delete_people_history', 'delete', 'Xóa một dòng lịch sử người phụ trách (chỉ Quản trị hệ thống).', { ...historyScope, history_id: id },
    ({ scope, ref_id, history_id }) => api.del(`/people-history/${scope}/${ref_id}/${history_id}`));

  // Trạng thái, workflow của dự án
  tool('qlda_save_project_status', 'write', 'Thêm (bỏ trống status_id) hoặc sửa một trạng thái trong workflow của dự án. Đổi trạng thái của issue thì dùng qlda_update_issue_status.', {
    project_key: projectKey, status_id: id.optional(), name: z.string().optional(),
    category: z.enum(['todo', 'inprogress', 'done']).optional().describe('Nhóm trạng thái'),
    wip_limit: z.number().int().nullable().optional().describe('Giới hạn số việc của cột (chỉ khi sửa); null = bỏ'),
  }, ({ project_key, status_id, ...a }) => (status_id
    ? api.patch(`/projects/${enc(project_key)}/statuses/${status_id}`, compact(a))
    : api.post(`/projects/${enc(project_key)}/statuses`, compact(a))));
  tool('qlda_delete_project_status', 'delete', 'Xóa trạng thái khỏi dự án; còn issue đang ở đó thì phải truyền move_to.', {
    project_key: projectKey, status_id: id, move_to: id.optional().describe('ID trạng thái nhận các issue đang ở trạng thái bị xóa'),
  }, ({ project_key, status_id, move_to }) => api.del(`/projects/${enc(project_key)}/statuses/${status_id}`, { moveTo: move_to }));
  tool('qlda_order_project_statuses', 'write', 'Sắp xếp thứ tự trạng thái (cột trên board).', {
    project_key: projectKey, ids: z.array(id).min(1).describe('Đủ mọi ID trạng thái theo thứ tự mới'),
  }, ({ project_key, ids }) => api.put(`/projects/${enc(project_key)}/statuses/order`, { ids }));
  tool('qlda_set_workflow', 'write', 'Đặt luồng chuyển trạng thái. transitions thay TOÀN BỘ luồng cũ trong phạm vi đó; xem luồng hiện tại bằng qlda_get_project.', {
    project_key: projectKey, issue_type: issueType.optional().describe('Bỏ trống = luồng chung của dự án'),
    strict: z.boolean().optional().describe('true = chỉ cho chuyển theo luồng'),
    transitions: z.array(z.object({ from_status_id: id, to_status_id: id })).optional(),
    use_default: z.boolean().optional().describe('true = bỏ luồng riêng của issue_type, dùng luồng chung'),
  }, ({ project_key, ...a }) => api.put(`/projects/${enc(project_key)}/workflow`, compact(a)));
  tool('qlda_set_type_statuses', 'write', 'Chọn các trạng thái dùng cho một loại issue; issue ở trạng thái bị bỏ được chuyển sang trạng thái cùng nhóm. Mặc định chỉ xem trước (dry_run).', {
    project_key: projectKey, issue_type: issueType, status_ids: z.array(id).min(1).nullable().describe('null = dùng mọi trạng thái của dự án'),
    dry_run: z.boolean().default(true).describe('false = lưu thật'),
  }, ({ project_key, ...a }) => api.put(`/projects/${enc(project_key)}/type-statuses`, a));

  // -------------------------------------------------------------------------
  // Issue
  // -------------------------------------------------------------------------
  tool('qlda_list_issues', 'read',
    'Lọc issue. Các bộ lọc dạng danh sách nhận nhiều giá trị. assignee/reporter/ba nhận "me"; assignee/dev/version/component/parent nhận "none".', {
      project: projectKey.optional(),
      q: z.string().optional().describe('Từ khóa trong tiêu đề / mã / mô tả'),
      type: z.array(issueType).optional(),
      status: z.array(id).optional().describe('ID trạng thái'),
      statusCategory: z.array(z.enum(['todo', 'inprogress', 'done'])).optional(),
      priority: z.array(priority).optional(),
      assignee: z.array(z.union([z.literal('me'), z.literal('none'), z.number()])).optional(),
      reporter: z.union([z.literal('me'), z.number()]).optional(),
      ba: z.union([z.literal('me'), z.number()]).optional(),
      dev: z.union([z.literal('none'), z.number()]).optional(),
      sprint: z.union([z.enum(['backlog', 'active', 'open']), z.number()]).optional(),
      version: z.union([z.literal('none'), z.number()]).optional(),
      component: z.union([z.literal('none'), z.number()]).optional(),
      parent: z.union([z.literal('none'), z.number()]).optional().describe('ID issue cha'),
      keys: z.array(z.string()).optional(),
      label: z.string().optional(),
      customer: z.number().optional().describe('ID khách hàng'),
      excludeSubtasks: z.boolean().optional(),
      excludeEpics: z.boolean().optional(),
      hideDoneOlderThanDays: z.number().optional(),
      sort: z.enum(['rank', 'created', 'updated', 'key', 'priority', 'due']).optional(),
      limit: z.number().int().min(1).max(5000).default(100),
      full: z.boolean().optional().describe('true = trả đủ mọi cột; mặc định rút gọn'),
    }, async ({ full, excludeSubtasks, excludeEpics, ...f }) => {
      const rows = await api.get<any[]>('/issues', {
        ...(f as any), excludeSubtasks: excludeSubtasks ? '1' : undefined, excludeEpics: excludeEpics ? '1' : undefined,
      });
      return { count: rows.length, issues: full ? rows : rows.map(slimIssue) };
    });

  tool('qlda_get_issue', 'read',
    'Chi tiết issue: mô tả, việc con, bình luận, tệp đính kèm, liên kết, người theo dõi, next_status_ids (trạng thái chuyển được).', {
      key, include_history: z.boolean().optional().describe('Kèm lịch sử thay đổi (mặc định không)'),
    }, async ({ key, include_history }) => {
      const issue = await api.get(`/issues/${enc(key)}`);
      if (!include_history) delete issue.history;
      delete issue.permissions;
      return issue;
    });

  tool('qlda_create_issue', 'write', 'Tạo issue (epic/story/task/bug/subtask).', {
    project_key: projectKey,
    type: issueType.default('task'),
    ...issueFields,
    summary: z.string().min(1).max(255).describe('Tiêu đề'),
    extra,
  }, (a) => api.post('/issues', withExtra(a)));

  tool('qlda_update_issue', 'write', 'Sửa issue: chỉ gửi các trường cần đổi. Muốn xóa giá trị thì truyền null.', {
    key, type: issueType.optional(), ...issueFields, extra,
  }, ({ key, ...a }) => api.patch(`/issues/${enc(key)}`, withExtra(a)));

  const setStatus = async (issueKey: string, status: string | number, comment?: string) => {
    const issue = await api.get(`/issues/${enc(issueKey)}`);
    const statuses: Status[] = (await api.get(`/projects/${enc(issue.project_key)}`)).statuses;
    const target = findStatus(statuses, status, issue.next_status_ids);
    if (!issue.next_status_ids.includes(target.id)) {
      const allowed = statuses.filter((s) => issue.next_status_ids.includes(s.id)).map((s) => `${s.name} (#${s.id})`).join(', ');
      throw new Error(`Workflow không cho chuyển ${issue.status_name} → ${target.name}. Chuyển được tới: ${allowed}`);
    }
    const updated = await api.patch(`/issues/${enc(issueKey)}`, { status_id: target.id });
    const out: Record<string, unknown> = { ...slimIssue(updated), from_status: issue.status_name };
    // Trạng thái đã đổi rồi: bình luận lỗi thì báo riêng, không coi là chưa đổi
    if (comment) await api.post(`/issues/${enc(issueKey)}/comments`, { body: comment }).catch((e) => { out.comment_error = String(e?.message ?? e); });
    return out;
  };
  const statusArg = z.union([z.string().min(1), z.number()]).describe('Tên trạng thái đích (không phân biệt hoa thường, dấu; VD "Đang làm") hoặc ID');

  tool('qlda_update_issue_status', 'write',
    'Cập nhật (đổi, chuyển) trạng thái của một hoặc nhiều issue theo TÊN trạng thái hoặc ID; kiểm tra workflow, báo kết quả từng issue.', {
      keys: z.array(key).min(1).max(100).describe('Mã các issue, VD ["DEMO-12"]'), status: statusArg,
      comment: z.string().optional().describe('Bình luận kèm theo vào từng issue'),
    }, async ({ keys, status, comment }) => {
      const results: Record<string, unknown>[] = [];
      for (const k of new Set(keys.map((x) => x.trim().toUpperCase()))) {
        try { results.push({ ok: true, ...(await setStatus(k, status, comment)) }); }
        catch (e) { results.push({ key: k, ok: false, error: String((e as Error)?.message ?? e) }); }
      }
      const done = results.filter((r) => r.ok).length;
      if (!done) throw new Error(results.map((r) => `${r.key}: ${r.error}`).join('\n'));
      return { ok: done, failed: results.length - done, results };
    });

  tool('qlda_transition_issue', 'write',
    'Chuyển trạng thái MỘT issue theo tên hoặc ID (như qlda_update_issue_status, dùng cho một issue).', {
      key, status: statusArg, comment: z.string().optional().describe('Bình luận kèm theo'),
    }, ({ key, status, comment }) => setStatus(key, status, comment));

  tool('qlda_move_issue', 'write', 'Đổi sprint / trạng thái và vị trí (như kéo thả trên board, backlog).', {
    key, sprint_id: nullableId.optional(), status_id: id.optional(),
    after_id: id.optional().describe('Đặt sau issue có id này'), before_id: id.optional().describe('Đặt trước issue có id này'),
  }, ({ key, ...a }) => api.post(`/issues/${enc(key)}/move`, compact(a)));

  tool('qlda_bulk_update_issues', 'write',
    'Sửa hàng loạt tối đa 500 issue: sprint, người thực hiện, trạng thái, ưu tiên, phiên bản, mô-đun, BA, Dev, loại, thêm nhãn; hoặc xóa (delete=true).', {
      keys: z.array(z.string()).min(1).max(500),
      changes: z.object({
        sprint_id: nullableId.optional(), assignee_id: nullableId.optional(), status_id: id.optional(), priority: priority.optional(),
        version_id: nullableId.optional(), component_id: nullableId.optional(), ba_id: nullableId.optional(), dev_id: nullableId.optional(),
        type_to: z.enum(['story', 'task', 'bug']).optional().describe('Đổi loại'), labels_add: z.array(z.string()).optional().describe('Nhãn thêm vào'),
      }).optional(),
      delete: z.boolean().optional().describe('XÓA tất cả issue đã chọn'),
    }, (a) => api.post('/issues/bulk', compact(a)));

  tool('qlda_clone_issue', 'write', 'Nhân bản issue (có thể kèm subtask).', {
    key, summary: z.string().optional(), include_subtasks: z.boolean().optional(), extra,
  }, ({ key, ...a }) => api.post(`/issues/${enc(key)}/clone`, withExtra(a)));

  tool('qlda_move_issue_to_project', 'write', 'Chuyển issue sang dự án khác (đổi mã issue).', {
    key, project_key: projectKey, extra,
  }, ({ key, ...a }) => api.post(`/issues/${enc(key)}/move-project`, withExtra(a)));

  tool('qlda_import_issues', 'write', 'Tạo issue hàng loạt (tối đa 1000 dòng) như nhập từ file. Mặc định chỉ kiểm tra, trả lỗi / cảnh báo từng dòng; commit = true mới tạo thật.', {
    project_key: projectKey,
    rows: z.array(z.object({
      row: z.number().optional().describe('Số dòng để đối chiếu lỗi'),
      ref: z.string().optional().describe('Mã tạm của dòng, để dòng khác trỏ tới ở parent'),
      parent: z.string().optional().describe('Issue cha: mã issue có sẵn, hoặc ref / tiêu đề của dòng khác'),
      summary: z.string(), type: z.string().optional().describe('Epic, Story, Task (mặc định), Bug, Sub-task'),
      description: z.string().optional(), priority: z.string().optional(), assignee: z.string().optional().describe('Username, họ tên hoặc email'),
      story_points: z.union([z.string(), z.number()]).optional(), sprint: z.string().optional().describe('Tên sprint'), status: z.string().optional().describe('Tên trạng thái'),
      labels: z.string().optional().describe('Cách nhau dấu phẩy'), start_date: date.optional(), due_date: date.optional(),
      version: z.string().optional(), component: z.string().optional(), original_estimate: z.string().optional(),
    })).min(1).max(1000),
    commit: z.boolean().default(false),
  }, ({ project_key, ...a }) => api.post(`/projects/${enc(project_key)}/import`, a));

  tool('qlda_delete_issue', 'delete', 'XÓA issue vĩnh viễn.', { key }, ({ key }) => api.del(`/issues/${enc(key)}`));

  // Bình luận
  tool('qlda_add_comment', 'write', 'Bình luận vào issue (hỗ trợ @username để nhắc).', { key, body: z.string().min(1) },
    ({ key, body }) => api.post(`/issues/${enc(key)}/comments`, { body }));
  tool('qlda_edit_comment', 'write', 'Sửa bình luận.', { comment_id: id, body: z.string().min(1) },
    ({ comment_id, body }) => api.patch(`/issues/comments/${comment_id}`, { body }));
  tool('qlda_delete_comment', 'delete', 'Xóa bình luận.', { comment_id: id },
    ({ comment_id }) => api.del(`/issues/comments/${comment_id}`));

  // Liên kết, người theo dõi
  tool('qlda_link_issues', 'write', 'Liên kết hai issue.', {
    key, target_key: z.string(), type: z.enum(['blocks', 'relates', 'duplicates']).default('relates'),
  }, ({ key, ...a }) => api.post(`/issues/${enc(key)}/links`, a));
  tool('qlda_unlink_issues', 'delete', 'Gỡ liên kết (link_id lấy từ qlda_get_issue → links).', { link_id: id },
    ({ link_id }) => api.del(`/issues/links/${link_id}`));
  tool('qlda_watch_issue', 'write', 'Theo dõi issue (mặc định chính tôi; truyền user_id để thêm người khác).', { key, user_id: id.optional() },
    ({ key, user_id }) => api.post(`/issues/${enc(key)}/watchers`, compact({ user_id })));
  tool('qlda_unwatch_issue', 'write', 'Bỏ theo dõi issue.', { key, user_id: id.describe('ID người bỏ theo dõi (của tôi: xem qlda_whoami)') },
    ({ key, user_id }) => api.del(`/issues/${enc(key)}/watchers/${user_id}`));

  // Tệp đính kèm
  tool('qlda_upload_attachments', 'write', 'Đính kèm tệp trên máy vào issue.', {
    key, file_paths: z.array(z.string()).min(1).describe('Đường dẫn tuyệt đối tới tệp'),
  }, ({ key, file_paths }) => api.upload(`/issues/${enc(key)}/attachments`, 'files', file_paths));
  tool('qlda_download_attachment', 'read', 'Tải tệp đính kèm về máy.', {
    attachment_id: id, save_to: z.string().describe('Thư mục hoặc đường dẫn tệp đích'),
  }, ({ attachment_id, save_to }) => api.download(`/issues/attachments/${attachment_id}`, save_to));
  tool('qlda_delete_attachment', 'delete', 'Xóa tệp đính kèm.', { attachment_id: id },
    ({ attachment_id }) => api.del(`/issues/attachments/${attachment_id}`));

  // Giờ công
  tool('qlda_list_worklogs', 'read', 'Giờ công đã ghi của một issue.', { key },
    ({ key }) => api.get(`/issues/${enc(key)}/worklogs`));
  tool('qlda_log_work', 'write', 'Ghi giờ làm việc cho issue.', {
    key,
    time_spent: z.string().describe('VD "2h 30m", "1d"'),
    work_date: date.optional().describe('Ngày làm (mặc định hôm nay)'),
    comment: z.string().optional(),
    remaining: z.enum(['auto', 'set', 'keep']).optional().describe('auto = trừ vào thời gian còn lại (mặc định)'),
    remaining_value: z.string().optional().describe('Khi remaining = set'),
  }, ({ key, ...a }) => api.post(`/issues/${enc(key)}/worklogs`, compact({ ...a, work_date: a.work_date ?? today() })));
  tool('qlda_update_worklog', 'write', 'Sửa giờ đã ghi (chỉ của mình).', {
    worklog_id: id, time_spent: z.string().optional(), work_date: date.optional(), comment: z.string().optional(),
  }, ({ worklog_id, ...a }) => api.patch(`/issues/worklogs/${worklog_id}`, compact(a)));
  tool('qlda_delete_worklog', 'delete', 'Xóa giờ đã ghi.', { worklog_id: id },
    ({ worklog_id }) => api.del(`/issues/worklogs/${worklog_id}`));

  // -------------------------------------------------------------------------
  // Sprint
  // -------------------------------------------------------------------------
  tool('qlda_list_sprints', 'read', 'Sprint của dự án kèm số issue / điểm.', {
    project_key: projectKey, state: z.array(z.enum(['future', 'active', 'closed'])).optional(),
  }, ({ project_key, state }) => api.get(`/projects/${enc(project_key)}/sprints`, { state }));
  tool('qlda_create_sprint', 'write', 'Tạo sprint (tên để trống thì tự đặt).', {
    project_key: projectKey, name: z.string().optional(), goal: z.string().optional(),
  }, ({ project_key, ...a }) => api.post(`/projects/${enc(project_key)}/sprints`, compact(a)));
  tool('qlda_create_sprints', 'write', 'Tạo nhiều sprint một lần (tối đa 100), có sẵn ngày.', {
    project_key: projectKey,
    sprints: z.array(z.object({ name: z.string().min(1), start_date: date.optional(), end_date: date.optional(), goal: z.string().optional() })).min(1).max(100),
  }, ({ project_key, sprints }) => api.post(`/projects/${enc(project_key)}/sprints/batch`, { sprints }));
  tool('qlda_sprint_plan_end', 'read', 'Ngày muộn nhất trong kế hoạch của dự án — mốc để tính số sprint cần tạo.', { project_key: projectKey },
    ({ project_key }) => api.get(`/projects/${enc(project_key)}/sprints/plan-end`));
  tool('qlda_update_sprint', 'write', 'Sửa sprint chưa đóng.', {
    project_key: projectKey, sprint_id: id, name: z.string().optional(), goal: z.string().nullable().optional(),
    start_date: date.nullable().optional(), end_date: date.nullable().optional(),
  }, ({ project_key, sprint_id, ...a }) => api.patch(`/projects/${enc(project_key)}/sprints/${sprint_id}`, compact(a)));
  tool('qlda_start_sprint', 'write', 'Bắt đầu sprint (cần ngày kết thúc).', {
    project_key: projectKey, sprint_id: id, end_date: date, start_date: date.optional(), name: z.string().optional(), goal: z.string().optional(),
  }, ({ project_key, sprint_id, ...a }) => api.post(`/projects/${enc(project_key)}/sprints/${sprint_id}/start`, compact(a)));
  tool('qlda_complete_sprint', 'write', 'Hoàn thành sprint đang chạy; issue chưa xong chuyển tới backlog, sprint mới ("new") hoặc ID sprint khác.', {
    project_key: projectKey, sprint_id: id, move_to: z.union([z.enum(['backlog', 'new']), z.number()]).default('backlog'),
  }, ({ project_key, sprint_id, move_to }) => api.post(`/projects/${enc(project_key)}/sprints/${sprint_id}/complete`, { move_to }));
  tool('qlda_delete_sprint', 'delete', 'Xóa sprint.', { project_key: projectKey, sprint_id: id },
    ({ project_key, sprint_id }) => api.del(`/projects/${enc(project_key)}/sprints/${sprint_id}`));

  // -------------------------------------------------------------------------
  // Phiên bản, mô-đun
  // -------------------------------------------------------------------------
  tool('qlda_list_versions', 'read', 'Phiên bản (release) của dự án.', { project_key: projectKey },
    ({ project_key }) => api.get(`/projects/${enc(project_key)}/versions`));
  tool('qlda_save_version', 'write', 'Tạo (bỏ trống version_id) hoặc sửa phiên bản.', {
    project_key: projectKey, version_id: id.optional(), name: z.string().optional(), description: z.string().nullable().optional(),
    start_date: date.nullable().optional(), release_date: date.nullable().optional(),
    status: z.enum(['unreleased', 'released', 'archived']).optional(),
  }, ({ project_key, version_id, ...a }) => (version_id
    ? api.patch(`/projects/${enc(project_key)}/versions/${version_id}`, compact(a))
    : api.post(`/projects/${enc(project_key)}/versions`, compact(a))));
  tool('qlda_release_version', 'write', 'Phát hành phiên bản; issue chưa xong chuyển sang phiên bản move_open_to (nếu có).', {
    project_key: projectKey, version_id: id, move_open_to: id.optional(),
  }, ({ project_key, version_id, move_open_to }) => api.post(`/projects/${enc(project_key)}/versions/${version_id}/release`, compact({ move_open_to })));
  tool('qlda_delete_version', 'delete', 'Xóa phiên bản.', { project_key: projectKey, version_id: id },
    ({ project_key, version_id }) => api.del(`/projects/${enc(project_key)}/versions/${version_id}`));

  tool('qlda_list_components', 'read', 'Mô-đun của dự án (kèm người phụ trách).', { project_key: projectKey },
    ({ project_key }) => api.get(`/projects/${enc(project_key)}/components`));

  // -------------------------------------------------------------------------
  // Báo cáo
  // -------------------------------------------------------------------------
  tool('qlda_my_dashboard', 'read', 'Dashboard cá nhân: việc của tôi, quá hạn, chờ kiểm thử, hoạt động gần đây.', {},
    () => api.get('/reports/dashboard'));
  tool('qlda_projects_overview', 'read', 'Thống kê các dự án: tổng số, theo trạng thái, theo BA/PM, theo Dev.', {
    unit: z.enum(['project', 'product']).optional().describe('Chỉ Dự án hoặc chỉ Sản phẩm; bỏ trống = tất cả'),
  }, ({ unit }) => api.get('/reports/project-overview', { unit }));
  tool('qlda_project_report', 'read',
    'Báo cáo dự án: summary (tổng quan), dashboard, velocity, burndown (cần sprint_id), roadmap, sprint-report (cần sprint_id), worklogs (from/to).', {
      project_key: projectKey,
      report: z.enum(['summary', 'dashboard', 'velocity', 'burndown', 'roadmap', 'sprint-report', 'worklogs']),
      sprint_id: id.optional(),
      from: date.optional(), to: date.optional(), days: z.number().optional(),
    }, ({ project_key, report, sprint_id, ...q }) => api.get(`/reports/projects/${enc(project_key)}/${report}`, { sprint: sprint_id, ...q }));

  // -------------------------------------------------------------------------
  // Bộ lọc đã lưu
  // -------------------------------------------------------------------------
  tool('qlda_list_filters', 'read', 'Bộ lọc issue đã lưu (của tôi và được chia sẻ).', {}, () => api.get('/filters'));
  tool('qlda_save_filter', 'write', 'Lưu bộ lọc mới (bỏ trống filter_id) hoặc sửa. query là chuỗi query string, VD "assignee=me&statusCategory=inprogress".', {
    filter_id: id.optional(), name: z.string(), query: z.string(), project_key: projectKey.optional(), shared: z.boolean().optional(),
  }, ({ filter_id, ...a }) => (filter_id ? api.patch(`/filters/${filter_id}`, compact(a)) : api.post('/filters', compact(a))));
  tool('qlda_delete_filter', 'delete', 'Xóa bộ lọc đã lưu.', { filter_id: id }, ({ filter_id }) => api.del(`/filters/${filter_id}`));

  registerCustomerTools(tool, api);

  // -------------------------------------------------------------------------
  // Tài liệu
  // -------------------------------------------------------------------------
  tool('qlda_list_docs', 'read', 'Thư mục và tệp tài liệu (lọc theo thư mục / từ khóa).', {
    folder: id.optional(), q: z.string().optional(),
  }, async ({ folder, q }) => ({ folders: await api.get('/docs/folders'), files: await api.get('/docs/files', { folder, q }) }));
  tool('qlda_upload_doc', 'write', 'Tải tệp trên máy lên kho tài liệu.', { file_paths: z.array(z.string()).min(1), folder: id.optional() },
    ({ file_paths, folder }) => api.upload('/docs/files', 'files', file_paths, { folder }));
  tool('qlda_download_doc', 'read', 'Tải tài liệu về máy.', { file_id: id, save_to: z.string() },
    ({ file_id, save_to }) => api.download(`/docs/files/${file_id}/download`, save_to));

  tool('qlda_update_doc', 'write', 'Đổi tên (giữ phần mở rộng) hoặc chuyển thư mục của tài liệu.', {
    file_id: id, filename: z.string().optional(), folder_id: nullableId.optional().describe('null = thư mục gốc'),
  }, ({ file_id, ...a }) => api.patch(`/docs/files/${file_id}`, compact(a)));
  tool('qlda_delete_doc', 'delete', 'Xóa tài liệu.', { file_id: id }, ({ file_id }) => api.del(`/docs/files/${file_id}`));
  tool('qlda_save_doc_folder', 'write', 'Tạo (bỏ trống folder_id) hoặc đổi tên, chuyển thư mục tài liệu.', {
    folder_id: id.optional(), name: z.string().optional(), parent_id: nullableId.optional().describe('Thư mục cha; null = gốc'),
  }, ({ folder_id, ...a }) => (folder_id ? api.patch(`/docs/folders/${folder_id}`, compact(a)) : api.post('/docs/folders', compact(a))));
  tool('qlda_delete_doc_folder', 'delete', 'Xóa thư mục tài liệu trống.', { folder_id: id }, ({ folder_id }) => api.del(`/docs/folders/${folder_id}`));

  registerAdminTools(tool, api);

  // -------------------------------------------------------------------------
  // Gọi API bất kỳ — dành cho chức năng mới của QLDA chưa kịp có tool riêng
  // -------------------------------------------------------------------------
  tool('qlda_api_request', 'delete',
    'Gọi trực tiếp REST API QLDA cho chức năng chưa có tool riêng. path bắt đầu sau /api, VD "/users/basic", "/projects/DEMO/versions". '
    + 'Ưu tiên tool riêng nếu có. Vẫn theo phân quyền của tài khoản.', {
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      path: z.string(),
      query: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional(),
    }, ({ method, path, query, body }) => api.request(method, path, { query, body }));
}

/** Ngày hôm nay theo giờ máy (YYYY-MM-DD) */
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function slimIssue(i: any) {
  return compact({
    id: i.id, key: i.key, type: i.type, subtype: i.subtype ?? undefined, summary: i.summary,
    status: i.status_name, status_id: i.status_id, status_category: i.status_category, priority: i.priority,
    assignee: i.assignee_name ?? undefined, assignee_id: i.assignee_id ?? undefined,
    parent: i.parent_key ?? undefined, sprint: i.sprint_name ?? undefined, sprint_id: i.sprint_id ?? undefined,
    story_points: i.story_points ?? undefined, due_date: i.due_date ?? undefined, labels: i.labels?.length ? i.labels : undefined,
    flagged: i.flagged ? true : undefined, updated_at: i.updated_at,
  });
}

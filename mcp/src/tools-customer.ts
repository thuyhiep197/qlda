/** Tool phân hệ Khách hàng (dự án của khách hàng, hành trình, lịch gọi, tài liệu, việc) và phân hệ Công việc */
import { z } from 'zod';
import type { QldaClient } from './client.ts';
import { compact, date, extra, id, nullableId, peopleNote, userIds, withExtra, type ToolFn } from './common.ts';

const customerId = id.describe('ID khách hàng (xem qlda_list_customers)');
const salesProjectId = id.describe('ID dự án của khách hàng (xem qlda_get_customer → sales_projects)');
const stepId = id.describe('ID bước hành trình (xem qlda_get_journey)');
const workStatus = z.enum(['todo', 'doing', 'done']);
const activityFields = {
  content: z.string().min(1).describe('Nội dung (hỗ trợ @username để nhắc)'),
  kind: z.enum(['call', 'meeting', 'email', 'note', 'internal']).optional().describe('Gọi điện, gặp mặt, email, ghi chú (mặc định), nội bộ'),
  activity_date: date.optional().describe('Ngày diễn ra (mặc định hôm nay)'),
};
const taskFields = {
  title: z.string().max(300).optional().describe('Tên công việc (bắt buộc khi tạo)'),
  description: z.string().nullable().optional(),
  assignee_id: nullableId.optional().describe('ID người thực hiện'),
  start_date: date.nullable().optional(),
  due_date: date.nullable().optional(),
  status: workStatus.optional().describe('todo = chưa làm, doing = đang làm, done = hoàn thành'),
};

export function registerCustomerTools(tool: ToolFn, api: QldaClient) {
  // -------------------------------------------------------------------------
  // Khách hàng
  // -------------------------------------------------------------------------
  tool('qlda_list_customers', 'read', 'Danh sách khách hàng tôi được xem.', { archived: z.boolean().optional() },
    ({ archived }) => api.get('/customers', { archived: archived ? 1 : undefined }));
  tool('qlda_list_customer_names', 'read', 'Tên mọi khách hàng để gắn vào dự án (cần quyền Dự án – Thêm / Sửa). Truyền customer_id để lấy tên các dự án của khách hàng đó.',
    { customer_id: id.optional() },
    ({ customer_id }) => api.get(customer_id ? `/customers/${customer_id}/project-names` : '/customers/names'));
  tool('qlda_get_customer', 'read', 'Chi tiết khách hàng: liên hệ, dự án của khách hàng, hoạt động, công việc, tệp.',
    { customer_id: id, archived: z.boolean().optional().describe('Kèm dự án của khách hàng đã lưu trữ') },
    ({ customer_id, archived }) => api.get(`/customers/${customer_id}`, { archived: archived ? 1 : undefined }));
  tool('qlda_save_customer', 'write',
    'Tạo (bỏ trống customer_id) hoặc sửa khách hàng. Trường trong data: name, province_code, ward_code, source, status (tên tình trạng), '
    + 'kd_ids (Sale), am_ids, contacts [{id?, full_name, phone, email}] (thay cả danh sách), people_note (ghi chú bàn giao).', {
      customer_id: id.optional(), data: z.record(z.unknown()),
    }, ({ customer_id, data }) => (customer_id ? api.patch(`/customers/${customer_id}`, data) : api.post('/customers', data)));
  tool('qlda_archive_customer', 'write', 'Lưu trữ hoặc mở lại khách hàng.', { customer_id: customerId, archived: z.boolean().default(true) },
    ({ customer_id, archived }) => api.post(`/customers/${customer_id}/archive`, { archived }));
  tool('qlda_customer_work_summary', 'read', 'Tổng hợp công việc khách hàng (hành trình, cuộc gọi, việc).', {},
    () => api.get('/customers/summary'));
  tool('qlda_customer_product_report', 'read', 'Báo cáo khách hàng theo sản phẩm: tình trạng, trao đổi gần nhất, tiến độ hành trình, lịch gọi, việc đang mở.', {},
    () => api.get('/customers/report/by-product'));

  tool('qlda_add_customer_activity', 'write', 'Ghi trao đổi / hoạt động chăm sóc khách hàng.', {
    customer_id: id,
    data: z.record(z.unknown()).describe('content (bắt buộc), kind (call/meeting/email/note/internal), activity_date; có thể kèm step_id hoặc sales_project_id'),
  }, ({ customer_id, data }) => api.post(`/customers/${customer_id}/activities`, data));
  tool('qlda_delete_customer_activity', 'delete', 'Xóa trao đổi của khách hàng.', { customer_id: customerId, activity_id: id },
    ({ customer_id, activity_id }) => api.del(`/customers/${customer_id}/activities/${activity_id}`));

  tool('qlda_upload_customer_files', 'write', 'Tải tệp trên máy lên khách hàng; truyền sales_project_id hoặc step_id để gắn vào dự án / bước hành trình.', {
    customer_id: customerId, file_paths: z.array(z.string()).min(1).describe('Đường dẫn tuyệt đối tới tệp'),
    sales_project_id: id.optional(), step_id: id.optional(),
  }, ({ customer_id, file_paths, sales_project_id, step_id }) =>
    api.upload(`/customers/${customer_id}/files`, 'files', file_paths, { project: sales_project_id, step: step_id }));
  tool('qlda_download_customer_file', 'read', 'Tải tệp của khách hàng về máy.', {
    customer_id: customerId, file_id: id, save_to: z.string().describe('Thư mục hoặc đường dẫn tệp đích'),
  }, ({ customer_id, file_id, save_to }) => api.download(`/customers/${customer_id}/files/${file_id}`, save_to));
  tool('qlda_delete_customer_file', 'delete', 'Xóa tệp của khách hàng.', { customer_id: customerId, file_id: id },
    ({ customer_id, file_id }) => api.del(`/customers/${customer_id}/files/${file_id}`));

  // -------------------------------------------------------------------------
  // Dự án của khách hàng
  // -------------------------------------------------------------------------
  tool('qlda_get_sales_project', 'read', 'Chi tiết dự án của khách hàng: người phụ trách, sản phẩm, tình trạng, việc, tệp, trao đổi, lịch gọi, member_ids (người giao việc được).',
    { customer_id: customerId, sales_project_id: salesProjectId },
    ({ customer_id, sales_project_id }) => api.get(`/customers/${customer_id}/projects/${sales_project_id}`));
  tool('qlda_save_sales_project', 'write', 'Tạo (bỏ trống sales_project_id) hoặc sửa dự án của khách hàng. Tình trạng tự tính theo hành trình.', {
    customer_id: customerId, sales_project_id: id.optional(),
    name: z.string().max(200).optional().describe('Bắt buộc khi tạo'),
    product_ids: z.array(id).optional().describe('ID sản phẩm (qlda_list_catalog products)'),
    product_type_id: nullableId.optional(),
    product_description: z.string().nullable().optional(), note: z.string().nullable().optional(),
    kd_ids: userIds('Sale'), am_ids: userIds('AM'), ba_ids: userIds('BA/PM'), dev_ids: userIds('Dev'), tester_ids: userIds('Tester'),
    people_note: peopleNote,
  }, ({ customer_id, sales_project_id, ...a }) => (sales_project_id
    ? api.patch(`/customers/${customer_id}/projects/${sales_project_id}`, compact(a))
    : api.post(`/customers/${customer_id}/projects`, compact(a))));
  tool('qlda_archive_sales_project', 'write', 'Lưu trữ hoặc mở lại dự án của khách hàng.', {
    customer_id: customerId, sales_project_id: salesProjectId, archived: z.boolean().default(true),
  }, ({ customer_id, sales_project_id, archived }) => api.post(`/customers/${customer_id}/projects/${sales_project_id}/archive`, { archived }));

  // -------------------------------------------------------------------------
  // Hành trình khách hàng
  // -------------------------------------------------------------------------
  tool('qlda_get_journey', 'read', 'Hành trình của dự án khách hàng: mọi bước (id, trạng thái, người làm, hạn) và tiến độ.',
    { customer_id: customerId, sales_project_id: salesProjectId },
    ({ customer_id, sales_project_id }) => api.get(`/customers/${customer_id}/projects/${sales_project_id}/journey`));
  tool('qlda_get_journey_template', 'read', 'Quy trình mẫu I–IV để xem, sửa trước khi áp dụng.', {}, () => api.get('/customers/journey-template'));
  tool('qlda_apply_journey', 'write', 'Áp dụng quy trình cho dự án khách hàng chưa có hành trình. Bỏ trống rows = dùng nguyên quy trình mẫu.', {
    customer_id: customerId, sales_project_id: salesProjectId,
    rows: z.array(z.object({
      depth: z.number().int().min(0).max(6).describe('0 = phần, 1 = giai đoạn, 2 = đầu việc, 3+ = việc con'),
      title: z.string(), code: z.string().optional(), unit: z.string().optional(), support: z.string().optional(),
    })).optional(),
  }, async ({ customer_id, sales_project_id, rows }) => api.post(`/customers/${customer_id}/projects/${sales_project_id}/journey/apply`,
    { rows: rows ?? (await api.get('/customers/journey-template')).rows }));
  tool('qlda_delete_journey', 'delete', 'XÓA toàn bộ hành trình của dự án khách hàng.', { customer_id: customerId, sales_project_id: salesProjectId },
    ({ customer_id, sales_project_id }) => api.del(`/customers/${customer_id}/projects/${sales_project_id}/journey`));
  tool('qlda_get_journey_step', 'read', 'Chi tiết một bước hành trình: trao đổi, tài liệu kết quả, member_ids (người giao được).', { customer_id: customerId, step_id: stepId },
    ({ customer_id, step_id }) => api.get(`/customers/${customer_id}/journey/${step_id}`));
  tool('qlda_update_journey_step', 'write', 'Cập nhật bước hành trình: trạng thái, người làm, người phối hợp, hạn, nhắc hạn, ghi chú, tên.', {
    customer_id: customerId, step_id: stepId,
    status: workStatus.optional().describe('todo = chưa bắt đầu, doing = đang thực hiện, done = hoàn thành'),
    assignee_id: nullableId.optional(), supporter_ids: userIds('Người phối hợp'), due_date: date.nullable().optional(),
    ping_days: z.number().int().optional().describe('Nhắc trước hạn: 0, 1, 2, 3, 5, 7, 10, 14 hoặc 30 ngày'),
    note: z.string().nullable().optional(), title: z.string().optional(), unit: z.string().nullable().optional(), support: z.string().nullable().optional(),
  }, ({ customer_id, step_id, ...a }) => api.patch(`/customers/${customer_id}/journey/${step_id}`, compact(a)));
  tool('qlda_add_journey_step', 'write', 'Thêm bước con vào cuối nhánh của một bước.', { customer_id: customerId, parent_step_id: stepId, title: z.string().min(1).max(300) },
    ({ customer_id, parent_step_id, title }) => api.post(`/customers/${customer_id}/journey/${parent_step_id}/children`, { title }));
  tool('qlda_delete_journey_step', 'delete', 'Xóa một bước hành trình cùng TOÀN BỘ bước con.', { customer_id: customerId, step_id: stepId },
    ({ customer_id, step_id }) => api.del(`/customers/${customer_id}/journey/${step_id}`));

  // -------------------------------------------------------------------------
  // Lịch gọi
  // -------------------------------------------------------------------------
  tool('qlda_save_customer_call', 'write', 'Đặt lịch gọi (truyền sales_project_id) hoặc sửa lịch chờ gọi (truyền call_id). Xem lịch: qlda_get_sales_project → calls.', {
    customer_id: customerId, sales_project_id: id.optional().describe('Bắt buộc khi đặt lịch mới'), call_id: id.optional(),
    call_date: date.optional().describe('Ngày gọi (bắt buộc khi đặt lịch mới)'),
    assignee_id: id.optional().describe('Người gọi (mặc định chính tôi)'), note: z.string().nullable().optional(),
  }, async ({ customer_id, sales_project_id, call_id, ...a }) => {
    if (call_id) return api.patch(`/customers/${customer_id}/calls/${call_id}`, compact(a));
    if (!sales_project_id) throw new Error('Đặt lịch gọi mới cần sales_project_id; sửa lịch cần call_id');
    return api.post(`/customers/${customer_id}/projects/${sales_project_id}/calls`, compact(a));
  });
  tool('qlda_confirm_customer_call', 'write', 'Xác nhận kết quả lịch gọi, có thể đặt luôn lịch kế tiếp.', {
    customer_id: customerId, call_id: id, status: z.enum(['done', 'failed']).describe('done = đã gọi, failed = chưa gọi được'),
    result: z.string().optional().describe('Kết quả cuộc gọi'),
    next: z.object({ call_date: date, assignee_id: id.optional(), note: z.string().optional() }).optional().describe('Lịch gọi kế tiếp'),
  }, ({ customer_id, call_id, ...a }) => api.post(`/customers/${customer_id}/calls/${call_id}/confirm`, compact(a)));
  tool('qlda_delete_customer_call', 'delete', 'Xóa lịch gọi.', { customer_id: customerId, call_id: id },
    ({ customer_id, call_id }) => api.del(`/customers/${customer_id}/calls/${call_id}`));

  // Việc của khách hàng, theo ô quyền Công việc của phân hệ Khách hàng
  tool('qlda_save_customer_task', 'write', 'Tạo (bỏ trống task_id) hoặc sửa công việc ngay trong khách hàng (quyền phân hệ Khách hàng). Người dùng màn Công việc thì dùng qlda_save_task.', {
    customer_id: customerId, task_id: id.optional(), sales_project_id: id.optional().describe('Chỉ khi tạo; bỏ trống = việc chung của khách hàng'), ...taskFields,
  }, ({ customer_id, task_id, sales_project_id, ...a }) => (task_id
    ? api.patch(`/customers/${customer_id}/tasks/${task_id}`, compact(a))
    : api.post(`/customers/${customer_id}/tasks`, compact({ ...a, sales_project_id }))));
  tool('qlda_delete_customer_task', 'delete', 'Xóa công việc của khách hàng (quyền phân hệ Khách hàng).', { customer_id: customerId, task_id: id },
    ({ customer_id, task_id }) => api.del(`/customers/${customer_id}/tasks/${task_id}`));

  // -------------------------------------------------------------------------
  // Phân hệ Công việc
  // -------------------------------------------------------------------------
  tool('qlda_list_tasks', 'read', 'Danh sách ở màn Công việc (khác issue của dự án).', {
    scope: z.enum(['mine', 'assigned', 'team', 'all']).default('mine')
      .describe('mine = giao cho tôi, assigned = tôi giao người khác, team = của nhân viên tôi quản lý, all = tất cả (cần quyền Xem tất cả)'),
  }, ({ scope }) => api.get('/tasks', { scope }));
  tool('qlda_get_task', 'read', 'Chi tiết công việc kèm trao đổi.', { task_id: id }, ({ task_id }) => api.get(`/tasks/${task_id}`));
  tool('qlda_task_options', 'read',
    'Lựa chọn khi giao việc: targets = khách hàng, dự án chọn được; member_ids = ID người giao được (theo task_id khi sửa, theo customer_id / sales_project_id khi giao mới).', {
      task_id: id.optional(), customer_id: id.optional(), sales_project_id: id.optional(),
    }, async ({ task_id, customer_id, sales_project_id }) => {
      const member_ids = await api.get('/tasks/members', task_id ? { task: task_id } : { customer: customer_id, project: sales_project_id });
      return task_id ? { member_ids } : { targets: await api.get('/tasks/targets'), member_ids };
    });
  tool('qlda_save_task', 'write', 'Giao việc (bỏ trống task_id) hoặc sửa, đổi trạng thái công việc ở màn Công việc. Khách hàng không bắt buộc.', {
    task_id: id.optional(), customer_id: id.optional().describe('Chỉ khi tạo'), sales_project_id: id.optional().describe('Chỉ khi tạo, cần kèm customer_id'), ...taskFields, extra,
  }, ({ task_id, customer_id, sales_project_id, ...a }) => (task_id
    ? api.patch(`/tasks/${task_id}`, withExtra(a))
    : api.post('/tasks', { ...withExtra(a), ...compact({ customer_id, sales_project_id }) })));
  tool('qlda_delete_task', 'delete', 'Xóa công việc.', { task_id: id }, ({ task_id }) => api.del(`/tasks/${task_id}`));
  tool('qlda_add_task_activity', 'write', 'Ghi trao đổi trong công việc.', { task_id: id, ...activityFields },
    ({ task_id, ...a }) => api.post(`/tasks/${task_id}/activities`, compact(a)));
  tool('qlda_delete_task_activity', 'delete', 'Xóa trao đổi trong công việc (chỉ của mình).', { task_id: id, activity_id: id },
    ({ task_id, activity_id }) => api.del(`/tasks/${task_id}/activities/${activity_id}`));
}

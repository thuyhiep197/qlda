import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronRight, LayoutList, Pencil, Search, Send, Star, Trash2 } from 'lucide-react';
import { api } from '../api';
import { hasPerm, useMe, useUsersBasic } from '../hooks';
import type { CustomerTask, TaskDetail as Task } from '../types';
import { overdueDays } from '../customer-filter';
import { searchTasks } from '../task-filter';
import { fmtDate, today } from '../util';
import { Empty, Spinner, toast, toastError } from '../components/ui';
import { HelpButton } from '../help/HelpMenu';
import { Block, Props } from './customers/CustomerSide';
import { refreshCustomer, STEP_STATUS } from './customers/JourneyPane';
import { Talk } from './customers/StepPanel';
import { TASK_STATUSES, TaskModal, useTaskScopes, type Scope } from './Tasks';

const ICONS: Record<Scope, React.ReactNode> = { mine: <Star size={16} />, assigned: <Send size={16} />, all: <LayoutList size={16} /> };

/** Cột trái như màn khách hàng: các danh sách công việc, mỗi danh sách mở ra các việc; danh sách đang xem mở sẵn */
function TaskTree({ group, current }: { group: Scope; current: number }) {
  const scopes = useTaskScopes();
  const [closed, setClosed] = useState<Partial<Record<Scope, boolean>>>({});
  const [q, setQ] = useState('');
  const lists = useQueries({ queries: scopes.map(([k]) => ({ queryKey: ['tasks', k], queryFn: () => api.get<CustomerTask[]>(`/tasks?scope=${k}`) })) });
  const now = today();
  return (
    <aside className="cw-left">
      <div className="cw-search"><Search size={14} /><input placeholder="Tìm công việc, khách hàng…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {scopes.map(([key, label], i) => {
        const tasks = lists[i].data;
        const open = !!q.trim() || !(closed[key] ?? key !== group);
        const found = searchTasks(tasks ?? [], q);
        return (
          <div key={key} className="cw-group">
            <div className="cw-item">
              <button className="cw-caret" aria-label={`${open ? 'Thu gọn' : 'Mở rộng'} ${label}`} onClick={() => setClosed({ ...closed, [key]: open })}>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
              <Link to={`/tasks?g=${key}`} className="cw-group-link">{ICONS[key]}<span className="grow ellipsis">{label}</span></Link>
              <span className="cw-count">{tasks?.length}</span>
            </div>
            {open && found.map((t) => (
              <Link key={t.id} to={`/tasks/${t.id}?g=${key}`} title={`${t.title} — ${t.customer_name}`} className={`cw-sub ${t.id === current && key === group ? 'active' : ''}`}>
                <span className={`cw-dot tone-${STEP_STATUS[t.status].tone}`} data-tip={STEP_STATUS[t.status].label} />
                <span className="ellipsis grow">{t.title}</span>
                {overdueDays(t.due_date, t.status, now) > 0 && <AlertTriangle size={12} className="task-late-flag" data-tip="Quá hạn" />}
              </Link>
            ))}
            {open && tasks && !found.length && <div className="cw-sub-empty muted small">{q.trim() ? 'Không tìm thấy' : 'Chưa có công việc'}</div>}
          </div>
        );
      })}
    </aside>
  );
}

/**
 * Chi tiết một công việc, cùng bố cục với chi tiết khách hàng / dự án của khách hàng: trái là danh sách, giữa là mô tả, phải là thông tin và Trao đổi.
 * Ai thấy công việc thì xem, nhập được trao đổi; trao đổi hiện cả ở khách hàng / dự án chứa việc.
 */
export default function TaskDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data: me } = useMe();
  const scopes = useTaskScopes();
  const { data: t, isLoading, error } = useQuery<Task>({ queryKey: ['tasks', 'detail', id], queryFn: () => api.get(`/tasks/${id}`), retry: false });
  // Danh sách đang xem: theo đường dẫn; mở từ thông báo thì theo vai trò của mình trong việc
  const asked = scopes.find(([k]) => k === params.get('g'))?.[0];
  const group: Scope = asked ?? (!t || t.assignee_id === me?.id ? 'mine' : t.created_by === me?.id ? 'assigned' : 'all');
  return (
    <div className="cw">
      <TaskTree group={group} current={Number(id)} />
      {t && !error ? <TaskView key={t.id} t={t} group={group} />
        : <section className="cw-main">{isLoading ? <Spinner /> : <Empty title={error instanceof Error ? error.message : 'Không tìm thấy công việc'} />}</section>}
    </div>
  );
}

function TaskView({ t, group }: { t: Task; group: Scope }) {
  const { data: me } = useMe();
  const { data: users } = useUsersBasic();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const canEdit = hasPerm(me, 'task_screen.edit');
  const canDelete = hasPerm(me, 'task_screen.delete') || (hasPerm(me, 'task_screen.create') && t.created_by === me?.id);
  const late = overdueDays(t.due_date, t.status, today());
  const customer = t.open_customer ? <Link to={`/customers/${t.customer_id}`}>{t.customer_name}</Link> : t.customer_name;
  const project = t.open_project ? <Link to={`/customers/${t.customer_id}/p/${t.sales_project_id}`}>{t.sales_project_name}</Link> : t.sales_project_name;
  const setStatus = async (status: string) => {
    try { await api.patch(`/tasks/${t.id}`, { status }); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  const remove = async () => {
    if (!confirm(`Xóa công việc "${t.title}"?${t.activities.length ? ' Các trao đổi đã ghi vẫn còn ở phần Trao đổi của khách hàng / dự án.' : ''}`)) return;
    try { await api.del(`/tasks/${t.id}`); toast('Đã xóa công việc'); navigate(`/tasks?g=${group}`); await refreshCustomer(t.customer_id); } catch (e) { toastError(e); }
  };
  return (
    <>
      <section className="cw-main">
        <div className="cw-head">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="muted small ellipsis">{customer}{t.sales_project_name && <> › {project}</>} › Công việc</div>
            <h2 className="task-title">{t.title} <HelpButton /></h2>
            <div className="row gap-sm small muted" style={{ flexWrap: 'wrap' }}>
              <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>
              {t.province_name}
              <span>· Người thực hiện: {t.assignee_name ?? 'Chưa giao'}</span>
              {late > 0 && <span className="overdue row gap-xs"><AlertTriangle size={12} /> Quá hạn {late} ngày</span>}
            </div>
          </div>
        </div>
        <div className="cw-toolbar"><h3 className="cw-title" style={{ fontSize: 15 }}>Mô tả</h3></div>
        <div className="cw-scroll task-body">{t.description || <span className="muted">Chưa có mô tả</span>}</div>
      </section>
      <aside className="cw-right">
        <Block title="Thông tin công việc" open extra={<>
          {canEdit && <button className="icon-btn" aria-label="Sửa công việc" data-tip="Sửa công việc" onClick={() => setEditing(true)}><Pencil size={14} /></button>}
          {canDelete && <button className="icon-btn" aria-label="Xóa công việc" data-tip="Xóa công việc" onClick={remove}><Trash2 size={14} /></button>}
        </>}>
          <Props rows={[
            ['Trạng thái', canEdit
              ? <select value={t.status} onChange={(e) => setStatus(e.target.value)} aria-label="Trạng thái">{TASK_STATUSES.map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>
              : <span className={`lozenge lozenge-${STEP_STATUS[t.status].tone}`}>{STEP_STATUS[t.status].label}</span>],
            ['Tỉnh/thành phố', t.province_name], ['Khách hàng', customer], ['Dự án', project],
            ['Ngày giao việc', fmtDate(t.created_at)], ['Ngày bắt đầu', fmtDate(t.start_date)],
            ['Ngày kết thúc', t.due_date && <span className={late ? 'overdue strong' : ''}>{fmtDate(t.due_date)}</span>],
            ['Người thực hiện', t.assignee_name ?? <span className="muted">Chưa giao</span>], ['Người giao việc', t.created_by_name],
          ]} />
        </Block>
        <Talk customerId={t.customer_id} taskId={t.id} activities={t.activities} target={{}} empty="Chưa có trao đổi về công việc này" canAdd users={users ?? []} mentionIds={t.mention_ids} />
      </aside>
      {editing && <TaskModal task={t} onClose={() => setEditing(false)} />}
    </>
  );
}

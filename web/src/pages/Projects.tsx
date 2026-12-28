import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { matchPerson, NO_PERSON } from '../customer-filter';
import { api, refreshAll } from '../api';
import { useMe, hasPerm } from '../hooks';
import { useProjectGroup, useProjectSort } from './ProjectShell';
import type { ProjectSummary } from '../types';
import { colorOf, fmtDate, lozengeOf, PROJECT_PRIORITIES, PROJECT_STATUSES, STAFF_POSITIONS } from '../util';
import { ProjectInfoFields, projectInfoOf, splitNames } from '../components/ProjectInfoFields';
import { SortSelect } from '../components/SortSelect';
import { compareBy } from '../list-sort';
import { Empty, Modal, Spinner, toast, toastError } from '../components/ui';
import { HelpButton } from '../help/HelpMenu';

export default function Projects() {
  const { data: me } = useMe();
  const [archived, setArchived] = useState(false);
  const { data: projects, isLoading } = useQuery<ProjectSummary[]>({
    queryKey: ['projects', archived],
    queryFn: () => api.get(`/projects${archived ? '?archived=1' : ''}`),
  });
  const [filter, setFilter] = useState('');
  // Nhóm Dự án / Sản phẩm, trạng thái, BA, Dev nằm trên địa chỉ để mở từ thống kê trên Dashboard
  const [params, setParams] = useSearchParams();
  const statusF = params.get('status') ?? '';
  const setStatusF = (v: string) => setParams((cur) => { const next = new URLSearchParams(cur); if (v) next.set('status', v); else next.delete('status'); return next; }, { replace: true });
  const baF = params.get('ba'), devF = params.get('dev'), unitF = params.get('unit');
  const person = (v: string) => (v === NO_PERSON ? 'Chưa phân công' : v);
  const presetLabel = [unitF && (unitF === 'product' ? 'Sản phẩm (có BA, Dev thuộc Phòng Sản phẩm)' : 'Dự án (không gồm Sản phẩm)'), baF && `BA: ${person(baF)}`, devF && `Dev: ${person(devF)}`].filter(Boolean).join(' · ');
  const clearPreset = () => setParams((cur) => { const next = new URLSearchParams(cur); next.delete('unit'); next.delete('ba'); next.delete('dev'); return next; }, { replace: true });
  const [priorityF, setPriorityF] = useState('');

  const toggleArchive = async (p: ProjectSummary) => {
    const action = p.is_archived ? 'Khôi phục' : 'Lưu trữ';
    if (!confirm(`${action} dự án ${p.name}?${p.is_archived ? '' : ' Dự án sẽ bị ẩn khỏi danh sách của mọi người.'}`)) return;
    try {
      await api.post(`/projects/${p.key}/archive`, { archived: !p.is_archived });
      toast(`Đã ${action.toLowerCase()} dự án`);
      await refreshAll();
    } catch (e) { toastError(e); }
  };

  const q = filter.trim().toLowerCase();
  const statusOf = (p: ProjectSummary) => p.project_status || p.status_auto || '';
  const [sort, setSort] = useProjectSort();
  const group = useProjectGroup(projects);
  const list = projects
    ?.filter((p) => archived || group === 'all' || p.my_role)
    .filter((p) => !q || [p.name, p.key, p.customer, p.ba_names, p.dev_names, p.tester_names, p.am_names, p.kd_names].join(' ').toLowerCase().includes(q))
    .filter((p) => !statusF || statusOf(p) === (statusF === '-' ? '' : statusF))
    .filter((p) => !priorityF || (p.priority || '') === (priorityF === '-' ? '' : priorityF))
    .filter((p) => !unitF || p.unit === unitF)
    .filter((p) => matchPerson(p.ba_names, baF) && matchPerson(p.dev_names, devF))
    .sort(compareBy(sort));
  const canArchive = hasPerm(me, 'project.delete');
  const canSeeCustomer = hasPerm(me, 'customer.view');

  return (
    <div className="page">
      <div className="page-head">
        <h1>{archived ? 'Dự án đã lưu trữ' : group === 'mine' ? 'Dự án của tôi' : 'Tất cả dự án'} <HelpButton /></h1>
        <div className="spacer" />
        {hasPerm(me, 'project.delete') && <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Xem dự án đã lưu trữ</label>}
      </div>
      <div className="filter-bar">
        <input className="filter-input" style={{ marginBottom: 0 }} placeholder="Lọc theo tên, mã, khách hàng, nhân sự" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select value={statusF} className={statusF ? 'filter-on' : ''} onChange={(e) => setStatusF(e.target.value)}>
          <option value="">Trạng thái: Tất cả</option>
          {PROJECT_STATUSES.map(([n]) => <option key={n} value={n}>{n}</option>)}
          <option value="-">(Chưa xác định)</option>
        </select>
        <select value={priorityF} className={priorityF ? 'filter-on' : ''} onChange={(e) => setPriorityF(e.target.value)}>
          <option value="">Ưu tiên: Tất cả</option>
          {PROJECT_PRIORITIES.map(([n]) => <option key={n} value={n}>{n}</option>)}
          <option value="-">(Chưa có ưu tiên)</option>
        </select>
        <SortSelect value={sort} onChange={setSort} region={canSeeCustomer} />
        {list && projects && <span className="muted small">{list.length}/{projects.length} dự án</span>}
      </div>
      {presetLabel && <div className="preset-filter small">Đang lọc: <b>{presetLabel}</b> <a onClick={clearPreset}>Bỏ lọc</a></div>}
      {isLoading ? <Spinner /> : !list?.length ? (
        <Empty title={archived ? 'Không có dự án lưu trữ' : 'Chưa có dự án nào'}>
          {!me?.is_admin && <p className="muted">Liên hệ quản trị viên để được thêm vào dự án.</p>}
        </Empty>
      ) : (
        <div className="table-wrap">
        <table className="table table-projects">
          <thead>
            <tr><th>Tên dự án</th><th>Ngày tạo</th><th>Khách hàng</th><th>Ưu tiên</th><th>Trạng thái</th><th>BA/PM</th><th>Dev</th><th>Tester</th><th>AM</th><th>Sale</th><th>Loại</th>{canArchive && <th />}</tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td className="proj-name"><Link to={`/p/${p.key}`} className="row gap-sm" style={{ alignItems: 'flex-start' }}><span className="proj-dot" style={{ background: colorOf(p.key), flexShrink: 0 }}>{p.key.slice(0, 2)}</span> <b>{p.name}</b></Link></td>
                <td className="nowrap">{fmtDate(p.created_at)}</td>
                <td className="proj-cust">{canSeeCustomer && p.customer_id ? <Link to={`/customers/${p.customer_id}`}>{p.customer}</Link> : p.customer}</td>
                <td>{p.priority && <span className={lozengeOf(PROJECT_PRIORITIES, p.priority)}>{p.priority}</span>}</td>
                <td><ProjectStatus p={p} /></td>
                {STAFF_POSITIONS.map((sp) => <td key={sp.key} className="people">{splitNames(p[`${sp.field}_names`]).map((n) => <div key={n}>{n}</div>)}</td>)}
                <td>{p.type === 'scrum' ? 'Scrum' : 'Kanban'}</td>
                {canArchive && <td className="num"><button className="btn btn-subtle btn-sm" onClick={() => toggleArchive(p)}>{p.is_archived ? 'Khôi phục' : 'Lưu trữ'}</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

/** Trạng thái dự án: ghim tay (📌) hoặc tự tính theo giai đoạn Epic đang chạy (⚙, rê chuột xem lý do) */
function ProjectStatus({ p }: { p: ProjectSummary }) {
  const pinned = !!p.project_status;
  const v = p.project_status || p.status_auto;
  const tip = pinned ? 'Trạng thái ghim tay (đổi ở tab Thông tin → Sửa; chọn "Tự động" để hệ thống tự cập nhật)' : `Tự động: ${p.status_reason}`;
  if (!v) return <span className="muted small" data-tip={tip}>⚙ Chưa xác định</span>;
  return <span className="nowrap" data-tip={tip}><span className={lozengeOf(PROJECT_STATUSES, v)}>{v}</span> <span className="muted small">{pinned ? '📌' : '⚙'}</span></span>;
}

/** Tạo dự án (dự án tự có trong Danh mục sản phẩm loại Dự án). onCreated: mở từ form khác → không chuyển sang trang dự án */
export function CreateProjectModal({ onClose, onCreated, initialName }: { onClose: () => void; onCreated?: (p: { id: number; key: string; name: string }) => void; initialName?: string }) {
  const navigate = useNavigate();
  const [name, setName] = useState(initialName ?? '');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [type, setType] = useState<'scrum' | 'kanban'>('scrum');
  const [description, setDescription] = useState('');
  const [info, setInfo] = useState(projectInfoOf());

  const suggestKey = (n: string) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'D')
    .split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.post<{ id: number; key: string; name: string }>('/projects', { name, key, type, description, ...info });
      toast('Đã tạo dự án — đã có trong Danh mục sản phẩm (loại Dự án)');
      await refreshAll();
      onClose();
      if (onCreated) onCreated(created); else navigate(`/p/${key.toUpperCase()}`);
    } catch (err) { toastError(err); }
  };

  return (
    <Modal title="Tạo dự án" onClose={onClose} footer={<>
      <div className="spacer" />
      <button className="btn" onClick={onClose}>Hủy</button>
      <button className="btn btn-primary" form="create-project">Tạo dự án</button>
    </>}>
      <form id="create-project" onSubmit={submit} className="stack">
        <label className="field"><span>Tên dự án *</span>
          <input autoFocus value={name} required onChange={(e) => { setName(e.target.value); if (!keyTouched) setKey(suggestKey(e.target.value)); }} /></label>
        <label className="field"><span>Mã dự án * <small className="muted">(dùng làm tiền tố mã issue, VD: QLVB-12)</small></span>
          <input value={key} required pattern="[A-Za-z][A-Za-z0-9]{1,9}" onChange={(e) => { setKeyTouched(true); setKey(e.target.value.toUpperCase()); }} /></label>
        <div className="field"><span>Mô hình quản lý</span>
          <div className="choice-cards">
            <label className={`choice ${type === 'scrum' ? 'active' : ''}`}>
              <input type="radio" checked={type === 'scrum'} onChange={() => setType('scrum')} />
              <b>Scrum</b><span className="muted small">Làm việc theo sprint, có backlog, biểu đồ khối lượng còn lại, năng suất sprint</span>
            </label>
            <label className={`choice ${type === 'kanban' ? 'active' : ''}`}>
              <input type="radio" checked={type === 'kanban'} onChange={() => setType('kanban')} />
              <b>Kanban</b><span className="muted small">Luồng công việc liên tục, giới hạn việc đang thực hiện</span>
            </label>
          </div>
        </div>
        <ProjectInfoFields value={info} onChange={setInfo} />
        <label className="field"><span>Mô tả</span>
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </form>
    </Modal>
  );
}

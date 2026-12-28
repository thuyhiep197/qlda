import { useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Download, ListTree, Plus, SquareKanban, X } from 'lucide-react';
import { api, qs, refreshAll } from '../api';
import { useIssueModal, useLockedUsers, useMe, can } from '../hooks';
import type { Issue, SubType } from '../types';
import { fmtDate, today as todayStr, TYPE_LABELS, canMove, statusesFor } from '../util';
import { Avatar, Empty, FlagMark, Spinner, StatusBadge, TypeIcon, MoreFilters, toast, toastError } from '../components/ui';
import { useProjectCtx } from './ProjectLayout';
import { PlanKanban } from '../components/PlanKanban';
import CreateIssueModal, { CreateEpicButton } from '../components/CreateIssueModal';
import { InlineAssignee } from '../components/InlineAssignee';
import { filterChoices } from '../people';
import { planAssignees } from '../issue-filter-defaults';
import { countDone, dropDoneRows, filterPlanTree, filterTreeKeepingMatchingRoots, orCreated, orphanGroupStatus, planMatchedIds, selectableRows, selectedVisibleIssues, toggleAllVisible } from '../plan-filter';
import { BulkBar } from '../components/BulkBar';
import { canBulk } from '../bulk-actions';
import { SearchSelect } from '../components/SearchSelect';

/** Đánh giá tiến độ của một việc tại ngày hôm nay. */
type Health = 'late' | 'behind' | 'on_track' | 'not_started' | 'done' | 'done_late' | 'no_plan';
const HEALTH: Record<Health, { label: string; tone: string; order: number }> = {
  late: { label: 'Trễ hạn', tone: 'red', order: 0 },
  behind: { label: 'Chậm tiến độ', tone: 'yellow', order: 1 },
  on_track: { label: 'Đúng tiến độ', tone: 'blue', order: 2 },
  not_started: { label: 'Chưa đến hạn', tone: 'default', order: 3 },
  done_late: { label: 'Xong, trễ hạn', tone: 'purple', order: 4 },
  done: { label: 'Hoàn thành', tone: 'green', order: 5 },
  no_plan: { label: 'Chưa có lịch', tone: 'default', order: 6 },
};
const HEALTH_HELP = 'Trễ hạn: đã qua hạn hoàn thành mà chưa xong · Chậm tiến độ: đã đến ngày bắt đầu mà chưa làm; với việc cha: % hoàn thành thấp hơn % thời gian đã trôi qua quá 15 điểm'
  + ' · Đúng tiến độ: việc đang thực hiện còn trong hạn, hoặc theo kịp thời gian · Chưa đến hạn: chưa tới ngày bắt đầu';

interface Row {
  issue: Issue;
  level: 0 | 1 | 2;
  children: Row[];
  start: string | null;
  end: string | null;
  progress: number; // 0–100
  expected: number | null; // % lẽ ra phải xong theo thời gian
  health: Health;
  note: string;
  owner: string | null; // người phụ trách
  lateKids: number; // số việc con đang trễ
}

const DAY = 86400_000;
/** Chỗ dành cho ô tick đầu dòng, thẳng cột ở mọi cấp */
const PLAN_CHECK_WIDTH = 24;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const days = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY);

function evaluate(r: Row, today: string) {
  const i = r.issue;
  if (i.status_category === 'done') {
    // Ngày hoàn thành theo giờ máy người xem (Việt Nam), không cắt chuỗi UTC
    const doneDay = i.resolved_at ? new Date(new Date(i.resolved_at).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : null;
    r.health = r.end && doneDay && doneDay > r.end ? 'done_late' : 'done';
    r.note = r.health === 'done_late' ? `Xong ${fmtDate(doneDay)}, trễ ${days(r.end!, doneDay!)} ngày` : doneDay ? `Xong ${fmtDate(doneDay)}` : '';
    return;
  }
  if (!r.start && !r.end) { r.health = 'no_plan'; r.note = 'Chưa đặt ngày'; return; }
  const s = r.start || r.end!, e = r.end || r.start!;
  if (e < today) { r.health = 'late'; r.note = `Trễ ${days(e, today)} ngày · đạt ${r.progress}%`; return; }
  if (s > today) { r.health = 'not_started'; r.note = `Bắt đầu sau ${days(today, s)} ngày`; return; }
  r.expected = Math.round(Math.min(1, (days(s, today) + 1) / (days(s, e) + 1)) * 100);
  // Việc lá đang làm, chưa quá hạn → đúng tiến độ: mức 50% chỉ là quy ước nên không so với % thời gian
  if (!r.children.length && i.status_category === 'inprogress') { r.health = 'on_track'; r.note = `Đang thực hiện · còn ${days(today, e)} ngày`; return; }
  if (r.progress === 0 && days(s, today) >= 1) { r.health = 'behind'; r.note = `Đã đến ngày bắt đầu nhưng chưa làm · cần ${r.expected}%`; return; }
  r.health = r.progress + 15 < r.expected ? 'behind' : 'on_track';
  r.note = `Đạt ${r.progress}% · kế hoạch ${r.expected}% · còn ${days(today, e)} ngày`;
}

/** Dựng cây Epic → đầu việc → việc con, tính tiến độ và đánh giá từ dưới lên. */
/**
 * Người phụ trách: giai đoạn → đầu mối Epic; việc thuộc mô-đun → BA phụ trách mô-đun;
 * việc không có mô-đun do người không phải Dev thực hiện (VD việc CĐT góp ý/xác nhận) → chính người đó;
 * còn lại → người phụ trách của cấp trên (đầu mối giai đoạn / việc cha).
 */
function buildTree(issues: Issue[], today: string, isDev: (name: string | null) => boolean): Row[] {
  const byParent = new Map<number, Issue[]>();
  for (const i of issues) if (i.parent_id) byParent.set(i.parent_id, [...(byParent.get(i.parent_id) || []), i]);
  const order = (a: Issue, b: Issue) => (a.start_date || a.due_date || '9').localeCompare(b.start_date || b.due_date || '9') || a.id - b.id;
  const leafProgress = (i: Issue) => (i.status_category === 'done' ? 100 : i.status_category === 'inprogress' ? 50 : 0);

  const make = (i: Issue, level: 0 | 1 | 2, parentOwner: string | null): Row => {
    const owner = level === 0 ? i.assignee_name
      : i.component_lead_name || (i.assignee_name && !isDev(i.assignee_name) ? i.assignee_name : parentOwner);
    const kids = level < 2 ? (byParent.get(i.id) || []).filter((c) => (level === 0 ? c.type !== 'subtask' : c.type === 'subtask')).sort(order) : [];
    const children = kids.map((c) => make(c, (level + 1) as 1 | 2, owner));
    // Tiến độ: việc lá theo trạng thái; việc cha = trung bình các việc bên trong (mỗi issue như nhau, không dùng điểm)
    let progress = leafProgress(i);
    if (children.length) {
      progress = Math.round(children.reduce((a, r) => a + r.progress, 0) / children.length);
      if (i.status_category === 'done') progress = 100;
    }
    const kidStarts = children.map((r) => r.start).filter(Boolean) as string[];
    const kidEnds = children.map((r) => r.end).filter(Boolean) as string[];
    const start = i.start_date || kidStarts.sort()[0] || i.due_date || null;
    const end = i.due_date || kidEnds.sort().at(-1) || i.start_date || null;
    const r: Row = { issue: i, level, children, start, end, progress, expected: null, health: 'no_plan', note: '', owner,
      lateKids: children.reduce((a, c) => a + (c.health === 'late' ? 1 : 0) + c.lateKids, 0) };
    evaluate(r, today);
    return r;
  };

  const epics = issues.filter((i) => i.type === 'epic').sort(order).map((e) => make(e, 0, null));
  const orphans = issues.filter((i) => i.type !== 'epic' && i.type !== 'subtask' && !i.parent_id).sort(order);
  if (orphans.length) {
    const fake = { id: -1, key: '', type: 'epic', summary: 'Chưa thuộc giai đoạn nào', ...orphanGroupStatus(orphans), status_name: '', story_points: null,
      assignee_name: null, start_date: null, due_date: null, component_lead_name: null } as unknown as Issue;
    byParent.set(-1, orphans);
    epics.push(make(fake, 0, null));
  }
  return epics;
}

/** Ngày gọn: dd/mm (thêm /yy nếu khác năm nay). */
const fmtShort = (d: string | null) => {
  if (!d) return '?';
  const y = d.slice(0, 4);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}${y !== String(new Date().getFullYear()) ? `/${y.slice(2)}` : ''}`;
};

/** Đổi trạng thái ngay trên bảng kế hoạch; chỉ liệt kê trạng thái hợp lệ theo quy trình của loại issue. */
function InlineStatus({ issue }: { issue: Issue }) {
  const project = useProjectCtx();
  const [busy, setBusy] = useState(false);
  const options = statusesFor(project, issue.type).filter((st) => canMove(project, issue.type, issue.status_id, st.id));
  const change = async (id: number) => {
    if (id === issue.status_id) return;
    setBusy(true);
    try {
      await api.patch(`/issues/${issue.key}`, { status_id: id });
      toast(`${issue.key}: ${project.statuses.find((x) => x.id === id)?.name}`);
      await refreshAll();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <select className={`status-select status-${issue.status_category} plan-status`} value={issue.status_id} disabled={busy}
      onChange={(e) => change(Number(e.target.value))} aria-label={`Trạng thái ${issue.key}`}>
      {options.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
    </select>
  );
}

const flatten = (rows: Row[]): Row[] => rows.flatMap((r) => [r, ...flatten(r.children)]);

export default function Plan() {
  const project = useProjectCtx();
  const { data: me } = useMe();
  const { open: openModal } = useIssueModal();
  // Mở chi tiết issue cần Issue – Xem
  const open = (key: string) => { if (can(project.permissions, 'issue.view')) openModal(key); };
  const today = todayStr();
  const { data: issues, isLoading } = useQuery<Issue[]>({
    queryKey: ['issues', 'plan', project.key],
    queryFn: () => api.get(`/issues${qs({ project: project.key, limit: 5000 })}`),
  });
  const devNames = useMemo(() => new Set(project.members.filter((m) => /dev/i.test(m.role_name || '')).map((m) => m.full_name)), [project.members]);
  const tree = useMemo(() => (issues ? buildTree(issues, today, (n) => !!n && devNames.has(n)) : []), [issues, today, devNames]);
  const all = useMemo(() => flatten(tree), [tree]);

  const [expanded, setExpanded] = useState<Set<number> | null>(null); // null = mặc định mở hết (hiện mọi công việc)
  const [health, setHealth] = useState<Health | ''>('');
  const [q, setQ] = useState('');
  // '' = Người thực hiện: không lọc, hiện mọi việc kể cả việc chưa giao
  const [assignee, setAssignee] = useState('');
  const { data: locked } = useLockedUsers();
  const [owner, setOwner] = useState('');
  const [epic, setEpic] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  // Mặc định ẩn việc đã Hoàn thành (tiến độ, đánh giá vẫn tính đủ); nhớ lựa chọn trên máy
  const [showDone, setShowDoneState] = useState(() => { try { return localStorage.getItem('qlda:plan-show-done') === '1'; } catch { return false; } });
  const setShowDone = (v: boolean) => { setShowDoneState(v); try { localStorage.setItem('qlda:plan-show-done', v ? '1' : '0'); } catch { /* bỏ qua */ } };
  // Dạng xem: bảng (cây) hoặc Kanban; nhớ lựa chọn trên máy
  const [view, setViewState] = useState<'table' | 'kanban'>(() => { try { return localStorage.getItem('qlda:plan-view') === 'kanban' ? 'kanban' : 'table'; } catch { return 'table'; } });
  const setView = (v: 'table' | 'kanban') => { setViewState(v); try { localStorage.setItem('qlda:plan-view', v); } catch { /* bỏ qua */ } };

  // Thêm nhanh việc ngay trên bảng (như Timeline của Jira): nút + trên dòng Epic / đầu việc
  const canCreate = can(project.permissions, 'issue.create');
  const [adding, setAdding] = useState<{ parent: Issue; level: 0 | 1 } | null>(null);
  const [draft, setDraft] = useState('');
  const [draftType, setDraftType] = useState<SubType>('story');
  const [busy, setBusy] = useState(false);
  const [fullForm, setFullForm] = useState<{ type: Issue['type']; parent_id?: number } | null>(null);
  // Việc vừa tạo trên màn này: luôn hiện dù không khớp bộ lọc (VD đang lọc theo mình, việc mới chưa giao cho ai)
  const [createdIds, setCreatedIds] = useState<Set<number>>(new Set());
  const markCreated = (id: number) => setCreatedIds((s) => new Set(s).add(id));
  // Tick nhiều việc để thao tác hàng loạt (chỉ khi có ít nhất một quyền thao tác hàng loạt)
  const canSelect = canBulk(project.permissions, project.type !== 'kanban');
  const [selected, setSelected] = useState<Set<number>>(new Set());

  if (isLoading || !issues) return <Spinner />;
  if (!tree.length) return <div className="page-pad"><Empty title="Dự án chưa có kế hoạch"><p className="muted">Tạo Epic (giai đoạn) và các đầu việc, hoặc nhập kế hoạch từ Excel ở Backlog.</p><CreateEpicButton project={project} small={false} /></Empty></div>;

  const isOpen = (r: Row) => (expanded ? expanded.has(r.issue.id) : true);
  const toggle = (r: Row) => {
    const base = expanded ?? new Set(all.filter((x) => x.children.length).map((x) => x.issue.id));
    const n = new Set(base); n.has(r.issue.id) ? n.delete(r.issue.id) : n.add(r.issue.id); setExpanded(n);
  };
  const startAdd = (r: Row) => {
    setAdding({ parent: r.issue, level: r.level as 0 | 1 });
    setDraft('');
    setDraftType(r.level === 0 ? 'story' : 'task');
    // Mở nhánh để thấy việc vừa thêm
    if (expanded && !expanded.has(r.issue.id)) setExpanded(new Set(expanded).add(r.issue.id));
  };
  const submitDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!adding || !draft.trim() || busy) return;
    const p = adding.parent;
    setBusy(true);
    try {
      // Epic → Story/Task/Bug thuộc epic (dòng "Chưa thuộc giai đoạn nào" → không có epic); đầu việc → việc con có loại
      const created: Issue = await api.post('/issues', {
        project_key: project.key, summary: draft.trim(),
        ...(adding.level === 0 ? { type: draftType, parent_id: p.id > 0 ? p.id : null } : { type: 'subtask', subtype: draftType, parent_id: p.id }),
      });
      toast(`Đã tạo ${created.key}`);
      markCreated(created.id);
      setDraft('');
      await refreshAll();
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  const openFullForm = () => {
    if (!adding) return;
    const p = adding.parent;
    setFullForm(adding.level === 0 ? { type: draftType, ...(p.id > 0 ? { parent_id: p.id } : {}) } : { type: 'subtask', parent_id: p.id });
    setAdding(null);
  };
  const expandAll = () => setExpanded(new Set(all.filter((r) => r.children.length).map((r) => r.issue.id)));
  const collapseAll = () => setExpanded(new Set());

  // Lọc: giữ việc khớp và toàn bộ nhánh cha của nó; khi đang lọc thì mở sẵn các nhánh
  // Giai đoạn chỉ giới hạn phạm vi (không tính là đang lọc chi tiết); Loại áp cho đầu việc (việc con đi theo đầu việc)
  const rowFilter = !!(health || q || assignee || owner || status);
  const filtering = rowFilter || !!type;
  const clearFilters = () => { setHealth(''); setQ(''); setAssignee(''); setOwner(''); setEpic(''); setType(''); setStatus(''); };
  const isCreated = (r: Row) => createdIds.has(r.issue.id);
  const match = orCreated<Row>(createdIds, (r) => (!health || r.health === health)
    && (!assignee || (assignee === '-' ? !r.issue.assignee_id && r.level > 0 : String(r.issue.assignee_id) === assignee))
    && (!owner || r.owner === owner)
    && (!status || r.issue.status_name === status)
    && (!q || `${r.issue.key} ${r.issue.summary}`.toLowerCase().includes(q.toLowerCase())));
  // Lọc Đánh giá/Trạng thái (VD bấm ô Hoàn thành) không giữ việc cha không khớp, tránh hiện việc chưa xong
  const visibleTree = (rows: Row[]) => filterPlanTree(rows, { type, rowFilter, strict: !!(health || status), match, keep: isCreated });
  const assigneeScope = assignee
    ? filterTreeKeepingMatchingRoots(tree, orCreated<Row>(createdIds, (r) => assignee === '-' ? !r.issue.assignee_id && r.level > 0 : String(r.issue.assignee_id) === assignee))
    : tree;
  const scope = epic ? assigneeScope.filter((e) => String(e.issue.id) === epic) : assigneeScope;
  // Đang lọc theo trạng thái/đánh giá Hoàn thành thì vẫn hiện việc đã xong
  const wantDone = showDone || status !== '' && project.statuses.some((x) => x.name === status && x.category === 'done') || health === 'done' || health === 'done_late';
  const shownAll = filtering ? visibleTree(scope) : scope;
  // Đang lọc: Epic chỉ còn là dòng nhóm, không có việc nào hiện bên trong thì bỏ luôn
  const shown = wantDone ? shownAll : dropDoneRows(shownAll, (r) => !filtering || (rowFilter && match(r)));
  const hiddenDone = countDone(flatten(shownAll)) - countDone(flatten(shown));
  const lines: Row[] = [];
  const walk = (rows: Row[]) => rows.forEach((r) => { lines.push(r); if (filtering || isOpen(r)) walk(r.children); });
  walk(shown);
  // Đầu việc chỉ hiện làm ngữ cảnh cho việc con khớp lọc: không đếm, không tick, không bị thao tác hàng loạt chạm tới
  const matched = planMatchedIds(tree, { type, rowFilter, match, keep: isCreated });
  const pickLines = lines.filter((r) => matched.has(r.issue.id));
  const selectable = selectableRows(pickLines);
  const selectedIssues = selectedVisibleIssues(pickLines, selected);
  const allChecked = selectable.length > 0 && selectedIssues.length === selectable.length;
  const toggleSelect = (id: number) => { const n = new Set(selected); if (!n.delete(id)) n.add(id); setSelected(n); };
  // Dòng nhập nhanh: ngay sau nhánh của việc cha (sau việc con cuối cùng)
  let draftAt = -1;
  if (adding) {
    const idx = lines.findIndex((r) => r.issue.id === adding.parent.id && r.level === adding.level);
    if (idx >= 0) { draftAt = idx + 1; while (draftAt < lines.length && lines[draftAt].level > adding.level) draftAt++; }
  }

  // Trục thời gian của cả dự án cho cột Tiến trình
  const dated = all.flatMap((r) => [r.start, r.end]).filter(Boolean) as string[];
  const span0 = dated.sort()[0] || today, span1 = dated.at(-1) || today;
  const spanDays = Math.max(1, days(span0, span1) + 1);
  const pos = (d: string) => Math.min(100, Math.max(0, (days(span0, d) / spanDays) * 100));

  const counts = (lvl: number) => all.filter((r) => r.level === lvl && r.issue.id > 0).length;
  const hCount = (h: Health) => all.filter((r) => r.level > 0 && r.health === h).length;
  const uniq = (v: (string | null | undefined)[]) => [...new Set(v.filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'vi'));
  const assignees = filterChoices(planAssignees(all.flatMap((r) => (r.issue.id > 0 && r.issue.assignee_id != null ? [{ id: r.issue.assignee_id, full_name: r.issue.assignee_name ?? '' }] : [])), me), locked);
  const owners = uniq(all.map((r) => r.owner));
  const statuses = project.statuses.map((x) => x.name).filter((n) => all.some((r) => r.issue.status_name === n));
  const types = (['story', 'task', 'bug'] as const).filter((t) => all.some((r) => r.level === 1 && r.issue.type === t));

  const exportExcel = async () => {
    const mod: any = await import('exceljs');
    const ExcelJS = mod.default ?? mod;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Kế hoạch chi tiết', { properties: { outlineLevelRow: 2 }, views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Mã', key: 'key', width: 11 }, { header: 'Cấp', key: 'lvl', width: 10 }, { header: 'Công việc', key: 'name', width: 60 },
      { header: 'Từ ngày', key: 'from', width: 12 }, { header: 'Đến ngày', key: 'to', width: 12 },
      { header: 'Người thực hiện', key: 'who', width: 22 }, { header: 'Người phụ trách', key: 'owner', width: 22 },
      { header: 'Trạng thái', key: 'status', width: 14 }, { header: 'Tiến độ %', key: 'pct', width: 10 },
      { header: 'Đánh giá', key: 'health', width: 15 }, { header: 'Ghi chú', key: 'note', width: 40 },
    ];
    ws.getRow(1).font = { bold: true };
    const FILL: Partial<Record<Health, string>> = { late: 'FFFFD5D2', behind: 'FFF8E6A0', on_track: 'FFCCE0FF', done: 'FFBAF3DB', done_late: 'FFDFD8FD' };
    for (const r of flatten(shownAll)) { // Excel kế hoạch luôn gồm cả việc đã hoàn thành
      const row = ws.addRow({
        key: r.issue.key, lvl: r.level === 0 ? 'Giai đoạn' : r.level === 1 ? TYPE_LABELS[r.issue.type] : r.issue.subtype ? `Việc con (${TYPE_LABELS[r.issue.subtype]})` : 'Việc con',
        name: `${'    '.repeat(r.level)}${r.issue.summary}`, from: fmtDate(r.start), to: fmtDate(r.end),
        who: r.issue.assignee_name || '', owner: r.owner || '', status: r.issue.status_name, pct: r.progress,
        health: HEALTH[r.health].label, note: r.note,
      });
      row.outlineLevel = r.level;
      if (r.level === 0) row.font = { bold: true };
      const fill = FILL[r.health];
      if (fill) row.getCell('health').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    }
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `Ke-hoach-chi-tiet-${project.key}-${today}.xlsx`;
    a.click();
  };

  const draftRow = adding && (
    <tr key="draft" className="plan-row plan-draft">
      <td colSpan={8}>
        <form className="plan-name" style={{ paddingLeft: (adding.level + 1) * 22 + (canSelect ? PLAN_CHECK_WIDTH : 0) }} onSubmit={submitDraft}
          onKeyDown={(e) => { if (e.key === 'Escape') setAdding(null); }}>
          <span className="plan-spacer" />
          <TypeIcon type={adding.level === 0 ? draftType : 'subtask'} subtype={adding.level === 0 ? null : draftType} size={15} />
          <select value={draftType} onChange={(e) => setDraftType(e.target.value as SubType)} aria-label="Loại việc">
            {(['story', 'task', 'bug'] as const).map((t) => <option key={t} value={t}>{adding.level === 0 ? TYPE_LABELS[t] : `Việc con (${TYPE_LABELS[t]})`}</option>)}
          </select>
          <input className="grow" autoFocus value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)}
            placeholder={adding.level === 0
              ? `Tiêu đề việc mới trong "${adding.parent.summary}" — Enter để tạo, Esc để đóng`
              : `Tiêu đề việc con của ${adding.parent.key} — Enter để tạo, Esc để đóng`} />
          <button className="btn btn-primary btn-sm" disabled={busy || !draft.trim()}>Tạo</button>
          <button type="button" className="btn btn-sm" onClick={openFullForm} data-tip="Mở form đầy đủ (người thực hiện, ngày, sprint…) với việc cha đã chọn sẵn">Thêm chi tiết…</button>
          <button type="button" className="icon-btn" onClick={() => setAdding(null)} aria-label="Đóng"><X size={16} /></button>
        </form>
      </td>
    </tr>
  );

  return (
    <div className="page-pad plan-page">
      {/* Tóm tắt: bấm để lọc */}
      <div className="plan-summary">
        <div className="plan-count"><b>{counts(0)}</b> giai đoạn</div>
        <div className="plan-count"><b>{counts(1)}</b> đầu việc</div>
        <div className="plan-count"><b>{counts(2)}</b> việc con</div>
        <div className="spacer" />
        {(['late', 'behind', 'on_track', 'not_started', 'done_late', 'done'] as Health[]).map((h) => (
          <button key={h} className={`health-chip tone-${HEALTH[h].tone} ${health === h ? 'on' : ''}`} onClick={() => setHealth(health === h ? '' : h)}
            data-tip={health === h ? 'Bỏ lọc' : `Chỉ xem việc ${HEALTH[h].label.toLowerCase()}`}>
            <b>{hCount(h)}</b> {HEALTH[h].label}
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <input className="filter-search" placeholder="Tìm công việc…" value={q} onChange={(e) => setQ(e.target.value)} />
        <MoreFilters count={[assignee, owner, epic, type, status, health].filter(Boolean).length}>
          <SearchSelect value={assignee} onChange={(e) => setAssignee(e.target.value)} className={assignee ? 'filter-on' : ''}>
            <option value="">Người thực hiện</option>
            <option value="-">— Chưa giao —</option>
            {assignees.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </SearchSelect>
          <SearchSelect value={owner} onChange={(e) => setOwner(e.target.value)} className={owner ? 'filter-on' : ''}>
            <option value="">Người phụ trách</option>
            {owners.map((p) => <option key={p} value={p}>{p}</option>)}
          </SearchSelect>
          <select value={epic} onChange={(e) => setEpic(e.target.value)} className={epic ? 'filter-on' : ''}>
            <option value="">Giai đoạn (Epic)</option>
            {tree.map((e) => <option key={e.issue.id} value={e.issue.id}>{e.issue.summary}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} className={type ? 'filter-on' : ''}>
            <option value="">Loại (Story/Task…)</option>
            {types.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={status ? 'filter-on' : ''}>
            <option value="">Trạng thái</option>
            {statuses.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select value={health} onChange={(e) => setHealth(e.target.value as Health | '')} className={health ? 'filter-on' : ''}>
            <option value="">Đánh giá</option>
            {(Object.keys(HEALTH) as Health[]).map((h) => <option key={h} value={h}>{HEALTH[h].label}</option>)}
          </select>
        </MoreFilters>
        {(filtering || epic) && <button className="btn btn-subtle btn-sm" onClick={clearFilters}>Xóa lọc</button>}
        {(filtering || epic) && <span className="muted small">{flatten(shown).filter((r) => matched.has(r.issue.id)).length} việc khớp</span>}
        {view === 'table' && <label className="check small" data-tip="Mặc định ẩn việc đã Hoàn thành; tiến độ và đánh giá vẫn tính cả việc đã xong">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Hiện việc đã hoàn thành{!wantDone && hiddenDone > 0 && <span className="muted"> ({hiddenDone})</span>}
        </label>}
        <div className="spacer" />
        <div className="seg" role="group" aria-label="Dạng xem">
          <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}><ListTree size={14} /> Dạng bảng</button>
          <button className={view === 'kanban' ? 'on' : ''} onClick={() => setView('kanban')}><SquareKanban size={14} /> Dạng Kanban</button>
        </div>
        {view === 'table' && !filtering && <>
          <button className="btn btn-sm" onClick={expandAll}><ChevronsUpDown size={14} /> Mở hết</button>
          <button className="btn btn-sm" onClick={collapseAll}><ChevronsDownUp size={14} /> Chỉ giai đoạn</button>
        </>}
        <CreateEpicButton project={project} />
        {can(project.permissions, 'plan.export') && <button className="btn btn-sm" onClick={exportExcel}><Download size={14} /> Xuất Excel</button>}
      </div>

      {view === 'kanban' ? (
        <PlanKanban project={project} lanes={shownAll.map((e) => ({
          key: String(e.issue.id), title: e.issue.summary, epicKey: e.issue.id > 0 ? e.issue.key : undefined,
          items: flatten(e.children).filter((r) => r.issue.id > 0).map((r) => r.issue),
        }))} />
      ) : (
      <>
      {canSelect && selectedIssues.length > 0 && <BulkBar issues={selectedIssues} onClear={() => setSelected(new Set())} />}
      <div className="plan-table-wrap">
        <table className="plan-table">
          <thead>
            <tr>
              <th className="col-name">{canSelect && <input type="checkbox" className="plan-check-all" checked={allChecked} disabled={!selectable.length}
                aria-label="Chọn tất cả việc đang hiện" data-tip={allChecked ? 'Bỏ chọn tất cả' : 'Chọn tất cả việc đang hiện trên bảng (không gồm Epic)'}
                onChange={() => setSelected(toggleAllVisible(pickLines, selected))} />}Công việc</th>
              <th data-tip={HEALTH_HELP}>Đánh giá</th>
              <th>Tiến độ</th>
              <th>Thời gian</th>
              <th>Người thực hiện</th><th data-tip="Giai đoạn: đầu mối Epic · Việc thuộc mô-đun: BA phụ trách mô-đun · Việc không thuộc mô-đun do BA/BA Lead thực hiện (VD việc CĐT): chính người đó · Còn lại: đầu mối giai đoạn">Người phụ trách</th>
              <th>Trạng thái</th>
              <th className="col-timeline">Tiến trình <span className="muted small">({fmtDate(span0)} – {fmtDate(span1)})</span></th>
            </tr>
          </thead>
          <tbody>
            {!lines.length && <tr><td colSpan={8} className="muted">{!filtering && hiddenDone > 0 ? 'Các công việc đều đã hoàn thành và đang được ẩn.' : 'Không có công việc nào khớp bộ lọc.'}</td></tr>}
            {[...lines.map((r, idx) => [idx === draftAt ? draftRow : null, rowOf(r)]), lines.length === draftAt ? draftRow : null]}
          </tbody>
        </table>
      </div>
      </>
      )}
      {fullForm && <CreateIssueModal projectKey={project.key} defaults={fullForm} onClose={() => setFullForm(null)} onCreated={(x) => { markCreated(x.id); open(x.key); }} />}
      <p className="muted small">Cách đánh giá: {HEALTH_HELP}. Tiến độ việc lẻ: Cần làm 0%, Đang thực hiện 50%, Hoàn thành 100%; việc cha tính trung bình các việc bên trong (mỗi issue như nhau).</p>
    </div>
  );

  function rowOf(r: Row) {
    const i = r.issue;
    const late = r.health === 'late';
    return (
      <tr key={`${r.level}-${i.id}`} className={`plan-row lvl-${r.level} ${matched.has(i.id) && selected.has(i.id) ? 'plan-row-selected' : ''}`}>
        <td className="col-name">
          <div className="plan-name" style={{ paddingLeft: r.level * 22 + (canSelect ? PLAN_CHECK_WIDTH : 0) }}>
            {canSelect && matched.has(i.id) && i.id > 0 && <input type="checkbox" className="plan-check" checked={selected.has(i.id)} aria-label={`Chọn ${i.key}`} onChange={() => toggleSelect(i.id)} />}
            {r.children.length && !filtering
              ? <button className="icon-btn" onClick={() => toggle(r)} aria-label="Mở/đóng">{isOpen(r) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
              : <span className="plan-spacer" />}
            {i.id > 0 && <TypeIcon type={i.type} subtype={i.subtype} size={15} />}
            {/* Việc đã hoàn thành: gạch ngang tên như ở Kanban, bảng sprint, danh sách issue */}
            <a className={`ellipsis ${i.status_category === 'done' ? 'plan-name-done' : ''}`} onClick={() => i.id > 0 && open(i.key)} data-tip={i.summary}>
              {i.key && <span className="issue-key">{i.key}</span>} <FlagMark flagged={i.flagged} /> {i.summary}
            </a>
            {r.children.length > 0 && <span className="muted small nowrap">({r.children.length})</span>}
            {r.lateKids > 0 && <span className="lozenge lozenge-red" data-tip="Số việc bên trong đang trễ hạn">{r.lateKids} trễ</span>}
            {canCreate && r.level < 2 && (
              <button className="icon-btn plan-add" onClick={() => startAdd(r)}
                aria-label={r.level === 0 ? 'Thêm Story/Task/Bug vào giai đoạn này' : 'Thêm việc con'}
                data-tip={r.level === 0 ? 'Thêm Story/Task/Bug vào giai đoạn này' : 'Thêm việc con'}><Plus size={15} strokeWidth={2.5} /></button>
            )}
          </div>
        </td>
        <td><span className={`lozenge lozenge-${HEALTH[r.health].tone}`} data-tip={r.note || undefined}>{HEALTH[r.health].label}</span></td>
        <td className="col-progress">
          <div className="plan-pct">
            <div className="plan-bar" data-tip={r.expected != null ? `Đạt ${r.progress}% · kế hoạch ${r.expected}%` : `Đạt ${r.progress}%`}>
              <div className="plan-done" style={{ width: `${r.progress}%` }} />
              {r.expected != null && <div className="plan-mark" style={{ left: `${r.expected}%` }} />}
            </div>
            <span className="small nowrap">{r.progress}%</span>
          </div>
        </td>
        <td className={`nowrap small ${late ? 'overdue' : ''}`}>{r.start || r.end ? <>{fmtShort(r.start)} – {fmtShort(r.end)}</> : <span className="muted">—</span>}</td>
        <td>{i.id > 0 ? <InlineAssignee issue={i} project={project} /> : <span className="muted small">—</span>}</td>
        <td>{r.owner ? <div className="row gap-xs"><Avatar name={r.owner} src={project.members.find((m) => m.full_name === r.owner)?.avatar_url} size={20} /><span className="small ellipsis">{r.owner}</span></div> : <span className="muted small">—</span>}</td>
        <td>{!i.status_name ? null
          : i.type !== 'epic' && i.id > 0 && can(project.permissions, 'issue.transition') ? <InlineStatus issue={i} />
            : <span data-tip={i.type === 'epic' ? 'Trạng thái Epic tự động theo các việc bên trong' : undefined}><StatusBadge name={i.status_name} category={i.status_category} /></span>}</td>
        <td className="col-timeline">
          <div className="mini-timeline">
            <div className="mini-today" style={{ left: `${pos(today)}%` }} />
            {r.start && r.end && (
              <div className={`mini-bar tone-${HEALTH[r.health].tone}`}
                style={{ left: `${pos(r.start)}%`, width: `max(4px, ${pos(r.end) - pos(r.start) + 100 / spanDays}%)` }}
                data-tip={`${fmtDate(r.start)} – ${fmtDate(r.end)}`}>
                <div style={{ width: `${r.progress}%` }} />
              </div>
            )}
          </div>
        </td>
      </tr>
    );
  }
}

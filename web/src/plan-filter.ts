export function filterTreeStrict<T extends { children: T[] }>(rows: T[], matches: (row: T) => boolean): T[] {
  return rows.flatMap((row) => {
    const children = filterTreeStrict(row.children, matches);
    return matches(row) ? [{ ...row, children }] : children;
  });
}

/** Giữ Epic làm dòng nhóm nếu bên trong có việc khớp; các dòng con vẫn lọc nghiêm theo người thực hiện. */
export function filterTreeKeepingMatchingRoots<T extends { children: T[] }>(rows: T[], matches: (row: T) => boolean): T[] {
  return rows.flatMap((root) => {
    const children = filterTreeStrict(root.children, matches);
    return matches(root) || children.length ? [{ ...root, children }] : [];
  });
}

/** Việc vừa tạo trong phiên này luôn được giữ lại, dù không khớp bộ lọc — để người tạo thấy ngay kết quả */
export const orCreated = <T extends { issue: { id: number } }>(created: Set<number>, match: (row: T) => boolean) =>
  (row: T) => created.has(row.issue.id) || match(row);

/** Dòng được tick để thao tác hàng loạt: đầu việc, việc con đang hiện trên bảng; không gồm Epic và dòng "Chưa thuộc giai đoạn nào" */
export const selectableRows = <T extends { level: number; issue: { id: number } }>(lines: T[]) => lines.filter((r) => r.level > 0 && r.issue.id > 0);

/** Issue đang chọn VÀ đang hiện: việc bị lọc đi hoặc nằm trong nhánh thu gọn không bị thao tác hàng loạt chạm tới */
export const selectedVisibleIssues = <I extends { id: number }>(lines: { level: number; issue: I }[], selected: Set<number>) =>
  selectableRows(lines).filter((r) => selected.has(r.issue.id)).map((r) => r.issue);

/** Ô chọn tất cả: đã chọn đủ các dòng đang hiện thì bỏ chọn hết, ngược lại chọn hết các dòng đang hiện */
export function toggleAllVisible<T extends { level: number; issue: { id: number } }>(lines: T[], selected: Set<number>) {
  const rows = selectableRows(lines);
  const all = rows.length > 0 && rows.every((r) => selected.has(r.issue.id));
  return all ? new Set<number>() : new Set(rows.map((r) => r.issue.id));
}

/** Trạng thái dòng nhóm "Chưa thuộc giai đoạn nào": mọi việc bên trong đã xong thì nhóm là đã xong (ngày xong = việc xong cuối cùng) */
export function orphanGroupStatus(orphans: { status_category: string; resolved_at?: string | null }[]): { status_category: 'todo' | 'done'; resolved_at: string | null } {
  if (!orphans.length || orphans.some((i) => i.status_category !== 'done')) return { status_category: 'todo', resolved_at: null };
  const dates = orphans.map((i) => i.resolved_at).filter((d): d is string => !!d);
  return { status_category: 'done', resolved_at: dates.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null };
}

interface DoneRow<T> { level: number; issue: { id: number; status_category: string }; children: T[] }

/**
 * Ẩn việc đã Hoàn thành (việc cha còn việc con chưa xong thì giữ).
 * Epic không còn việc nào bên trong: keepEmptyRoot quyết định có giữ không — đang lọc mà Epic chỉ là dòng nhóm thì bỏ,
 * không để lại một dòng Epic trống với "0 việc khớp".
 * Dòng "Chưa thuộc giai đoạn nào" mà mọi việc đã xong cũng ẩn như Epic đã xong, không để lại dòng trống không bấm được.
 */
export function dropDoneRows<T extends DoneRow<T>>(rows: T[], keepEmptyRoot: (row: T) => boolean): T[] {
  return rows.flatMap((r) => {
    const kids = dropDoneRows(r.children, keepEmptyRoot);
    if (kids.length) return [{ ...r, children: kids }];
    if (r.issue.status_category === 'done') return [];
    return r.level === 0 && !keepEmptyRoot(r) ? [] : [{ ...r, children: kids }];
  });
}

/** Số việc đã Hoàn thành đang bị ẩn (dòng nhóm bị bỏ theo không tính) */
export const countDone = <T extends { issue: { id: number; status_category: string } }>(rows: T[]) => rows.filter((r) => r.issue.status_category === 'done' && r.issue.id > 0).length;

interface PlanRow<T> { level: number; issue: { type: string; subtype?: string | null }; children: T[] }
interface PlanFilterOptions<T> { type: string; rowFilter: boolean; strict: boolean; match: (row: T) => boolean; keep?: (row: T) => boolean }

/**
 * Việc thật sự khớp bộ lọc (không gồm Epic). Đầu việc chỉ hiện để biết việc con thuộc đâu thì không có trong đây:
 * không tính vào "việc khớp", không có ô tick. Truyền cây đầy đủ để việc con còn biết loại của đầu việc chứa nó.
 */
export function planMatchedIds<T extends PlanRow<T> & { issue: { id: number } }>(rows: T[], opt: Pick<PlanFilterOptions<T>, 'type' | 'rowFilter' | 'match' | 'keep'>): Set<number> {
  const ids = new Set<number>();
  const visit = (r: T, headTypeOk: boolean) => {
    const typeOk = !opt.type || (r.level === 1 ? r.issue.type === opt.type : headTypeOk || r.issue.subtype === opt.type);
    if (r.level > 0 && (opt.keep?.(r) || (typeOk && (!opt.rowFilter || opt.match(r))))) ids.add(r.issue.id);
    r.children.forEach((c) => visit(c, r.level === 1 && typeOk));
  };
  rows.forEach((r) => visit(r, false));
  return ids;
}

/**
 * Lọc cây kế hoạch: giữ việc khớp kèm nhánh cha làm ngữ cảnh; Loại áp cho đầu việc (việc con đi theo đầu việc).
 * strict (lọc Đánh giá/Trạng thái): việc cha không khớp thì bỏ, chỉ đưa các việc con khớp lên — Epic vẫn là dòng nhóm.
 */
export function filterPlanTree<T extends PlanRow<T>>(rows: T[], opt: PlanFilterOptions<T>): T[] {
  return rows.flatMap((r0) => {
    // Việc con được đưa thẳng lên dưới Epic (đầu việc của nó đã bị lọc theo người thực hiện) vẫn phải đúng loại
    const r = opt.type && r0.level === 0 ? { ...r0, children: r0.children.filter((c) => c.level === 1 || c.issue.subtype === opt.type || opt.keep?.(c)) } : r0;
    if (opt.type && r.level === 1 && r.issue.type !== opt.type && !opt.keep?.(r)) {
      // Đầu việc khác loại nhưng có việc con đúng loại → chỉ hiện các việc con đó
      const subs = filterPlanTree(r.children.filter((c) => c.issue.subtype === opt.type || opt.keep?.(c)), opt);
      return subs.length ? [{ ...r, children: subs }] : [];
    }
    const kids = filterPlanTree(r.children, opt);
    if (kids.length) return opt.strict && r.level > 0 && !opt.match(r) ? kids : [{ ...r, children: kids }];
    // Giai đoạn chỉ còn hiện khi có việc bên trong khớp (trừ khi chỉ lọc theo người phụ trách/đánh giá… của chính giai đoạn)
    if (r.level === 0 && opt.type) return [];
    return opt.rowFilter && opt.match(r) ? [{ ...r, children: [] }] : !opt.rowFilter && r.level > 0 ? [{ ...r, children: [] }] : [];
  });
}

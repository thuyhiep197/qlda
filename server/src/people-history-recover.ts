import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { all, DATA_DIR, get, getSetting, localDate, now, run, setSetting, tx } from './db.ts';
import type { PeopleRole } from './people.ts';
import type { HistoryScope } from './people-history.ts';

/**
 * Khôi phục lịch sử phụ trách trước khi có bảng people_history (chạy một lần, khi khởi động bản có schema v41).
 * Trước đó hệ thống ghi đè người phụ trách, nên so lần lượt các bản sao lưu trong data/backups (bản hằng ngày và bản "truoc-nang-cap")
 * rồi tới dữ liệu hiện tại: người có ở bản trước mà không có ở bản sau là đã thôi, ngược lại là mới nhận.
 * Ngày: hai bản cùng ngày, hoặc Nhật ký bảo mật chỉ có lần sửa trong đúng một ngày → ngày đó; còn lại lấy ngày của bản sau
 * và ghi rõ khoảng ngày vào Ghi chú. Đổi người nhiều lần giữa hai bản sao lưu thì chỉ thấy kết quả cuối.
 */
export const RECOVERED_BY = 'Khôi phục tự động';
const FLAG = 'people_history_recovered';
const ROLES: PeopleRole[] = ['kd', 'am', 'ba', 'dev', 'tester'];
const TABLES: Record<HistoryScope, string> = { project: 'projects', sales_project: 'sales_projects', customer: 'customers' };

interface Person { user_id: number | null; name: string }
/** "scope|id|role" → khóa người → người; entities: "scope|id" có trong bản đó */
interface Snapshot { at: number; version: number; entities: Set<string>; people: Map<string, Map<string, Person>> }

/** Thời điểm theo tên tệp: truoc-nang-cap-v40-2026-12-28T09-02-08-123Z.db (giờ UTC), qlda-2026-12-28_0902.db (giờ máy chủ) */
export function backupTime(file: string): number | null {
  const u = /^truoc-nang-cap-v\d+-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.db$/.exec(file);
  if (u) return Date.parse(`${u[1]}T${u[2]}:${u[3]}:${u[4]}.${u[5]}Z`);
  const l = /^qlda-(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})\.db$/.exec(file);
  return l ? new Date(`${l[1]}T${l[2]}:${l[3]}:00`).getTime() : null;
}

/** Họ tên (dữ liệu trước khi chọn người theo tài khoản) → tài khoản: theo danh mục nhân sự cũ, rồi tài khoản có họ tên duy nhất */
function nameResolver() {
  const map = new Map<string, number>();
  for (const u of all<{ id: number; full_name: string }>('SELECT MIN(id) AS id, full_name FROM users GROUP BY full_name HAVING COUNT(*) = 1')) map.set(u.full_name, u.id);
  for (const s of all<{ user_id: number; full_name: string }>('SELECT s.user_id, s.full_name FROM staff s JOIN users u ON u.id = s.user_id')) map.set(s.full_name, s.user_id);
  const han = map.get('Nguyễn Huỳnh Bảo Hân');
  if (han && !map.has('Bảo Hân')) map.set('Bảo Hân', han); // như lần nâng cấp v26
  return (name: string): Person => {
    const id = map.get(name);
    return id ? { user_id: id, name: get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', id)!.full_name } : { user_id: null, name };
  };
}

function readSnapshot(d: DatabaseSync, at: number, live: Map<string, string>, resolve: (name: string) => Person): Snapshot {
  const rows = (sql: string) => d.prepare(sql).all() as any[];
  const cols = (t: string) => new Set(rows(`SELECT name FROM pragma_table_info('${t}')`).map((c) => c.name as string));
  const snap: Snapshot = { at, version: Number(rows('PRAGMA user_version')[0].user_version), entities: new Set(), people: new Map() };
  const add = (scope: HistoryScope, id: number, role: string, p: Person) => {
    if (!p.name || !snap.entities.has(`${scope}|${id}`) || !ROLES.includes(role as PeopleRole)) return;
    const k = `${scope}|${id}|${role}`;
    if (!snap.people.has(k)) snap.people.set(k, new Map());
    snap.people.get(k)!.set(p.user_id ? `u${p.user_id}` : `n${p.name}`, p);
  };
  for (const [scope, t] of Object.entries(TABLES) as [HistoryScope, string][]) {
    const c = cols(t);
    if (!c.size) continue;
    // Chỉ những mục nay vẫn còn (cùng id và cùng ngày tạo)
    for (const e of rows(`SELECT id, created_at FROM ${t}`)) if (live.get(`${scope}|${e.id}`) === e.created_at) snap.entities.add(`${scope}|${e.id}`);
    // Họ tên ghi thẳng ở dự án (v14–v25); v14–v15: PM riêng, Kinh doanh = AM sau này
    for (const [col, role] of [['ba', 'ba'], ['pm', 'ba'], ['dev', 'dev'], ['tester', 'tester'], ['am', 'am'], ['sales', 'am']]) {
      if (scope === 'customer' || !c.has(col)) continue;
      for (const r of rows(`SELECT id, ${col} AS names FROM ${t} WHERE ${col} IS NOT NULL`)) {
        for (const n of String(r.names).split(',').map((x) => x.trim()).filter(Boolean)) add(scope, r.id, role, resolve(n));
      }
    }
  }
  const users = new Map(rows('SELECT id, full_name FROM users').map((u) => [u.id as number, u.full_name as string]));
  const account = (id: number): Person => {
    const cur = get<{ full_name: string }>('SELECT full_name FROM users WHERE id = ?', id);
    return cur ? { user_id: id, name: cur.full_name } : { user_id: null, name: users.get(id) ?? '' };
  };
  for (const [scope, t, key] of [['project', 'project_people', 'project_id'], ['sales_project', 'sales_project_owners', 'sales_project_id'], ['customer', 'customer_owners', 'customer_id']] as const) {
    const c = cols(t);
    if (c.has('user_id')) for (const r of rows(`SELECT ${key} AS ref, user_id, role FROM ${t}`)) add(scope, r.ref, r.role, account(r.user_id));
    else if (c.has('staff_id')) { // danh mục nhân sự (v21–v25); v21 chưa có vai trò: chia theo vị trí như lần nâng cấp v22
      const role = c.has('role') ? 'o.role' : "CASE WHEN ',' || s.positions || ',' LIKE '%,am,%' AND ',' || s.positions || ',' NOT LIKE '%,kd,%' THEN 'am' ELSE 'kd' END";
      for (const r of rows(`SELECT o.${key} AS ref, ${role} AS role, s.full_name, s.user_id FROM ${t} o JOIN staff s ON s.id = o.staff_id`)) {
        const linked = r.user_id ? account(r.user_id) : null;
        add(scope, r.ref, r.role, linked?.user_id ? linked : resolve(r.full_name));
      }
    }
  }
  return snap;
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
interface Moment { date: string; by: string | null; range: string | null }

export function recoverPeopleHistory(dir = path.join(DATA_DIR, 'backups')) {
  if (getSetting(FLAG)) return null;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => ({ f, at: backupTime(f) })).filter((x): x is { f: string; at: number } => x.at !== null) : [];
  files.sort((a, b) => a.at - b.at);
  const live = new Map<string, string>();
  const labels = new Map<string, { name: string; code: string | null }>();
  for (const [scope, t] of Object.entries(TABLES)) {
    for (const e of all(`SELECT * FROM ${t}`)) { live.set(`${scope}|${e.id}`, e.created_at); labels.set(`${scope}|${e.id}`, { name: e.name, code: e.code ?? null }); }
  }
  const resolve = nameResolver();
  const snaps: Snapshot[] = [], unreadable: string[] = [];
  for (const { f, at } of files) {
    let d: DatabaseSync | undefined;
    try { d = new DatabaseSync(path.join(dir, f), { readOnly: true }); snaps.push(readSnapshot(d, at, live, resolve)); }
    catch (e) { unreadable.push(f); console.error(`[lịch sử phụ trách] không đọc được ${f}:`, e); } finally { d?.close(); }
  }
  // Mốc cuối = dữ liệu đang chạy
  const current: Snapshot = { at: Date.now(), version: 41, entities: new Set(live.keys()), people: new Map() };
  for (const h of all<{ scope: string; ref_id: number; role: string; user_id: number; full_name: string }>('SELECT scope, ref_id, role, user_id, full_name FROM people_history WHERE to_date IS NULL AND user_id IS NOT NULL')) {
    const k = `${h.scope}|${h.ref_id}|${h.role}`;
    if (!current.people.has(k)) current.people.set(k, new Map());
    current.people.get(k)!.set(`u${h.user_id}`, { user_id: h.user_id, name: h.full_name });
  }

  const audits = all<{ at: string; target: string; detail: string | null; who: string | null; action: string }>(
    `SELECT a.at, a.target, a.detail, a.action, COALESCE(u.full_name, a.username) AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.action IN ('customer_updated', 'customer_created', 'project_created') ORDER BY a.id`).map((a) => ({ ...a, ms: Date.parse(a.at) }));
  /** Thời điểm đổi người nằm giữa hai bản a và b */
  const moment = (ent: string, a: Snapshot, b: Snapshot): Moment => {
    const [scope] = ent.split('|'), l = labels.get(ent)!;
    // Mục tạo sau bản a: không thể có người phụ trách trước ngày tạo
    const created = a.entities.has(ent) ? 0 : Date.parse(live.get(ent)!);
    const start = Math.max(a.at, Number.isFinite(created) ? created : 0);
    const d1 = localDate(new Date(start)), d2 = localDate(new Date(b.at));
    const converted = a.version < 26 && b.version >= 26;
    const hits = converted ? [] : audits.filter((x) => x.ms >= start - 5000 && x.ms <= b.at && (
      scope === 'customer' ? x.target === l.name && (x.action === 'customer_created' || (x.action === 'customer_updated' && (!x.detail || x.detail.startsWith('→'))))
        : scope === 'sales_project' ? x.action === 'customer_updated' && (!!x.detail?.startsWith(`Sửa dự án ${l.code} `) || x.detail === `Thêm dự án ${l.name}`)
          : false));
    const days = new Set(hits.map((x) => localDate(new Date(x.ms)))), who = new Set(hits.map((x) => x.who));
    if (d1 === d2) return { date: d2, by: who.size === 1 ? [...who][0] : null, range: null };
    if (days.size === 1) return { date: [...days][0], by: who.size === 1 ? [...who][0] : null, range: null };
    return { date: d2, by: null, range: `từ ${dmy(d1)} đến ${dmy(d2)}` };
  };

  interface Span { scope: string; ref: number; role: string; p: Person; from: Moment | null; to: Moment | null; converted: boolean }
  const spans: Span[] = [];
  const open = new Map<string, Span>();
  const steps = [...snaps, current];
  steps.forEach((s, i) => {
    const prev = steps[i - 1];
    for (const key of new Set([...s.people.keys(), ...(prev?.people.keys() ?? [])])) {
      const [scope, ref, role] = key.split('|'), ent = `${scope}|${ref}`;
      const before = prev?.people.get(key), after = s.people.get(key);
      for (const id of before?.keys() ?? []) if (!after?.has(id)) {
        const span = open.get(`${key}|${id}`)!;
        span.to = moment(ent, prev, s); span.converted = prev.version < 26 && s.version >= 26;
        open.delete(`${key}|${id}`);
      }
      for (const [id, p] of after ?? []) if (!before?.has(id)) {
        const span: Span = { scope, ref: Number(ref), role, p, from: prev ? moment(ent, prev, s) : null, to: null, converted: false };
        spans.push(span); open.set(`${key}|${id}`, span);
      }
    }
  });

  let closed = 0, dated = 0;
  tx(() => {
    const ts = now();
    // Có ít nhất một bản sao lưu mới suy ra được ngày
    for (const x of snaps.length ? spans : []) {
      const note = ['Khôi phục từ bản sao lưu.', x.from?.range && `Bắt đầu trong khoảng ${x.from.range}.`, x.to?.range && `Kết thúc trong khoảng ${x.to.range}.`,
        x.converted && 'Kết thúc đúng lúc hệ thống chuyển sang chọn người theo tài khoản, có thể không phải đổi người.'].filter(Boolean).join(' ');
      if (x.to) {
        run('INSERT INTO people_history(scope, ref_id, role, user_id, full_name, from_date, to_date, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          x.scope, x.ref, x.role, x.p.user_id, x.p.name, x.from?.date ?? null, x.to.date, note, x.to.by ?? RECOVERED_BY, ts);
        closed++;
      } else if (x.from) {
        dated += run(`UPDATE people_history SET from_date = ?, note = ?, updated_by = ?, updated_at = ?
          WHERE scope = ? AND ref_id = ? AND role = ? AND user_id = ? AND to_date IS NULL AND from_date IS NULL AND updated_at IS NULL`,
        x.from.date, note, x.from.by ?? RECOVERED_BY, ts, x.scope, x.ref, x.role, x.p.user_id).changes;
      }
    }
    const summary = { ban_sao_luu: snaps.length, tu: snaps[0] ? dmy(localDate(new Date(snaps[0].at))) : null, nguoi_cu: closed, dien_tu_ngay: dated, khong_doc_duoc: unreadable };
    run("INSERT INTO audit_log(at, username, action, target, detail) VALUES (?, ?, 'people_history_recovered', 'Lịch sử phụ trách', ?)", ts, RECOVERED_BY, JSON.stringify(summary));
    setSetting(FLAG, JSON.stringify(summary));
  });
  return { snapshots: snaps.length, closed, dated, unreadable };
}

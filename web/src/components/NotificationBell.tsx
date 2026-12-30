import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, queryClient } from '../api';
import { useNavigate } from 'react-router-dom';
import { useIssueModal, useUsersBasic } from '../hooks';
import type { IssueType } from '../types';
import { timeAgo } from '../util';
import { Avatar, FlagMark, TypeIcon } from './ui';
import { Bell, Building2 } from 'lucide-react';

interface Notification {
  id: number;
  type: 'mention' | 'assigned' | 'comment' | 'status' | 'flag' | 'ping';
  text: string | null;
  created_at: string;
  read_at: string | null;
  actor_name: string | null;
  actor_avatar_url: string | null;
  issue_key: string | null;
  issue_summary: string | null;
  issue_type: IssueType | null;
  issue_flagged: number | null;
  /** Thông báo của khách hàng: link = module cần mở */
  customer_id: number | null;
  customer_name: string | null;
  /** step:<id bước> = mở bước trong hành trình; call:/tasks:/info:<id dự án> = mở dự án; tasks/info = trang khách hàng; task:<id> = chi tiết công việc; work = danh sách Công việc */
  link: string | null;
  /** Dự án của khách hàng chứa phần cần mở (null = mục chung của khách hàng) */
  sales_project_id?: number | null;
}

const VERB: Record<Notification['type'], string> = {
  mention: 'đã nhắc đến bạn trong',
  assigned: 'đã giao cho bạn',
  comment: 'đã bình luận trong',
  status: 'đã chuyển trạng thái',
  flag: 'đã đánh dấu quan trọng',
  ping: 'nhắc nhở',
};
const CUSTOMER_VERB: Partial<Record<Notification['type'], string>> = {
  mention: 'đã nhắc đến bạn trong trao đổi nội bộ của khách hàng',
  assigned: 'đã giao cho bạn việc của khách hàng',
  ping: 'Nhắc nhở bước trong hành trình khách hàng',
};


/** Chuông thông báo trên thanh trên cùng, tự làm mới mỗi 30 giây. */
export default function NotificationBell() {
  const { open } = useIssueModal();
  const navigate = useNavigate();
  const { data: users } = useUsersBasic();
  const [show, setShow] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  // Tab: tất cả / quan trọng (issue được đánh dấu ⚑)
  const [tab, setTab] = useState<'all' | 'important'>('all');
  const box = useRef<HTMLDivElement>(null);
  const { data } = useQuery<{ unread: number; unread_important: number; items: Notification[] }>({
    queryKey: ['notifications', tab],
    queryFn: () => api.get(`/notifications${tab === 'important' ? '?tab=important' : ''}`),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (!show) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setShow(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShow(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [show]);

  const names = new Map((users ?? []).map((u) => [u.username.toLowerCase(), u.full_name]));
  const pretty = (s: string) => s.replace(/(^|[\s(])@([a-z0-9][a-z0-9._-]*[a-z0-9_-]|[a-z0-9])/gi,
    (m, pre: string, u: string) => (names.has(u.toLowerCase()) ? `${pre}@${names.get(u.toLowerCase())}` : m));

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const openItem = async (n: Notification) => {
    setShow(false);
    // Mục của dự án (bước, lịch gọi, việc, trao đổi) → mở màn dự án (bước: chọn sẵn bước) — không cần Thông tin khách hàng – Xem;
    // mục chung → màn khách hàng
    const step = n.link?.startsWith('step:') ? `?step=${n.link.slice(5)}` : '';
    if (n.link === 'work') navigate('/tasks');
    else if (n.link?.startsWith('task:')) navigate(`/tasks/${n.link.slice(5)}`);
    else if (n.customer_id && n.sales_project_id) navigate(`/customers/${n.customer_id}/p/${n.sales_project_id}${step}`);
    else if (n.customer_id) navigate(`/customers/${n.customer_id}${step}`);
    else if (n.issue_key) open(n.issue_key);
    if (!n.read_at) { await api.post(`/notifications/${n.id}/read`); refresh(); }
  };
  const readAll = async () => { await api.post('/notifications/read-all'); refresh(); };

  const unread = data?.unread ?? 0;
  const unreadImportant = data?.unread_important ?? 0;
  const items = (data?.items ?? []).filter((n) => !onlyUnread || !n.read_at);

  return (
    <div className="bell" ref={box}>
      <button className="bell-btn" onClick={() => setShow(!show)} title="Thông báo" aria-label={`Thông báo, ${unread} chưa đọc`}>
        <Bell size={20} />
        {unread > 0 && <span className="bell-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {show && (
        <div className="bell-panel">
          <div className="bell-head">
            <b>Thông báo</b>
            <label className="check small"><input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> Chỉ chưa đọc</label>
            <div className="spacer" />
            {unread > 0 && <a className="small" onClick={readAll}>Đánh dấu tất cả đã đọc</a>}
          </div>
          <div className="bell-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>
              Tất cả{unread > 0 && <span className="bell-count">{unread}</span>}
            </button>
            <button role="tab" aria-selected={tab === 'important'} className={tab === 'important' ? 'on' : ''} onClick={() => setTab('important')}
              data-tip="Khi có người nhắc (@) đến bạn, và thông báo của các issue được đánh dấu quan trọng (⚑)">
              <FlagMark flagged size={12} /> Quan trọng{unreadImportant > 0 && <span className="bell-count red">{unreadImportant}</span>}
            </button>
          </div>
          <div className="bell-list">
            {items.length === 0 && <div className="empty small">{tab === 'important'
              ? (onlyUnread ? 'Không có thông báo quan trọng chưa đọc' : 'Chưa có thông báo quan trọng (được nhắc @ đến, hoặc issue được đánh dấu ⚑).')
              : onlyUnread ? 'Không có thông báo chưa đọc' : 'Chưa có thông báo nào'}</div>}
            {items.map((n) => (
              <div key={n.id} className={`bell-item ${n.read_at ? '' : 'unread'}`} onClick={() => openItem(n)}>
                <Avatar name={n.actor_name} src={n.actor_avatar_url} size={30} />
                <div className="grow">
                  {n.customer_id || n.link?.startsWith('task:') ? <>
                    <div>{n.actor_name && <b>{n.actor_name} </b>}{n.customer_id ? CUSTOMER_VERB[n.type] ?? VERB[n.type] : n.type === 'mention' ? 'đã nhắc đến bạn trong trao đổi của công việc' : 'đã giao cho bạn công việc'}</div>
                    {n.customer_id && <div className="row gap-xs small bell-issue"><Building2 size={14} /> <span className="ellipsis">{n.customer_name}</span></div>}
                    {n.text && <div className="bell-text small">{pretty(n.text)}</div>}
                  </> : <>
                    <div><b>{n.actor_name || 'Hệ thống'}</b> {VERB[n.type]}</div>
                    <div className="row gap-xs small bell-issue">
                      {n.issue_type && <TypeIcon type={n.issue_type} size={14} />} <span className="issue-key">{n.issue_key}</span> <FlagMark flagged={n.issue_flagged} size={12} />
                      <span className="ellipsis">{n.issue_summary}</span>
                    </div>
                    {n.text && n.type !== 'assigned' && <div className="bell-text small">{pretty(n.text)}</div>}
                  </>}
                  <div className="muted small">{timeAgo(n.created_at)}</div>
                </div>
                {!n.read_at && <span className="bell-dot" />}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

import { useRef, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { tabSession } from '@/lib/auth/tabSession';

type Entry = { id: number; occurredAt: string; actor: string; action: string; target: string; details: string };

export function PermissionHistory() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);

  async function load(before?: number) {
    if (loading) return;
    setLoading(true);
    setError(false);
    if (!before) setRows([]);
    try {
      const page = await apiClient.get<Entry[]>('/api/Roles/history' + (before ? '?before=' + before : ''),
        tabSession.get('stockflow_token') ?? undefined);
      setRows(prev => before ? [...prev, ...page] : page);
      setMore(page.length === 30);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return <>
    <button className="text-sm text-blue-700 font-semibold" disabled={loading}
      onClick={() => { dialog.current?.showModal(); void load(); }}>Lịch sử phân quyền</button>
    <dialog ref={dialog} aria-label="Lịch sử phân quyền"
      className="m-auto w-full max-w-3xl rounded-xl p-5 backdrop:bg-black/40">
      <div className="flex justify-between">
        <h2 className="font-bold">Lịch sử phân quyền</h2>
        <button className="text-blue-700" onClick={() => dialog.current?.close()}>Đóng</button>
      </div>
      <div className="max-h-[65vh] overflow-y-auto text-sm mt-3">
        {rows.map(row => <article key={row.id} className="border-t border-slate-200 py-3 break-words">
          <div className="text-xs text-slate-600">{new Date(row.occurredAt).toLocaleString('vi-VN',
            { timeZone: 'Asia/Ho_Chi_Minh' })} · {row.actor}</div>
          <strong>{row.action} · {row.target}</strong>
          <p className="whitespace-pre-wrap">{row.details}</p>
        </article>)}
        {loading ? <p>Đang tải lịch sử…</p> : error ? <p role="alert">Không thể tải lịch sử phân quyền.</p>
          : !rows.length && <p>Chưa có thay đổi nào.</p>}
        {!loading && (more || error) && <button className="text-blue-700"
          onClick={() => void load(rows[rows.length - 1]?.id)}>{error ? 'Thử lại' : 'Xem thêm'}</button>}
      </div>
    </dialog>
  </>;
}

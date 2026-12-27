'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';

type Options = { title?: string; label?: string; danger?: boolean };
type Request = Options & { message: string; confirmation: boolean };
type DialogActions = {
  ask: (message: string, options?: Options) => Promise<boolean>;
  notify: (message: string) => Promise<boolean>;
};
const DialogContext = createContext<DialogActions | null>(null);

export function useAdminDialog() {
  const actions = useContext(DialogContext);
  if (!actions) throw new Error('Thiếu AdminDialogProvider');
  return actions;
}

export function AdminDialogProvider({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pending = useRef<((accepted: boolean) => void) | null>(null);
  const [request, setRequest] = useState<Request | null>(null);

  const open = useCallback((next: Request) => new Promise<boolean>(resolve => {
    if (pending.current) return resolve(false);
    pending.current = resolve;
    setRequest(next);
  }), []);
  const ask = useCallback((message: string, options?: Options) =>
    open({ message, confirmation: true, ...options }), [open]);
  const notify = useCallback((message: string) => open({ message, confirmation: false }), [open]);

  useEffect(() => {
    if (request) ref.current?.showModal();
  }, [request]);

  useEffect(() => () => {
    pending.current?.(false);
    pending.current = null;
  }, []);

  function finish(accepted: boolean) {
    ref.current?.close();
    setRequest(null);
    pending.current?.(accepted);
    pending.current = null;
  }

  return (
    <DialogContext.Provider value={{ ask, notify }}>
      {children}
      {request && (
        <dialog ref={ref} aria-labelledby="admin-dialog-title" aria-describedby="admin-dialog-message"
          onCancel={event => { event.preventDefault(); finish(false); }}
          className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-6 text-slate-800 shadow-xl backdrop:bg-slate-900/45">
          <div className="flex items-center gap-3">
            {request.danger ? <AlertTriangle className="text-rose-600" /> : <Info className="text-blue-700" />}
            <h2 id="admin-dialog-title" className="text-lg font-bold">
              {request.title ?? (request.confirmation ? 'Xác nhận thay đổi' : 'Thông báo')}
            </h2>
          </div>
          <p id="admin-dialog-message" className="my-5 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">
            {request.message}
          </p>
          <div className="flex justify-end gap-3 text-sm font-semibold">
            {request.confirmation && (
              <button type="button" className="rounded-xl border border-slate-300 px-5 py-2 hover:bg-slate-50"
                onClick={() => finish(false)}>Hủy</button>
            )}
            <button type="button" onClick={() => finish(true)}
              className={'rounded-xl px-5 py-2 text-white ' + (request.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#1E56A0] hover:bg-[#184580]')}>
              {request.label ?? (request.confirmation ? 'Xác nhận' : 'Đóng')}
            </button>
          </div>
        </dialog>
      )}
    </DialogContext.Provider>
  );
}

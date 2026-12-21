import { useCallback, useEffect } from 'react';
import { useAdminDialog } from './AdminDialog';

const guards = new Set<() => Promise<boolean>>();

export async function canNavigate() {
  for (const guard of guards) {
    if (!(await guard())) return false;
  }
  return true;
}

const warning = 'Bạn có thay đổi chưa lưu. Bạn muốn bỏ các thay đổi này?';

export function useFormGuard(dirty: boolean, saving: boolean) {
  const { ask } = useAdminDialog();
  const canClose = useCallback(async () => !saving && (!dirty || await ask(warning, {
    title: 'Bỏ thay đổi chưa lưu?', label: 'Bỏ thay đổi', danger: true,
  })), [ask, dirty, saving]);

  useEffect(() => {
    if (!dirty && !saving) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    guards.add(canClose);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      guards.delete(canClose);
    };
  }, [dirty, saving, canClose]);
  return canClose;
}

export function accessChanged() {
  window.dispatchEvent(new Event('stockflow_access_changed'));
}

export function focusInvalid() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)')?.focus());
}

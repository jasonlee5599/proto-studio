export type Viewport = 'phone' | 'desktop';
export type Screen = { id: string; file: string; title: string };
export type Target = { file: string; screen: string; viewport: Viewport; selector: string; role: string; quote: string };
export type Rect = { x: number; y: number; width: number; height: number };
export type Finding = {
  category: string; evidence: string; problem: string; suggestion: string; selector: string;
};
export type Storage = {
  get(key: string, options?: { scope: 'space' }): Promise<unknown>;
  set(key: string, value: unknown, options?: { scope: 'space' }): Promise<unknown>;
  keys(options?: { scope: 'space' }): Promise<string[]>;
  watch(cb: () => void): () => void;
};
type FileReader = {
  text(): Promise<{ text: string }>;
  info(): Promise<{ size: number }>;
  read(offset: number, length: number): Promise<{ base64: string; size: number }>;
};
export type Host = {
  artifact: FileReader & {
    meta(): { handle: string; name: string; documentId?: string } | null;
    at(rel: string): FileReader;
    list(rel?: string): Promise<{ entries: { name: string; kind: string; size: number }[] }>;
    onChange(cb: () => void): () => void;
    handoff(action: string, selection: string): Promise<unknown>;
  };
  ui: { toast?(text: string): Promise<unknown> | void; fillComposer?(text: string, opts: { mode: 'append' }): Promise<unknown> | void };
  storage: Storage;
};
declare global { interface Window { space?: Host } }

function acquireHost() {
  const host = window.space;
  delete window.space;
  Object.defineProperty(window, 'space', { value: undefined, writable: false, configurable: false });
  return host;
}
const host = acquireHost();
export function getHost() { return host; }

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error('控件未加载：' + id);
  return el as T;
}

let toastTimer = 0;
export function toast(message: string) {
  const el = element('studio-toast');
  el.textContent = message;
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.hidden = true; }, 3700);
  const mirrored = host?.ui.toast?.(message);
  void Promise.resolve(mirrored).catch(() => {}); // The same notice is already visible on the canvas.
}

export async function deliver(host: Host, action: string, payload: string, asDraft = false) {
  if (!asDraft) {
    try {
      await host.artifact.handoff(action, payload);
      toast('已交给智能体');
      return true;
    } catch (err) {
      if ((err as { code?: string })?.code !== 'no_session') {
        toast('交办失败，请重试。');
        return false;
      }
    }
  }

  // Mira 0.0.941+ answers { ok, code }; older versions resolve without a receipt. Preserve a
  // copy for the detached-window fallback even when no visible composer was available.
  let draft: Promise<unknown> | undefined;
  if (host.ui.fillComposer) {
    try { draft = Promise.resolve(host.ui.fillComposer(payload, { mode: 'append' })); }
    catch (error) { draft = Promise.reject(error); }
  }
  const copy = (!asDraft || !draft) ? navigator.clipboard?.writeText(payload) : undefined;
  const [filled, copied] = await Promise.allSettled([draft, copy]);
  const receipt = filled.status === 'fulfilled' ? (filled.value as { ok?: boolean } | undefined) : undefined;
  const placed = !!draft && filled.status === 'fulfilled' && receipt?.ok !== false;
  if (copy && copied.status === 'fulfilled') {
    toast(asDraft ? '已复制整批内容到剪贴板。'
      : placed ? '当前原型无关联会话，已复制整批内容到剪贴板，可粘贴交办，已有输入框也已尝试填入草稿。'
        : '当前原型无关联会话，已复制整批内容到剪贴板，可粘贴交办。');
    return false;
  }
  if (placed) {
    toast(receipt?.ok ? '已填入输入框，可在会话中确认草稿。'
      : asDraft ? '已交给宿主输入框处理，可在会话中确认草稿。' : '已尝试填入输入框，剪贴板不可用。');
    return false;
  }
  if (!copy) {
    try {
      await navigator.clipboard.writeText(payload);
      toast('已复制整批内容到剪贴板。');
      return false;
    } catch {
      // The cards remain pending so the user can retry.
    }
  }
  const dialog = element<HTMLDialogElement>('copy-dialog');
  const content = element<HTMLTextAreaElement>('copy-content');
  content.value = payload;
  if (!dialog.open) dialog.showModal();
  content.select();
  toast('宿主未能写入剪贴板，可在弹窗中手动复制整批内容。');
  return false;
}

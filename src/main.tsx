import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import './styles.css';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function recoverAssets() {
  // 只解除本網站的 Service Worker 與 Workbox 快取；不清除 IndexedDB 或 localStorage。
  const registration = await navigator.serviceWorker?.getRegistration(location.href);
  if (registration && new URL(registration.scope).origin === location.origin) {
    await registration.unregister();
  }
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('workbox-')).map(key => caches.delete(key)));
  }
  location.reload();
}

function Recovery({ error }: { error: unknown }) {
  return (
    <section role="alert" style={{ maxWidth: 620, margin: '12vh auto', padding: 24, background: '#20232b', color: '#eee', border: '1px solid #454852', borderRadius: 12 }}>
      <h1>Patent Canvas 無法啟動</h1>
      <p>你的專案資料尚未被清除。請先重新載入；若仍有問題，再更新程式快取。</p>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{describe(error)}</pre>
      <p>版本：{__BUILD__}</p>
      <button className="btn" onClick={() => location.reload()}>重新載入</button>{' '}
      <button className="btn" onClick={() => void recoverAssets().catch(e => {
        console.error('Cache recovery failed', e);
        window.alert('無法更新程式快取：' + describe(e));
      })}>更新程式快取（保留專案資料）</button>
    </section>
  );
}

class StartupBoundary extends Component<{ children: ReactNode }, { failed: boolean; error: unknown }> {
  state = { failed: false, error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { failed: true, error }; }
  componentDidCatch(error: unknown) { console.error('Patent Canvas render failed', error); }
  render() { return this.state.failed ? <Recovery error={this.state.error} /> : this.props.children; }
}

async function registerUpdates() {
  try {
    const { registerSW } = await import('virtual:pwa-register');
    registerSW({
      immediate: true,
      onRegisterError(error) { console.warn('PWA registration failed', error); },
      onRegisteredSW(_url, reg) {
        if (!reg) return;
        const check = () => { if (navigator.onLine) void reg.update().catch(() => {}); };
        setInterval(check, 30 * 60 * 1000);
        window.addEventListener('focus', check);
        document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      },
    });
  } catch (error) { console.warn('PWA update setup failed', error); }
}

async function start() {
  const root = createRoot(document.getElementById('root')!);
  try {
    const [{ default: App }, { applySourceSettings }, { applyLook }] = await Promise.all([
      import('./App'), import('./sources/settings'), import('./look/look'),
    ]);
    // 設定與非必要的瀏覽器功能不應阻止主程式啟動。
    try { applySourceSettings(); } catch (error) { console.warn('Source settings failed', error); }
    try { applyLook(); } catch (error) { console.warn('Appearance settings failed', error); }
    root.render(<StrictMode><StartupBoundary><App /></StartupBoundary></StrictMode>);
    void registerUpdates();
    try { void navigator.storage?.persist?.().catch(() => {}); } catch { /* optional storage API */ }
  } catch (error) {
    console.error('Patent Canvas startup failed', error);
    root.render(<Recovery error={error} />);
  }
}
void start();
